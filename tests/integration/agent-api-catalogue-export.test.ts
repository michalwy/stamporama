import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { AGENT_FILE_LINK_TTL_MS } from "../../src/lib/agent-file-link-rules";
import { claimAgentFileLink, mintAgentFileLink } from "../../src/lib/agent-file-links";
import { CATALOGUE_EXPORT_BATCH } from "../../src/lib/catalogue-export";
import { AGENT_FILE_LINK_LIMIT } from "../../src/lib/endpoint-rate-limits";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { buildOpenApiDocument } from "../../src/lib/agent-api/openapi";
import { POST } from "../../src/app/api/v1/[...path]/route";
import { POST as MCP_POST } from "../../src/app/api/mcp/route";
import { GET as FILE_GET, HEAD as FILE_HEAD } from "../../src/app/api/files/[key]/route";

// **`export_catalogue` and the one-time file links under it (#3107), through the real routes with
// real tokens.** The *Done when* as calls: a read-only token is answered an address, an expiry and
// row counts; the file behind the address carries exactly those rows, in JSONL and in CSV, for an
// area with and without its sub-areas, for issues and for a checklist; and the address works once,
// stops working when its time is up, opens nothing of another collection and is stored only as a
// hash. `tests/unit/agent-api-catalogue-export.test.ts` holds the rows and the two file formats;
// `tests/unit/agent-file-link-rules.test.ts` the link's rules.

const ts = Date.now();

interface ApiErrorBody {
  error: { code: string; message: string; accepted?: string[] };
}

interface ExportAnswer {
  url: string;
  expiresAt: string;
  format: "jsonl" | "csv";
  rows: Partial<Record<"issues" | "stamps" | "checklists" | "prices" | "copies", number>>;
}

type Row = { kind: string } & Record<string, unknown>;

async function callExport(token: string, body: unknown) {
  const request = new NextRequest("http://localhost/api/v1/catalogue-exports", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await POST(request, { params: Promise.resolve({ path: ["catalogue-exports"] }) });
  return { status: response.status, body: (await response.json()) as unknown };
}

/** The key of an answer's address — the last segment, whatever origin the instance put in front. */
function keyOf(url: string): string {
  const match = /\/api\/files\/([A-Za-z0-9_-]+)$/.exec(url);
  assert.ok(match, `${url} is not a file link`);
  return match[1];
}

/** Follow a link the way a download tool does: one GET, no credential of any kind. */
async function follow(key: string, headers: Record<string, string> = {}) {
  const request = new NextRequest(`http://localhost/api/files/${key}`, { method: "GET", headers });
  return FILE_GET(request, { params: Promise.resolve({ key }) });
}

function jsonl(text: string): Row[] {
  assert.ok(text === "" || text.endsWith("\n"), "a JSONL file ends each row with a line feed");
  return text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Row);
}

/** How many rows of each kind a file holds, keyed as the answer's `rows` is. */
function countKinds(rows: readonly Row[]) {
  const plural: Record<string, string> = {
    issue: "issues",
    stamp: "stamps",
    checklist: "checklists",
    price: "prices",
    copies: "copies",
  };
  const counts: Record<string, number> = {};
  for (const row of rows) counts[plural[row.kind]] = (counts[plural[row.kind]] ?? 0) + 1;
  return counts;
}

describe("export_catalogue and one-time file links (#3107)", () => {
  let userId: string;
  let collectionId: string;
  let otherUserId: string;
  let otherCollectionId: string;
  let token: string;
  let readOnlyToken: string;
  let otherToken: string;
  const id: Record<string, string> = {};

  /** Ask for an export and expect it made. */
  const exportOf = async (body: unknown, as = readOnlyToken): Promise<ExportAnswer> => {
    const answer = await callExport(as, body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body as ExportAnswer;
  };
  /** Ask for a JSONL export, follow its link, and check the file against the counts answered. */
  const fileOf = async (body: Record<string, unknown>): Promise<{ answer: ExportAnswer; rows: Row[] }> => {
    const answer = await exportOf(body);
    const response = await follow(keyOf(answer.url));
    assert.equal(response.status, 200);
    const rows = jsonl(await response.text());
    // A kind with no rows is counted as 0 in the answer and is simply absent from the file.
    const none = Object.fromEntries(Object.keys(answer.rows).map((kind) => [kind, 0]));
    assert.deepEqual({ ...none, ...countKinds(rows) }, answer.rows, "the file holds the rows the answer counted");
    return { answer, rows };
  };
  const refusedExport = async (body: unknown, as = readOnlyToken) => {
    const answer = await callExport(as, body);
    return { status: answer.status, error: (answer.body as ApiErrorBody).error };
  };
  const stampNames = (rows: readonly Row[]) => rows.filter((row) => row.kind === "stamp").map((row) => row.name);

  beforeEach(() => resetRateLimits());

  before(async () => {
    const makeUser = async (key: string) => {
      const created = `test-user-catexport-${key}-${ts}`;
      await prisma.user.create({
        data: {
          id: created,
          name: `Test User catexport-${key}-${ts}`,
          email: `test-catexport-${key}-${ts}@example.com`,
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
        data: { slug: `col-catexport-${ts}`, name: "Catalogue export", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-catexport-other-${ts}`, name: "Somebody else's", baseCurrency: "EUR", ownerId: otherUserId },
      })
    ).id;

    const michel = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const fischer = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } });
    const poland = await prisma.collectionArea.create({
      data: {
        collectionId,
        name: "Poland",
        sortOrder: 0,
        collectionAreaVendors: { create: [{ catalogVendorId: michel.id, areaPrefix: "PL" }] },
      },
    });
    const gg = await prisma.collectionArea.create({
      data: {
        collectionId,
        name: "Generalgouvernement",
        parentId: poland.id,
        collectionAreaVendors: { create: [{ catalogVendorId: michel.id, areaPrefix: "GG" }] },
      },
    });
    id.poland = poland.id;
    id.gg = gg.id;

    const mnh = await prisma.stampCondition.create({
      data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 },
    });
    const used = await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 1 } });
    const certified = await prisma.certificateStatus.create({
      data: { collectionId, name: "Certified", abbreviation: "Cert", sortOrder: 0 },
    });
    const block = await prisma.stampFormat.create({
      data: { collectionId, name: "Block of four", abbreviation: "B4", sortOrder: 0 },
    });
    const variety = await prisma.stampSubtype.create({
      data: { collectionId, name: "Variety", actsAsVariant: true, sortOrder: 0 },
    });
    const sheet = await prisma.stampIssueFormat.create({
      data: { collectionId, name: "Souvenir sheet", abbreviation: "SS", sortOrder: 0 },
    });

    const michelPolen = await prisma.catalogName.create({ data: { vendorId: michel.id, name: "Michel Polen", currency: "EUR" } });
    const fischerBook = await prisma.catalogName.create({ data: { vendorId: fischer.id, name: "Fischer", currency: "PLN" } });
    const mi2024 = await prisma.catalogEdition.create({ data: { catalogNameId: michelPolen.id, year: 2024 } });
    const mi2020 = await prisma.catalogEdition.create({ data: { catalogNameId: michelPolen.id, year: 2020 } });
    const fi2023 = await prisma.catalogEdition.create({ data: { catalogNameId: fischerBook.id, year: 2023 } });
    id.mi2024 = mi2024.id;

    const issue = async (key: string, issueNo: number, areaId: string, name: string, year: number | null, first: string, last: string) => {
      id[key] = (
        await prisma.issue.create({
          data: {
            collectionId,
            issueNo,
            collectionAreaId: areaId,
            name,
            year,
            primaryCatalogSortKey: first.padStart(6, "0"),
            catalogNumbers: { create: [{ catalogVendorId: michel.id, firstNumber: first, lastNumber: last }] },
          },
        })
      ).id;
    };
    await issue("warsaw", 1, poland.id, "Warsaw", 1938, "300", "302");
    await issue("castles", 2, gg.id, "Castles", 1940, "1", "5");
    await issue("undated", 3, poland.id, "Undated", null, "900", "900");
    await prisma.issueTranslation.create({ data: { issueId: id.castles, language: "pl", name: "Zamki" } });
    await prisma.issueCatalogPrefix.create({
      data: { issueId: id.castles, catalogVendorId: michel.id, areaPrefix: "GGX", prefixJoined: true },
    });

    const stamp = async (
      key: string,
      data: {
        name: string;
        areaId: string;
        issueKey: string;
        year: number | null;
        mi: string;
        fi?: string;
        parentKey?: string;
        subtypeId?: string;
        colnectId?: string;
        issueFormatId?: string;
      }
    ) => {
      const created = await prisma.stamp.create({
        data: {
          collectionId,
          name: data.name,
          issuedYear: data.year,
          parentId: data.parentKey ? id[data.parentKey] : undefined,
          subtypeId: data.subtypeId,
          colnectId: data.colnectId,
          issueFormatId: data.issueFormatId,
          // As the app keys a number: the digits padded, a suffix after them — 300, 300a, 301.
          primaryCatalogSortKey: data.mi.replace(/^\d+/, (digits) => digits.padStart(6, "0")),
          catalogNumbers: {
            create: [
              { catalogVendorId: michel.id, number: data.mi },
              ...(data.fi ? [{ catalogVendorId: fischer.id, number: data.fi }] : []),
            ],
          },
          stampAreaLinks: { create: [{ collectionAreaId: data.areaId, isPrimary: true }] },
        },
      });
      await prisma.issueMember.create({ data: { issueId: id[data.issueKey], stampId: created.id } });
      id[key] = created.id;
    };
    await stamp("w300", { name: "Mermaid 300", areaId: poland.id, issueKey: "warsaw", year: 1938, mi: "300", fi: "280", colnectId: "1133075" });
    // Its printed facts, its colour and the rest of its date (#3809).
    await prisma.stamp.update({
      where: { id: id.w300 },
      data: {
        denomination: "10 gr",
        perforation: "11½, line",
        issuedMonth: 5,
        issuedDay: 3,
        color: { create: { collectionId, name: "Red", sortOrder: 0 } },
      },
    });
    // A stamp's translated name (#3194), as an issue's is.
    await prisma.stampTranslation.create({ data: { stampId: id.w300, language: "pl", name: "Syrenka 300" } });
    await stamp("w300a", { name: "Mermaid 300a", areaId: poland.id, issueKey: "warsaw", year: 1938, mi: "300a", parentKey: "w300", subtypeId: variety.id });
    await stamp("w301", { name: "Mermaid 301", areaId: poland.id, issueKey: "warsaw", year: 1938, mi: "301", issueFormatId: sheet.id });
    await stamp("c1", { name: "Tower 1", areaId: gg.id, issueKey: "castles", year: 1940, mi: "1" });
    await stamp("c2", { name: "Tower 2", areaId: gg.id, issueKey: "castles", year: 1940, mi: "2" });
    await stamp("u900", { name: "Undated 900", areaId: poland.id, issueKey: "undated", year: null, mi: "900" });

    const checklist = async (key: string, name: string, issueKey: string | null, kind: string, stamps: string[]) => {
      id[key] = (
        await prisma.checklist.create({
          data: {
            collectionId,
            issueId: issueKey ? id[issueKey] : null,
            name,
            kind,
            stamps: { create: stamps.map((stampKey, sortOrder) => ({ stampId: id[stampKey], sortOrder })) },
          },
        })
      ).id;
    };
    // The collector's order, not the catalogue's: 301 before 300.
    await checklist("warsawSet", "Warsaw set", "warsaw", "standard", ["w301", "w300"]);
    await checklist("warsawFine", "Warsaw varieties", "warsaw", "specialised", ["w300a"]);
    await checklist("towers", "Towers and mermaids", null, "standard", ["c1", "w300"]);
    await prisma.checklistTranslation.create({ data: { checklistId: id.warsawSet, language: "pl", name: "Warszawa" } });

    const price = (stampKey: string, editionId: string, conditionId: string, currency: string, extra: Record<string, unknown>) =>
      prisma.stampCatalogPrice.create({
        data: { stampId: id[stampKey], catalogEditionId: editionId, conditionId, currency, ...extra },
      });
    await price("w300", mi2024.id, mnh.id, "EUR", { price: "12.50" });
    await price("w300", mi2024.id, used.id, "EUR", { mark: "nonexistent" });
    await price("w300", mi2024.id, mnh.id, "EUR", { price: "99", certificateStatusId: certified.id, formatId: block.id });
    await price("w300", mi2020.id, mnh.id, "EUR", { price: "10" });
    await price("c1", fi2023.id, used.id, "PLN", { price: "5" });
    await prisma.stampUnsettledPrice.create({
      data: { stampId: id.w300, catalogEditionId: mi2024.id, conditionId: mnh.id, currency: "EUR", price: "8" },
    });

    let itemNo = 0;
    const copy = (stampKey: string, conditionId: string, extra = {}) =>
      prisma.item.create({ data: { collectionId, itemNo: ++itemNo, stampId: id[stampKey], conditionId, ...extra } });
    await copy("w300", mnh.id);
    await copy("w300", mnh.id);
    await copy("w300", used.id);
    await copy("c1", used.id);
    // Gone: not held, so not counted.
    await copy("c1", used.id, { disposedAt: new Date() });

    // Somebody else's collection, with an area and a stamp of the same names.
    const otherArea = await prisma.collectionArea.create({ data: { collectionId: otherCollectionId, name: "Poland", sortOrder: 0 } });
    id.otherStamp = (
      await prisma.stamp.create({
        data: {
          collectionId: otherCollectionId,
          name: "Not yours",
          issuedYear: 1938,
          stampAreaLinks: { create: [{ collectionAreaId: otherArea.id, isPrimary: true }] },
        },
      })
    ).id;
    id.otherIssue = (
      await prisma.issue.create({
        data: { collectionId: otherCollectionId, issueNo: 1, collectionAreaId: otherArea.id, name: "Not yours either", year: 1938 },
      })
    ).id;

    token = (await createAssistantToken(userId, collectionId, { label: "export agent", scope: "read_write", kind: "agent" })).token;
    readOnlyToken = (
      await createAssistantToken(userId, collectionId, { label: "export agent, read", scope: "read", kind: "agent" })
    ).token;
    otherToken = (
      await createAssistantToken(otherUserId, otherCollectionId, { label: "other agent", scope: "read", kind: "agent" })
    ).token;
  });

  after(async () => {
    for (const collection of [collectionId, otherCollectionId]) {
      await prisma.agentFileLink.deleteMany({ where: { collectionId: collection } });
      await prisma.assistantToken.deleteMany({ where: { collectionId: collection } });
      await prisma.item.deleteMany({ where: { collectionId: collection } });
      await prisma.checklist.deleteMany({ where: { collectionId: collection } });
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
      await prisma.stampIssueFormat.deleteMany({ where: { collectionId: collection } });
      await prisma.collectionArea.deleteMany({ where: { collectionId: collection, parentId: { not: null } } });
      await prisma.collectionArea.deleteMany({ where: { collectionId: collection } });
      await prisma.catalogVendor.deleteMany({ where: { collectionId: collection } });
      await prisma.collection.deleteMany({ where: { id: collection } });
    }
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  // ── The answer ────────────────────────────────────────────────────────────

  describe("the answer", () => {
    it("is an address, an expiry and row counts — never the rows — for a read-only token", async () => {
      const before = Date.now();
      const answer = await exportOf({ area: "Poland", include: ["stamps", "issues", "checklists", "prices", "copies"] });
      assert.deepEqual(Object.keys(answer).sort(), ["expiresAt", "format", "rows", "url"]);
      assert.equal(answer.format, "jsonl");
      // Specialised checklists are left out unless asked for; the unsettled price is a price row.
      assert.deepEqual(answer.rows, { issues: 3, stamps: 6, checklists: 2, prices: 6, copies: 3 });
      const expires = new Date(answer.expiresAt).getTime();
      assert.ok(expires >= before + AGENT_FILE_LINK_TTL_MS - 1000 && expires <= Date.now() + AGENT_FILE_LINK_TTL_MS);
      assert.match(answer.url, /\/api\/files\/[A-Za-z0-9_-]{43}$/);
    });

    it("counts only the kinds asked for", async () => {
      const answer = await exportOf({ area: "Poland", include: ["stamps"] });
      assert.deepEqual(answer.rows, { stamps: 6 });
    });

    it("declares itself a read, so the registry and the document say a read token may call it", () => {
      const operation = OPERATIONS.find((op) => op.name === "export_catalogue");
      assert.deepEqual([operation?.method, operation?.path, operation?.writes], ["POST", "/catalogue-exports", false]);
      const document = buildOpenApiDocument(OPERATIONS, { appVersion: "test" }) as {
        paths: Record<string, Record<string, Record<string, unknown>>>;
      };
      const published = document.paths["/api/v1/catalogue-exports"]?.post;
      assert.equal(published?.operationId, "export_catalogue");
      assert.equal(published?.["x-stamporama-writes"], undefined);
    });

    it("is a tool a read-only connection can call through the MCP wrapper", async () => {
      const response = await MCP_POST(
        new NextRequest("http://localhost/api/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${readOnlyToken}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "export_catalogue", arguments: { issue_ids: [id.warsaw], include: ["stamps"] } },
          }),
        })
      );
      const body = (await response.json()) as { result?: { isError?: boolean; content: { type: string; text: string }[] } };
      assert.equal(response.status, 200);
      assert.notEqual(body.result?.isError, true, body.result?.content[0].text);
      const answer = JSON.parse(body.result!.content[0].text) as ExportAnswer;
      assert.deepEqual(answer.rows, { stamps: 3 });
      assert.equal((await follow(keyOf(answer.url))).status, 200);
    });
  });

  // ── The file ──────────────────────────────────────────────────────────────

  describe("the file", () => {
    it("carries an area with its sub-areas: issues, then stamps, then checklists, prices and copies", async () => {
      const { rows } = await fileOf({ area: "Poland", include: ["copies", "prices", "checklists", "stamps", "issues"] });
      // Whatever order `include` names them in, a row never refers to one further down the file.
      assert.deepEqual([...new Set(rows.map((row) => row.kind))], ["issue", "stamp", "checklist", "price", "copies"]);
      assert.deepEqual(
        rows.filter((row) => row.kind === "issue").map((row) => row.name),
        ["Warsaw", "Castles", "Undated"]
      );
      // By date of issue, then by the leading catalogue's number; the stamp with no year last.
      assert.deepEqual(stampNames(rows), ["Mermaid 300", "Mermaid 300a", "Mermaid 301", "Tower 1", "Tower 2", "Undated 900"]);
    });

    it("leaves the sub-areas out when sub_areas is false", async () => {
      const { answer, rows } = await fileOf({ area: "Poland", sub_areas: false, include: ["stamps", "issues", "checklists"] });
      assert.deepEqual(stampNames(rows), ["Mermaid 300", "Mermaid 300a", "Mermaid 301", "Undated 900"]);
      assert.deepEqual(rows.filter((row) => row.kind === "issue").map((row) => row.name), ["Warsaw", "Undated"]);
      // The checklist spanning issues holds Mermaid 300, so it is in; Castles' area is not asked for.
      assert.deepEqual(answer.rows, { issues: 2, stamps: 4, checklists: 2 });
    });

    it("states a stamp as list_stamps does, with its issue's id", async () => {
      const { rows } = await fileOf({ area: "Poland", include: ["stamps"] });
      const byId = new Map(rows.map((row) => [row.stampId, row]));
      const base = byId.get(id.w300)!;
      assert.equal(typeof base.stampNo, "number");
      assert.deepEqual(
        { ...base, stampNo: 0 },
        {
          kind: "stamp",
          stampId: id.w300,
          stampNo: 0,
          hasVariants: true,
          name: "Mermaid 300",
          translatedNames: { pl: "Syrenka 300" },
          issuedYear: 1938,
          issuedMonth: 5,
          issuedDay: 3,
          denomination: "10 gr",
          perforation: "11½, line",
          color: "Red",
          catalogNumbers: ["Mi·PL 300", "Fi 280"],
          colnectId: "1133075",
          issueId: id.warsaw,
          area: "Poland",
        }
      );
      const variant = byId.get(id.w300a)!;
      assert.equal(variant.parentStampId, id.w300);
      assert.equal(variant.hasVariants, false);
      assert.equal("colnectId" in variant, false, "a field with nothing to say is left out");
      for (const field of ["denomination", "perforation", "color", "watermark", "paper", "printing", "issuedMonth", "issuedDay"]) {
        assert.equal(field in variant, false, `${field}: a variant does not state its parent's`);
      }
      assert.equal("translatedNames" in variant, false, "a stamp without translated names says none");
      assert.equal(byId.get(id.w301)!.issueFormat, "Souvenir sheet");
      assert.deepEqual(byId.get(id.c1)!.catalogNumbers, ["Mi·GGX1"]);
      assert.equal(byId.get(id.c1)!.area, "Generalgouvernement");
      assert.equal("issuedYear" in byId.get(id.u900)!, false);
    });

    it("states an issue as list_issues names it", async () => {
      const { rows } = await fileOf({ area: "Generalgouvernement", include: ["issues"] });
      assert.equal(rows.length, 1);
      assert.equal(typeof rows[0].issueNo, "number");
      assert.deepEqual(
        { ...rows[0], issueNo: 0 },
        {
          kind: "issue",
          issueId: id.castles,
          issueNo: 0,
          name: "Castles",
          translatedNames: { pl: "Zamki" },
          year: 1940,
          area: "Generalgouvernement",
          catalogRanges: ["Mi·GGX1–5"],
          prefixes: ["Mi: GGX"],
          joinedPrefixes: ["Mi"],
        }
      );
    });

    it("states a checklist with every stamp on it, in the checklist's own order", async () => {
      const { rows } = await fileOf({ issue_ids: [id.warsaw], include: ["checklists"], include_specialised: true });
      assert.deepEqual(rows, [
        // Spanning issues first, as list_checklists reads; it holds a Warsaw stamp.
        { kind: "checklist", checklistId: id.towers, name: "Towers and mermaids", type: "standard", stampIds: [id.c1, id.w300] },
        {
          kind: "checklist",
          checklistId: id.warsawSet,
          issueId: id.warsaw,
          name: "Warsaw set",
          translatedNames: { pl: "Warszawa" },
          type: "standard",
          stampIds: [id.w301, id.w300],
        },
        { kind: "checklist", checklistId: id.warsawFine, issueId: id.warsaw, name: "Warsaw varieties", type: "specialised", stampIds: [id.w300a] },
      ]);
    });

    it("states the recorded prices, every edition named, marks and the unsettled price included", async () => {
      const { rows } = await fileOf({ issue_ids: [id.warsaw], include: ["prices"] });
      assert.deepEqual(rows, [
        { kind: "price", stampId: id.w300, edition: "Michel Polen 2024", condition: "Mint Never Hinged", amount: "12.50", currency: "EUR" },
        { kind: "price", stampId: id.w300, edition: "Michel Polen 2024", condition: "Used", mark: "nonexistent" },
        {
          kind: "price",
          stampId: id.w300,
          edition: "Michel Polen 2024",
          condition: "Mint Never Hinged",
          certificate: "Certified",
          format: "Block of four",
          amount: "99.00",
          currency: "EUR",
        },
        {
          kind: "price",
          stampId: id.w300,
          edition: "Michel Polen 2024",
          condition: "Mint Never Hinged",
          amount: "8.00",
          currency: "EUR",
          unsettled: true,
        },
        { kind: "price", stampId: id.w300, edition: "Michel Polen 2020", condition: "Mint Never Hinged", amount: "10.00", currency: "EUR" },
      ]);
    });

    it("narrows the prices to one edition, named or by id", async () => {
      const named = await fileOf({ area: "Poland", include: ["prices"], edition: "Michel Polen 2020" });
      assert.deepEqual(named.rows.map((row) => row.amount), ["10.00"]);
      const byId = await fileOf({ area: "Poland", include: ["prices"], edition: id.mi2024 });
      assert.equal(byId.answer.rows.prices, 4);
      const fischer = await fileOf({ area: "Poland", include: ["prices"], edition: "Fi 2023" });
      assert.deepEqual(fischer.rows, [
        { kind: "price", stampId: id.c1, edition: "Fischer 2023", condition: "Used", amount: "5.00", currency: "PLN" },
      ]);
    });

    it("counts held copies per stamp and condition, and names no copy", async () => {
      const { rows } = await fileOf({ area: "Poland", include: ["copies"] });
      assert.deepEqual(rows, [
        { kind: "copies", stampId: id.w300, condition: "Mint Never Hinged", copies: 2 },
        { kind: "copies", stampId: id.w300, condition: "Used", copies: 1 },
        { kind: "copies", stampId: id.c1, condition: "Used", copies: 1 },
      ]);
    });

    it("covers the issues named: themselves, the stamps filed under them and their checklists", async () => {
      const { answer, rows } = await fileOf({ issue_ids: [id.castles, id.undated], include: ["issues", "stamps", "checklists"] });
      assert.deepEqual(rows.filter((row) => row.kind === "issue").map((row) => row.name), ["Castles", "Undated"]);
      assert.deepEqual(stampNames(rows), ["Tower 1", "Tower 2", "Undated 900"]);
      assert.deepEqual(answer.rows, { issues: 2, stamps: 3, checklists: 1 });
    });

    it("covers a checklist: itself, the stamps on it and the issues they are filed under", async () => {
      const { rows } = await fileOf({ checklist_id: id.towers, include: ["issues", "stamps", "checklists", "copies"] });
      assert.deepEqual(rows.filter((row) => row.kind === "issue").map((row) => row.name), ["Warsaw", "Castles"]);
      assert.deepEqual(stampNames(rows), ["Mermaid 300", "Tower 1"]);
      assert.deepEqual(rows.filter((row) => row.kind === "checklist").map((row) => row.checklistId), [id.towers]);
      assert.equal(rows.filter((row) => row.kind === "copies").length, 3);
      // A checklist named is exported whatever its type.
      const fine = await fileOf({ checklist_id: id.warsawFine, include: ["checklists", "stamps"] });
      assert.deepEqual(fine.answer.rows, { stamps: 1, checklists: 1 });
    });

    it("narrows by a span of years: a stamp by its year of issue, an issue by its own", async () => {
      const { rows } = await fileOf({ area: "Poland", year_from: 1939, year_to: 1940, include: ["issues", "stamps"] });
      assert.deepEqual(rows.map((row) => row.name), ["Castles", "Tower 1", "Tower 2"]);
      const open = await fileOf({ area: "Poland", year_to: 1938, include: ["stamps"] });
      assert.deepEqual(stampNames(open.rows), ["Mermaid 300", "Mermaid 300a", "Mermaid 301"]);
    });

    it("writes one kind as a CSV table with a header, lists joined in a cell", async () => {
      const answer = await exportOf({ issue_ids: [id.warsaw], include: ["stamps"], format: "csv" });
      assert.equal(answer.format, "csv");
      const response = await follow(keyOf(answer.url));
      assert.equal(response.headers.get("content-type"), "text/csv; charset=utf-8");
      assert.match(response.headers.get("content-disposition") ?? "", /^attachment; filename="catalogue-export-\d{8}-\d{4}\.csv"$/);
      const lines = (await response.text()).split("\r\n");
      assert.equal(lines.pop(), "", "the file ends with a line break");
      assert.equal(lines[0], "stampId,stampNo,parentStampId,hasVariants,name,translatedNames,issuedYear,catalogNumbers,colnectId,issueFormat,issueId,area,denomination,perforation,color,watermark,paper,printing,issuedMonth,issuedDay");
      assert.equal(lines.length - 1, answer.rows.stamps);
      const [, stampNo] = lines[1].split(",");
      assert.equal(lines[1], `${id.w300},${stampNo},,true,Mermaid 300,"{""pl"":""Syrenka 300""}",1938,Mi·PL 300; Fi 280,1133075,,${id.warsaw},Poland,10 gr,"11½, line",Red,,,,5,3`);
      assert.equal(lines[2].split(",")[2], id.w300, "a variant names its parent");
    });

    it("writes a CSV of nothing as its header alone", async () => {
      const answer = await exportOf({ area: "Poland", year_from: 2100, include: ["prices"], format: "csv" });
      assert.deepEqual(answer.rows, { prices: 0 });
      const text = await (await follow(keyOf(answer.url))).text();
      assert.equal(text, "stampId,edition,condition,certificate,format,amount,currency,mark,unsettled\r\n");
    });

    it("serves a JSONL file as a download nothing may keep", async () => {
      const answer = await exportOf({ area: "Poland", include: ["stamps"] });
      const response = await follow(keyOf(answer.url));
      assert.equal(response.headers.get("content-type"), "application/x-ndjson; charset=utf-8");
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      assert.match(response.headers.get("content-disposition") ?? "", /\.jsonl"$/);
    });

    it("is written when the link is followed, so it holds the catalogue as it is then", async () => {
      const answer = await exportOf({ issue_ids: [id.undated], include: ["stamps"] });
      assert.deepEqual(answer.rows, { stamps: 1 });
      await prisma.stamp.update({ where: { id: id.u900 }, data: { name: "Renamed since" } });
      try {
        const rows = jsonl(await (await follow(keyOf(answer.url))).text());
        assert.deepEqual(stampNames(rows), ["Renamed since"]);
      } finally {
        await prisma.stamp.update({ where: { id: id.u900 }, data: { name: "Undated 900" } });
      }
    });
  });

  // ── Batches with no rows (#3782) ──────────────────────────────────────────

  describe("a file over several batches of stamps, some with no rows", () => {
    // Three batches: two full ones and a last one of a single stamp.
    const total = CATALOGUE_EXPORT_BATCH * 2 + 1;
    /** The area's stamps, in the order the file reads them. */
    let stampIds: string[] = [];
    let areaId: string;
    let conditionId: string;

    before(async () => {
      areaId = (await prisma.collectionArea.create({ data: { collectionId, name: "Bohemia", sortOrder: 1 } })).id;
      conditionId = (await prisma.stampCondition.findFirstOrThrow({ where: { collectionId, abbreviation: "MNH" } })).id;
      const made = await prisma.stamp.createManyAndReturn({
        data: Array.from({ length: total }, (_, i) => ({
          collectionId,
          name: `Hradčany ${i + 1}`,
          issuedYear: 1941,
          primaryCatalogSortKey: String(i + 1).padStart(6, "0"),
        })),
        select: { id: true, primaryCatalogSortKey: true },
      });
      stampIds = made
        .sort((a, b) => a.primaryCatalogSortKey!.localeCompare(b.primaryCatalogSortKey!))
        .map((row) => row.id);
      await prisma.stampCollectionArea.createMany({
        data: stampIds.map((stampId) => ({ stampId, collectionAreaId: areaId, isPrimary: true })),
      });
    });

    after(async () => {
      await prisma.item.deleteMany({ where: { stampId: { in: stampIds } } });
      await prisma.stamp.deleteMany({ where: { id: { in: stampIds } } });
      await prisma.collectionArea.delete({ where: { id: areaId } });
    });

    const recordPrice = (stampId: string) =>
      prisma.stampCatalogPrice.create({
        data: { stampId, catalogEditionId: id.mi2024, conditionId, currency: "EUR", price: "1" },
      });
    const holdCopy = (stampId: string, itemNo: number) =>
      prisma.item.create({ data: { collectionId, itemNo, stampId, conditionId } });
    const rowsOf = (rows: readonly Row[], kind: string) =>
      rows.filter((row) => row.kind === kind).map((row) => row.stampId);

    // A download that hangs fails its test at the time limit, not the run.
    const limit = { timeout: 30_000 };

    it("ends when no batch has a price or a copy", limit, async () => {
      const { rows } = await fileOf({ area: "Bohemia", include: ["prices", "copies"] });
      assert.deepEqual(rows, []);
    });

    it("carries every stamp and ends when the prices and copies after them are none", limit, async () => {
      const { rows } = await fileOf({ area: "Bohemia", include: ["stamps", "prices", "copies"] });
      assert.deepEqual(rowsOf(rows, "stamp"), stampIds);
    });

    it("carries the prices and copies of a later batch when those before it have none", limit, async () => {
      const last = stampIds[total - 1];
      await recordPrice(last);
      await holdCopy(last, 9001);
      const { rows } = await fileOf({ area: "Bohemia", include: ["prices", "copies"] });
      assert.deepEqual(rowsOf(rows, "price"), [last]);
      assert.deepEqual(rowsOf(rows, "copies"), [last]);
    });

    it("carries the prices and copies on both sides of a batch that has none", limit, async () => {
      const [first, last] = [stampIds[0], stampIds[total - 1]];
      await recordPrice(first);
      await holdCopy(first, 9002);
      const { rows } = await fileOf({ area: "Bohemia", include: ["prices", "copies"] });
      assert.deepEqual(rowsOf(rows, "price"), [first, last]);
      assert.deepEqual(rowsOf(rows, "copies"), [first, last]);
    });
  });

  // ── The link ──────────────────────────────────────────────────────────────

  describe("the link", () => {
    it("works once: the second request is told it was used, and gets no file", async () => {
      const answer = await exportOf({ area: "Poland", include: ["stamps"] });
      const key = keyOf(answer.url);
      const first = await follow(key);
      assert.equal(first.status, 200);
      await first.text();
      const second = await follow(key);
      assert.equal(second.status, 410);
      assert.equal(second.headers.get("cache-control"), "no-store");
      assert.match(((await second.json()) as { error: string }).error, /already used/);
    });

    it("serves one of two requests racing for it", async () => {
      const answer = await exportOf({ area: "Poland", include: ["stamps"] });
      const key = keyOf(answer.url);
      const statuses = (await Promise.all([follow(key), follow(key), follow(key)])).map((response) => response.status).sort();
      assert.deepEqual(statuses, [200, 410, 410]);
    });

    it("stops working when its quarter of an hour is up", async (t) => {
      const answer = await exportOf({ area: "Poland", include: ["stamps"] });
      const key = keyOf(answer.url);
      const keyHash = createHash("sha256").update(key, "utf8").digest("hex");
      // The clock moves past the link's time rather than the row into the past (#3144): an expired
      // row can be swept by any test file minting a link alongside this one, and then reads 404.
      t.mock.timers.enable({ apis: ["Date"], now: Date.now() + AGENT_FILE_LINK_TTL_MS + 1000 });
      const response = await follow(key);
      t.mock.timers.reset();
      assert.equal(response.status, 410);
      assert.match(((await response.json()) as { error: string }).error, /expired/);
      // And it was not spent by the attempt: it is refused for its time, not marked used.
      assert.equal((await prisma.agentFileLink.findUnique({ where: { keyHash } }))?.usedAt, null);
    });

    it("is stored as a hash: nothing in the row is the key", async () => {
      const answer = await exportOf({ area: "Poland", include: ["stamps"] });
      const key = keyOf(answer.url);
      const rows = await prisma.agentFileLink.findMany({ where: { collectionId } });
      assert.ok(rows.length > 0);
      assert.ok(!JSON.stringify(rows).includes(key), "the raw key is in the database");
      const keyHash = createHash("sha256").update(key, "utf8").digest("hex");
      const row = rows.find((candidate) => candidate.keyHash === keyHash);
      assert.ok(row, "the row is found by the key's SHA-256");
      assert.equal(row.purpose, "catalogue_export");
      assert.equal(row.usedAt, null);
    });

    it("refuses a key that was never minted, whatever its shape, without saying which", async () => {
      for (const key of ["A".repeat(43), "short", "A".repeat(42) + "!", "stmpa_" + "A".repeat(37)]) {
        const response = await follow(key);
        assert.equal(response.status, 404, key);
        assert.match(((await response.json()) as { error: string }).error, /not a file link/);
      }
    });

    it("takes no notice of a token sent with it, and needs none", async () => {
      const answer = await exportOf({ area: "Poland", include: ["stamps"] });
      // Somebody else's valid token changes nothing: the link's own row names the collection.
      const response = await follow(keyOf(answer.url), { authorization: `Bearer ${otherToken}` });
      assert.equal(response.status, 200);
      const rows = jsonl(await response.text());
      assert.equal(rows.length, 6);
      assert.ok(!rows.some((row) => row.stampId === id.otherStamp));
    });

    it("opens only its own collection: another collection's link reads another catalogue", async () => {
      const mine = await fileOf({ area: "Poland", include: ["stamps", "issues"] });
      assert.ok(!JSON.stringify(mine.rows).includes(id.otherStamp));
      assert.ok(!JSON.stringify(mine.rows).includes(id.otherIssue));
      const theirs = await exportOf({ area: "Poland", include: ["stamps"] }, otherToken);
      const rows = jsonl(await (await follow(keyOf(theirs.url))).text());
      assert.deepEqual(rows.map((row) => row.stampId), [id.otherStamp]);
    });

    it("cannot be pointed at another collection's issues or checklist when it is made", async () => {
      const issue = await refusedExport({ issue_ids: [id.warsaw, id.otherIssue], include: ["stamps"] });
      assert.equal(issue.status, 404);
      assert.match(issue.error.message, new RegExp(id.otherIssue));
      assert.ok(!issue.error.message.includes(id.warsaw), "the refusal names only what was not found");
      const checklist = await refusedExport({ checklist_id: id.towers, include: ["stamps"] }, otherToken);
      assert.equal(checklist.status, 404);
      assert.equal(await prisma.agentFileLink.count({ where: { collectionId: otherCollectionId, usedAt: null, spec: { contains: id.towers } } }), 0);
    });

    it("is not spent by a HEAD request", async () => {
      const answer = await exportOf({ area: "Poland", include: ["stamps"] });
      const head = await FILE_HEAD();
      assert.equal(head.status, 405);
      assert.equal(head.headers.get("allow"), "GET, PUT, POST");
      assert.equal((await follow(keyOf(answer.url))).status, 200);
    });

    it("is counted per address before the key is looked at", async () => {
      const address = { "x-forwarded-for": "203.0.113.77" };
      for (let i = 0; i < AGENT_FILE_LINK_LIMIT.limit; i++) {
        assert.equal((await follow("A".repeat(43), address)).status, 404);
      }
      const answer = await exportOf({ area: "Poland", include: ["stamps"] });
      const key = keyOf(answer.url);
      const limited = await follow(key, address);
      assert.equal(limited.status, 429);
      assert.ok(Number(limited.headers.get("retry-after")) > 0);
      // Refused before the claim, so the link is still good from an address that has not knocked.
      assert.equal((await follow(key, { "x-forwarded-for": "203.0.113.78" })).status, 200);
    });

    it("sweeps links past their time when the next one is made", async (t) => {
      // The old link runs out a minute from now, and the next one is made with the clock past that
      // (#3144): minted already expired, the row could be swept by a test file minting a link
      // alongside this one before this test looked at it. A minute ahead sweeps no link another
      // test is still using: those have most of their quarter of an hour left.
      const old = await mintAgentFileLink(
        { collectionId, purpose: "catalogue_export", spec: {} },
        new Date(Date.now() - AGENT_FILE_LINK_TTL_MS + 60_000)
      );
      const oldHash = createHash("sha256").update(old.key, "utf8").digest("hex");
      assert.ok(await prisma.agentFileLink.findUnique({ where: { keyHash: oldHash } }));
      t.mock.timers.enable({ apis: ["Date"], now: old.expiresAt.getTime() + 1000 });
      await exportOf({ area: "Poland", include: ["stamps"] });
      t.mock.timers.reset();
      assert.equal(await prisma.agentFileLink.findUnique({ where: { keyHash: oldHash } }), null);
    });

    it("serves nothing for a row whose spec this build cannot read, and still spends it", async () => {
      const odd = await mintAgentFileLink({ collectionId, purpose: "catalogue_export", spec: { scope: "everything" } });
      assert.equal((await follow(odd.key)).status, 404);
      assert.deepEqual(await claimAgentFileLink(odd.key), { ok: false, reason: "used" });
    });
  });

  // ── What a call may ask for ───────────────────────────────────────────────

  describe("what a call may ask for", () => {
    it("wants exactly one of area, issue_ids and checklist_id", async () => {
      const none = await refusedExport({ include: ["stamps"] });
      assert.equal(none.status, 400);
      assert.deepEqual(none.error.accepted, ["area", "issue_ids", "checklist_id"]);
      const two = await refusedExport({ area: "Poland", checklist_id: id.towers, include: ["stamps"] });
      assert.equal(two.status, 400);
      assert.match(two.error.message, /"area" and "checklist_id"/);
    });

    it("wants include, from its closed set", async () => {
      const missing = await refusedExport({ area: "Poland" });
      assert.equal(missing.status, 400);
      assert.deepEqual(missing.error.accepted, ["issues", "stamps", "checklists", "prices", "copies"]);
      const unknown = await refusedExport({ area: "Poland", include: ["stamps", "photos"] });
      assert.equal(unknown.status, 400);
      assert.match(unknown.error.message, /"photos"/);
    });

    it("refuses several kinds in one CSV, saying what to send instead", async () => {
      const refused = await refusedExport({ area: "Poland", include: ["stamps", "prices"], format: "csv" });
      assert.equal(refused.status, 400);
      assert.match(refused.error.message, /one kind of row/);
      assert.match(refused.error.message, /jsonl/);
    });

    it("refuses an unknown area, edition and format with the accepted values", async () => {
      const area = await refusedExport({ area: "Atlantis", include: ["stamps"] });
      assert.equal(area.status, 400);
      assert.ok(area.error.accepted?.includes("Poland"));
      const edition = await refusedExport({ area: "Poland", include: ["prices"], edition: "Yvert 1999" });
      assert.equal(edition.status, 400);
      assert.match(edition.error.message, /not a catalogue edition/);
      const stray = await refusedExport({ area: "Poland", include: ["stamps"], edition: "Michel Polen 2024" });
      assert.equal(stray.status, 400);
      assert.match(stray.error.message, /add "prices"/);
      const format = await refusedExport({ area: "Poland", include: ["stamps"], format: "xlsx" });
      assert.deepEqual(format.error.accepted, ["jsonl", "csv"]);
    });

    it("refuses years the wrong way round, and sub_areas without an area", async () => {
      const years = await refusedExport({ area: "Poland", year_from: 1950, year_to: 1940, include: ["stamps"] });
      assert.equal(years.status, 400);
      const sub = await refusedExport({ issue_ids: [id.warsaw], sub_areas: false, include: ["stamps"] });
      assert.equal(sub.status, 400);
      assert.match(sub.error.message, /"sub_areas" goes with "area"/);
    });

    it("makes no link when the call is refused", async () => {
      const before = await prisma.agentFileLink.count({ where: { collectionId } });
      await refusedExport({ area: "Atlantis", include: ["stamps"] });
      await refusedExport({ area: "Poland", include: ["stamps", "prices"], format: "csv" });
      assert.equal(await prisma.agentFileLink.count({ where: { collectionId } }), before);
    });

    it("is answered the same to a read_write token", async () => {
      const answer = await exportOf({ area: "Poland", include: ["stamps"] }, token);
      assert.deepEqual(answer.rows, { stamps: 6 });
    });

    it("needs a token to make a link: none, and a bad one, are refused", async () => {
      const none = await POST(
        new NextRequest("http://localhost/api/v1/catalogue-exports", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ area: "Poland", include: ["stamps"] }),
        }),
        { params: Promise.resolve({ path: ["catalogue-exports"] }) }
      );
      assert.equal(none.status, 401);
      const bad = await callExport("stmpa_not-a-token", { area: "Poland", include: ["stamps"] });
      assert.equal(bad.status, 401);
    });
  });
});
