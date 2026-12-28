import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { IMPORT_MAX_ROWS, type ImportKind } from "../../src/lib/agent-api/imports";
import { POST } from "../../src/app/api/v1/[...path]/route";
import { GET as FILE_GET, PUT as FILE_PUT } from "../../src/app/api/files/[key]/route";

// **A file of issue formats (#3728) through the real routes with a real token.** The *Done when* as
// calls: a stamp without an issue format gets one, a different one is replaced and named under
// `before`, one that is there already is `unchanged`; `none`, an unknown format, an unknown stamp and
// a repeated stamp are refused by row; a second apply writes nothing; a stamp changed after the
// preview is left alone; a revert puts back the previous format or its absence; and nothing else of
// the stamp moves. `agent-api-imports.test.ts` holds what every kind shares.

const ts = Date.now();

interface Created {
  importId: string;
  uploadUrl: string;
  maxRows: number;
  rowExample: string;
}

interface Preview {
  rows: number;
  write: number;
  unchanged: number;
  refused: number;
  conflicts: number;
  problems: { line: number; status: string; reason: string; accepted?: string[] }[];
  resultUrl: string;
}

interface Applied {
  complete: boolean;
  written: number;
  unchanged: number;
  changedSincePreview: number;
  refused: number;
  problems: { line: number; outcome: string; reason: string }[];
  resultUrl: string;
}

interface Reverted {
  complete: boolean;
  reverted: number;
  unchanged: number;
  changedSinceImport: number;
  refused: number;
  problems: { line: number; outcome: string; reason: string }[];
}

type ResultRow = { line: number; status: string; reason?: string; outcome?: string } & Record<string, unknown>;

async function ok<T>(token: string, path: string, body: unknown = {}): Promise<T> {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await POST(request, { params: Promise.resolve({ path: path.split("/").filter(Boolean) }) });
  const answer = (await response.json()) as unknown;
  assert.equal(response.status, 200, `POST ${path} → ${JSON.stringify(answer)}`);
  return answer as T;
}

function keyOf(url: string): string {
  const match = /\/api\/files\/([A-Za-z0-9_-]+)$/.exec(url);
  assert.ok(match, `${url} is not a file link`);
  return match[1];
}

async function send(url: string, file: string) {
  const key = keyOf(url);
  const request = new NextRequest(`http://localhost/api/files/${key}`, { method: "PUT", body: file });
  const response = await FILE_PUT(request, { params: Promise.resolve({ key }) });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function resultOf(url: string): Promise<ResultRow[]> {
  const key = keyOf(url);
  const response = await FILE_GET(new NextRequest(`http://localhost/api/files/${key}`, { method: "GET" }), {
    params: Promise.resolve({ key }),
  });
  assert.equal(response.status, 200);
  return (await response.text())
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as ResultRow);
}

const fileOf = (rows: readonly (string | Record<string, unknown>)[]) =>
  `${rows.map((row) => (typeof row === "string" ? row : JSON.stringify(row))).join("\n")}\n`;

describe("a file of issue formats (#3728)", () => {
  let userId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let otherStampId: string;
  let otherFormatId: string;
  let token: string;
  let michelId: string;
  let sheet: string;
  let pane: string;

  const create = (kind: ImportKind = "issue_formats") => ok<Created>(token, "/imports", { kind });
  const preview = (importId: string) => ok<Preview>(token, `/imports/${importId}/preview`);
  const apply = (importId: string) => ok<Applied>(token, `/imports/${importId}/apply`);
  const revert = (importId: string) => ok<Reverted>(token, `/imports/${importId}/revert`);
  const previewed = async (rows: readonly (string | Record<string, unknown>)[], kind: ImportKind = "issue_formats") => {
    const created = await create(kind);
    const sent = await send(created.uploadUrl, fileOf(rows));
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    return { importId: created.importId, preview: await preview(created.importId) };
  };

  const formatNamed = async (name: string, abbreviation: string) =>
    (await prisma.stampIssueFormat.create({ data: { collectionId, name, abbreviation, sortOrder: 50 } })).id;
  const stampOf = async (issueFormatId: string | null, data: { parentId?: string } = {}) =>
    prisma.stamp.create({ data: { collectionId, issueFormatId, ...data }, select: { id: true, stampNo: true } });
  const formatOf = async (stampId: string) =>
    (await prisma.stamp.findUniqueOrThrow({ where: { id: stampId }, select: { issueFormatId: true } })).issueFormatId;
  /** Everything of a stamp but its issue format. */
  const restOf = (stampId: string) =>
    prisma.stamp.findUniqueOrThrow({
      where: { id: stampId },
      omit: { issueFormatId: true },
      include: {
        catalogNumbers: { select: { catalogVendorId: true, number: true } },
        translations: { select: { language: true, name: true } },
        issueMemberships: { select: { issueId: true } },
      },
    });

  beforeEach(() => {
    resetRateLimits();
  });

  before(async () => {
    const makeUser = async (key: string) => {
      const created = `test-user-importformats-${key}-${ts}`;
      await prisma.user.create({
        data: {
          id: created,
          name: `Test User importformats-${key}-${ts}`,
          email: `test-importformats-${key}-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      return created;
    };
    userId = await makeUser("a");
    const otherUserId = await makeUser("b");
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-importformats-${ts}`, name: "Formats from a file", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-importformats-other-${ts}`, name: "Somebody else's", baseCurrency: "EUR", ownerId: otherUserId },
      })
    ).id;
    sheet = await formatNamed("Souvenir sheet", "Bl");
    pane = await formatNamed("Booklet pane", "H-Bl");
    michelId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })).id;
    await prisma.collectionArea.create({
      data: {
        collectionId,
        name: "Poland",
        primaryCatalogVendorId: michelId,
        collectionAreaVendors: { create: [{ catalogVendorId: michelId }] },
      },
    });
    otherStampId = (await prisma.stamp.create({ data: { collectionId: otherCollectionId, name: "Not yours" } })).id;
    otherFormatId = (
      await prisma.stampIssueFormat.create({ data: { collectionId: otherCollectionId, name: "Coil", abbreviation: "R", sortOrder: 0 } })
    ).id;
    token = (await createAssistantToken(userId, collectionId, { label: "formats import", scope: "read_write", kind: "agent" })).token;
  });

  after(async () => {
    for (const collection of [collectionId, otherCollectionId]) {
      await prisma.agentImport.deleteMany({ where: { collectionId: collection } });
      await prisma.agentFileLink.deleteMany({ where: { collectionId: collection } });
      await prisma.assistantToken.deleteMany({ where: { collectionId: collection } });
      await prisma.issue.deleteMany({ where: { collectionId: collection } });
      await prisma.stamp.deleteMany({ where: { collectionId: collection } });
      await prisma.stampIssueFormat.deleteMany({ where: { collectionId: collection } });
      await prisma.collectionArea.deleteMany({ where: { collectionId: collection } });
      await prisma.catalogVendor.deleteMany({ where: { collectionId: collection } });
      await prisma.collection.deleteMany({ where: { id: collection } });
    }
    await prisma.user.deleteMany({ where: { id: { startsWith: "test-user-importformats-" } } });
  });

  it("is a kind of import, as long as the others", async () => {
    const created = await create();
    assert.equal(created.maxRows, IMPORT_MAX_ROWS.issue_formats);
    assert.equal(created.rowExample, '{"stampId": "cmb1x…", "issueFormat": "Souvenir sheet"}');
  });

  it("is previewed on update_stamps' rules, a wrong row refused on its own, and nothing is written", async () => {
    const bare = await stampOf(null);
    const other = await stampOf(pane);
    const same = await stampOf(sheet);
    const byId = await stampOf(null);
    const [unknown, none, empty, foreign] = [await stampOf(pane), await stampOf(pane), await stampOf(pane), await stampOf(null)];

    const { preview: answer } = await previewed([
      { stampId: bare.id, issueFormat: "souvenir sheet" },
      { stampNo: other.stampNo, issueFormat: "Bl" },
      { stampId: same.id, issueFormat: "Souvenir sheet" },
      { stampId: byId.id, issueFormat: pane },
      { stampId: unknown.id, issueFormat: "Coil" },
      { stampId: none.id, issueFormat: "none" },
      { stampId: empty.id, issueFormat: "" },
      { stampId: "no-such-stamp", issueFormat: "Bl" },
      { stampId: otherStampId, issueFormat: "Bl" },
      { stampNo: bare.stampNo, issueFormat: "Booklet pane" },
      { stampId: foreign.id, issueFormat: otherFormatId },
    ]);
    assert.deepEqual(
      { rows: answer.rows, write: answer.write, unchanged: answer.unchanged, refused: answer.refused, conflicts: answer.conflicts },
      { rows: 11, write: 3, unchanged: 1, refused: 7, conflicts: 0 }
    );
    const byLine = new Map(answer.problems.map((problem) => [problem.line, problem]));
    assert.match(byLine.get(5)!.reason, /"Coil"/);
    assert.deepEqual(byLine.get(5)!.accepted, ["Souvenir sheet (Bl)", "Booklet pane (H-Bl)"]);
    assert.match(byLine.get(6)!.reason, /an ordinary stamp.*`update_stamps` with `issue_format=none`/);
    assert.match(byLine.get(7)!.reason, /"issueFormat" is empty.*`update_stamps`/);
    assert.match(byLine.get(8)!.reason, /No stamp with id/);
    assert.match(byLine.get(9)!.reason, /No stamp with id/);
    assert.match(byLine.get(10)!.reason, /same stamp as line 1/);
    assert.ok(byLine.has(11), "another collection's issue format is not one here");

    const result = await resultOf(answer.resultUrl);
    const line = (n: number) => result.find((row) => row.line === n)!;
    assert.deepEqual(line(1), { line: 1, status: "write", stampId: bare.id, stampNo: bare.stampNo, issueFormat: "Souvenir sheet" });
    assert.deepEqual(line(2), {
      line: 2,
      status: "write",
      stampId: other.id,
      stampNo: other.stampNo,
      issueFormat: "Souvenir sheet",
      before: { issueFormat: "Booklet pane" },
    });
    assert.equal(line(3).status, "unchanged");
    assert.equal(line(4).issueFormat, "Booklet pane");

    assert.equal(await formatOf(bare.id), null);
    assert.equal(await formatOf(other.id), pane);
    assert.equal(await prisma.stampIssueFormat.count({ where: { collectionId } }), 2, "nothing is added to the dictionary");
  });

  it("is applied once, moves nothing else of the stamp nor its variants, and is reverted to what there was", async () => {
    const bare = await stampOf(null);
    const other = await stampOf(pane);
    const same = await stampOf(sheet);
    const variant = await stampOf(null, { parentId: bare.id });
    await prisma.stamp.update({
      where: { id: bare.id },
      data: {
        name: "Eagle",
        issuedYear: 1938,
        issuedMonth: 5,
        issuedDay: 3,
        colnectId: `77${ts}`,
        translations: { create: [{ language: "pl", name: "Orzeł" }] },
        catalogNumbers: { create: [{ catalogVendorId: michelId, number: "9012a" }] },
        // Derived from the number by every write of the stamp; a row created here by hand has it too.
        primaryCatalogSortKey: "0000009012a",
      },
    });
    const rest = [await restOf(bare.id), await restOf(other.id), await restOf(variant.id)];

    const { importId, preview: answer } = await previewed([
      { stampId: bare.id, issueFormat: "Souvenir sheet" },
      { stampId: other.id, issueFormat: "Souvenir sheet" },
      { stampId: same.id, issueFormat: "Souvenir sheet" },
      { stampId: bare.id, issueFormat: "Souvenir sheet" },
    ]);
    assert.deepEqual({ write: answer.write, unchanged: answer.unchanged, refused: answer.refused }, { write: 2, unchanged: 1, refused: 1 });

    const applied = await apply(importId);
    assert.deepEqual(
      { complete: applied.complete, written: applied.written, refused: applied.refused, changed: applied.changedSincePreview },
      { complete: true, written: 2, refused: 0, changed: 0 }
    );
    assert.deepEqual([await formatOf(bare.id), await formatOf(other.id), await formatOf(same.id)], [sheet, sheet, sheet]);
    assert.equal(await formatOf(variant.id), null, "a variant does not take its parent's");
    assert.deepEqual([await restOf(bare.id), await restOf(other.id), await restOf(variant.id)], rest);

    // The collector's change after the import: a second apply does not write over it.
    await prisma.stamp.update({ where: { id: other.id }, data: { issueFormatId: null } });
    const again = await apply(importId);
    assert.equal(again.written, 2, "the same counts");
    assert.equal(await formatOf(other.id), null, "and nothing written a second time");
    await prisma.stamp.update({ where: { id: other.id }, data: { issueFormatId: sheet } });

    const reverted = await revert(importId);
    assert.deepEqual(
      { complete: reverted.complete, reverted: reverted.reverted, changed: reverted.changedSinceImport, refused: reverted.refused },
      { complete: true, reverted: 2, changed: 0, refused: 0 }
    );
    assert.equal(await formatOf(bare.id), null, "back to an ordinary stamp");
    assert.equal(await formatOf(other.id), pane, "back to the one it had");
    assert.equal(await formatOf(same.id), sheet, "never written, so never reverted");
    assert.deepEqual([await restOf(bare.id), await restOf(other.id), await restOf(variant.id)], rest);
  });

  it("leaves alone a stamp changed after the preview or after the import, and goes on with the others", async () => {
    const [moved, kept, already] = [await stampOf(null), await stampOf(null), await stampOf(null)];
    const { importId } = await previewed([
      { stampId: moved.id, issueFormat: "Souvenir sheet" },
      { stampId: kept.id, issueFormat: "Souvenir sheet" },
      { stampId: already.id, issueFormat: "Souvenir sheet" },
    ]);
    await prisma.stamp.update({ where: { id: moved.id }, data: { issueFormatId: pane } });
    await prisma.stamp.update({ where: { id: already.id }, data: { issueFormatId: sheet } });
    const applied = await apply(importId);
    assert.deepEqual(
      { written: applied.written, unchanged: applied.unchanged, changed: applied.changedSincePreview },
      { written: 1, unchanged: 1, changed: 1 }
    );
    assert.match(applied.problems[0].reason, /The stamp's issue format held nothing at the preview and holds "Booklet pane" now/);
    assert.equal(await formatOf(moved.id), pane);

    await prisma.stamp.update({ where: { id: kept.id }, data: { issueFormatId: pane } });
    const reverted = await revert(importId);
    assert.deepEqual({ reverted: reverted.reverted, changed: reverted.changedSinceImport }, { reverted: 0, changed: 1 });
    assert.match(reverted.problems[0].reason, /The stamp's issue format was set to "Souvenir sheet" by the import and holds "Booklet pane" now/);
    assert.equal(await formatOf(kept.id), pane);
  });

  it("refuses a row whose issue format was deleted meanwhile, saying which", async () => {
    const [wanted, former] = [await formatNamed("Coil stamp", "CS"), await formatNamed("Imprint block", "IB")];
    const [first, second] = [await stampOf(null), await stampOf(former)];
    const { importId } = await previewed([
      { stampId: first.id, issueFormat: "Coil stamp" },
      { stampId: second.id, issueFormat: "Souvenir sheet" },
    ]);
    await prisma.stampIssueFormat.delete({ where: { id: wanted } });
    const applied = await apply(importId);
    assert.deepEqual({ written: applied.written, refused: applied.refused }, { written: 1, refused: 1 });
    assert.match(applied.problems[0].reason, /The issue format "Coil stamp" has been deleted since the preview/);

    // No stamp carries the former one any more, so Settings lets it go.
    await prisma.stampIssueFormat.delete({ where: { id: former } });
    const reverted = await revert(importId);
    assert.deepEqual({ reverted: reverted.reverted, refused: reverted.refused }, { reverted: 0, refused: 1 });
    assert.match(reverted.problems[0].reason, /The issue format "Imprint block", which the stamp had before the import, has been deleted since/);
    assert.equal(await formatOf(second.id), sheet);
  });

  it("takes the stampIds of an issues import's result file, and its revert leaves the issues", async () => {
    const issues = await previewed([{ area: "Poland", year: 1960, name: `Sheets ${ts}`, catalogNumbers: ["Mi: 7001-7003"] }], "issues");
    const made = await apply(issues.importId);
    const stampIds = (await resultOf(made.resultUrl)).flatMap((row) => row.stampIds as string[]);
    assert.equal(stampIds.length, 3);

    const { importId, preview: answer } = await previewed(stampIds.map((stampId) => ({ stampId, issueFormat: "Bl" })));
    assert.equal(answer.write, 3);
    assert.equal((await apply(importId)).written, 3);
    assert.deepEqual(await Promise.all(stampIds.map(formatOf)), [sheet, sheet, sheet]);

    assert.equal((await revert(importId)).reverted, 3);
    assert.deepEqual(await Promise.all(stampIds.map(formatOf)), [null, null, null]);
    assert.equal(await prisma.issue.count({ where: { collectionId, name: `Sheets ${ts}` } }), 1);
  });
});
