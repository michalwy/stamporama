import { describe, it, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import nextHeaders from "next/headers";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { ADMIN_OPERATIONS, REPORTER_OPERATIONS } from "../../src/lib/agent-api/admin-registry";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { assertOperationScope } from "../../src/lib/agent-api/scope";
import { VIEW_ONLY_OPERATIONS } from "../../src/lib/agent-api/view-registry";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createCollection } from "../../src/lib/shell/collection-setup";
import { auth } from "../../src/lib/auth";
import { AdminError } from "../../src/lib/admin-access";
import {
  FeedbackAttachmentError,
  countNewFeedbackReports,
  countSignedInFeedback,
  createFeedbackReport,
  getFeedbackAttachmentForServing,
  getFeedbackReport,
  listFeedbackReports,
  markDeliveredFixes,
  purgeClosedFeedbackPictures,
  updateFeedbackReport,
} from "../../src/lib/feedback";
import { commentOnOwnReport } from "../../src/lib/feedback-conversation";
import {
  ANONYMOUS_PER_ADDRESS,
  FEEDBACK_SHARED_PAGE_HEADER,
  SIGNED_IN_LIMIT,
  parseFeedbackSubmission,
} from "../../src/lib/feedback-rules";
import { CLOSED_FEEDBACK_PICTURE_DAYS, MAX_FEEDBACK_REQUEST_BYTES, MAX_FEEDBACK_TOGETHER_BYTES } from "../../src/lib/feedback-attachment-rules";
import { feedbackNumber } from "../../src/lib/feedback-number";
import { sentAlong } from "../../src/lib/feedback-sent-along";
import { getAppVersion } from "../../src/lib/version";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { resetFeedbackNotify } from "../../src/lib/feedback-notify";
import { deleteAccountAsAdmin } from "../../src/lib/admin";
import { POST as postFeedback } from "../../src/app/api/feedback/route";
import { GET as getMyFeedbackList, type MyFeedbackPage as MyFeedbackAnswer } from "../../src/app/api/my-feedback/route";
import { GET as getMyFeedbackReport, type MyFeedbackReport } from "../../src/app/api/my-feedback/[reportId]/route";
import { commentOnMyFeedbackAction, reopenMyFeedbackAction } from "../../src/app/actions/my-feedback";
import MyFeedbackPage from "../../src/app/c/[collectionSlug]/feedback/page";
import MyFeedbackReportPage from "../../src/app/c/[collectionSlug]/feedback/[reportId]/page";
import { getActionItems } from "../../src/lib/action-items";
import { POST as postMcp } from "../../src/app/api/mcp/route";
import { GET as serveFeedbackAttachment } from "../../src/app/api/admin/feedback-attachments/[attachmentId]/route";
import { getStorage } from "../../src/lib/storage";
import { ATTACHMENT_MAX_INPUT_PIXELS } from "../../src/lib/conversation-attachments";
import { createSale } from "../../src/lib/sales/sale-core";
import { createSaleShareToken } from "../../src/lib/sale-share";
import { createTrade } from "../../src/lib/trades";
import { createTradeShareToken } from "../../src/lib/trade-share";
import { createOffer } from "../../src/lib/offers/create";
import { createOfferSpecificationShareToken } from "../../src/lib/offer-specification-share";

// The filesystem backend under a throwaway directory, as the photo tests do (#2727's pictures).
process.env.STAMPORAMA_DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-feedback-"));

// In-app feedback end to end (#2720): a report sent to the route is stored with its context and
// without a share link's secret; only an administrator reads and updates it; and the admin MCP
// tools exist for an administrator's credential and for nobody else's.
//
// The database is shared with the files running beside this one (#2199), so every report here
// carries this run's marker in its message and every count is of those.

const RUN = `feedback-${Date.now()}`;

// In-app feedback is off unless the installation turns it on (#3477); off is the last block's subject.
process.env.STAMPORAMA_FEEDBACK = "on";

// This file's administrator is named the way an operator names one (#2729).
process.env.ADMIN_EMAILS = `test-${RUN}-admin@example.com`;

async function createUser(suffix: string) {
  return prisma.user.create({
    data: {
      id: `test-user-${RUN}-${suffix}`,
      name: `Test ${suffix}`,
      email: `test-${RUN}-${suffix}@example.com`,
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
}

/** A report sent as the shared pages' dialog sends it: JSON, its length declared, the page named
 *  in the header (#2746). `shared: false` leaves the header off, as a caller that is not the dialog. */
function feedbackRequest(body: unknown, address = "203.0.113.7", { shared = true } = {}): NextRequest {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new NextRequest("http://localhost/api/feedback", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(text)),
      "x-forwarded-for": address,
      ...(shared ? { [FEEDBACK_SHARED_PAGE_HEADER]: "1" } : {}),
    },
    body: text,
  });
}

/** A body that arrives a chunk at a time and records how much of it was ever pulled. */
function trackedStream(chunks: number, chunkBytes: number) {
  const state = { pulled: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= chunks) return controller.close();
      state.pulled += 1;
      controller.enqueue(new Uint8Array(chunkBytes).fill(0x20));
    },
  }, { highWaterMark: 0 }); // pulled only when somebody reads, so `pulled` counts real reads
  return { stream, state };
}

function streamedRequest(
  stream: ReadableStream<Uint8Array>,
  headers: Record<string, string>,
  address: string,
  { shared = true } = {}
): NextRequest {
  return new NextRequest("http://localhost/api/feedback", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": address,
      ...(shared ? { [FEEDBACK_SHARED_PAGE_HEADER]: "1" } : {}),
      ...headers,
    },
    body: stream,
    duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1]);
}

const ownReports = () => prisma.feedbackReport.findMany({ where: { message: { contains: RUN } }, orderBy: { createdAt: "asc" } });

function submission(body: Record<string, unknown>) {
  const parsed = parseFeedbackSubmission(body);
  assert.ok(parsed.ok);
  return parsed.submission;
}

function refused(code: AdminError["code"]) {
  return (error: unknown) => error instanceof AdminError && error.code === code;
}

interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string; data?: string; mimeType?: string }[];
}

async function picture(width: number, height: number, red = 200): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: red, g: 90, b: 40 } } }).png().toBuffer();
}

/** A report sent the way the dialog sends one with pictures: the report as JSON, the files beside. */
async function multipartRequest(report: unknown, files: { name: string; bytes: Buffer; type?: string }[], address = "203.0.113.7"): Promise<NextRequest> {
  const form = new FormData();
  form.append("report", JSON.stringify(report));
  for (const file of files) form.append("file", new Blob([new Uint8Array(file.bytes)], { type: file.type ?? "image/png" }), file.name);
  // Serialised the way a browser sends it: the boundary in the type and the length declared.
  const encoded = new Response(form);
  const bytes = new Uint8Array(await encoded.arrayBuffer());
  return new NextRequest("http://localhost/api/feedback", {
    method: "POST",
    headers: {
      "content-type": encoded.headers.get("content-type") ?? "",
      "content-length": String(bytes.byteLength),
      "x-forwarded-for": address,
      [FEEDBACK_SHARED_PAGE_HEADER]: "1",
    },
    body: bytes,
  });
}

async function mcp(token: string, method: string, params?: unknown) {
  const response = await postMcp(
    new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })
  );
  return (await response.json()) as { result?: Record<string, unknown>; error?: { code: number; message: string } };
}

async function callTool(token: string, name: string, args: Record<string, unknown> = {}) {
  const answer = await mcp(token, "tools/call", { name, arguments: args });
  assert.ok(answer.result, `expected a tool result, got ${JSON.stringify(answer.error)}`);
  const result = answer.result as unknown as ToolResult;
  const isError = result.isError === true;
  // A refusal is its sentence, a blank line, and the error body as JSON.
  const text = result.content[0].text;
  const json = isError ? text.slice(text.indexOf("\n\n") + 2) : text;
  const parsed = JSON.parse(json) as Record<string, unknown>;
  return { isError, body: isError ? ((parsed.error as Record<string, unknown>) ?? parsed) : parsed };
}

async function toolNames(token: string): Promise<string[]> {
  const answer = await mcp(token, "tools/list");
  return ((answer.result?.tools ?? []) as { name: string }[]).map((tool) => tool.name);
}

describe("in-app feedback", () => {
  let adminId: string;
  let collectorId: string;
  let collectionId: string;
  /** Live share links this instance issued (#3342): a signed-out report counts only from one. */
  const PROPOSAL_TOKEN = `stmpd_feedback-${RUN}`;
  const POST_TOKEN = `stmpf_feedback-${RUN}`;
  let saleToken: string;
  let tradeToken: string;
  let specificationToken: string;

  before(async () => {
    adminId = (await createUser("admin")).id;
    collectorId = (await createUser("collector")).id;
    collectionId = (await createCollection(collectorId, `Feedback ${RUN}`, "EUR")).id;

    // A proposal's and a post's link may outlive what they showed; the rows alone are the links.
    const hash = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");
    await prisma.proposalShareToken.create({ data: { collectionId, tokenHash: hash(PROPOSAL_TOKEN) } });
    await prisma.facebookPostPreviewToken.create({ data: { collectionId, tokenHash: hash(POST_TOKEN) } });

    const platformId = (await prisma.platform.create({ data: { collectionId, name: `Shop ${RUN}` } })).id;
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const saleId = await createSale(collectorId, collectionId, {
      platformId,
      buyerId: null,
      externalRef: null,
      transactionUrl: null,
      soldAt: new Date(),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
    // Expired on purpose: its holder may be reporting exactly that, so it still counts.
    saleToken = (await createSaleShareToken(collectorId, collectionId, saleId, { expiresAt: past })).token;
    const trade = await createTrade(collectorId, collectionId, { partnerName: `Partner ${RUN}`, currency: "EUR" });
    tradeToken = (await createTradeShareToken(collectorId, collectionId, trade.id, { showValues: false, expiresAt: past })).token;
    const offerId = await createOffer(collectorId, collectionId, {
      platformId,
      url: null,
      price: "5.00",
      currency: "EUR",
      listingDate: null,
    });
    specificationToken = (await createOfferSpecificationShareToken(collectorId, collectionId, offerId)).token;
  });

  beforeEach(() => resetRateLimits());

  after(async () => {
    await prisma.feedbackReport.deleteMany({ where: { message: { contains: RUN } } });
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { owner: { id: { startsWith: `test-user-${RUN}` } } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: `test-user-${RUN}` } } });
  });

  describe("sending from a shared page, with no account", () => {
    it("stores the report with its context and without the link's token", async () => {
      const response = await postFeedback(
        feedbackRequest({
          kind: "question",
          message: `Is lot 3 still available? ${RUN} anonymous`,
          contact: "buyer@example.com",
          route: `/p/${PROPOSAL_TOKEN}?x=1`,
          userAgent: "Firefox 140",
          viewport: "390x844",
          language: "pl-PL",
          timeZone: "Europe/Warsaw",
          theme: "light",
          recentErrors: ["TypeError: picks is undefined"],
        })
      );
      assert.equal(response.status, 200);
      const answer = await response.json();

      const [report] = (await ownReports()).filter((row) => row.message.includes("anonymous"));
      assert.ok(report);
      assert.deepEqual(answer, { ok: true, number: feedbackNumber(report.id) });
      assert.equal(report.source, "shared");
      assert.equal(report.sharedPage, "proposal");
      assert.equal(report.route, "/p/[token]");
      assert.equal(report.kind, "question");
      assert.equal(report.status, "new");
      assert.equal(report.contact, "buyer@example.com");
      assert.equal(report.userId, null);
      assert.equal(report.collectionId, null);
      assert.equal(report.viewport, "390x844");
      assert.equal(report.language, "pl-PL");
      assert.equal(report.recentErrors, "TypeError: picks is undefined");
      assert.ok(report.appVersion.length > 0);
      assert.ok(!JSON.stringify(report).includes(PROPOSAL_TOKEN));
    });

    it("refuses an anonymous report from anywhere that is not a shared page", async () => {
      const response = await postFeedback(
        feedbackRequest({ kind: "problem", message: `${RUN} not allowed`, route: "/c/somebody/stamps" })
      );
      assert.equal(response.status, 401);
      const unmarked = await postFeedback(
        feedbackRequest({ kind: "problem", message: `${RUN} not allowed either`, route: "/p/tok" }, "203.0.113.8", { shared: false })
      );
      assert.equal(unmarked.status, 401, "a caller that is not a shared page's dialog");
      assert.equal((await ownReports()).filter((row) => row.message.includes("not allowed")).length, 0);
    });

    it("takes a report from each kind of link this instance issued, expired ones included (#3342)", async () => {
      const links: [string, string][] = [
        [`/p/${PROPOSAL_TOKEN}/print`, "proposal"],
        [`/s/${saleToken}`, "sale"],
        [`/t/${tradeToken}?view=values`, "trade"],
        [`/spec/${specificationToken}`, "specification"],
        [`/fb/${POST_TOKEN}`, "facebook_post"],
      ];
      for (const [route, kind] of links) {
        const response = await postFeedback(
          feedbackRequest({ kind: "problem", message: `${RUN} issued ${kind}`, route }, `203.0.113.${60 + links.findIndex(([r]) => r === route)}`)
        );
        assert.equal(response.status, 200, kind);
        const [report] = (await ownReports()).filter((row) => row.message.endsWith(`issued ${kind}`));
        assert.equal(report?.sharedPage, kind);
        assert.ok(!report.route.includes(route.split("/")[2].split("?")[0]), "the token is not stored");
      }
    });

    it("refuses a link this instance never issued, and stores nothing (#3342)", async () => {
      for (const route of ["/p/stmpd_invented", "/s/stmps_invented", "/t/stmpx_invented", "/spec/stmpo_x", "/fb/stmpf_x", "/p/", "/s/tok"]) {
        const response = await postFeedback(
          feedbackRequest({ kind: "problem", message: `${RUN} invented ${route}`, route }, "203.0.113.70")
        );
        assert.equal(response.status, 401, route);
        resetRateLimits();
      }
      assert.equal((await ownReports()).filter((row) => row.message.includes("invented")).length, 0);
    });

    it("refuses what is not a report", async () => {
      assert.equal((await postFeedback(feedbackRequest("{not json"))).status, 400);
      assert.equal((await postFeedback(feedbackRequest({ kind: "problem", message: " ", route: "/p/x" }))).status, 400);
      assert.equal((await postFeedback(feedbackRequest({ kind: "praise", message: "x", route: "/p/x" }))).status, 400);
    });

    it("bounds how many one address may send, and leaves another address alone", async () => {
      const send = (n: number, address: string) =>
        postFeedback(feedbackRequest({ kind: "idea", message: `${RUN} burst ${address} ${n}`, route: `/p/${PROPOSAL_TOKEN}` }, address));
      for (let n = 0; n < ANONYMOUS_PER_ADDRESS; n += 1) {
        assert.equal((await send(n, "198.51.100.1")).status, 200, `report ${n}`);
      }
      const over = await send(99, "198.51.100.1");
      assert.equal(over.status, 429);
      assert.ok(Number(over.headers.get("retry-after")) > 0);
      assert.equal((await send(0, "198.51.100.2")).status, 200);

      const stored = (await ownReports()).filter((row) => row.message.includes("burst"));
      assert.equal(stored.filter((row) => row.message.includes("198.51.100.1")).length, ANONYMOUS_PER_ADDRESS);
      assert.equal(stored.filter((row) => row.message.includes("198.51.100.2")).length, 1);
    });

    it("answers a filled hidden field as if it had worked, and stores nothing", async () => {
      const response = await postFeedback(
        feedbackRequest({ kind: "idea", message: `${RUN} honeypot`, route: "/s/tok", website: "https://spam.example" })
      );
      assert.equal(response.status, 200);
      assert.equal((await ownReports()).filter((row) => row.message.includes("honeypot")).length, 0);
    });
  });

  describe("refusing before the body is read (#2746)", () => {
    it("refuses a request that does not declare its length, unread", async () => {
      const { stream, state } = trackedStream(3, 16);
      const response = await postFeedback(streamedRequest(stream, {}, "203.0.113.40"));
      assert.equal(response.status, 411);
      assert.equal(state.pulled, 0, "nothing was read");
    });

    it("refuses a declared length over the limit, unread", async () => {
      const { stream, state } = trackedStream(3, 16);
      const response = await postFeedback(
        streamedRequest(stream, { "content-length": String(MAX_FEEDBACK_REQUEST_BYTES + 1) }, "203.0.113.41")
      );
      assert.equal(response.status, 413);
      assert.equal(state.pulled, 0, "nothing was read");
    });

    it("stops reading a body that sends more than it declared, without buffering it whole", async () => {
      const chunkBytes = 64 * 1024;
      const { stream, state } = trackedStream(1000, chunkBytes);
      const response = await postFeedback(
        streamedRequest(stream, { "content-length": String(2 * chunkBytes) }, "203.0.113.42")
      );
      assert.equal(response.status, 413);
      assert.ok(state.pulled <= 4, `read ${state.pulled} of 1000 chunks`);
    });

    it("stops reading a body past the request limit even when it declares the limit", async () => {
      const chunkBytes = 1024 * 1024;
      const chunks = Math.ceil(MAX_FEEDBACK_REQUEST_BYTES / chunkBytes) + 40;
      const { stream, state } = trackedStream(chunks, chunkBytes);
      const response = await postFeedback(
        streamedRequest(stream, { "content-length": String(MAX_FEEDBACK_REQUEST_BYTES) }, "203.0.113.43")
      );
      assert.equal(response.status, 413);
      assert.ok(state.pulled < chunks - 30, `read ${state.pulled} of ${chunks} chunks`);
    });

    it("refuses an anonymous caller that is not a shared page's dialog, unread", async () => {
      const { stream, state } = trackedStream(3, 16);
      const request = streamedRequest(stream, { "content-length": "48" }, "203.0.113.44", { shared: false });
      assert.equal((await postFeedback(request)).status, 401);
      assert.equal(state.pulled, 0, "nothing was read");
    });

    it("refuses a rate-limited caller before reading its body", async () => {
      const address = "203.0.113.46";
      for (let n = 0; n < ANONYMOUS_PER_ADDRESS; n += 1) {
        const sent = await postFeedback(
          feedbackRequest({ kind: "idea", message: `${RUN} early limit ${n}`, route: `/p/${PROPOSAL_TOKEN}` }, address)
        );
        assert.equal(sent.status, 200, `report ${n}`);
      }
      const { stream, state } = trackedStream(3, 16);
      const response = await postFeedback(streamedRequest(stream, { "content-length": "48" }, address));
      assert.equal(response.status, 429);
      assert.equal(state.pulled, 0, "nothing was read");
    });
  });

  describe("sending from inside the app", () => {
    it("attaches the account and the sender's own collection, and ignores a typed contact", async () => {
      const { id } = await createFeedbackReport(
        { userId: collectorId },
        submission({
          kind: "problem",
          message: `${RUN} signed in`,
          route: "/c/whatever/stamps?q=1",
          collectionSlug: (await prisma.collection.findUniqueOrThrow({ where: { id: collectionId } })).slug,
          contact: "ignored@example.com",
        })
      );
      const report = await prisma.feedbackReport.findUniqueOrThrow({ where: { id } });
      assert.equal(report.source, "app");
      assert.equal(report.userId, collectorId);
      assert.equal(report.collectionId, collectionId);
      assert.equal(report.contact, null);
      assert.equal(report.route, "/c/whatever/stamps?q=1");
    });

    it("stores what the dialog showed, and nothing it did not show (#3642)", async () => {
      const collector = await prisma.user.findUniqueOrThrow({ where: { id: collectorId } });
      const collection = await prisma.collection.findUniqueOrThrow({ where: { id: collectionId } });
      const context = {
        route: `/t/${tradeToken}?view=values`,
        userAgent: "u".repeat(400),
        viewport: "1440x900",
        language: "pl-PL",
        timeZone: "Europe/Warsaw",
        theme: "dark",
        recentErrors: ["TypeError: one", " ", "TypeError: two"],
      };
      for (const place of ["app", "shared"] as const) {
        const inApp = place === "app";
        const gathered = inApp ? { ...context, route: `/c/${collection.slug}/offers?status=open` } : context;
        const shown = sentAlong(
          place,
          {
            account: { name: collector.name, email: collector.email },
            collection: inApp ? { name: collection.name, slug: collection.slug } : null,
            appVersion: getAppVersion(),
          },
          gathered,
          []
        );
        const values = Object.fromEntries(shown.map(({ field, value }) => [field, value]));
        const { id } = await createFeedbackReport(
          { userId: collectorId },
          submission({ kind: "idea", message: `${RUN} shown ${place}`, collectionSlug: inApp ? collection.slug : undefined, ...gathered })
        );
        const {
          // What the sender typed or chose, and what only the administrator's side keeps.
          id: storedId, kind, message, contact, status, issueUrl, adminNote, createdAt, updatedAt,
          statusBeforeWaiting, closedAt, fixCommitSha, fixCommittedAt, doneAt,
          doneToldAt, newsMail, newsMailAt, newsMailReason, newsMailId,
          source, sharedPage, userId, collectionId: storedCollection,
          ...rest
        } = await prisma.feedbackReport.findUniqueOrThrow({ where: { id } });
        assert.ok(storedId && kind && message && status && createdAt && updatedAt);
        assert.deepEqual([contact, issueUrl, adminNote], [null, null, null]);
        assert.deepEqual([statusBeforeWaiting, closedAt, fixCommitSha, fixCommittedAt, doneAt], [null, null, null, null, null]);
        assert.deepEqual([doneToldAt, newsMail, newsMailAt, newsMailReason, newsMailId], [null, null, null, null, null]);
        assert.equal(userId, collectorId, "the account goes with a report from a shared page too");
        assert.equal(storedCollection, inApp ? collectionId : null);
        assert.equal(values.source, sharedPage ? `${source} (${sharedPage})` : source);
        for (const [column, value] of Object.entries(rest)) assert.equal(values[column], value, `${place}: ${column}`);
      }
    });

    it("does not attach a collection the sender does not own", async () => {
      const other = await createUser("other");
      const slug = (await prisma.collection.findUniqueOrThrow({ where: { id: collectionId } })).slug;
      const { id } = await createFeedbackReport(
        { userId: other.id },
        submission({ kind: "idea", message: `${RUN} someone else's slug`, route: "/c/x", collectionSlug: slug })
      );
      assert.equal((await prisma.feedbackReport.findUniqueOrThrow({ where: { id } })).collectionId, null);
    });

    it("goes with its account, conversation and pictures included, and with nobody else's (#3652)", async () => {
      const leaving = await createUser("leaving");
      const send = async (userId: string | null, label: string) =>
        (
          await createFeedbackReport(
            { userId },
            submission({ kind: "problem", message: `${RUN} ${label}`, route: "/collections" }),
            [{ name: "a.png", bytes: await picture(60, 40) }]
          )
        ).id;
      const theirs = await send(leaving.id, "goes with its account");
      const stays = [await send(collectorId, "of another account"), await send(null, "of a visitor")];
      await updateFeedbackReport(adminId, theirs, { comment: "What did you expect?" });
      const pictures = await prisma.feedbackAttachment.findMany({ where: { feedbackReportId: { in: [theirs, ...stays] } } });
      const stored = (row: (typeof pictures)[number], key = row.storageKey) =>
        getStorage(row.storageBackend).get(key, row.contentType, "delivery");

      assert.equal((await deleteAccountAsAdmin(adminId, leaving.id)).bytesDeleted, true);

      const left = { feedbackReportId: theirs };
      assert.equal(await prisma.feedbackReport.count({ where: { id: theirs } }), 0);
      assert.equal(await prisma.feedbackComment.count({ where: left }), 0);
      assert.equal(await prisma.feedbackAttachment.count({ where: left }), 0);
      for (const id of stays) assert.equal((await getFeedbackReport(adminId, id)).attachments.length, 1);
      for (const row of pictures) {
        if (row.feedbackReportId !== theirs) {
          await stored(row);
          continue;
        }
        await assert.rejects(stored(row));
        await assert.rejects(stored(row, row.thumbKey!));
      }
    });

    it("says to an administrator that it goes with an account that is closed, until that is restored (#3652)", async () => {
      const closed = await createUser("closed");
      const { id } = await createFeedbackReport(
        { userId: closed.id },
        submission({ kind: "problem", message: `${RUN} of a closed account`, route: "/collections" })
      );
      const { token } = await createAssistantToken(adminId, (await createCollection(adminId, `Closing ${RUN}`, "EUR")).id, {
        label: "closing",
        scope: "read",
        kind: "agent",
      });
      const says = async () => (await callTool(token, "get_feedback", { feedback_id: id })).body.deletedWithAccountFrom;
      assert.equal(await says(), undefined);
      const since = new Date("2026-12-01T10:00:00Z");
      await prisma.user.update({ where: { id: closed.id }, data: { deletedAt: since } });
      assert.equal(await says(), "2026-12-31T10:00:00.000Z");
      await prisma.user.update({ where: { id: closed.id }, data: { deletedAt: null } });
      assert.equal(await says(), undefined);
    });
  });

  describe("reading and updating, as an administrator", () => {
    let reportId: string;

    before(async () => {
      reportId = (
        await createFeedbackReport(
          { userId: collectorId },
          submission({ kind: "problem", message: `${RUN} to triage`, route: "/c/x/offers" })
        )
      ).id;
    });

    it("refuses everyone else", async () => {
      await assert.rejects(listFeedbackReports(collectorId, { limit: 10, offset: 0 }), refused("forbidden"));
      await assert.rejects(countNewFeedbackReports(collectorId), refused("forbidden"));
      await assert.rejects(getFeedbackReport(collectorId, reportId), refused("forbidden"));
      await assert.rejects(updateFeedbackReport(collectorId, reportId, { status: "dismissed" }), refused("forbidden"));
      assert.equal((await prisma.feedbackReport.findUniqueOrThrow({ where: { id: reportId } })).status, "new");
    });

    it("lists newest first, narrows by status and states the total", async () => {
      const all = await listFeedbackReports(adminId, { limit: 100, offset: 0 });
      assert.ok(all.total >= all.reports.length);
      const mine = all.reports.filter((report) => report.message.includes(RUN));
      assert.ok(mine.some((report) => report.id === reportId));
      for (let i = 1; i < all.reports.length; i += 1) {
        assert.ok(all.reports[i - 1].createdAt >= all.reports[i].createdAt);
      }
      const fresh = await listFeedbackReports(adminId, { status: "new", limit: 100, offset: 0 });
      assert.ok(fresh.reports.every((report) => report.status === "new"));
      assert.ok((await countNewFeedbackReports(adminId)) >= 1);
      const one = await getFeedbackReport(adminId, reportId);
      assert.equal(one.user?.email, `test-${RUN}-collector@example.com`);
    });

    it("sets the status, the issue and the note; an omitted field stays, an empty one clears", async () => {
      const issue = "https://github.com/michalwy/stamporama/issues/2720";
      let report = await updateFeedbackReport(adminId, reportId, { status: "triaged", issueUrl: issue, adminNote: " seen " });
      assert.deepEqual([report.status, report.issueUrl, report.adminNote], ["triaged", issue, "seen"]);

      report = await updateFeedbackReport(adminId, reportId, { status: "resolved" });
      assert.deepEqual([report.status, report.issueUrl, report.adminNote], ["resolved", issue, "seen"]);

      report = await updateFeedbackReport(adminId, reportId, { issueUrl: "", adminNote: "" });
      assert.deepEqual([report.status, report.issueUrl, report.adminNote], ["resolved", null, null]);
    });

    it("refuses a status, an issue URL and a report that are not real", async () => {
      await assert.rejects(updateFeedbackReport(adminId, reportId, { status: "urgent" }), refused("refused"));
      await assert.rejects(updateFeedbackReport(adminId, reportId, { issueUrl: "https://example.com/1" }), refused("refused"));
      await assert.rejects(updateFeedbackReport(adminId, "no-such-report", { status: "new" }), refused("not_found"));
      await assert.rejects(getFeedbackReport(adminId, "no-such-report"), refused("not_found"));
    });
  });

  describe("pictures sent with a report (#2727)", () => {
    let adminToken: string;
    let collectorToken: string;

    before(async () => {
      const adminCollection = await createCollection(adminId, `Admin pictures ${RUN}`, "EUR");
      adminToken = (await createAssistantToken(adminId, adminCollection.id, { label: "admin pictures", scope: "read", kind: "agent" })).token;
      collectorToken = (await createAssistantToken(collectorId, collectionId, { label: "collector pictures", scope: "read_write", kind: "agent" })).token;
    });

    it("stores what an anonymous visitor attaches, and the admin tools list and hand over each picture", async () => {
      const response = await postFeedback(
        await multipartRequest({ kind: "problem", message: `${RUN} with pictures`, route: `/fb/${POST_TOKEN}` }, [
          { name: "screen.png", bytes: await picture(320, 200) },
          // What Chrome calls a pasted screenshot.
          { name: "image.png", bytes: await picture(2400, 1200, 20) },
        ])
      );
      assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
      const [report] = (await ownReports()).filter((row) => row.message.endsWith("with pictures"));
      assert.ok(report);
      const view = await getFeedbackReport(adminId, report.id);
      assert.equal(view.attachments.length, 2);
      assert.equal(view.attachments[0].fileName, "screen.png");
      assert.equal(view.attachments[0].contentType, "image/png");
      assert.equal(view.attachments[1].fileName, "image.png");

      const rows = await prisma.feedbackAttachment.findMany({ where: { feedbackReportId: report.id } });
      for (const row of rows) {
        assert.match(row.storageKey, /^feedback\/[0-9a-f-]+\/original\.png$/);
        assert.ok(row.thumbKey, "a picture has a thumbnail");
        await getStorage(row.storageBackend).get(row.storageKey, row.contentType, "delivery");
      }

      const detail = await callTool(adminToken, "get_feedback", { feedback_id: report.id });
      const listed = detail.body.attachments as { id: string; name: string; type: string; widthPx: number }[];
      assert.deepEqual(listed.map((a) => [a.name, a.type, a.widthPx]), [
        ["screen.png", "image/png", 320],
        ["image.png", "image/png", 2400],
      ]);

      // A small one is handed over as it came; a large one reduced to fit 1568 pixels.
      const small = await mcp(adminToken, "tools/call", { name: "get_feedback_attachment", arguments: { attachment_id: listed[0].id } });
      const smallContent = (small.result as unknown as ToolResult).content;
      assert.equal(smallContent[1].type, "image");
      assert.equal(smallContent[1].mimeType, "image/png");
      assert.equal(JSON.parse(smallContent[0].text).reduced, false);
      assert.equal(JSON.parse(smallContent[0].text).feedbackId, report.id);
      const large = await mcp(adminToken, "tools/call", { name: "get_feedback_attachment", arguments: { attachment_id: listed[1].id } });
      const largeContent = (large.result as unknown as ToolResult).content;
      assert.equal(largeContent[1].mimeType, "image/webp");
      const meta = await sharp(Buffer.from(largeContent[1].data!, "base64")).metadata();
      assert.equal(meta.width, 1568);
      assert.equal(JSON.parse(largeContent[0].text).reduced, true);

      const missing = await callTool(adminToken, "get_feedback_attachment", { attachment_id: "nope" });
      assert.equal(missing.isError, true);
      assert.equal(missing.body.code, "not_found");
      const asCollector = await mcp(collectorToken, "tools/call", { name: "get_feedback_attachment", arguments: { attachment_id: listed[0].id } });
      assert.match(asCollector.error?.message ?? "", /no tool named/);
    });

    it("deletes the pictures of a report closed over 90 days ago and keeps the report, an open one's and a younger one's (#3365)", async () => {
      const withPicture = async (label: string) =>
        (
          await createFeedbackReport(
            { userId: collectorId },
            submission({ kind: "problem", message: `${RUN} ${label}`, route: "/c/x" }),
            [{ name: `${label}.png`, bytes: await picture(60, 40) }]
          )
        ).id;
      const oldClosed = await withPicture("old resolved");
      const oldDismissed = await withPicture("old dismissed");
      const oldOpen = await withPicture("old triaged");
      const youngClosed = await withPicture("young resolved");
      await updateFeedbackReport(adminId, oldClosed, { status: "resolved", adminNote: "fixed" });
      await updateFeedbackReport(adminId, oldDismissed, { status: "dismissed" });
      await updateFeedbackReport(adminId, oldOpen, { status: "triaged" });
      await updateFeedbackReport(adminId, youngClosed, { status: "resolved" });

      const now = new Date();
      const dayMs = 24 * 60 * 60 * 1000;
      const past = new Date(now.getTime() - (CLOSED_FEEDBACK_PICTURE_DAYS + 1) * dayMs);
      const recent = new Date(now.getTime() - (CLOSED_FEEDBACK_PICTURE_DAYS - 1) * dayMs);
      for (const id of [oldClosed, oldDismissed, oldOpen]) {
        const closedAt = id === oldOpen ? null : past;
        await prisma.$executeRaw`UPDATE "feedback_report" SET "updatedAt" = ${past}, "closedAt" = ${closedAt} WHERE "id" = ${id}`;
      }
      await prisma.$executeRaw`UPDATE "feedback_report" SET "updatedAt" = ${recent}, "closedAt" = ${recent} WHERE "id" = ${youngClosed}`;

      const doomed = await prisma.feedbackAttachment.findMany({
        where: { feedbackReportId: { in: [oldClosed, oldDismissed] } },
      });
      assert.equal(doomed.length, 2);

      const purged = await purgeClosedFeedbackPictures(now);
      assert.ok(purged.pictures >= 2 && purged.reports >= 2, JSON.stringify(purged));

      for (const id of [oldClosed, oldDismissed]) {
        const view = await getFeedbackReport(adminId, id);
        assert.equal(view.attachments.length, 0, "a closed report past the period has no pictures");
        assert.match(view.message, new RegExp(RUN), "the report itself stays");
      }
      assert.equal((await getFeedbackReport(adminId, oldClosed)).adminNote, "fixed");
      for (const row of doomed) {
        await assert.rejects(
          getStorage(row.storageBackend).get(row.storageKey, row.contentType, "delivery"),
          "the picture's bytes are gone"
        );
        if (row.thumbKey) {
          await assert.rejects(getStorage(row.storageBackend).get(row.thumbKey, "image/webp", "delivery"));
        }
      }
      for (const id of [oldOpen, youngClosed]) {
        const [kept] = (await getFeedbackReport(adminId, id)).attachments;
        assert.ok(kept, "an open report, or one closed within the period, keeps its picture");
        const row = await prisma.feedbackAttachment.findUniqueOrThrow({ where: { id: kept.id } });
        await getStorage(row.storageBackend).get(row.storageKey, row.contentType, "delivery");
      }

      await purgeClosedFeedbackPictures(now);
      assert.equal(
        await prisma.feedbackAttachment.count({ where: { feedbackReportId: { in: [oldClosed, oldDismissed] } } }),
        0,
        "a second pass finds nothing more of these"
      );
    });

    it("counts the 90 days from the closing, not from the last change (#3703)", async () => {
      const now = new Date();
      const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
      const past = daysAgo(CLOSED_FEEDBACK_PICTURE_DAYS + 1);
      const recent = daysAgo(CLOSED_FEEDBACK_PICTURE_DAYS - 1);
      const report = async (label: string) =>
        (
          await createFeedbackReport(
            { userId: collectorId },
            submission({ kind: "problem", message: `${RUN} ${label}`, route: "/c/x" }),
            [{ name: "a.png", bytes: await picture(60, 40) }]
          )
        ).id;
      const age = (id: string, closedAt: Date | null, updatedAt: Date) =>
        prisma.$executeRaw`UPDATE "feedback_report" SET "closedAt" = ${closedAt}, "updatedAt" = ${updatedAt} WHERE "id" = ${id}`;
      const row = (id: string) => prisma.feedbackReport.findUniqueOrThrow({ where: { id } });

      // Changed long after the closing: by an administrator's note, and by the sender's comment while the fix waits.
      const noted = await report("noted later");
      await updateFeedbackReport(adminId, noted, { status: "dismissed" });
      await age(noted, past, past);
      await updateFeedbackReport(adminId, noted, { adminNote: "looked at again" });
      const commented = await report("commented later");
      await updateFeedbackReport(adminId, commented, { status: "resolved" });
      await age(commented, past, past);
      await prisma.feedbackReport.update({ where: { id: commented }, data: { fixCommitSha: "abcdef0", fixCommittedAt: past, doneAt: null } });
      assert.equal((await commentOnOwnReport(collectorId, commented, "One more thing.")).outcome, "written");
      for (const id of [noted, commented]) {
        const { closedAt, updatedAt } = await row(id);
        assert.deepEqual(closedAt, past, "a change after the closing leaves its date");
        assert.ok(updatedAt > recent, "and is a change");
      }

      // Closed long ago, opened again, and closed again: by an administrator, and by an answered question.
      const closedAgain = await report("closed again");
      await updateFeedbackReport(adminId, closedAgain, { status: "resolved" });
      await age(closedAgain, past, past);
      await updateFeedbackReport(adminId, closedAgain, { status: "triaged" });
      await updateFeedbackReport(adminId, closedAgain, { status: "resolved" });
      const answered = await report("asked after the closing");
      await updateFeedbackReport(adminId, answered, { status: "dismissed" });
      await age(answered, past, past);
      await updateFeedbackReport(adminId, answered, { comment: "Which browser?" });
      const asked = await report("asked and not answered");
      await updateFeedbackReport(adminId, asked, { status: "dismissed" });
      await age(asked, past, past);
      await updateFeedbackReport(adminId, asked, { comment: "Which browser?" });
      assert.equal((await commentOnOwnReport(collectorId, answered, "Firefox.")).outcome, "written");
      for (const id of [closedAgain, answered]) assert.ok((await row(id)).closedAt! >= now, "it has a new closing date");
      assert.equal((await row(asked)).closedAt, null, "a report that waits for an answer is open");
      await age(asked, null, past);

      // Closed before the date was written down: the last change counts.
      const undatedOld = await report("no date, old");
      const undatedYoung = await report("no date, changed later");
      for (const id of [undatedOld, undatedYoung]) await updateFeedbackReport(adminId, id, { status: "resolved" });
      await age(undatedOld, null, past);
      await age(undatedYoung, null, recent);

      // Closed within the period, by a day and by a second; the date of the last change is not asked.
      const young = await report("closed 89 days ago");
      const nearly = await report("closed a second short of 90 days ago");
      for (const id of [young, nearly]) await updateFeedbackReport(adminId, id, { status: "resolved" });
      await age(young, recent, past);
      await age(nearly, new Date(daysAgo(CLOSED_FEEDBACK_PICTURE_DAYS).getTime() + 1000), past);

      // Open however old, also with a closing date that a version before #3639 left on it.
      const open = await report("open");
      await age(open, null, past);
      const openWithDate = await report("open with a date left on it");
      await age(openWithDate, past, past);

      await purgeClosedFeedbackPictures(now);
      const pictures = (id: string) => prisma.feedbackAttachment.count({ where: { feedbackReportId: id } });
      for (const [name, id] of Object.entries({ noted, commented, undatedOld })) assert.equal(await pictures(id), 0, `${name} loses its picture`);
      for (const [name, id] of Object.entries({ closedAgain, answered, asked, undatedYoung, young, nearly, open, openWithDate })) {
        assert.equal(await pictures(id), 1, `${name} keeps its picture`);
      }
    });

    it("stores a picture without its hidden data (#3800)", async () => {
      const source = await sharp(await picture(100, 80)).withExif({ IFD0: { Make: "SecretPhone" } }).webp().toBuffer();
      assert.ok(source.includes("SecretPhone"));
      const { id } = await createFeedbackReport(
        { userId: null },
        submission({ kind: "problem", message: `${RUN} hidden data`, route: "/s/x" }),
        [{ name: "a.webp", bytes: source }]
      );
      const row = await prisma.feedbackAttachment.findFirstOrThrow({ where: { feedbackReportId: id } });
      const stored = await getStorage(row.storageBackend).get(row.storageKey, row.contentType, "delivery");
      const chunks: Buffer[] = [];
      for await (const chunk of stored.stream) chunks.push(Buffer.from(chunk));
      assert.equal(Buffer.concat(chunks).includes("SecretPhone"), false);
      assert.equal((await sharp(Buffer.concat(chunks)).metadata()).exif, undefined);
    });

    it("serves a picture to an administrator only", async () => {
      const { id } = await createFeedbackReport(
        { userId: collectorId },
        submission({ kind: "problem", message: `${RUN} served`, route: "/c/x" }),
        [{ name: "a.png", bytes: await picture(100, 80) }]
      );
      const [attachment] = (await getFeedbackReport(adminId, id)).attachments;
      assert.ok(await getFeedbackAttachmentForServing(adminId, attachment.id));
      await assert.rejects(getFeedbackAttachmentForServing(collectorId, attachment.id), refused("forbidden"));
      const signedOut = await serveFeedbackAttachment(
        new NextRequest(`http://localhost/api/admin/feedback-attachments/${attachment.id}`),
        { params: Promise.resolve({ attachmentId: attachment.id }) }
      );
      assert.equal(signedOut.status, 404, "for anyone without an administrator's session it does not exist");
    });

    it("refuses more than five, one over 10 MB, and anything that is not a picture — storing nothing", async () => {
      const png = await picture(40, 40);
      const before = (await ownReports()).length;
      const tooMany = await postFeedback(
        await multipartRequest({ kind: "problem", message: `${RUN} six`, route: "/s/x" }, Array.from({ length: 6 }, (_, i) => ({ name: `${i}.png`, bytes: png })), "203.0.113.30")
      );
      assert.equal(tooMany.status, 400);
      const many = await tooMany.json();
      assert.match(many.message, /at most 5/);
      assert.equal(many.problem, "too_many");

      const big = Buffer.concat([png, Buffer.alloc(10 * 1024 * 1024)]);
      const tooLarge = await postFeedback(
        await multipartRequest({ kind: "problem", message: `${RUN} big`, route: "/s/x" }, [{ name: "big.png", bytes: big }], "203.0.113.31")
      );
      assert.equal(tooLarge.status, 413);
      const large = await tooLarge.json();
      assert.match(large.message, /10 MB/);
      assert.equal(large.problem, "too_large");

      const pdf = await postFeedback(
        await multipartRequest({ kind: "problem", message: `${RUN} pdf`, route: `/p/${PROPOSAL_TOKEN}` }, [{ name: "a.png", bytes: Buffer.from("%PDF-1.7\n"), type: "image/png" }], "203.0.113.32")
      );
      assert.equal(pdf.status, 422);
      assert.match((await pdf.json()).message, /Only pictures/);

      assert.equal((await ownReports()).length, before, "a refused report is not stored");
      await assert.rejects(
        createFeedbackReport({ userId: null }, submission({ kind: "problem", message: `${RUN} gif`, route: "/s/x" }), [
          { name: "a.gif", bytes: Buffer.from("GIF89a......") },
        ]),
        FeedbackAttachmentError
      );
    });

    it("takes pictures of 20 MB together, and refuses more with nothing stored (#3642)", async () => {
      const png = await picture(40, 40);
      // Padded after the picture's end, so it reads as a picture of exactly this many bytes.
      const sized = (bytes: number) => Buffer.concat([png, Buffer.alloc(bytes - png.length)]);
      const quarter = { name: "quarter.png", bytes: sized(MAX_FEEDBACK_TOGETHER_BYTES / 4) };
      const report = (label: string) => ({ kind: "problem", message: `${RUN} ${label}`, route: `/p/${PROPOSAL_TOKEN}` });

      const full = await postFeedback(await multipartRequest(report("twenty"), [quarter, quarter, quarter, quarter], "203.0.113.33"));
      assert.equal(full.status, 200, JSON.stringify(await full.clone().json()));
      const [stored] = (await ownReports()).filter((row) => row.message.endsWith("twenty"));
      const { attachments } = await getFeedbackReport(adminId, stored.id);
      // The limit is on what is sent; what stood behind the picture's end is not kept (#3800).
      assert.deepEqual(attachments.map((file) => file.sizeBytes), Array(4).fill(png.length));

      const before = (await ownReports()).length;
      const over = await postFeedback(
        await multipartRequest(report("over"), [quarter, quarter, quarter, quarter, { name: "one.png", bytes: png }], "203.0.113.34")
      );
      assert.equal(over.status, 413);
      const refusal = await over.json();
      assert.equal(refusal.problem, "together_too_large");
      assert.match(refusal.message, /20 MB together/);
      assert.equal((await ownReports()).length, before, "nothing is stored");
    });

    it("refuses a picture that would decode past the pixel ceiling, storing nothing (#3342)", async () => {
      // 8200 × 8200 is about 67.2 megapixels, just over `ATTACHMENT_MAX_INPUT_PIXELS` (2^26); a
      // single colour keeps the file small, so only the decoded size is over.
      const huge = await picture(8200, 8200);
      assert.ok(huge.length < 10 * 1024 * 1024);
      const before = (await ownReports()).length;
      await assert.rejects(
        createFeedbackReport({ userId: null }, submission({ kind: "problem", message: `${RUN} huge`, route: "/s/x" }), [
          { name: "huge.png", bytes: huge },
        ]),
        FeedbackAttachmentError
      );
      assert.equal((await ownReports()).length, before);
      assert.ok(8192 * 8192 <= ATTACHMENT_MAX_INPUT_PIXELS, "a picture at the ceiling still passes");
    });
  });

  describe("the admin MCP tools", () => {
    const TOOLS = ["comment_feedback", "get_feedback", "get_feedback_attachment", "list_feedback", "update_feedback"];
    let adminToken: string;
    let adminReadToken: string;
    let collectorToken: string;
    let reportId: string;

    before(async () => {
      const adminCollection = await createCollection(adminId, `Admin ${RUN}`, "EUR");
      adminToken = (await createAssistantToken(adminId, adminCollection.id, { label: "admin", scope: "read_write", kind: "agent" })).token;
      adminReadToken = (await createAssistantToken(adminId, adminCollection.id, { label: "admin read", scope: "read", kind: "agent" })).token;
      collectorToken = (await createAssistantToken(collectorId, collectionId, { label: "collector", scope: "read_write", kind: "agent" })).token;
      reportId = (
        await createFeedbackReport(
          { userId: null },
          submission({ kind: "idea", message: `${RUN} through mcp`, route: "/spec/SECRET", contact: "visitor@example.com" })
        )
      ).id;
    });

    it("are offered to an administrator's credential and to nobody else's", async () => {
      const forAdmin = await toolNames(adminToken);
      const forCollector = await toolNames(collectorToken);
      assert.deepEqual(forAdmin.filter((name) => TOOLS.includes(name)).sort(), TOOLS);
      assert.deepEqual(forCollector.filter((name) => TOOLS.includes(name)), []);
      // Everything else is the same list, but for the other admin tools (job timing, #3316).
      const otherAdminTools = ["get_job_timing", "list_job_runs"];
      assert.deepEqual(forAdmin.filter((name) => !TOOLS.includes(name) && !otherAdminTools.includes(name)), forCollector);
    });

    it("do not exist for anyone else, even called by name", async () => {
      for (const name of TOOLS) {
        const answer = await mcp(collectorToken, "tools/call", { name, arguments: { feedback_id: reportId } });
        assert.ok(answer.error, name);
        assert.match(answer.error.message, /no tool named/);
      }
      assert.equal((await prisma.feedbackReport.findUniqueOrThrow({ where: { id: reportId } })).status, "new");
    });

    it("list, read and triage a report", async () => {
      const listed = await callTool(adminToken, "list_feedback", { status: "new", limit: 100 });
      assert.equal(listed.isError, false);
      const items = listed.body.items as { id: string; excerpt: string; status: string }[];
      assert.ok(typeof listed.body.total === "number" && listed.body.total >= items.length);
      const row = items.find((item) => item.id === reportId);
      assert.ok(row, "the new report is listed");
      assert.equal(row.status, "new");

      const read = await callTool(adminToken, "get_feedback", { feedback_id: reportId });
      assert.equal(read.isError, false);
      assert.equal(read.body.message, `${RUN} through mcp`);
      assert.equal(read.body.route, "/spec/[token]");
      assert.equal(read.body.sharedPage, "specification");
      // The visitor's address stays in the panel; the agent learns only that one was left.
      assert.equal(read.body.contactGiven, true);
      assert.ok(!JSON.stringify(read.body).includes("visitor@example.com"));

      const issue = "https://github.com/michalwy/stamporama/issues/2720";
      const updated = await callTool(adminToken, "update_feedback", {
        feedback_id: reportId,
        status: "triaged",
        issue_url: issue,
      });
      assert.equal(updated.isError, false);
      assert.deepEqual([updated.body.status, updated.body.issueUrl], ["triaged", issue]);

      const after = await callTool(adminToken, "list_feedback", { status: "new", limit: 100 });
      assert.ok(!(after.body.items as { id: string }[]).some((item) => item.id === reportId));
    });

    it("find a report by its number, in either case and whatever its status", async () => {
      const number = feedbackNumber(reportId);
      const found = async (args: object) =>
        ((await callTool(adminToken, "list_feedback", { limit: 100, ...args })).body.items as { id: string; number: string }[]);
      for (const typed of [number, number.toLowerCase()]) {
        const items = await found({ number: typed });
        assert.ok(items.some(({ id }) => id === reportId));
        assert.ok(items.every((item) => item.number === number));
      }
      assert.ok(!(await found({ number, status: "dismissed" })).some(({ id }) => id === reportId));
      const { body } = await callTool(adminToken, "get_feedback", { feedback_id: reportId });
      assert.equal(body.number, number);
      const wrong = await callTool(adminToken, "list_feedback", { number: "4W8-PM" });
      assert.deepEqual([wrong.isError, wrong.body.code], [true, "invalid_request"]);
    });

    it("answer a mistake with a sentence, not a crash", async () => {
      const badStatus = await callTool(adminToken, "list_feedback", { status: "urgent" });
      assert.equal(badStatus.isError, true);
      const badUrl = await callTool(adminToken, "update_feedback", { feedback_id: reportId, issue_url: "https://example.com/x" });
      assert.equal(badUrl.isError, true);
      assert.equal(badUrl.body.code, "invalid_request");
      const nothing = await callTool(adminToken, "update_feedback", { feedback_id: reportId });
      assert.equal(nothing.isError, true);
      const missing = await callTool(adminToken, "get_feedback", { feedback_id: "no-such-report" });
      assert.equal(missing.isError, true);
      assert.equal(missing.body.code, "not_found");
    });

    it("refuse a read credential on the one that writes", async () => {
      const read = await callTool(adminReadToken, "get_feedback", { feedback_id: reportId });
      assert.equal(read.isError, false);
      const write = await callTool(adminReadToken, "update_feedback", { feedback_id: reportId, status: "dismissed" });
      assert.equal(write.isError, true);
      assert.equal(write.body.code, "forbidden");
      assert.equal((await prisma.feedbackReport.findUniqueOrThrow({ where: { id: reportId } })).status, "triaged");
    });
  });

  // #2721: storing a report fires the coordinator's routine. The trigger is `globalThis.fetch`
  // here, replaced for the length of one test — nothing reaches the network.
  describe("telling the coordinator", () => {
    const realFetch = globalThis.fetch;
    let fired: { url: string; init: RequestInit }[] = [];

    function stubTrigger(answer: () => Response) {
      fired = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fired.push({ url: String(input), init: init ?? {} });
        return answer();
      }) as typeof fetch;
    }

    beforeEach(() => {
      resetFeedbackNotify();
      process.env.FEEDBACK_NOTIFY_URL = "https://trigger.example.test/fire";
      process.env.FEEDBACK_NOTIFY_TOKEN = "test-token";
    });

    after(() => {
      globalThis.fetch = realFetch;
      delete process.env.FEEDBACK_NOTIFY_URL;
      delete process.env.FEEDBACK_NOTIFY_TOKEN;
      resetFeedbackNotify();
    });

    const send = (label: string, extra: Record<string, unknown> = {}) =>
      postFeedback(
        feedbackRequest({ kind: "problem", message: `${RUN} notify ${label}`, route: `/p/${PROPOSAL_TOKEN}`, ...extra }, "203.0.113.90")
      );

    it("fires the trigger once for a stored report, with an empty body, and once for a burst", async () => {
      stubTrigger(() => new Response("{}", { status: 200 }));
      assert.equal((await send("first")).status, 200);
      assert.equal((await send("second")).status, 200);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(fired.length, 1);
      assert.equal(fired[0].url, "https://trigger.example.test/fire");
      assert.equal(fired[0].init.body, "{}");
      assert.equal((await ownReports()).filter((row) => row.message.includes("notify")).length >= 2, true);
    });

    it("stores the report and answers 200 when the trigger fails", async () => {
      stubTrigger(() => {
        throw new Error("the trigger is down");
      });
      const response = await send("trigger down");
      assert.equal(response.status, 200);
      const { ok } = (await response.json()) as { ok: boolean };
      assert.equal(ok, true);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(fired.length, 1);
      assert.equal((await ownReports()).filter((row) => row.message.includes("trigger down")).length, 1);
    });

    it("fires nothing for a refused report, a filled hidden field, or an unconfigured instance", async () => {
      stubTrigger(() => new Response("{}", { status: 200 }));
      assert.equal((await send("refused", { kind: "praise" })).status, 400);
      assert.equal((await send("honeypot", { website: "https://spam.example" })).status, 200);
      delete process.env.FEEDBACK_NOTIFY_TOKEN;
      assert.equal((await send("unconfigured")).status, 200);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(fired.length, 0);
    });
  });

  // #3638: a collector's assistant sends a report and reads the collector's own.
  describe("a collector's own reports through MCP", () => {
    const TOOLS = ["comment_on_my_feedback", "get_my_feedback", "list_my_feedback", "reopen_my_feedback", "send_feedback"];
    const realFetch = globalThis.fetch;
    let senderId: string;
    let readToken: string;
    let writeToken: string;
    /** A connected app that reaches both of the sender's collections. */
    let everywhereToken: string;
    let adminToken: string;

    const file = (bytes: Buffer, name = "screen.png") => `name=${name}\ndata=${bytes.toString("base64")}`;
    const stored = () => prisma.feedbackReport.findMany({ where: { userId: senderId }, include: { attachments: true } });

    before(async () => {
      senderId = (await createUser("sender")).id;
      const first = await createCollection(senderId, `Sender ${RUN}`, "EUR");
      await createCollection(senderId, `Sender second ${RUN}`, "EUR");
      const token = async (owner: string, collection: string, scope: "read" | "read_write") =>
        (await createAssistantToken(owner, collection, { label: scope, scope, kind: "agent" })).token;
      readToken = await token(senderId, first.id, "read");
      writeToken = await token(senderId, first.id, "read_write");
      adminToken = await token(adminId, (await createCollection(adminId, `Admin own ${RUN}`, "EUR")).id, "read_write");

      everywhereToken = `stmpoa_feedback-${RUN}`;
      const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
      const client = await prisma.oAuthClient.create({ data: { id: `client-${RUN}`, name: RUN, redirectUris: ["https://app.example/back"] } });
      await prisma.oAuthGrant.create({
        data: {
          clientId: client.id,
          userId: senderId,
          allCollections: true,
          scope: "read_write",
          accessTokenHash: hash(everywhereToken),
          accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          refreshTokenHash: hash(`stmpor_feedback-${RUN}`),
        },
      });
    });

    beforeEach(() => prisma.feedbackReport.deleteMany({ where: { userId: senderId } }));

    after(async () => {
      globalThis.fetch = realFetch;
      await prisma.oAuthClient.deleteMany({ where: { name: RUN } });
    });

    it("are offered to every account, with no collection to name", async () => {
      const answer = await mcp(everywhereToken, "tools/list");
      const tools = (answer.result?.tools ?? []) as { name: string; inputSchema: { properties: object }; annotations: { readOnlyHint: boolean } }[];
      const own = tools.filter(({ name }) => TOOLS.includes(name));
      assert.deepEqual(own.map(({ name }) => name).sort(), TOOLS);
      for (const tool of own) {
        assert.ok(!("collection" in tool.inputSchema.properties), tool.name);
        assert.equal(tool.annotations.readOnlyHint, ["get_my_feedback", "list_my_feedback"].includes(tool.name));
      }
      assert.deepEqual((await toolNames(adminToken)).filter((name) => TOOLS.includes(name)).sort(), TOOLS);
    });

    it("sends one in the account's name, marked, about no collection, and tells the coordinator", async () => {
      resetFeedbackNotify();
      process.env.FEEDBACK_NOTIFY_URL = "https://trigger.example.test/fire";
      process.env.FEEDBACK_NOTIFY_TOKEN = "test-token";
      const fired: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        fired.push(String(input));
        return new Response("{}");
      }) as typeof fetch;
      try {
        const sent = await callTool(everywhereToken, "send_feedback", {
          kind: "problem",
          message: `${RUN} set_offer_price fails`,
          attachments: [file(await picture(60, 40)), `data=${(await picture(30, 20)).toString("base64")}`],
        });
        assert.equal(sent.isError, false, JSON.stringify(sent.body));
        const [report, ...more] = await stored();
        assert.equal(more.length, 0);
        assert.deepEqual(sent.body, { id: report.id, number: feedbackNumber(report.id), status: "new" });
        assert.deepEqual(
          [report.source, report.kind, report.message, report.route, report.collectionId, report.sharedPage, report.userAgent],
          ["mcp", "problem", `${RUN} set_offer_price fails`, "/api/mcp", null, null, null]
        );
        assert.equal(report.attachments.length, 2);
        assert.deepEqual(fired, ["https://trigger.example.test/fire"]);

        // The mark, where an administrator reads it.
        const read = await callTool(adminToken, "get_feedback", { feedback_id: report.id });
        assert.equal(read.body.source, "mcp");
        assert.equal((await getFeedbackReport(adminId, report.id)).source, "mcp");
      } finally {
        globalThis.fetch = realFetch;
        delete process.env.FEEDBACK_NOTIFY_URL;
        delete process.env.FEEDBACK_NOTIFY_TOKEN;
        resetFeedbackNotify();
      }
    });

    it("takes neither a collection nor a source from the call", async () => {
      for (const extra of [{ collection: `Sender ${RUN}` }, { source: "app" }]) {
        const sent = await callTool(everywhereToken, "send_feedback", { kind: "idea", message: `${RUN} extra`, ...extra });
        assert.equal(sent.isError, true, JSON.stringify(extra));
        assert.equal(sent.body.code, "invalid_request");
      }
      assert.equal((await stored()).length, 0);
    });

    it("refuses pictures the dialog would refuse, and too much together, storing nothing", async () => {
      const png = await picture(40, 40);
      const padded = (bytes: number) => file(Buffer.concat([png, Buffer.alloc(bytes - png.length)]));
      const cases: [string, string[], RegExp][] = [
        ["too many", Array.from({ length: 6 }, () => file(png)), /at most 5 pictures/],
        ["too large together", [padded(3_000_001), padded(3_000_000)], /6,000,000 bytes together.*from the app/],
        ["too large alone", [padded(6_000_001)], /6,000,000 bytes together.*from the app/],
        ["not a picture", [file(Buffer.from("%PDF-1.7\n"))], /Only pictures/],
        ["not base64", ["name=a.png\ndata=%%%"], /not base64/],
        ["not readable", [file(Buffer.concat([png.subarray(0, 20), Buffer.alloc(50)]))], /not sent/],
      ];
      for (const [label, attachments, sentence] of cases) {
        const sent = await callTool(writeToken, "send_feedback", { kind: "problem", message: `${RUN} ${label}`, attachments });
        assert.equal(sent.isError, true, label);
        assert.equal(sent.body.code, "invalid_request", label);
        assert.match(String(sent.body.message), sentence, label);
      }
      assert.equal((await stored()).length, 0);
      const long = await callTool(writeToken, "send_feedback", { kind: "problem", message: "x".repeat(4001) });
      assert.match(String(long.body.message), /under 4000 characters/);
      const kind = await callTool(writeToken, "send_feedback", { kind: "bug", message: RUN });
      assert.deepEqual(kind.body.accepted, ["problem", "idea", "question"]);
    });

    it("takes pictures close to 6,000,000 bytes together, a call of about 8 MB", async () => {
      // Noise does not compress, so a picture weighs about what its pixels do.
      const noise = () => sharp(randomBytes(1000 * 990 * 3), { raw: { width: 1000, height: 990, channels: 3 } }).png().toBuffer();
      const pictures = [await noise(), await noise()];
      const bytes = pictures[0].length + pictures[1].length;
      assert.ok(bytes > 5_900_000 && bytes <= 6_000_000, String(bytes));
      const sent = await callTool(writeToken, "send_feedback", {
        kind: "problem",
        message: `${RUN} heavy`,
        attachments: pictures.map((picture) => file(picture)),
      });
      assert.equal(sent.isError, false, JSON.stringify(sent.body));
      const [report] = await stored();
      assert.equal(report.attachments.reduce((sum, { sizeBytes }) => sum + sizeBytes, 0), bytes);
    });

    it("counts with the dialog against one hourly limit", async (t) => {
      t.mock.method(auth.api, "getSession", async () => ({ user: { id: senderId } }) as never);
      const dialog = () =>
        postFeedback(feedbackRequest({ kind: "idea", message: `${RUN} dialog`, route: "/c/x" }, "203.0.113.97", { shared: false }));
      for (let n = 0; n < SIGNED_IN_LIMIT - 1; n += 1) {
        assert.equal((await countSignedInFeedback(senderId)).ok, true);
      }
      const last = await callTool(writeToken, "send_feedback", { kind: "idea", message: `${RUN} the last one` });
      assert.equal(last.isError, false, JSON.stringify(last.body));
      assert.equal((await dialog()).status, 429);
      const over = await callTool(writeToken, "send_feedback", { kind: "idea", message: `${RUN} over` });
      assert.equal(over.body.code, "rate_limited");
      assert.match(String(over.body.message), /30 reports within an hour/);
      assert.equal((await stored()).length, 1);
    });

    it("lets a read connection use them all, and refuses it on every other tool that writes", async () => {
      const sent = await callTool(readToken, "send_feedback", { kind: "idea", message: `${RUN} read only` });
      assert.equal(sent.isError, false, JSON.stringify(sent.body));
      assert.equal((await callTool(readToken, "list_my_feedback")).body.total, 1);
      assert.equal((await callTool(readToken, "get_my_feedback", { feedback_id: sent.body.id })).body.id, sent.body.id);

      const writing = [...OPERATIONS, ...VIEW_ONLY_OPERATIONS, ...REPORTER_OPERATIONS, ...ADMIN_OPERATIONS].filter(({ writes }) => writes);
      assert.deepEqual(writing.filter(({ readScopeSuffices }) => readScopeSuffices).map(({ name }) => name), [
        "send_feedback",
        "comment_on_my_feedback",
        "reopen_my_feedback",
      ]);
      for (const operation of writing.filter(({ readScopeSuffices }) => !readScopeSuffices)) {
        assert.throws(() => assertOperationScope("read", operation), { code: "forbidden" }, operation.name);
      }
      assert.equal((await callTool(readToken, "create_contact", { name: RUN })).body.code, "forbidden");
    });

    it("lists the sender's own reports, however they were sent, the last changed first", async () => {
      // From the collection that the one-collection connection does not reach: the report is there all the same.
      const slug = (await prisma.collection.findFirstOrThrow({ where: { ownerId: senderId, name: `Sender second ${RUN}` } })).slug;
      const fromApp = await createFeedbackReport(
        { userId: senderId },
        submission({ kind: "problem", message: `${RUN} from the app`, route: `/c/${slug}`, collectionSlug: slug }),
        [{ name: "screen.png", bytes: await picture(60, 40) }]
      );
      const sent = await callTool(writeToken, "send_feedback", { kind: "question", message: `${RUN} from mcp` });
      await createFeedbackReport({ userId: collectorId }, submission({ kind: "idea", message: `${RUN} somebody's`, route: "/c/x" }));
      await updateFeedbackReport(adminId, fromApp.id, {
        status: "triaged",
        issueUrl: "https://github.com/michalwy/stamporama/issues/2720",
        adminNote: "between us",
      });

      const listed = await callTool(everywhereToken, "list_my_feedback");
      const items = listed.body.items as Record<string, unknown>[];
      assert.equal(listed.body.total, 2);
      assert.deepEqual(items.map(({ id, status }) => [id, status]), [[fromApp.id, "accepted"], [sent.body.id, "new"]]);
      assert.deepEqual(Object.keys(items[0]).sort(), ["createdAt", "excerpt", "id", "kind", "lastCommentBy", "number", "status", "updatedAt"]);
      assert.equal(items[0].excerpt, `${RUN} from the app`);
      assert.deepEqual((await callTool(readToken, "list_my_feedback")).body, listed.body, "whatever the connection reaches");
      const page = await callTool(everywhereToken, "list_my_feedback", { limit: 1 });
      assert.deepEqual([page.body.total, page.body.nextCursor], [2, "1"]);

      const read = await callTool(everywhereToken, "get_my_feedback", { feedback_id: fromApp.id });
      const row = await prisma.feedbackAttachment.findFirstOrThrow({ where: { feedbackReportId: fromApp.id } });
      const { createdAt, updatedAt, ...rest } = read.body;
      assert.ok(createdAt && updatedAt);
      // Everything there is: no issue, no note, no collection, no address.
      assert.deepEqual(rest, {
        id: fromApp.id,
        number: feedbackNumber(fromApp.id),
        kind: "problem",
        message: `${RUN} from the app`,
        status: "accepted",
        lastCommentBy: null,
        attachments: [{ name: "screen.png", type: "image/png", bytes: row.sizeBytes }],
        comments: [],
        canComment: true,
        canReopen: false,
        reopenUntil: null,
      });
    });

    it("answers another's report as one that does not exist, to an administrator too", async () => {
      const theirs = await createFeedbackReport({ userId: collectorId }, submission({ kind: "idea", message: `${RUN} theirs`, route: "/c/x" }));
      const nobodys = await createFeedbackReport({ userId: null }, submission({ kind: "idea", message: `${RUN} nobody's`, route: "/p/x" }));
      for (const token of [writeToken, adminToken]) {
        const unknown = await callTool(token, "get_my_feedback", { feedback_id: "no-such-report" });
        assert.equal(unknown.body.code, "not_found");
        for (const { id } of [theirs, nobodys]) {
          assert.deepEqual(await callTool(token, "get_my_feedback", { feedback_id: id }), unknown);
        }
      }
      assert.equal((await callTool(writeToken, "list_my_feedback")).body.total, 0);
      assert.equal((await callTool(adminToken, "list_my_feedback")).body.total, 0);
    });
  });

  // #3639: whoever runs the installation asks, and the sender answers through their assistant.
  describe("the conversation about a report", () => {
    const SHA = "e4a8707476772540c46469ee9135a7e3ddfed20f";
    const FIXED = "2026-12-20T10:00:00+01:00";
    const DAY_MS = 24 * 60 * 60 * 1000;
    let senderId: string;
    let senderToken: string;
    let otherToken: string;
    let adminToken: string;
    let id: string;

    const read = async () => (await callTool(senderToken, "get_my_feedback", { feedback_id: id })).body;
    const change = async (args: Record<string, unknown>) => {
      const changed = await callTool(adminToken, "update_feedback", { feedback_id: id, ...args });
      assert.equal(changed.isError, false, JSON.stringify(changed.body));
      return changed.body;
    };
    const ask = (args: Record<string, unknown>) => callTool(adminToken, "comment_feedback", { feedback_id: id, ...args });
    const comment = (message: string, token = senderToken) => callTool(token, "comment_on_my_feedback", { feedback_id: id, message });
    const reopen = (reason: string, token = senderToken) => callTool(token, "reopen_my_feedback", { feedback_id: id, reason });
    /** The build this process says it is: made from a commit of that moment, or not saying. */
    const runBuild = (commit?: string) => {
      if (commit) process.env.STAMPORAMA_COMMIT_DATE = commit;
      else delete process.env.STAMPORAMA_COMMIT_DATE;
    };

    before(async () => {
      senderId = (await createUser("asked")).id;
      const token = async (owner: string, name: string) =>
        (await createAssistantToken(owner, (await createCollection(owner, `${name} ${RUN}`, "EUR")).id, { label: name, scope: "read_write", kind: "agent" })).token;
      senderToken = await token(senderId, "Asked");
      otherToken = await token((await createUser("bystander")).id, "Bystander");
      adminToken = await token(adminId, "Asking");
    });

    beforeEach(async () => {
      runBuild();
      ({ id } = await createFeedbackReport({ userId: senderId }, submission({ kind: "problem", message: `${RUN} talk`, route: "/c/x" })));
    });

    after(() => runBuild());

    it("carries a question to the sender and the answer back, with the status that it interrupted", async () => {
      await change({ status: "in_progress" });
      assert.equal((await read()).status, "in_progress");
      const asked = await ask({ message: "  Which browser is it?  " });
      assert.equal(asked.isError, false, JSON.stringify(asked.body));
      assert.deepEqual([asked.body.status, asked.body.statusBeforeWaiting], ["waiting", "in_progress"]);
      // Asked once more while it waits: what was interrupted stays what it was.
      assert.equal((await ask({ message: "And which version?" })).body.statusBeforeWaiting, "in_progress");

      const waiting = await read();
      assert.deepEqual([waiting.status, waiting.lastCommentBy, waiting.canComment, waiting.canReopen], ["waiting", "support", true, false]);
      const [first] = waiting.comments as Record<string, unknown>[];
      assert.deepEqual([first.by, first.message], ["support", "Which browser is it?"]);
      assert.ok(!JSON.stringify(waiting).includes("admin"), "never who it was");

      const answered = await comment("Firefox 140, version 1.63");
      assert.equal(answered.isError, false, JSON.stringify(answered.body));
      assert.deepEqual([answered.body.status, answered.body.lastCommentBy], ["in_progress", "you"]);
      assert.deepEqual(answered.body, await read());
      const forAdmin = await callTool(adminToken, "get_feedback", { feedback_id: id });
      assert.deepEqual((forAdmin.body.comments as { author: string }[]).map(({ author }) => author), ["support", "support", "reporter"]);
      assert.deepEqual([forAdmin.body.status, forAdmin.body.statusBeforeWaiting, forAdmin.body.conversation], ["in_progress", undefined, true]);
      const listed = await callTool(adminToken, "list_feedback", { status: "in_progress", limit: 100 });
      assert.equal((listed.body.items as { id: string; lastCommentBy: string }[]).find((row) => row.id === id)?.lastCommentBy, "reporter");

      // A comment that answers nothing changes no status, and is the last thing that happened.
      const newer = await createFeedbackReport({ userId: senderId }, submission({ kind: "idea", message: `${RUN} newer`, route: "/c/x" }));
      assert.equal((await comment("One more thing")).body.status, "in_progress");
      const mine = (await callTool(senderToken, "list_my_feedback")).body.items as { id: string; lastCommentBy: string | null }[];
      assert.deepEqual(mine.slice(0, 2).map((row) => [row.id, row.lastCommentBy]), [[id, "you"], [newer.id, null]]);
    });

    it("keeps the status an administrator names beside a comment", async () => {
      assert.equal((await ask({ message: "On our list; it comes next month.", status: "triaged" })).body.status, "triaged");
      const closed = await ask({ message: "It is meant to be so, because…", status: "dismissed" });
      assert.deepEqual([closed.body.status, typeof closed.body.closedAt], ["dismissed", "string"]);
      const told = await read();
      assert.deepEqual([told.status, told.canComment, told.canReopen, (told.comments as unknown[]).length], ["closed", false, true, 2]);
    });

    it("refuses a comment on a closed report and names reopening, which works for 30 days and with a reason", async () => {
      await change({ status: "resolved" });
      const { status, reopenUntil } = await read();
      assert.equal(status, "done", "without a fix it is done at once");
      const refusedComment = await comment("Still there");
      assert.equal(refusedComment.body.code, "invalid_request");
      assert.match(String(refusedComment.body.message), /reopen_my_feedback/);
      assert.ok(String(refusedComment.body.message).includes(String(reopenUntil)));
      assert.equal((await reopen("   ")).isError, true);

      const again = await reopen("It is still there");
      assert.equal(again.isError, false, JSON.stringify(again.body));
      assert.deepEqual([again.body.status, again.body.canComment, again.body.canReopen], ["new", true, false]);
      const [entry] = again.body.comments as Record<string, unknown>[];
      assert.deepEqual([entry.by, entry.message, entry.reopened], ["you", "It is still there", true]);
      assert.equal((await prisma.feedbackReport.findUniqueOrThrow({ where: { id } })).closedAt, null);
      assert.match(String((await reopen("Once more")).body.message), /open, so there is nothing to reopen/);

      const age = (days: number) => new Date(Date.now() - days * DAY_MS);
      for (const [closing, column] of [["resolved", "doneAt"], ["dismissed", "closedAt"]] as const) {
        await change({ status: closing });
        await prisma.feedbackReport.update({ where: { id }, data: { [column]: age(29) } });
        assert.equal((await read()).canReopen, true, closing);
        await prisma.feedbackReport.update({ where: { id }, data: { [column]: age(31) } });
        assert.deepEqual([(await read()).canReopen, (await read()).reopenUntil], [false, null], closing);
        for (const late of [await reopen("Too late"), await comment("Too late")]) {
          assert.match(String(late.body.message), /within 30 days.*send_feedback/, closing);
        }
        // As the version before closed it: nobody knows when.
        await prisma.feedbackReport.update({ where: { id }, data: { doneAt: null, closedAt: null } });
        assert.equal((await reopen("When?")).isError, true, closing);
        await change({ status: "new" });
      }
      assert.equal(((await read()).comments as unknown[]).length, 1);
    });

    it("answers for another's report as for one that does not exist, and takes nothing about it", async () => {
      await change({ status: "resolved" });
      const nobodys = await createFeedbackReport({ userId: null }, submission({ kind: "idea", message: `${RUN} no talk`, route: "/p/x" }));
      for (const token of [otherToken, adminToken]) {
        for (const [tool, words] of [["comment_on_my_feedback", "message"], ["reopen_my_feedback", "reason"]]) {
          const call = (feedback_id: string) => callTool(token, tool, { feedback_id, [words]: "Mine?" });
          const unknown = await call("no-such-report");
          assert.equal(unknown.body.code, "not_found");
          for (const theirs of [id, nobodys.id]) assert.deepEqual(await call(theirs), unknown, tool);
        }
      }
      assert.equal(await prisma.feedbackComment.count({ where: { feedbackReportId: { in: [id, nobodys.id] } } }), 0);
      assert.equal((await prisma.feedbackReport.findUniqueOrThrow({ where: { id } })).status, "resolved");
    });

    it("has none about a report sent without signing in, or whose account is gone", async () => {
      const visitor = await createFeedbackReport({ userId: null }, submission({ kind: "idea", message: `${RUN} visitor`, route: "/p/x" }));
      await prisma.feedbackReport.update({ where: { id }, data: { userId: null } });
      for (const feedback_id of [visitor.id, id]) {
        for (const status of [undefined, "triaged"]) {
          const refusedComment = await callTool(adminToken, "comment_feedback", { feedback_id, message: "Hello?", ...(status ? { status } : {}) });
          assert.match(String(refusedComment.body.message), /has no conversation/);
        }
        const waiting = await callTool(adminToken, "update_feedback", { feedback_id, status: "waiting" });
        assert.match(String(waiting.body.message), /has no conversation/);
        const now = await callTool(adminToken, "get_feedback", { feedback_id });
        assert.deepEqual([now.body.status, now.body.conversation, now.body.comments], ["new", false, []]);
        const progress = await callTool(adminToken, "update_feedback", { feedback_id, status: "in_progress" });
        assert.equal(progress.body.status, "in_progress");
      }
    });

    it("says that a fix is ready until the version in use has it", async () => {
      runBuild("2026-12-19T10:00:00Z");
      const resolved = await change({ status: "resolved", fix_commit_sha: SHA.toUpperCase(), fix_committed_at: FIXED });
      assert.deepEqual([resolved.fixCommitSha, resolved.fixCommittedAt, resolved.doneAt], [SHA, "2026-12-20T09:00:00.000Z", undefined]);
      const ready = await read();
      assert.deepEqual([ready.status, ready.canComment, ready.canReopen], ["fix_ready", true, false]);
      assert.ok(!JSON.stringify(ready).includes(SHA));
      assert.equal((await comment("Thank you")).body.status, "fix_ready");
      assert.match(String((await reopen("Not yet")).body.message), /nothing to reopen/);
      // A question about it only interrupts.
      await ask({ message: "Does it also happen in Chrome?" });
      assert.equal((await comment("No")).body.status, "fix_ready");

      await markDeliveredFixes();
      assert.equal((await read()).status, "fix_ready", "the same version once more");
      runBuild("2026-12-20T10:00:00+01:00");
      assert.ok((await markDeliveredFixes()) >= 1);
      const done = await read();
      assert.deepEqual([done.status, done.canReopen], ["done", true]);
      // Back on the version before, what it was told stays.
      runBuild("2026-12-19T10:00:00Z");
      await change({ admin_note: "seen" });
      assert.equal((await read()).status, "done");

      assert.equal((await reopen("It came back")).body.status, "new");
      const row = await prisma.feedbackReport.findUniqueOrThrow({ where: { id } });
      assert.deepEqual([row.fixCommitSha, row.fixCommittedAt, row.doneAt, row.closedAt], [null, null, null, null], "a reopening forgets the fix");
    });

    it("is done at once when the build has the fix, or does not know its own commit", async () => {
      for (const build of ["2026-12-21T00:00:00Z", undefined]) {
        runBuild(build);
        await change({ status: "resolved", fix_commit_sha: SHA, fix_committed_at: FIXED });
        assert.equal((await read()).status, "done", String(build));
        await change({ status: "in_progress" });
      }
      // One that waited for its fix is done as well once a build cannot tell.
      runBuild("2026-12-19T10:00:00Z");
      await change({ status: "resolved", fix_commit_sha: SHA, fix_committed_at: FIXED });
      assert.equal((await read()).status, "fix_ready");
      runBuild();
      await markDeliveredFixes();
      assert.equal((await read()).status, "done");
    });

    it("refuses half a fix, and one that is none", async () => {
      for (const fix of [
        { fix_commit_sha: SHA },
        { fix_committed_at: FIXED },
        { fix_commit_sha: "main", fix_committed_at: FIXED },
        { fix_commit_sha: SHA, fix_committed_at: "2026-12-20" },
        { fix_commit_sha: SHA, fix_committed_at: new Date(Date.now() + DAY_MS).toISOString() },
      ]) {
        const refusedFix = await callTool(adminToken, "update_feedback", { feedback_id: id, status: "resolved", ...fix });
        assert.equal(refusedFix.body.code, "invalid_request", JSON.stringify(fix));
      }
      assert.equal((await read()).status, "new");
    });

    it("counts comments with reports against one hourly limit, and what is refused not at all", async () => {
      for (let n = 0; n < SIGNED_IN_LIMIT - 1; n += 1) assert.equal((await countSignedInFeedback(senderId)).ok, true);
      assert.equal((await reopen("It is open")).body.code, "invalid_request");
      assert.equal((await comment("x".repeat(4001))).body.code, "invalid_request");
      assert.equal((await comment("The last one")).isError, false);
      const over = await comment("One too many");
      assert.equal(over.body.code, "rate_limited");
      const sent = await callTool(senderToken, "send_feedback", { kind: "idea", message: `${RUN} too many` });
      assert.equal(sent.body.code, "rate_limited");
      assert.equal(((await read()).comments as unknown[]).length, 1);
    });

    it("keeps both of two comments that arrive together, and gives the status back once", async () => {
      await change({ status: "triaged" });
      await ask({ message: "Which one?" });
      const both = await Promise.all([comment("The first"), comment("The second")]);
      assert.deepEqual(both.map(({ isError }) => isError), [false, false], JSON.stringify(both));
      const after = await read();
      assert.deepEqual([after.status, (after.comments as unknown[]).length], ["accepted", 3]);
    });

    it("tells the coordinator of an answer and of a reopening", async (t) => {
      process.env.FEEDBACK_NOTIFY_URL = "https://trigger.example.test/fire";
      process.env.FEEDBACK_NOTIFY_TOKEN = "test-token";
      const fired = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
      try {
        resetFeedbackNotify();
        await ask({ message: "Which one?" });
        assert.equal(fired.mock.callCount(), 0, "not of the administrator's own words");
        await comment("That one");
        assert.equal(fired.mock.callCount(), 1);
        await change({ status: "dismissed" });
        resetFeedbackNotify();
        await reopen("I do not agree");
        assert.equal(fired.mock.callCount(), 2);
      } finally {
        delete process.env.FEEDBACK_NOTIFY_URL;
        delete process.env.FEEDBACK_NOTIFY_TOKEN;
        resetFeedbackNotify();
      }
    });
  });

  // #3477: the setting off, by its absence and by an empty value.
  // #3640: the same reads and writes as the tools of a collector's assistant, on a screen.
  describe("My feedback", () => {
    const realHeaders = nextHeaders.headers;
    let personId: string;
    let personToken: string;
    let personCollectionId: string;
    let otherId: string;
    /** Who is signed in at the browser; nobody when null. */
    let signedIn: string | null;
    let session: { mock: { restore: () => void } };

    const list = async (query = "") => getMyFeedbackList(new NextRequest(`http://localhost/api/my-feedback${query}`));
    const rows = async () => ((await (await list()).json()) as MyFeedbackAnswer).items;
    const open = async (reportId: string) =>
      getMyFeedbackReport(new NextRequest(`http://localhost/api/my-feedback/${reportId}`), { params: Promise.resolve({ reportId }) });
    const read = async (reportId: string) => (await (await open(reportId)).json()) as MyFeedbackReport;
    const tool = async (reportId: string) => (await callTool(personToken, "get_my_feedback", { feedback_id: reportId })).body;
    const report = async (message: string, userId: string | null = personId) =>
      (await createFeedbackReport({ userId }, submission({ kind: "problem", message: `${RUN} ${message}`, route: "/c/x" }))).id;
    const notified = async () =>
      (await getActionItems(personId, personCollectionId)).groups.find(({ id }) => id === "feedback-question");

    before(async () => {
      personId = (await createUser("person")).id;
      otherId = (await createUser("neighbour")).id;
      personCollectionId = (await createCollection(personId, `Person ${RUN}`, "EUR")).id;
      Object.assign(nextHeaders, { headers: async () => new Headers() });
      session = mock.method(auth.api, "getSession", async () => (signedIn ? { user: { id: signedIn } } : null) as never);
      personToken = (await createAssistantToken(personId, personCollectionId, { label: "person", scope: "read_write", kind: "agent" })).token;
    });

    beforeEach(async () => {
      signedIn = personId;
      await prisma.feedbackReport.deleteMany({ where: { userId: personId } });
    });

    after(() => {
      session.mock.restore();
      Object.assign(nextHeaders, { headers: realHeaders });
    });

    it("lists the person's own reports from the app and from an assistant, the last changed first", async () => {
      const fromApp = await report("from the app");
      const fromMcp = String((await callTool(personToken, "send_feedback", { kind: "idea", message: `${RUN} from mcp` })).body.id);
      await report("somebody else's", otherId);
      await report("nobody's", null);
      await updateFeedbackReport(adminId, fromApp, { comment: "Which browser is it?" });

      const mine = await rows();
      assert.deepEqual(
        mine.map(({ id, status, lastCommentBy, byAssistant }) => [id, status, lastCommentBy, byAssistant]),
        [[fromApp, "waiting", "support", false], [fromMcp, "new", null, true]]
      );
      const told = (await callTool(personToken, "list_my_feedback")).body.items as Record<string, unknown>[];
      assert.deepEqual(mine.map(({ byAssistant, ...row }) => (assert.equal(typeof byAssistant, "boolean"), row)), told);
      const { byAssistant, ...whole } = await read(fromMcp);
      assert.equal(byAssistant, true);
      assert.deepEqual(whole, await tool(fromMcp));
      assert.equal((await list("?cursor=nonsense")).status, 400);
    });

    it("shows another's report to nobody, an administrator included, and lets nobody write about it", async () => {
      const theirs = await report("mine alone");
      for (const somebody of [otherId, adminId]) {
        signedIn = somebody;
        assert.ok(!(await rows()).some(({ id }) => id === theirs));
        const [unknown, asked] = [await open("no-such-report"), await open(theirs)];
        assert.deepEqual([asked.status, await asked.json()], [404, await unknown.json()]);
        for (const write of [commentOnMyFeedbackAction, reopenMyFeedbackAction]) {
          const refusal = await write(theirs, "Mine?");
          assert.equal(refusal.status, "error");
          assert.deepEqual(refusal, await write("no-such-report", "Mine?"));
        }
      }
      assert.equal(await prisma.feedbackComment.count({ where: { feedbackReportId: theirs } }), 0);
      signedIn = null;
      assert.deepEqual([(await list()).status, (await open(theirs)).status], [401, 401]);
    });

    it("comments and reopens as the assistant's tools do", async () => {
      const [here, there] = [await report("twin"), await report("twin")];
      const both = async (change: Parameters<typeof updateFeedbackReport>[2]) => {
        for (const id of [here, there]) await updateFeedbackReport(adminId, id, change);
      };
      // What the screen's writing led to, and what the same through the tools did, but for ids and times.
      const same = async (status: string) => {
        const [a, b] = (await Promise.all([here, there].map(tool))).map((body) => ({
          ...body,
          id: null,
          number: null,
          createdAt: null,
          updatedAt: null,
          comments: (body.comments as Record<string, unknown>[]).map((entry) => ({ ...entry, createdAt: null })),
        })) as Record<string, unknown>[];
        assert.deepEqual(a, b);
        assert.equal(a.status, status);
      };

      await both({ status: "in_progress" });
      await both({ comment: "Which browser is it?" });
      assert.deepEqual(await commentOnMyFeedbackAction(here, " Firefox "), { status: "success" });
      await callTool(personToken, "comment_on_my_feedback", { feedback_id: there, message: " Firefox " });
      await same("in_progress");

      await both({ status: "dismissed" });
      const closed = await commentOnMyFeedbackAction(here, "Still there");
      assert.match(closed.status === "error" ? closed.message : "", /Reopen it/);
      assert.equal((await reopenMyFeedbackAction(here, "   ")).status, "error", "a reason is asked for");
      assert.deepEqual(await reopenMyFeedbackAction(here, "Still there"), { status: "success" });
      await callTool(personToken, "reopen_my_feedback", { feedback_id: there, reason: "Still there" });
      await same("new");

      await both({ status: "dismissed" });
      await prisma.feedbackReport.update({ where: { id: here }, data: { closedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) } });
      const late = await reopenMyFeedbackAction(here, "Too late");
      assert.match(late.status === "error" ? late.message : "", /within 30 days/);
    });

    it("notifies of a question while it waits, and no longer once it is answered", async () => {
      const id = await report("asked about");
      await updateFeedbackReport(adminId, await report("not the person's", otherId), { comment: "And you?" });
      assert.equal(await notified(), undefined);

      await updateFeedbackReport(adminId, id, { comment: "Which browser is it?" });
      const group = await notified();
      assert.deepEqual([group?.count, group?.severity, group?.href], [1, "warning", "feedback"]);
      assert.deepEqual(group?.items.map(({ label, detail, href }) => [label, detail, href]), [
        [`${RUN} asked about`, "Problem", `feedback/${id}`],
      ]);

      assert.equal((await commentOnMyFeedbackAction(id, "Firefox")).status, "success");
      assert.equal(await notified(), undefined);
    });

    it("tells a signed-in sender which report it is, and a visitor its number alone", async () => {
      const sent = await postFeedback(
        feedbackRequest({ kind: "idea", message: `${RUN} just sent`, route: "/c/x" }, "203.0.113.97", { shared: false })
      );
      const { ok, id, number } = (await sent.json()) as { ok: boolean; id: string; number: string };
      assert.deepEqual([ok, number, (await read(id)).message], [true, feedbackNumber(id), `${RUN} just sent`]);

      signedIn = null;
      const visitor = await postFeedback(
        feedbackRequest({ kind: "idea", message: `${RUN} a visitor's`, route: `/p/${PROPOSAL_TOKEN}` }, "203.0.113.97")
      );
      const [stored] = (await ownReports()).filter((row) => row.message === `${RUN} a visitor's`);
      assert.deepEqual(await visitor.json(), { ok: true, number: feedbackNumber(stored.id) });
    });

    it("is not there where the installation takes no feedback", async () => {
      const id = await report("asked before");
      await updateFeedbackReport(adminId, id, { comment: "Which browser is it?" });
      delete process.env.STAMPORAMA_FEEDBACK;
      try {
        assert.deepEqual([(await list()).status, (await open(id)).status], [404, 404]);
        for (const write of [commentOnMyFeedbackAction, reopenMyFeedbackAction]) {
          assert.equal((await write(id, "Firefox")).status, "error");
        }
        assert.equal(await notified(), undefined);
        const props = { params: Promise.resolve({ collectionSlug: "x", reportId: id }) };
        for (const page of [MyFeedbackPage, MyFeedbackReportPage]) {
          await assert.rejects(page(props), (error: { digest?: string }) => String(error.digest).includes("404"));
        }
      } finally {
        process.env.STAMPORAMA_FEEDBACK = "on";
      }
      assert.equal((await read(id)).status, "waiting");
    });
  });

  describe("where the installation takes no feedback", () => {
    const OWN_TOOLS = ["comment_on_my_feedback", "get_my_feedback", "list_my_feedback", "reopen_my_feedback", "send_feedback"];
    const TOOLS = ["comment_feedback", "get_feedback", "get_feedback_attachment", "list_feedback", "update_feedback", ...OWN_TOOLS].sort();
    const JOB_TOOLS = ["get_job_timing", "list_job_runs"];
    let adminToken: string;
    let collectorToken: string;
    let reportId: string;

    before(async () => {
      const adminCollection = await createCollection(adminId, `Admin off ${RUN}`, "EUR");
      adminToken = (await createAssistantToken(adminId, adminCollection.id, { label: "admin off", scope: "read_write", kind: "agent" })).token;
      collectorToken = (await createAssistantToken(collectorId, collectionId, { label: "collector off", scope: "read", kind: "agent" })).token;
      // Sent while it was on, which is how an installation comes to have reports at all.
      const sent = await postFeedback(
        feedbackRequest({ kind: "idea", message: `${RUN} before it was off`, route: `/p/${PROPOSAL_TOKEN}` }, "203.0.113.95")
      );
      assert.equal(sent.status, 200);
      reportId = (await ownReports()).find((row) => row.message.includes("before it was off"))!.id;
    });

    beforeEach(() => {
      delete process.env.STAMPORAMA_FEEDBACK;
    });

    after(() => {
      process.env.STAMPORAMA_FEEDBACK = "on";
    });

    it("refuses a report signed out and signed in, before reading any of it, and tells nobody", async (t) => {
      resetFeedbackNotify();
      process.env.FEEDBACK_NOTIFY_URL = "https://trigger.example.test/fire";
      process.env.FEEDBACK_NOTIFY_TOKEN = "test-token";
      const fetched = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
      const session = t.mock.method(auth.api, "getSession", async () => ({ user: { id: collectorId } }) as never);
      const before = (await ownReports()).length;
      try {
        for (const setting of [undefined, ""]) {
          if (setting === undefined) delete process.env.STAMPORAMA_FEEDBACK;
          else process.env.STAMPORAMA_FEEDBACK = setting;
          for (const shared of [true, false]) {
            const { stream, state } = trackedStream(3, 16);
            const refusedReport = await postFeedback(
              streamedRequest(stream, { "content-length": "48", cookie: "session=anything" }, "203.0.113.96", { shared })
            );
            assert.equal(refusedReport.status, 403);
            assert.equal((await refusedReport.json()).ok, false);
            assert.equal(state.pulled, 0, "nothing was read");
          }
        }
        assert.equal(session.mock.callCount(), 0, "refused before anybody is asked who they are");
        assert.equal(fetched.mock.callCount(), 0);
        assert.equal((await ownReports()).length, before);

        // The same signed-in sender, once it is on: the refusal was the setting's and nothing else's.
        process.env.STAMPORAMA_FEEDBACK = "on";
        const taken = await postFeedback(
          feedbackRequest({ kind: "idea", message: `${RUN} on again`, route: "/c/x/stamps" }, "203.0.113.96", { shared: false })
        );
        assert.equal(taken.status, 200);
        assert.equal(session.mock.callCount(), 1);
      } finally {
        delete process.env.FEEDBACK_NOTIFY_URL;
        delete process.env.FEEDBACK_NOTIFY_TOKEN;
        resetFeedbackNotify();
      }
    });

    it("offers nobody the tools for their own reports (#3638)", async () => {
      assert.deepEqual((await toolNames(collectorToken)).filter((name) => TOOLS.includes(name)), []);
      for (const name of OWN_TOOLS) {
        const answer = await mcp(collectorToken, "tools/call", { name, arguments: { kind: "idea", message: RUN } });
        assert.match(answer.error?.message ?? "", /no tool named/);
      }
    });

    it("offers an administrator no feedback tool, and every other one", async () => {
      const off = await toolNames(adminToken);
      assert.deepEqual(off.filter((name) => TOOLS.includes(name)), []);
      assert.deepEqual(off.filter((name) => JOB_TOOLS.includes(name)).sort(), JOB_TOOLS);
      assert.deepEqual(off.filter((name) => !JOB_TOOLS.includes(name)), await toolNames(collectorToken));
      for (const name of TOOLS) {
        const answer = await mcp(adminToken, "tools/call", { name, arguments: { feedback_id: reportId } });
        assert.ok(answer.error, name);
        assert.match(answer.error.message, /no tool named/);
      }

      process.env.STAMPORAMA_FEEDBACK = "on";
      const on = await toolNames(adminToken);
      assert.deepEqual(on.filter((name) => !TOOLS.includes(name)), off);
      assert.deepEqual(on.filter((name) => TOOLS.includes(name)).sort(), TOOLS);
    });

    it("keeps the reports it has, and lists them again once it is on", async () => {
      assert.ok(await prisma.feedbackReport.findUnique({ where: { id: reportId } }));
      process.env.STAMPORAMA_FEEDBACK = "on";
      const listed = await callTool(adminToken, "list_feedback", { status: "new", limit: 100 });
      assert.equal(listed.isError, false);
      assert.ok((listed.body.items as { id: string }[]).some((item) => item.id === reportId));
    });
  });
});
