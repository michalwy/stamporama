import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createAgentImport } from "../../src/lib/agent-imports";
import { findCatalogDuplicatesForStamp, findCatalogDuplicatesForStamps } from "../../src/lib/duplicate-catalog";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { AGENT_FILE_LINK_TTL_MS } from "../../src/lib/agent-file-link-rules";
import { IMPORT_ABANDONED_AFTER_MS, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS } from "../../src/lib/agent-api/imports";
import { applyImportRows } from "../../src/lib/agent-api/operations/imports";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { buildOpenApiDocument } from "../../src/lib/agent-api/openapi";
import { POST } from "../../src/app/api/v1/[...path]/route";
import { POST as MCP_POST } from "../../src/app/api/mcp/route";
import { GET as FILE_GET, POST as FILE_POST, PUT as FILE_PUT } from "../../src/app/api/files/[key]/route";

// **The file import (#3108) through the real routes with real tokens.** The *Done when* as calls:
// a JSONL file sent through `create_import`'s link is previewed with the four counts, the first
// problems and a link to the full result, and nothing is written; `apply_import` writes exactly the
// rows the preview counted as `write`, each on its tool's own rules, and writes nothing the second
// time; a row whose target changed after the preview is answered `changed_since_preview` and left
// alone; a refused row stops no other; a file over the row limit is refused; a `read` token is
// refused on all three; and an upload link works once, expires, and reaches only its own import.
// `tests/unit/agent-api-imports.test.ts` holds how a row is read and how a file is walked.

const ts = Date.now();

interface ApiErrorBody {
  error: { code: string; message: string; accepted?: string[] };
}

interface Created {
  importId: string;
  kind: string;
  uploadUrl: string;
  uploadExpiresAt: string;
  maxRows: number;
  maxBytes: number;
  rowExample: string;
}

interface Problem {
  line: number;
  status: string;
  reason: string;
  accepted?: string[];
}

interface Preview {
  importId: string;
  kind: string;
  rows: number;
  write: number;
  unchanged: number;
  refused: number;
  conflicts: number;
  problemCount: number;
  problems: Problem[];
  resultUrl: string;
  resultExpiresAt: string;
}

interface Applied {
  importId: string;
  kind: string;
  complete: boolean;
  written: number;
  unchanged: number;
  changedSincePreview: number;
  refused: number;
  remaining: number;
  problemCount: number;
  problems: { line: number; outcome: string; reason: string }[];
  resultUrl: string;
  resultExpiresAt: string;
}

type ResultRow = { line: number; status: string; reason?: string; outcome?: string; outcomeReason?: string } & Record<string, unknown>;

async function api(token: string, path: string[], body: unknown = {}) {
  const request = new NextRequest(`http://localhost/api/v1/${path.join("/")}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await POST(request, { params: Promise.resolve({ path }) });
  return { status: response.status, body: (await response.json()) as unknown };
}

/** The key of an answer's address — the last segment, whatever origin the instance put in front. */
function keyOf(url: string): string {
  const match = /\/api\/files\/([A-Za-z0-9_-]+)$/.exec(url);
  assert.ok(match, `${url} is not a file link`);
  return match[1];
}

/** Send a file the way `curl -T` does: the bytes as the body, no credential of any kind. */
async function send(url: string, file: string | Uint8Array<ArrayBuffer>, init: { method?: "PUT" | "POST"; headers?: Record<string, string> } = {}) {
  const key = keyOf(url);
  const method = init.method ?? "PUT";
  const request = new NextRequest(`http://localhost/api/files/${key}`, { method, headers: init.headers, body: file });
  const response = await (method === "PUT" ? FILE_PUT : FILE_POST)(request, { params: Promise.resolve({ key }) });
  return { status: response.status, headers: response.headers, body: (await response.json()) as Record<string, unknown> };
}

async function fetchFile(url: string) {
  const key = keyOf(url);
  return FILE_GET(new NextRequest(`http://localhost/api/files/${key}`, { method: "GET" }), { params: Promise.resolve({ key }) });
}

function fileOf(rows: readonly (string | Record<string, unknown>)[]): string {
  return `${rows.map((row) => (typeof row === "string" ? row : JSON.stringify(row))).join("\n")}\n`;
}

describe("the file import (#3108)", () => {
  let userId: string;
  let collectionId: string;
  let otherUserId: string;
  let otherCollectionId: string;
  let token: string;
  let readOnlyToken: string;
  let otherToken: string;
  const id: Record<string, string> = {};
  const no: Record<string, number> = {};

  const context = () => ({ ownerId: userId, collectionId });

  const create = async (kind: string, as = token): Promise<Created> => {
    const answer = await api(as, ["imports"], { kind });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body as Created;
  };
  const preview = async (importId: string, as = token): Promise<Preview> => {
    const answer = await api(as, ["imports", importId, "preview"]);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body as Preview;
  };
  const apply = async (importId: string, as = token): Promise<Applied> => {
    const answer = await api(as, ["imports", importId, "apply"]);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body as Applied;
  };
  const refusedCall = async (path: string[], body: unknown = {}, as = token) => {
    const answer = await api(as, path, body);
    return { status: answer.status, error: (answer.body as ApiErrorBody).error };
  };
  /** Start an import, send its file and preview it. */
  const previewed = async (kind: string, rows: readonly (string | Record<string, unknown>)[]) => {
    const created = await create(kind);
    const sent = await send(created.uploadUrl, fileOf(rows));
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    return { importId: created.importId, preview: await preview(created.importId) };
  };
  const resultOf = async (url: string): Promise<ResultRow[]> => {
    const response = await fetchFile(url);
    assert.equal(response.status, 200);
    return (await response.text())
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as ResultRow);
  };

  const colnectIdOf = async (key: string) =>
    (await prisma.stamp.findUniqueOrThrow({ where: { id: id[key] }, select: { colnectId: true } })).colnectId;
  const numbersOf = async (key: string) => {
    const rows = await prisma.stampCatalogNumber.findMany({
      where: { stampId: id[key] },
      select: { number: true, catalogVendor: { select: { abbreviation: true } } },
    });
    return Object.fromEntries(rows.map((row) => [row.catalogVendor.abbreviation, row.number]));
  };
  const pricesOf = async (key: string, table: "own" | "unsettled" = "own") => {
    const select = {
      price: true,
      mark: true,
      currency: true,
      condition: { select: { abbreviation: true } },
      certificateStatus: { select: { abbreviation: true } },
      format: { select: { abbreviation: true } },
      catalogEdition: { select: { year: true, catalogName: { select: { name: true } } } },
    } as const;
    const rows =
      table === "own"
        ? await prisma.stampCatalogPrice.findMany({ where: { stampId: id[key] }, select })
        : await prisma.stampUnsettledPrice.findMany({ where: { stampId: id[key] }, select });
    return rows
      .map((row) =>
        [
          `${row.catalogEdition.catalogName.name} ${row.catalogEdition.year}`,
          row.condition.abbreviation,
          row.certificateStatus?.abbreviation ?? "-",
          row.format?.abbreviation ?? "-",
          row.mark ?? row.price?.toFixed(2),
          row.currency,
        ].join(" ")
      )
      .sort();
  };

  /** The catalogue as every test finds it. */
  const NUMBERS: Record<string, { mi: string; fi?: string }> = {
    a: { mi: "10", fi: "100" },
    b: { mi: "11", fi: "101" },
    c: { mi: "12" },
    d: { mi: "13" },
    e: { mi: "20" },
    umbrella: { mi: "30" },
    variant: { mi: "30a" },
    german: { mi: "10" },
    special: { mi: "10" },
  };
  const COLNECT: Record<string, string | null> = { a: "100", b: "200" };

  const baseline = async () => {
    await prisma.agentImport.deleteMany({ where: { collectionId: { in: [collectionId, otherCollectionId] } } });
    await prisma.agentFileLink.deleteMany({ where: { collectionId: { in: [collectionId, otherCollectionId] } } });
    await prisma.stampCatalogNumber.deleteMany({ where: { stamp: { collectionId } } });
    await prisma.stampCatalogNumber.createMany({
      data: Object.entries(NUMBERS).flatMap(([key, numbers]) => [
        { stampId: id[key], catalogVendorId: id.michel, number: numbers.mi },
        ...(numbers.fi ? [{ stampId: id[key], catalogVendorId: id.fischer, number: numbers.fi }] : []),
      ]),
    });
    for (const key of Object.keys(NUMBERS)) {
      await prisma.stamp.update({ where: { id: id[key] }, data: { colnectId: COLNECT[key] ?? null } });
    }
    await prisma.stampCatalogPrice.deleteMany({ where: { stamp: { collectionId } } });
    await prisma.stampUnsettledPrice.deleteMany({ where: { stamp: { collectionId } } });
    await prisma.stampCatalogPrice.createMany({
      data: [
        { stampId: id.a, catalogEditionId: id.mi2024, conditionId: id.mnh, currency: "EUR", price: "12.50" },
        { stampId: id.a, catalogEditionId: id.mi2024, conditionId: id.used, currency: "EUR", mark: "nonexistent" },
      ],
    });
  };

  beforeEach(async () => {
    resetRateLimits();
    await baseline();
  });

  before(async () => {
    const makeUser = async (key: string) => {
      const created = `test-user-agentimport-${key}-${ts}`;
      await prisma.user.create({
        data: {
          id: created,
          name: `Test User agentimport-${key}-${ts}`,
          email: `test-agentimport-${key}-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      return created;
    };
    userId = await makeUser("a");
    otherUserId = await makeUser("b");
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-agentimport-${ts}`, name: "File import", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-agentimport-other-${ts}`, name: "Somebody else's", baseCurrency: "EUR", ownerId: otherUserId },
      })
    ).id;

    const michel = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const fischer = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } });
    // A catalogue the collection has and no area keeps.
    await prisma.catalogVendor.create({ data: { collectionId, name: "Scott", abbreviation: "Sc" } });
    id.michel = michel.id;
    id.fischer = fischer.id;
    const poland = await prisma.collectionArea.create({
      data: {
        collectionId,
        name: "Poland",
        sortOrder: 0,
        collectionAreaVendors: {
          create: [
            { catalogVendorId: michel.id, areaPrefix: "PL" },
            { catalogVendorId: fischer.id },
          ],
        },
      },
    });
    const germany = await prisma.collectionArea.create({
      data: {
        collectionId,
        name: "Germany",
        sortOrder: 1,
        collectionAreaVendors: { create: [{ catalogVendorId: michel.id, areaPrefix: "DE" }] },
      },
    });

    id.mnh = (await prisma.stampCondition.create({ data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 } })).id;
    id.used = (await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 1 } })).id;
    id.certified = (await prisma.certificateStatus.create({ data: { collectionId, name: "Certified", abbreviation: "Cert", sortOrder: 0 } })).id;
    id.block = (await prisma.stampFormat.create({ data: { collectionId, name: "Block of four", abbreviation: "B4", sortOrder: 0 } })).id;
    const variety = await prisma.stampSubtype.create({ data: { collectionId, name: "Variety", actsAsVariant: true, sortOrder: 0 } });

    const michelPolen = await prisma.catalogName.create({ data: { vendorId: michel.id, name: "Michel Polen", currency: "EUR" } });
    const fischerBook = await prisma.catalogName.create({ data: { vendorId: fischer.id, name: "Fischer", currency: "PLN" } });
    id.mi2024 = (await prisma.catalogEdition.create({ data: { catalogNameId: michelPolen.id, year: 2024 } })).id;
    id.fi2023 = (await prisma.catalogEdition.create({ data: { catalogNameId: fischerBook.id, year: 2023 } })).id;

    const issue = async (key: string, issueNo: number, areaId: string, name: string) => {
      id[key] = (await prisma.issue.create({ data: { collectionId, issueNo, collectionAreaId: areaId, name, year: 1938 } })).id;
    };
    await issue("warsaw", 1, poland.id, "Warsaw");
    await issue("berlin", 2, germany.id, "Berlin");
    // An issue numbered under a sub-catalogue of its own: Mi·SP 10 is not Mi·PL 10.
    await issue("specials", 3, poland.id, "Specials");
    await prisma.issueCatalogPrefix.create({ data: { issueId: id.specials, catalogVendorId: michel.id, areaPrefix: "SP" } });

    const stamp = async (key: string, name: string, areaId: string, issueKey: string, extra: Record<string, unknown> = {}) => {
      const created = await prisma.stamp.create({
        data: {
          collectionId,
          name,
          issuedYear: 1938,
          stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
          ...extra,
        },
        select: { id: true, stampNo: true },
      });
      await prisma.issueMember.create({ data: { issueId: id[issueKey], stampId: created.id } });
      id[key] = created.id;
      no[key] = created.stampNo;
    };
    await stamp("a", "Mermaid A", poland.id, "warsaw");
    await stamp("b", "Mermaid B", poland.id, "warsaw");
    await stamp("c", "Mermaid C", poland.id, "warsaw");
    await stamp("d", "Mermaid D", poland.id, "warsaw");
    await stamp("e", "Mermaid E", poland.id, "warsaw");
    // An umbrella that can also be the main type, and its one variant.
    await stamp("umbrella", "Castle", poland.id, "warsaw", { canBeMainType: true });
    await stamp("variant", "Castle, dark", poland.id, "warsaw", { parentId: id.umbrella, subtypeId: variety.id });
    await stamp("german", "Eagle", germany.id, "berlin");
    await stamp("special", "Special", poland.id, "specials");

    const otherArea = await prisma.collectionArea.create({ data: { collectionId: otherCollectionId, name: "Poland", sortOrder: 0 } });
    id.otherStamp = (
      await prisma.stamp.create({
        data: {
          collectionId: otherCollectionId,
          name: "Not yours",
          stampAreaLinks: { create: [{ collectionAreaId: otherArea.id, isPrimary: true }] },
        },
      })
    ).id;

    token = (await createAssistantToken(userId, collectionId, { label: "import agent", scope: "read_write", kind: "agent" })).token;
    readOnlyToken = (await createAssistantToken(userId, collectionId, { label: "import agent, read", scope: "read", kind: "agent" })).token;
    otherToken = (
      await createAssistantToken(otherUserId, otherCollectionId, { label: "other agent", scope: "read_write", kind: "agent" })
    ).token;
  });

  after(async () => {
    for (const collection of [collectionId, otherCollectionId]) {
      await prisma.agentImport.deleteMany({ where: { collectionId: collection } });
      await prisma.agentFileLink.deleteMany({ where: { collectionId: collection } });
      await prisma.assistantToken.deleteMany({ where: { collectionId: collection } });
      await prisma.stampCatalogPrice.deleteMany({ where: { stamp: { collectionId: collection } } });
      await prisma.stampUnsettledPrice.deleteMany({ where: { stamp: { collectionId: collection } } });
      await prisma.issueMember.deleteMany({ where: { issue: { collectionId: collection } } });
      await prisma.stamp.deleteMany({ where: { collectionId: collection, parentId: { not: null } } });
      await prisma.stamp.deleteMany({ where: { collectionId: collection } });
      await prisma.issue.deleteMany({ where: { collectionId: collection } });
      await prisma.stampCondition.deleteMany({ where: { collectionId: collection } });
      await prisma.certificateStatus.deleteMany({ where: { collectionId: collection } });
      await prisma.stampFormat.deleteMany({ where: { collectionId: collection } });
      await prisma.stampSubtype.deleteMany({ where: { collectionId: collection } });
      await prisma.collectionArea.deleteMany({ where: { collectionId: collection } });
      await prisma.catalogVendor.deleteMany({ where: { collectionId: collection } });
      await prisma.collection.deleteMany({ where: { id: collection } });
    }
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  // ── The three operations ────────────────────────────────────────────────

  describe("the three operations", () => {
    it("are writes in the registry and in the published document", () => {
      const document = buildOpenApiDocument(OPERATIONS, { appVersion: "test" }) as {
        paths: Record<string, Record<string, Record<string, unknown>>>;
      };
      for (const [name, path] of [
        ["create_import", "/imports"],
        ["preview_import", "/imports/{import_id}/preview"],
        ["apply_import", "/imports/{import_id}/apply"],
      ]) {
        const operation = OPERATIONS.find((op) => op.name === name);
        assert.deepEqual([operation?.method, operation?.path, operation?.writes], ["POST", path, true], name);
        const published = document.paths[`/api/v1${path}`]?.post;
        assert.equal(published?.operationId, name);
        assert.equal(published?.["x-stamporama-writes"], true, name);
      }
    });

    it("refuse a read token, all three", async () => {
      const created = await create("colnect_ids");
      for (const path of [["imports"], ["imports", created.importId, "preview"], ["imports", created.importId, "apply"]]) {
        const refused = await refusedCall(path, { kind: "colnect_ids" }, readOnlyToken);
        assert.equal(refused.status, 403, path.join("/"));
        assert.equal(refused.error.code, "forbidden");
      }
      assert.equal(await prisma.agentImport.count({ where: { collectionId } }), 1);
    });

    it("answer an import's id, where to send the file and what a row looks like", async () => {
      const created = await create("prices");
      assert.deepEqual(Object.keys(created).sort(), ["importId", "kind", "maxBytes", "maxRows", "rowExample", "uploadExpiresAt", "uploadUrl"]);
      assert.equal(created.kind, "prices");
      assert.equal(created.maxRows, MAX_IMPORT_ROWS);
      assert.equal(created.maxBytes, MAX_IMPORT_BYTES);
      assert.match(created.uploadUrl, /\/api\/files\/[A-Za-z0-9_-]{43}$/);
      assert.match(created.rowExample, /"edition"/);
      const stored = await prisma.agentImport.findUniqueOrThrow({ where: { id: created.importId } });
      assert.deepEqual([stored.collectionId, stored.kind, stored.status, stored.rowCount], [collectionId, "prices", "awaiting_upload", 0]);
    });

    it("refuse a kind that is not one, naming those that are", async () => {
      const refused = await refusedCall(["imports"], { kind: "copies" });
      assert.equal(refused.status, 400);
      assert.deepEqual(refused.error.accepted, ["colnect_ids", "catalog_numbers", "prices", "checklists", "issues", "translations", "stamp_names", "issue_formats", "issue_stamps", "stamp_variants", "stamp_attributes"]);
    });

    it("are tools of the MCP wrapper", async () => {
      const response = await MCP_POST(
        new NextRequest("http://localhost/api/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_import", arguments: { kind: "colnect_ids" } } }),
        })
      );
      const body = (await response.json()) as { result?: { isError?: boolean; content: { type: string; text: string }[] } };
      assert.notEqual(body.result?.isError, true, body.result?.content[0].text);
      const created = JSON.parse(body.result!.content[0].text) as Created;
      assert.equal((await send(created.uploadUrl, fileOf([{ stampId: id.c, colnectId: "300" }]))).status, 201);
    });

    it("are asked in order: no preview before the file, no apply before the preview", async () => {
      const created = await create("colnect_ids");
      const early = await refusedCall(["imports", created.importId, "preview"]);
      assert.equal(early.status, 400);
      assert.match(early.error.message, /No file has reached this import yet/);
      assert.match((await refusedCall(["imports", created.importId, "apply"])).error.message, /has not been previewed/);

      await send(created.uploadUrl, fileOf([{ stampId: id.c, colnectId: "300" }]));
      const unpreviewed = await refusedCall(["imports", created.importId, "apply"]);
      assert.equal(unpreviewed.status, 400);
      assert.match(unpreviewed.error.message, /has not been previewed/);
      assert.equal(await colnectIdOf("c"), null);
    });

    it("know nothing of an import that is not this collection's", async () => {
      const { importId } = await previewed("colnect_ids", [{ stampId: id.c, colnectId: "300" }]);
      for (const action of ["preview", "apply"]) {
        const refused = await refusedCall(["imports", importId, action], {}, otherToken);
        assert.equal(refused.status, 404, action);
      }
      assert.equal((await refusedCall(["imports", "no-such-import", "preview"])).status, 404);
      assert.equal(await colnectIdOf("c"), null);
    });
  });

  // ── The upload link ─────────────────────────────────────────────────────

  describe("the upload link", () => {
    const row = () => ({ stampId: id.c, colnectId: "300" });

    it("takes the file as the body of a PUT or a POST, with no credential, and answers the rows it took", async () => {
      for (const method of ["PUT", "POST"] as const) {
        const created = await create("colnect_ids");
        const sent = await send(created.uploadUrl, `\n${fileOf([row(), { stampId: id.d, colnectId: "301" }])}`, { method });
        assert.equal(sent.status, 201, method);
        assert.deepEqual(sent.body, { importId: created.importId, kind: "colnect_ids", rows: 2, next: "Call `preview_import` with this importId." });
        assert.equal(sent.headers.get("cache-control"), "no-store");
        const stored = await prisma.agentImport.findUniqueOrThrow({
          where: { id: created.importId },
          select: { status: true, rowCount: true, rows: { select: { line: true, raw: true, status: true }, orderBy: { line: "asc" } } },
        });
        assert.deepEqual([stored.status, stored.rowCount], ["uploaded", 2]);
        // The blank first line is counted, so a row's line is the one an editor shows.
        assert.deepEqual(stored.rows.map((line) => [line.line, line.status]), [[2, null], [3, null]]);
        assert.equal(stored.rows[0].raw, JSON.stringify(row()));
      }
    });

    it("works once", async () => {
      const created = await create("colnect_ids");
      assert.equal((await send(created.uploadUrl, fileOf([row()]))).status, 201);
      const again = await send(created.uploadUrl, fileOf([{ stampId: id.d, colnectId: "301" }]));
      assert.equal(again.status, 410);
      assert.match(String(again.body.error), /already used/);
      assert.equal(await prisma.agentImportRow.count({ where: { importId: created.importId } }), 1);
    });

    it("stores one file when two arrive together", async () => {
      const created = await create("colnect_ids");
      const both = await Promise.all([
        send(created.uploadUrl, fileOf([row()])),
        send(created.uploadUrl, fileOf([row(), { stampId: id.d, colnectId: "301" }])),
      ]);
      assert.deepEqual(both.map((sent) => sent.status).sort(), [201, 410]);
      const winner = both.find((sent) => sent.status === 201)!;
      assert.equal(await prisma.agentImportRow.count({ where: { importId: created.importId } }), winner.body.rows);
    });

    it("stops working when its time is up", async (t) => {
      const created = await create("colnect_ids");
      // The clock moves past the link's time, not the link's row into the past (#3144): a row
      // already expired is fair game for the sweep that any test file running alongside this one
      // makes when it mints a link (`mintAgentFileLink`), and a swept row answers 404, not 410.
      // Only `Date` is mocked, and only for the send, which refuses before anything is minted.
      t.mock.timers.enable({ apis: ["Date"], now: Date.now() + AGENT_FILE_LINK_TTL_MS + 1000 });
      const late = await send(created.uploadUrl, fileOf([row()]));
      t.mock.timers.reset();
      assert.equal(late.status, 410);
      assert.match(String(late.body.error), /expired/);
      assert.equal(await prisma.agentImportRow.count({ where: { importId: created.importId } }), 0);
    });

    it("reaches only the import it was made for, whatever the request says", async () => {
      const first = await create("colnect_ids");
      const second = await create("colnect_ids");
      const key = keyOf(first.uploadUrl);
      const request = new NextRequest(`http://localhost/api/files/${key}?importId=${second.importId}`, {
        method: "PUT",
        headers: { "x-import-id": second.importId },
        body: fileOf([row()]),
      });
      const response = await FILE_PUT(request, { params: Promise.resolve({ key }) });
      assert.equal(((await response.json()) as { importId: string }).importId, first.importId);
      assert.equal(await prisma.agentImportRow.count({ where: { importId: first.importId } }), 1);
      assert.equal(await prisma.agentImportRow.count({ where: { importId: second.importId } }), 0);
    });

    it("is not spent by a file it refuses: too large, not text, empty, too many rows, a form upload", async () => {
      const created = await create("colnect_ids");
      const refusals: [string, string | Uint8Array<ArrayBuffer>, Record<string, string> | undefined, number, RegExp][] = [
        ["too large", new Uint8Array(MAX_IMPORT_BYTES + 1).fill(0x20), undefined, 413, /larger than 4 MB/],
        ["not text", new Uint8Array([0xff, 0xfe, 0x00]), undefined, 400, /not UTF-8 text/],
        ["empty", "\n\n", undefined, 400, /no rows/],
        ["too many rows", '{"a":1}\n'.repeat(MAX_IMPORT_ROWS + 1), undefined, 413, /more than 10000 rows/],
        ["a form upload", "--x\r\n", { "content-type": "multipart/form-data; boundary=x" }, 415, /not as a form upload/],
      ];
      for (const [what, file, headers, status, message] of refusals) {
        const sent = await send(created.uploadUrl, file, { headers });
        assert.equal(sent.status, status, what);
        assert.match(String(sent.body.error), message, what);
        assert.match(String(sent.body.error), /The link is still good\.$/, what);
      }
      assert.equal(await prisma.agentImportRow.count({ where: { importId: created.importId } }), 0);
      // And the same link then takes the file it was made for — ten thousand rows of it.
      const full = await send(created.uploadUrl, `${JSON.stringify(row())}\n`.repeat(MAX_IMPORT_ROWS));
      assert.equal(full.status, 201);
      assert.equal(full.body.rows, MAX_IMPORT_ROWS);
    });

    it("is not spent by a GET, which is told the link takes a file", async () => {
      const created = await create("colnect_ids");
      const fetched = await fetchFile(created.uploadUrl);
      assert.equal(fetched.status, 405);
      assert.equal(fetched.headers.get("allow"), "PUT, POST");
      assert.equal((await send(created.uploadUrl, fileOf([row()]))).status, 201);
    });

    it("is the only kind of link that takes a file: a result link sent one is told so and stays good", async () => {
      const { preview: answer } = await previewed("colnect_ids", [row()]);
      const sent = await send(answer.resultUrl, fileOf([row()]));
      assert.equal(sent.status, 405);
      assert.equal(sent.headers.get("allow"), "GET");
      assert.equal((await fetchFile(answer.resultUrl)).status, 200);
      // …once: a result link is a file link like any other.
      assert.equal((await fetchFile(answer.resultUrl)).status, 410);
    });

    it("takes no second file for an import that has one", async () => {
      const created = await create("colnect_ids");
      await send(created.uploadUrl, fileOf([row()]));
      // A second link to the same import, as nothing in the product makes one.
      const { mintAgentFileLink } = await import("../../src/lib/agent-file-links");
      const { key } = await mintAgentFileLink({ collectionId, purpose: "import_upload", spec: { importId: created.importId } });
      const sent = await send(`http://localhost/api/files/${key}`, fileOf([row(), row()]));
      assert.equal(sent.status, 404);
      assert.equal(await prisma.agentImportRow.count({ where: { importId: created.importId } }), 1);
      // Refused, so the claim was undone with it.
      assert.equal((await prisma.agentFileLink.findMany({ where: { collectionId, purpose: "import_upload", usedAt: null } })).length, 1);
    });
  });

  // ── colnect_ids ─────────────────────────────────────────────────────────

  describe("a colnect_ids import", () => {
    const rows = () => [
      { stampId: id.c, colnectId: "300" }, // 1 write
      { stampNo: no.a, colnectId: 100 }, // 2 unchanged
      "not json", // 3 refused
      { stampId: id.d, colnectId: "200" }, // 4 conflict: b has it
      { stampId: id.e, colnectId: "300" }, // 5 conflict: line 1 took it
      { stampId: id.c, colnectId: "301" }, // 6 refused: c named on line 1
      { stampId: id.otherStamp, colnectId: "302" }, // 7 refused: another collection's stamp
      { stampId: id.d, colnectID: "303" }, // 8 refused: a field that is not one
      { stampId: id.b, stampNo: no.a, colnectId: "304" }, // 9 refused: two different stamps
    ];

    it("is previewed with the four counts and the problems by line, and writes nothing", async () => {
      const { importId, preview: answer } = await previewed("colnect_ids", rows());
      assert.deepEqual(
        [answer.importId, answer.kind, answer.rows, answer.write, answer.unchanged, answer.refused, answer.conflicts, answer.problemCount],
        [importId, "colnect_ids", 9, 1, 1, 5, 2, 7]
      );
      assert.deepEqual(answer.problems.map((problem) => [problem.line, problem.status]), [
        [3, "refused"],
        [4, "conflict"],
        [5, "conflict"],
        [6, "refused"],
        [7, "refused"],
        [8, "refused"],
        [9, "refused"],
      ]);
      const reasonAt = (line: number) => answer.problems.find((problem) => problem.line === line)!;
      assert.match(reasonAt(3).reason, /The line is not JSON/);
      assert.match(reasonAt(4).reason, /^Colnect item-ID 200 already belongs to "Mermaid B"/);
      assert.deepEqual(reasonAt(4).accepted, [id.b]);
      assert.match(reasonAt(5).reason, /Line 1 of this file gives it to that stamp first\.$/);
      assert.deepEqual(reasonAt(5).accepted, [id.c]);
      assert.match(reasonAt(6).reason, /same stamp as line 1/);
      assert.match(reasonAt(7).reason, /No stamp with id .* is in this collection/);
      assert.match(reasonAt(8).reason, /"colnectID" is not a field/);
      assert.match(reasonAt(9).reason, /name two different stamps/);

      // Nothing of the catalogue changed.
      assert.deepEqual([await colnectIdOf("a"), await colnectIdOf("c"), await colnectIdOf("d"), await colnectIdOf("e")], ["100", null, null, null]);
      assert.equal((await prisma.agentImport.findUniqueOrThrow({ where: { id: importId } })).status, "previewed");
    });

    it("lists the first fifty problems and counts them all", async () => {
      const { preview: answer } = await previewed(
        "colnect_ids",
        Array.from({ length: 60 }, () => "nope")
      );
      assert.deepEqual([answer.rows, answer.refused, answer.problemCount, answer.problems.length], [60, 60, 60, 50]);
      assert.equal(answer.problems[49].line, 50);
    });

    it("gives every row with its verdict behind the result link", async () => {
      const { preview: answer } = await previewed("colnect_ids", rows());
      const result = await resultOf(answer.resultUrl);
      assert.deepEqual(result.map((line) => [line.line, line.status]), [
        [1, "write"],
        [2, "unchanged"],
        [3, "refused"],
        [4, "conflict"],
        [5, "conflict"],
        [6, "refused"],
        [7, "refused"],
        [8, "refused"],
        [9, "refused"],
      ]);
      assert.deepEqual(result[0], { line: 1, status: "write", stampId: id.c, stampNo: no.c, colnectId: "300" });
      assert.deepEqual(result[1], { line: 2, status: "unchanged", stampId: id.a, stampNo: no.a, colnectId: "100", before: { colnectId: "100" } });
      assert.equal(result[3].stampId, id.d);
      assert.deepEqual(result[3].accepted, [id.b]);
    });

    it("is applied: exactly the rows the preview meant to write, and nothing the second time", async () => {
      const { importId } = await previewed("colnect_ids", rows());
      const applied = await apply(importId);
      assert.deepEqual(
        [applied.complete, applied.written, applied.unchanged, applied.changedSincePreview, applied.refused, applied.remaining, applied.problemCount],
        [true, 1, 0, 0, 0, 0, 0]
      );
      assert.deepEqual(
        [await colnectIdOf("a"), await colnectIdOf("b"), await colnectIdOf("c"), await colnectIdOf("d"), await colnectIdOf("e")],
        ["100", "200", "300", null, null]
      );
      assert.equal((await prisma.agentImport.findUniqueOrThrow({ where: { id: importId } })).status, "applied");

      // The collector changes the stamp afterwards; a second apply must not put the import's value back.
      await prisma.stamp.update({ where: { id: id.c }, data: { colnectId: "999" } });
      const again = await apply(importId);
      assert.deepEqual([again.complete, again.written, again.remaining], [true, 1, 0]);
      assert.equal(await colnectIdOf("c"), "999");

      const result = await resultOf(again.resultUrl);
      assert.deepEqual(result.map((line) => line.outcome ?? null), ["written", null, null, null, null, null, null, null, null]);
    });

    it("leaves a row alone whose stamp changed after the preview, and writes the others", async () => {
      const { importId } = await previewed("colnect_ids", [
        { stampId: id.c, colnectId: "300" },
        { stampId: id.d, colnectId: "301" },
        { stampId: id.a, colnectId: "150" },
      ]);
      await prisma.stamp.update({ where: { id: id.d }, data: { colnectId: "777" } });
      await prisma.stamp.update({ where: { id: id.a }, data: { colnectId: null } });
      const applied = await apply(importId);
      assert.deepEqual([applied.complete, applied.written, applied.changedSincePreview, applied.refused], [true, 1, 2, 0]);
      assert.deepEqual(applied.problems.map((problem) => [problem.line, problem.outcome]), [
        [2, "changed_since_preview"],
        [3, "changed_since_preview"],
      ]);
      assert.match(applied.problems[0].reason, /held nothing at the preview and holds "777" now/);
      assert.match(applied.problems[1].reason, /held "100" at the preview and holds nothing now/);
      assert.deepEqual([await colnectIdOf("c"), await colnectIdOf("d"), await colnectIdOf("a")], ["300", "777", null]);
    });

    it("answers a row the tool refuses at the write — an ID taken since the preview — and goes on", async () => {
      const { importId } = await previewed("colnect_ids", [
        { stampId: id.c, colnectId: "300" },
        { stampId: id.d, colnectId: "301" },
      ]);
      await prisma.stamp.update({ where: { id: id.e }, data: { colnectId: "300" } });
      const applied = await apply(importId);
      assert.deepEqual([applied.complete, applied.written, applied.changedSincePreview, applied.refused], [true, 1, 0, 1]);
      assert.deepEqual([applied.problems[0].line, applied.problems[0].outcome], [1, "refused"]);
      assert.match(applied.problems[0].reason, /^Colnect item-ID 300 already belongs to "Mermaid E"/);
      assert.deepEqual([await colnectIdOf("c"), await colnectIdOf("d"), await colnectIdOf("e")], [null, "301", "300"]);
    });

    it("counts a row whose value is already there when the apply reaches it as unchanged, not written", async () => {
      const { importId } = await previewed("colnect_ids", [{ stampId: id.c, colnectId: "300" }]);
      await prisma.stamp.update({ where: { id: id.c }, data: { colnectId: "300" } });
      const applied = await apply(importId);
      assert.deepEqual([applied.complete, applied.written, applied.unchanged], [true, 0, 1]);
    });

    it("moves an ID off one stamp and onto another when the lines come in that order", async () => {
      const inOrder = await previewed("colnect_ids", [
        { stampId: id.a, colnectId: "150" },
        { stampId: id.d, colnectId: "100" },
      ]);
      assert.deepEqual([inOrder.preview.write, inOrder.preview.conflicts], [2, 0]);
      const applied = await apply(inOrder.importId);
      assert.deepEqual([applied.written, applied.refused], [2, 0]);
      assert.deepEqual([await colnectIdOf("a"), await colnectIdOf("d")], ["150", "100"]);

      await baseline();
      const reversed = await previewed("colnect_ids", [
        { stampId: id.d, colnectId: "100" },
        { stampId: id.a, colnectId: "150" },
      ]);
      assert.deepEqual([reversed.preview.write, reversed.preview.conflicts], [1, 1]);
      assert.match(reversed.preview.problems[0].reason, /Line 2 of this file moves that stamp to another ID/);
    });

    it("is judged afresh by a second preview, until it is applied", async () => {
      const { importId, preview: first } = await previewed("colnect_ids", [{ stampId: id.c, colnectId: "200" }]);
      assert.deepEqual([first.write, first.conflicts], [0, 1]);
      await prisma.stamp.update({ where: { id: id.b }, data: { colnectId: null } });
      const second = await preview(importId);
      assert.deepEqual([second.write, second.conflicts, second.problems.length], [1, 0, 0]);

      await apply(importId);
      const late = await refusedCall(["imports", importId, "preview"]);
      assert.equal(late.status, 400);
      assert.match(late.error.message, /has been applied/);
    });
  });

  // ── catalog_numbers ─────────────────────────────────────────────────────

  describe("a catalog_numbers import", () => {
    it("renumbers a run from its far end, each stamp on `update_stamp`'s rules", async () => {
      const { importId, preview: answer } = await previewed("catalog_numbers", [
        { stampId: id.d, catalogNumbers: ["Mi: 14"] },
        { stampId: id.c, catalogNumbers: ["Mi: 13"] },
        { stampId: id.b, catalogNumbers: ["Michel: 12", "Fi: 102"] },
        { stampId: id.a, catalogNumbers: ["Mi: 11"] },
        { stampId: id.e, catalogNumbers: ["Mi: 20"] },
      ]);
      assert.deepEqual([answer.rows, answer.write, answer.unchanged, answer.refused, answer.conflicts], [5, 4, 1, 0, 0]);
      // Nothing is written by the preview.
      assert.deepEqual(await numbersOf("d"), { Mi: "13" });

      const result = await resultOf(answer.resultUrl);
      assert.deepEqual(result[2], {
        line: 3,
        status: "write",
        stampId: id.b,
        stampNo: no.b,
        catalogNumbers: ["Michel: 12", "Fi: 102"],
        before: { Mi: "11", Fi: "101" },
      });

      const applied = await apply(importId);
      assert.deepEqual([applied.complete, applied.written, applied.refused, applied.changedSincePreview], [true, 4, 0, 0]);
      assert.deepEqual(await numbersOf("d"), { Mi: "14" });
      assert.deepEqual(await numbersOf("c"), { Mi: "13" });
      assert.deepEqual(await numbersOf("b"), { Mi: "12", Fi: "102" });
      // A catalogue the row does not name keeps its number.
      assert.deepEqual(await numbersOf("a"), { Mi: "11", Fi: "100" });
    });

    it("stops a run renumbered from its near end, and says which line to put first", async () => {
      const { importId, preview: answer } = await previewed("catalog_numbers", [
        { stampId: id.a, catalogNumbers: ["Mi: 11"] },
        { stampId: id.b, catalogNumbers: ["Mi: 12"] },
        { stampId: id.c, catalogNumbers: ["Mi: 13"] },
        { stampId: id.d, catalogNumbers: ["Mi: 14"] },
      ]);
      assert.deepEqual([answer.write, answer.conflicts], [1, 3]);
      assert.deepEqual(answer.problems.map((problem) => [problem.line, problem.status]), [
        [1, "conflict"],
        [2, "conflict"],
        [3, "conflict"],
      ]);
      assert.match(answer.problems[0].reason, /^Mi·PL 11 is already "Mermaid B" in Warsaw, 1938/);
      assert.match(answer.problems[0].reason, /Line 2 of this file renumbers that stamp.*put that line before this one\.$/);
      assert.deepEqual(answer.problems[0].accepted, [id.b]);

      const applied = await apply(importId);
      assert.deepEqual([applied.written, applied.refused], [1, 0]);
      assert.deepEqual([await numbersOf("a"), await numbersOf("d")], [{ Mi: "10", Fi: "100" }, { Mi: "14" }]);
    });

    it("refuses what `update_stamp` refuses, a row at a time", async () => {
      const { preview: answer } = await previewed("catalog_numbers", [
        { stampId: id.a, catalogNumbers: ["Sc: 5"] }, // a catalogue the area does not keep
        { stampId: id.b, catalogNumbers: ["Xx: 5"] }, // no such catalogue
        { stampId: id.c, catalogNumbers: ["Mi: 40, 41"] }, // a list
        { stampId: id.d, catalogNumbers: ["Mi 40"] }, // not "catalogue: number"
        { stampId: id.e, catalogNumbers: ["Mi: 10"] }, // a's number
        { stampId: id.german, catalogNumbers: ["Fi: 9"] }, // Germany keeps no Fischer
        { stampId: id.special, catalogNumbers: ["Mi: 11"] }, // Mi·SP 11 is not Mi·PL 11
      ]);
      assert.deepEqual([answer.write, answer.refused, answer.conflicts], [1, 5, 1]);
      const reasons = Object.fromEntries(answer.problems.map((problem) => [problem.line, problem]));
      assert.match(reasons[1].reason, /does not keep the catalogue "Sc"/);
      assert.deepEqual(reasons[1].accepted?.slice().sort(), ["Fischer (Fi)", "Michel (Mi)"]);
      assert.match(reasons[2].reason, /Xx/);
      assert.match(reasons[3].reason, /"catalogNumbers" entry "Mi: 40, 41" is a list of numbers/);
      assert.match(reasons[4].reason, /"catalogNumbers" entry "Mi 40" is not "catalogue: value"/);
      assert.equal(reasons[5].status, "conflict");
      assert.match(reasons[5].reason, /^Mi·PL 10 is already "Mermaid A"/);
      assert.match(reasons[6].reason, /does not keep the catalogue "Fi"/);
    });

    it("refuses a number the stamp already has when another stamp has it too", async () => {
      await prisma.stampCatalogNumber.update({
        where: { stampId_catalogVendorId: { stampId: id.e, catalogVendorId: id.michel } },
        data: { number: "10" },
      });
      const { preview: answer } = await previewed("catalog_numbers", [{ stampId: id.e, catalogNumbers: ["Mi: 10"] }]);
      assert.deepEqual([answer.unchanged, answer.conflicts], [0, 1]);
    });

    it("leaves a row alone whose number changed after the preview, and answers one the tool refuses at the write", async () => {
      const { importId } = await previewed("catalog_numbers", [
        { stampId: id.c, catalogNumbers: ["Mi: 40"] },
        { stampId: id.d, catalogNumbers: ["Mi: 41"] },
        { stampId: id.e, catalogNumbers: ["Mi: 42"] },
      ]);
      // c is renumbered by the collector; and 41 is taken by another stamp.
      const setNumber = (key: string, number: string) =>
        prisma.stampCatalogNumber.update({
          where: { stampId_catalogVendorId: { stampId: id[key], catalogVendorId: id.michel } },
          data: { number },
        });
      await setNumber("c", "12x");
      await setNumber("b", "41");
      const applied = await apply(importId);
      assert.deepEqual([applied.complete, applied.written, applied.changedSincePreview, applied.refused], [true, 1, 1, 1]);
      assert.deepEqual(applied.problems.map((problem) => [problem.line, problem.outcome]), [
        [1, "changed_since_preview"],
        [2, "refused"],
      ]);
      assert.match(applied.problems[0].reason, /held "12" at the preview and holds "12x" now/);
      assert.match(applied.problems[1].reason, /^Mi·PL 41 is already "Mermaid B"/);
      assert.deepEqual([await numbersOf("c"), await numbersOf("d"), await numbersOf("e")], [{ Mi: "12x" }, { Mi: "13" }, { Mi: "42" }]);
    });

    it("checks many stamps' numbers at once exactly as it checks one stamp's", async () => {
      const candidates = (number: string) => [
        { catalogVendorId: id.michel, number },
        { catalogVendorId: id.fischer, number: "100" },
      ];
      const items = ["a", "b", "e", "german", "special"].flatMap((key) =>
        ["10", "11", "99"].map((number) => ({ key, stampId: id[key], candidates: candidates(number) }))
      );
      for (const item of items) {
        const single = await findCatalogDuplicatesForStamp(userId, collectionId, item.stampId, item.candidates);
        const many = await findCatalogDuplicatesForStamps(userId, collectionId, [{ stampId: item.stampId, candidates: item.candidates }]);
        const held = (many.get(item.stampId) ?? []).filter((check) => check.stamps.length > 0);
        const shape = (groups: { label: string; stamps: { stampId: string }[] }[]) =>
          groups.map((group) => [group.label, group.stamps.map((stamp) => stamp.stampId).sort()]).sort();
        assert.deepEqual(shape(held), shape(single), `${item.key} ${item.candidates[0].number}`);
      }
      // And asked about together, each stamp is still answered in its own area's and issue's prefix.
      const together = await findCatalogDuplicatesForStamps(
        userId,
        collectionId,
        ["e", "german", "special"].map((key) => ({ stampId: id[key], candidates: [{ catalogVendorId: id.michel, number: "10" }] }))
      );
      const labels = (key: string) => together.get(id[key])!.map((check) => [check.label, check.stamps.map((stamp) => stamp.stampId)]);
      assert.deepEqual(labels("e"), [["Mi·PL 10", [id.a]]]);
      assert.deepEqual(labels("german"), [["Mi·DE 10", []]]);
      assert.deepEqual(labels("special"), [["Mi·SP 10", []]]);
      assert.equal(together.has(id.otherStamp), false);
    });
  });

  // ── prices ──────────────────────────────────────────────────────────────

  describe("a prices import", () => {
    const cell = (key: string, extra: Record<string, unknown>) => ({ stampId: id[key], edition: "Michel Polen 2024", condition: "MNH", ...extra });

    it("is previewed and applied a cell at a time, on `set_catalog_prices`' rules", async () => {
      const { importId, preview: answer } = await previewed("prices", [
        cell("b", { amount: "7,5" }), // 1 write: a new cell
        cell("a", { amount: 13 }), // 2 write: replaces 12.50
        cell("a", { condition: "U", mark: "nonexistent" }), // 3 unchanged
        cell("c", { certificate: "Cert", format: "B4", amount: "99" }), // 4 write
        cell("d", { mark: "undeterminable" }), // 5 write: a mark
        cell("umbrella", { amount: "8", unsettled: true }), // 6 write: the umbrella's unsettled price
        { stampNo: no.e, edition: "Fi 2023", condition: "Used", amount: "5", currency: "pln" }, // 7 write
        cell("b", { amount: "7.50" }), // 8 refused: the cell of line 1
        cell("e", { amount: "1", unsettled: true }), // 9 refused: not a main-type umbrella
        cell("e", { edition: "Michel 1999", amount: "1" }), // 10 refused: no such edition
        cell("e", { condition: "Fine", amount: "1" }), // 11 refused: no such condition
        cell("e", { amount: "1", currency: "PLN" }), // 12 refused: the edition is in EUR
        cell("e", { amount: "-3" }), // 13 refused: not an amount
      ]);
      assert.deepEqual([answer.rows, answer.write, answer.unchanged, answer.refused, answer.conflicts], [13, 6, 1, 6, 0]);
      const reasons = Object.fromEntries(answer.problems.map((problem) => [problem.line, problem]));
      assert.match(reasons[8].reason, /same cell as line 1/);
      assert.match(reasons[9].reason, /Only an umbrella that can also be the main type takes an unsettled price/);
      assert.match(reasons[10].reason, /is not a catalogue edition in this collection/);
      assert.ok(reasons[10].accepted && reasons[10].accepted.length > 0);
      assert.match(reasons[11].reason, /Fine/);
      assert.match(reasons[12].reason, /states PLN, and Michel Polen 2024 is priced in EUR/);
      assert.match(reasons[13].reason, /is not an amount/);
      // Nothing is written by the preview.
      assert.deepEqual(await pricesOf("b"), []);

      const result = await resultOf(answer.resultUrl);
      assert.deepEqual(result[1], {
        line: 2,
        status: "write",
        stampId: id.a,
        stampNo: no.a,
        edition: "Michel Polen 2024",
        condition: "Mint Never Hinged",
        amount: "13.00",
        currency: "EUR",
        before: { amount: "12.50" },
      });
      assert.deepEqual(
        [result[3].certificate, result[3].format, result[4].mark, result[5].unsettled, result[6].edition, result[6].currency],
        ["Certified", "Block of four", "undeterminable", true, "Fischer 2023", "PLN"]
      );

      const applied = await apply(importId);
      assert.deepEqual([applied.complete, applied.written, applied.changedSincePreview, applied.refused], [true, 6, 0, 0]);
      assert.deepEqual(await pricesOf("b"), ["Michel Polen 2024 MNH - - 7.50 EUR"]);
      assert.deepEqual(await pricesOf("a"), ["Michel Polen 2024 MNH - - 13.00 EUR", "Michel Polen 2024 U - - nonexistent EUR"]);
      assert.deepEqual(await pricesOf("c"), ["Michel Polen 2024 MNH Cert B4 99.00 EUR"]);
      assert.deepEqual(await pricesOf("d"), ["Michel Polen 2024 MNH - - undeterminable EUR"]);
      // The unsettled price is the umbrella's unsettled row, not its own price.
      assert.deepEqual(await pricesOf("umbrella"), []);
      assert.deepEqual(await pricesOf("umbrella", "unsettled"), ["Michel Polen 2024 MNH - - 8.00 EUR"]);
      // The currency is the edition's book's, whatever the row said.
      assert.deepEqual(await pricesOf("e"), ["Fischer 2023 U - - 5.00 PLN"]);
    });

    it("leaves a cell alone that changed after the preview — set, replaced or emptied", async () => {
      const { importId } = await previewed("prices", [
        cell("b", { amount: "7" }), // empty at the preview; the collector then enters 6
        cell("a", { amount: "13" }), // 12.50 at the preview; then emptied
        cell("a", { condition: "U", amount: "2" }), // a mark at the preview; then a figure
        cell("c", { amount: "9" }), // untouched: written
      ]);
      await prisma.stampCatalogPrice.create({
        data: { stampId: id.b, catalogEditionId: id.mi2024, conditionId: id.mnh, currency: "EUR", price: "6" },
      });
      await prisma.stampCatalogPrice.deleteMany({ where: { stampId: id.a, conditionId: id.mnh } });
      await prisma.stampCatalogPrice.updateMany({ where: { stampId: id.a, conditionId: id.used }, data: { mark: null, price: "1" } });

      const applied = await apply(importId);
      assert.deepEqual([applied.complete, applied.written, applied.changedSincePreview, applied.refused], [true, 1, 3, 0]);
      assert.deepEqual(applied.problems.map((problem) => [problem.line, problem.outcome]), [
        [1, "changed_since_preview"],
        [2, "changed_since_preview"],
        [3, "changed_since_preview"],
      ]);
      assert.match(applied.problems[0].reason, /The cell held nothing at the preview and holds "6.00" now/);
      assert.match(applied.problems[1].reason, /held "12.50" at the preview and holds nothing now/);
      assert.match(applied.problems[2].reason, /held "nonexistent" at the preview and holds "1.00" now/);
      assert.deepEqual(await pricesOf("b"), ["Michel Polen 2024 MNH - - 6.00 EUR"]);
      assert.deepEqual(await pricesOf("a"), ["Michel Polen 2024 U - - 1.00 EUR"]);
      assert.deepEqual(await pricesOf("c"), ["Michel Polen 2024 MNH - - 9.00 EUR"]);
    });

    it("reads the price rows `export_catalogue` writes as they are", async () => {
      const exported = await api(readOnlyToken, ["catalogue-exports"], { area: "Poland", include: ["prices"] });
      assert.equal(exported.status, 200, JSON.stringify(exported.body));
      const file = await (await fetchFile((exported.body as { url: string }).url)).text();
      assert.equal(file.split("\n").filter(Boolean).length, 2);

      const created = await create("prices");
      assert.equal((await send(created.uploadUrl, file)).status, 201);
      const answer = await preview(created.importId);
      assert.deepEqual([answer.rows, answer.write, answer.unchanged, answer.refused, answer.conflicts], [2, 0, 2, 0, 0]);
    });
  });

  // ── The apply, in parts ─────────────────────────────────────────────────

  describe("an apply that runs out of time", () => {
    const three = () => [
      { stampId: id.c, colnectId: "300" },
      { stampId: id.d, colnectId: "301" },
      { stampId: id.e, colnectId: "302" },
    ];

    it("answers that it has not finished, goes on from where it stopped, and writes no row twice", async () => {
      const { importId } = await previewed("colnect_ids", three());
      // No time at all: the call still gets one row further.
      const first = await applyImportRows(context(), importId, 0);
      assert.deepEqual([first.complete, first.written, first.remaining], [false, 1, 2]);
      assert.deepEqual([await colnectIdOf("c"), await colnectIdOf("d"), await colnectIdOf("e")], ["300", null, null]);
      assert.equal((await prisma.agentImport.findUniqueOrThrow({ where: { id: importId } })).status, "applying");

      // Once an apply has begun, what is applied is what was previewed.
      assert.match((await refusedCall(["imports", importId, "preview"])).error.message, /has been applied/);

      const second = await applyImportRows(context(), importId, 0);
      assert.deepEqual([second.complete, second.written, second.remaining], [false, 2, 1]);
      // The rest through the operation, which has time enough.
      const third = await apply(importId);
      assert.deepEqual([third.complete, third.written, third.remaining], [true, 3, 0]);
      assert.deepEqual([await colnectIdOf("c"), await colnectIdOf("d"), await colnectIdOf("e")], ["300", "301", "302"]);
      const stored = await prisma.agentImport.findUniqueOrThrow({ where: { id: importId } });
      assert.deepEqual([stored.status, stored.busyUntil], ["applied", null]);
      assert.ok(stored.appliedAt);
    });

    it("is not joined by a second call while it runs, and lets go of the import when it is done or dead", async () => {
      const { importId } = await previewed("colnect_ids", three());
      await prisma.agentImport.update({ where: { id: importId }, data: { busyUntil: new Date(Date.now() + 60_000) } });
      for (const action of ["preview", "apply"]) {
        const busy = await refusedCall(["imports", importId, action]);
        assert.equal(busy.status, 400, action);
        assert.match(busy.error.message, /Another call is previewing or applying this import right now/);
      }
      assert.equal(await colnectIdOf("c"), null);

      // A call that died holds nothing once its time is past.
      await prisma.agentImport.update({ where: { id: importId }, data: { busyUntil: new Date(Date.now() - 1000) } });
      const applied = await apply(importId);
      assert.deepEqual([applied.complete, applied.written], [true, 3]);
    });
  });

  // ── Housekeeping ────────────────────────────────────────────────────────

  describe("an import nobody applied", () => {
    it("is swept a week after it was made by the next import; an applied one is kept", async () => {
      const abandoned = await previewed("colnect_ids", [{ stampId: id.c, colnectId: "300" }]);
      const recent = await create("colnect_ids");
      const kept = await previewed("colnect_ids", [{ stampId: id.d, colnectId: "301" }]);
      await apply(kept.importId);
      const old = new Date(Date.now() - IMPORT_ABANDONED_AFTER_MS - 60_000);
      await prisma.agentImport.updateMany({ where: { id: { in: [abandoned.importId, kept.importId] } }, data: { createdAt: old } });

      await createAgentImport(collectionId, "prices");
      const left = await prisma.agentImport.findMany({ where: { collectionId }, select: { id: true } });
      const ids = left.map((row) => row.id);
      assert.equal(ids.includes(abandoned.importId), false);
      assert.equal(ids.includes(recent.importId), true);
      assert.equal(ids.includes(kept.importId), true);
      assert.equal(await prisma.agentImportRow.count({ where: { importId: abandoned.importId } }), 0);
      assert.equal(await prisma.agentImportRow.count({ where: { importId: kept.importId } }), 1);
    });
  });
});
