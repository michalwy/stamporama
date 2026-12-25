import { describe, it, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { NextRequest } from "next/server";
import { EXTENSION_ID, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createItem } from "../../src/lib/holdings/copies";
import { createOffer } from "../../src/lib/offers/create";
import { applyPhotoChangeSet, applyStampPhotoChangeSet, stageUpload } from "../../src/lib/photos";
import { ADMIN_OPERATIONS, REPORTER_OPERATIONS } from "../../src/lib/agent-api/admin-registry";
import { JSON_RPC, MCP_META, MCP_PROTOCOL_VERSION, buildCallerToolList } from "../../src/lib/agent-api/mcp";
import { buildOpenApiDocument } from "../../src/lib/agent-api/openapi";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { isViewOnly } from "../../src/lib/agent-api/types";
import {
  MAX_VIEW_PICTURES,
  VIEW_PICTURES_TOOL,
  VIEW_PICTURE_BUDGET_CHARS,
  viewPictureKey,
  type ViewPictureRef,
} from "../../src/lib/agent-api/view-picture-reads";
import { MCP_VIEWS, VIEW_ONLY_OPERATIONS } from "../../src/lib/agent-api/view-registry";
import { VIEW_DECLARATIONS, validateViews } from "../../src/lib/agent-api/views";
import { GET as REST_GET } from "../../src/app/api/v1/[...path]/route";
import { POST as MCP_POST } from "../../src/app/api/mcp/route";
import { answerOf, refusalSentence, type ToolAnswer } from "../../mcp-views/shared/answers";
import { loadPictures } from "../../mcp-views/shared/pictures";
import { resetRateLimits } from "../../src/lib/rate-limit-store";

// Counted apart from the other files, which share the database and the caller's address (#3449).
resetRateLimits();

// Bytes go through the filesystem backend, pointed at a throwaway directory (the photo tests' rule).
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-view-pictures-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// **`get_view_pictures`, and the real lists it lives in (#3237, ADR-0091), through the real route.**
//
// The protocol around views is held by `tests/unit/agent-api-mcp-views.test.ts` over fixtures. What
// a fixture cannot say is here: that the *real* registry keeps the view-only tool out of `/api/v1`
// and out of every list but a view-drawing host's, that the tool reads stored photos with the
// credential's own reach and refuses another collection's, and that the answer is small pictures a
// view can draw — asked for the way a view asks, with the helper every view shares.

const ts = Date.now();
const UI_CAPABILITIES = { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } };

interface JsonRpcBody {
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

/** One 2026-07-28 request to `/api/mcp`, declaring `capabilities`. */
async function mcp(
  token: string,
  method: string,
  params: Record<string, unknown>,
  capabilities: unknown,
  name: string | null = null
): Promise<JsonRpcBody> {
  const response = await MCP_POST(
    new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
        "mcp-protocol-version": MCP_PROTOCOL_VERSION,
        "mcp-method": method,
        ...(name === null ? {} : { "mcp-name": name }),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            [MCP_META.protocolVersion]: MCP_PROTOCOL_VERSION,
            "io.modelcontextprotocol/clientInfo": { name: "test-host", version: "0" },
            [MCP_META.clientCapabilities]: capabilities,
          },
        },
      }),
    })
  );
  return (await response.json()) as JsonRpcBody;
}

interface Picture {
  kind: string;
  id: string;
  mimeType: string;
  data: string;
  widthPx: number;
  heightPx: number;
}

interface PicturesAnswer {
  pictures: Picture[];
  withoutPicture: ViewPictureRef[];
  remaining: ViewPictureRef[];
}

describe("get_view_pictures and the view-only list (#3237)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let pictured: string;
  let bare: string;
  let foreignStamp: string;
  let foreignCopy: string;
  let foreignOffer: string;
  let copyBothSides: string;
  let copyBare: string;
  let offerPictured: string;
  let offerBare: string;
  let noisy: string[];

  /** The tool, called as a view's host calls it. */
  async function callTool(input: Record<string, unknown>, capabilities: unknown = UI_CAPABILITIES) {
    return mcp(token, "tools/call", { name: VIEW_PICTURES_TOOL, arguments: input }, capabilities, VIEW_PICTURES_TOOL);
  }

  async function pictures(input: Record<string, unknown>): Promise<PicturesAnswer & { text: string }> {
    const body = await callTool(input);
    assert.equal(body.error, undefined, JSON.stringify(body.error));
    assert.equal(body.result?.isError, undefined, JSON.stringify(body.result?.content));
    const content = body.result?.content as { type: string; text: string }[];
    assert.equal(content.length, 1);
    return { ...(body.result?.structuredContent as PicturesAnswer), text: content[0].text };
  }

  async function refusal(input: Record<string, unknown>): Promise<string> {
    const body = await callTool(input);
    assert.equal(body.error, undefined, JSON.stringify(body.error));
    assert.equal(body.result?.isError, true, "expected a tool error the caller can read");
    assert.equal("structuredContent" in (body.result ?? {}), false);
    return (body.result?.content as { text: string }[])[0].text;
  }

  async function flat(width: number, height: number, colour: { r: number; g: number; b: number }): Promise<Buffer> {
    return sharp({ create: { width, height, channels: 3, background: colour } }).png().toBuffer();
  }

  /** A picture that does not compress: what a busy scan weighs, so a few of them pass the budget. */
  async function noise(seed: number): Promise<Buffer> {
    return sharp({
      create: {
        width: 640,
        height: 640,
        channels: 3,
        background: { r: seed, g: 128, b: 255 - seed },
        noise: { type: "gaussian", mean: 128, sigma: 70 },
      },
    })
      .png()
      .toBuffer();
  }

  async function staged(bytes: Buffer): Promise<string> {
    return (await stageUpload(userId, collectionId, { bytes, mime: "image/png" })).id;
  }

  async function stampPhoto(stampId: string, bytes: Buffer): Promise<void> {
    await applyStampPhotoChangeSet(userId, collectionId, stampId, {
      add: [{ uploadId: await staged(bytes), role: "main", title: null, sortOrder: 0 }],
      update: [],
      remove: [],
    });
  }

  /** The mean colour of a WebP the tool answered, to tell which stored photo it is. */
  async function colourOf(picture: Picture): Promise<{ r: number; g: number; b: number }> {
    const stats = await sharp(Buffer.from(picture.data, "base64")).stats();
    const [r, g, b] = stats.channels.map((channel) => Math.round(channel.mean));
    return { r, g, b };
  }

  before(async () => {
    userId = `test-user-viewpics-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User viewpics-${ts}`,
        email: `test-viewpics-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-viewpics-${ts}`, name: "View pictures", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const conditionId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    const platformId = (
      await prisma.platform.create({ data: { collectionId, name: "Colnect", platformCurrency: "EUR" } })
    ).id;
    const stamp = async (name: string) => (await prisma.stamp.create({ data: { collectionId, name } })).id;

    // A stamp with a main picture (tall, green) and one with none.
    pictured = await stamp("Pictured");
    bare = await stamp("Bare");
    await stampPhoto(pictured, await flat(300, 600, { r: 30, g: 180, b: 60 }));

    // A copy with a back (blue) added before its front (red), and a copy with no picture. They are
    // copies of a third stamp: a copy's first front becomes its stamp's main picture (#149), and
    // `bare` is to stay without one.
    const held = await stamp("Held");
    copyBothSides = (await createItem(userId, collectionId, { stampId: held, conditionId, forSale: true })).id;
    copyBare = (await createItem(userId, collectionId, { stampId: held, conditionId, forSale: true })).id;
    await applyPhotoChangeSet(userId, collectionId, copyBothSides, {
      add: [
        { uploadId: await staged(await flat(400, 300, { r: 30, g: 40, b: 200 })), role: "back", title: null, sortOrder: 0 },
        { uploadId: await staged(await flat(400, 300, { r: 210, g: 40, b: 30 })), role: "front", title: null, sortOrder: 1 },
      ],
      update: [],
      remove: [],
    });

    // An offer over both copies — one of them pictured — and an offer over the bare copy alone.
    const offer = (seedItemIds: string[]) =>
      createOffer(userId, collectionId, { platformId, url: null, price: "0.00", currency: "EUR", listingDate: null }, { seedItemIds });
    offerPictured = await offer([copyBare, copyBothSides]);
    const copyAlone = (await createItem(userId, collectionId, { stampId: held, conditionId, forSale: true })).id;
    offerBare = await offer([copyAlone]);

    // Eight stamps whose pictures are as heavy as a thumbnail gets — some 19,000 characters each —
    // so that together they pass the budget of one answer.
    noisy = [];
    for (let index = 0; index < 8; index += 1) {
      const id = await stamp(`Noisy ${index}`);
      await stampPhoto(id, await noise(40 + index * 25));
      noisy.push(id);
    }

    // The same owner's other collection: its rows are real, and not this credential's to read.
    const other = (
      await prisma.collection.create({
        data: { slug: `col-viewpics-other-${ts}`, name: "Other", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    foreignStamp = (await prisma.stamp.create({ data: { collectionId: other, name: "Elsewhere" } })).id;
    const otherCondition = (
      await prisma.stampCondition.create({ data: { collectionId: other, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    foreignCopy = (await createItem(userId, other, { stampId: foreignStamp, conditionId: otherCondition, forSale: true })).id;
    const otherPlatform = (
      await prisma.platform.create({ data: { collectionId: other, name: "Colnect", platformCurrency: "EUR" } })
    ).id;
    foreignOffer = await createOffer(
      userId,
      other,
      { platformId: otherPlatform, url: null, price: "0.00", currency: "EUR", listingDate: null },
      { seedItemIds: [foreignCopy] }
    );

    // A `read` credential: looking at pictures writes nothing.
    token = (await createAssistantToken(userId, collectionId, { label: "views", scope: "read", kind: "agent" })).token;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collection: { ownerId: userId } } });
    await prisma.offer.deleteMany({ where: { collection: { ownerId: userId } } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  it("keeps the view-only operations in a list of their own, and the real lists servable", () => {
    assert.deepEqual(
      OPERATIONS.filter(isViewOnly).map((operation) => operation.name),
      [],
      "an operation only views may call belongs in VIEW_ONLY_OPERATIONS, where /api/v1 does not serve it"
    );
    assert.ok(VIEW_ONLY_OPERATIONS.some((operation) => operation.name === VIEW_PICTURES_TOOL));
    for (const operation of VIEW_ONLY_OPERATIONS) {
      assert.equal(isViewOnly(operation), true, operation.name);
      assert.equal(operation.writes, false, `${operation.name}: a call a view makes is not put to the collector`);
    }
    // What the route hands the wrapper, for an administrator too: every view a tool names is built,
    // no name is taken twice, and the tool list generates.
    const everything = [...OPERATIONS, ...VIEW_ONLY_OPERATIONS, ...REPORTER_OPERATIONS, ...ADMIN_OPERATIONS];
    assert.doesNotThrow(() => validateViews(everything, MCP_VIEWS));
    assert.doesNotThrow(() => buildCallerToolList(everything));
    assert.deepEqual(
      MCP_VIEWS.map((view) => view.uri).sort(),
      VIEW_DECLARATIONS.map((declaration) => `ui://stamporama/${declaration.name}`).sort()
    );
  });

  it("is not on /api/v1 and not in its document", async () => {
    const document = buildOpenApiDocument(OPERATIONS, { appVersion: "test" }) as { paths: Record<string, unknown> };
    assert.ok(Object.keys(document.paths).length > 0);
    assert.deepEqual(
      Object.keys(document.paths).filter((route) => route.includes("view-pictures")),
      []
    );
    assert.doesNotMatch(JSON.stringify(document), new RegExp(VIEW_PICTURES_TOOL));

    const response = await REST_GET(
      new NextRequest(`http://localhost/api/v1/view-pictures?stamps=${pictured}`, {
        headers: { authorization: `Bearer ${token}` },
      }),
      { params: Promise.resolve({ path: ["view-pictures"] }) }
    );
    assert.equal(response.status, 404);
  });

  it("is listed for a host that draws views, marked for views alone, and for nobody else", async () => {
    const drawn = await mcp(token, "tools/list", {}, UI_CAPABILITIES);
    const tools = drawn.result?.tools as { name: string; _meta?: unknown; annotations?: unknown }[];
    const tool = tools.find((entry) => entry.name === VIEW_PICTURES_TOOL);
    assert.deepEqual(tool?._meta, { ui: { visibility: ["app"] } });
    assert.deepEqual(tool?.annotations, { readOnlyHint: true });

    const plain = await mcp(token, "tools/list", {}, {});
    const plainNames = (plain.result?.tools as { name: string }[]).map((entry) => entry.name);
    assert.ok(plainNames.includes("list_stamps"));
    assert.equal(plainNames.includes(VIEW_PICTURES_TOOL), false);
    assert.equal(plainNames.length, tools.length - VIEW_ONLY_OPERATIONS.length);

    // A client of the handshake era says nothing in a `tools/list`, so it is offered none either.
    const response = await MCP_POST(
      new NextRequest("http://localhost/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    );
    const legacyNames = ((await response.json()) as { result: { tools: { name: string }[] } }).result.tools.map(
      (entry) => entry.name
    );
    assert.deepEqual(legacyNames, plainNames);
  });

  it("answers a stamp's main picture, a copy's front and an offer's first pictured copy", async () => {
    const answer = await pictures({
      stamps: [pictured, bare],
      copies: [copyBothSides, copyBare],
      offers: [offerPictured, offerBare],
    });
    assert.deepEqual(
      answer.pictures.map((picture) => viewPictureKey(picture as ViewPictureRef)),
      [`stamp:${pictured}`, `copy:${copyBothSides}`, `offer:${offerPictured}`]
    );
    assert.deepEqual(answer.withoutPicture, [
      { kind: "stamp", id: bare },
      { kind: "copy", id: copyBare },
      { kind: "offer", id: offerBare },
    ]);
    assert.deepEqual(answer.remaining, []);

    const [stamp, copy, offer] = answer.pictures;
    for (const picture of answer.pictures) {
      assert.equal(picture.mimeType, "image/webp");
      assert.ok(Math.max(picture.widthPx, picture.heightPx) <= 200, JSON.stringify(picture.widthPx));
      const read = await sharp(Buffer.from(picture.data, "base64")).metadata();
      assert.equal(read.format, "webp");
      assert.equal(read.width, picture.widthPx);
      assert.equal(read.height, picture.heightPx);
    }
    // The stamp's is its green main picture, tall, fitted inside 200 pixels.
    assert.deepEqual({ w: stamp.widthPx, h: stamp.heightPx }, { w: 100, h: 200 });
    assert.ok((await colourOf(stamp)).g > 150);
    // The copy's is its front (red) though the back (blue) was added first; the offer's is that copy's.
    const copyColour = await colourOf(copy);
    assert.ok(copyColour.r > 170 && copyColour.b < 80, JSON.stringify(copyColour));
    assert.deepEqual({ w: copy.widthPx, h: copy.heightPx }, { w: 200, h: 150 });
    assert.equal(offer.data, copy.data);

    // The text beside it is words, for a reader with no view: never the pictures.
    assert.match(answer.text, /^3 thumbnails for a view, 3 with no picture\./);
    assert.ok(answer.text.length < 300);
  });

  it("fits the pictures inside the edge asked for, within its bounds", async () => {
    const small = await pictures({ stamps: [pictured], max_edge: 64 });
    assert.deepEqual({ w: small.pictures[0].widthPx, h: small.pictures[0].heightPx }, { w: 32, h: 64 });
    assert.match(await refusal({ stamps: [pictured], max_edge: 400 }), /"max_edge" must be between 64 and 200 pixels/);
    assert.match(await refusal({ stamps: [pictured], max_edge: 10 }), /"max_edge" must be between 64 and 200 pixels/);
  });

  it("refuses the whole call for anything that is not this collection's", async () => {
    // Another collection of the same owner, an id that is nobody's, and a copy's id sent as a stamp:
    // each is refused, and nothing of the rest of the call is read.
    assert.match(
      await refusal({ stamps: [pictured, foreignStamp] }),
      new RegExp(`"stamps" names a stamp this collection does not have: "${foreignStamp}"\\. .* nothing was read\\.`)
    );
    assert.match(await refusal({ copies: [copyBothSides, foreignCopy] }), /"copies" names a copy this collection does not have/);
    assert.match(await refusal({ offers: [foreignOffer] }), /"offers" names an offer this collection does not have/);
    assert.match(await refusal({ stamps: ["no-such-stamp", "nor-this"] }), /"stamps" names stamps this collection does not have: "no-such-stamp", "nor-this"/);
    assert.match(await refusal({ stamps: [copyBothSides] }), /names a stamp this collection does not have/);
    // The refusal's own JSON says which kind of refusal it is, for a client that branches on it.
    assert.match(await refusal({ stamps: [foreignStamp] }), /"code":"not_found"/);
  });

  it("refuses a call that names nothing, or more than one answer carries", async () => {
    assert.match(await refusal({}), /Name at least one stamp, copy or offer/);
    const many = Array.from({ length: MAX_VIEW_PICTURES + 1 }, (_unused, index) => `stamp-${index}`);
    assert.match(await refusal({ stamps: many }), /names 25 things; one call answers at most 24/);
    // Named twice is named once, so 24 distinct ids sent with repeats are within the limit.
    const answer = await pictures({ stamps: [pictured, pictured, bare] });
    assert.equal(answer.pictures.length, 1);
    assert.equal(answer.withoutPicture.length, 1);
  });

  it("stops at its budget and says what is left, and the view-side helper collects the rest", async () => {
    const first = await pictures({ stamps: noisy });
    assert.ok(first.pictures.length >= 1 && first.pictures.length < noisy.length, `${first.pictures.length} pictures`);
    assert.ok(
      first.pictures.reduce((sum, picture) => sum + picture.data.length, 0) <= VIEW_PICTURE_BUDGET_CHARS,
      "an answer of several pictures stays within the budget"
    );
    // What was answered and what was left are the request, in order, with nothing lost between them.
    assert.deepEqual(
      [...first.pictures.map((picture) => picture.id), ...first.remaining.map((ref) => ref.id)],
      noisy
    );
    assert.ok(first.remaining.every((ref) => ref.kind === "stamp"));
    assert.match(first.text, new RegExp(`${first.remaining.length} left to ask for again`));

    // The same thing, asked the way a view asks: `loadPictures` over a host that passes calls on.
    let calls = 0;
    const call = async (name: string, input: Readonly<Record<string, unknown>> = {}): Promise<ToolAnswer> => {
      calls += 1;
      const body = await mcp(token, "tools/call", { name, arguments: input }, UI_CAPABILITIES, name);
      assert.equal(body.error, undefined, JSON.stringify(body.error));
      const result = body.result as { isError?: boolean; content: { type: string; text: string }[] };
      if (result.isError) throw new Error(refusalSentence(answerOf(result).text));
      return answerOf(result);
    };
    const loaded = await loadPictures(call, [
      ...noisy.map((id) => ({ kind: "stamp" as const, id })),
      { kind: "copy", id: copyBothSides },
      { kind: "offer", id: offerBare },
    ]);
    assert.ok(calls > 1, "more than one answer was needed");
    assert.deepEqual([...loaded.keys()].sort(), [...noisy.map((id) => `stamp:${id}`), `copy:${copyBothSides}`].sort());
    assert.match(loaded.get(`copy:${copyBothSides}`)?.src ?? "", /^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/);
    await assert.rejects(() => loadPictures(call, [{ kind: "stamp", id: foreignStamp }]), /this collection does not have/);
  });

  it("does not exist for a request that does not declare the extension, and the route says so in its log", async () => {
    const warn = mock.method(console, "warn", () => {});
    try {
      const body = await callTool({ stamps: [pictured] }, {});
      assert.equal(body.error?.code, JSON_RPC.invalidParams);
      assert.match(body.error?.message ?? "", /has no tool named "get_view_pictures"/);
      assert.equal(
        (body.error?.data as { accepted: string[] }).accepted.includes(VIEW_PICTURES_TOOL),
        false
      );
      assert.equal(warn.mock.callCount(), 1);
      assert.match(String(warn.mock.calls[0].arguments[0]), /"get_view_pictures".*does not declare the MCP Apps extension.*ADR-0091/);

      // A declared call is quiet.
      await pictures({ stamps: [pictured] });
      assert.equal(warn.mock.callCount(), 1);
    } finally {
      warn.mock.restore();
    }
  });
});
