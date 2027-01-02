import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { writeStampFacts } from "../../src/lib/stamps";
import { IMPORT_MAX_ROWS, STAMP_ATTRIBUTE_ROW_FIELDS, type ImportKind } from "../../src/lib/agent-api/imports";
import { POST } from "../../src/app/api/v1/[...path]/route";
import { GET as FILE_GET, PUT as FILE_PUT } from "../../src/app/api/files/[key]/route";

// **A file of stamp attributes (#3809) through the real routes with a real token.** The *Done when* as
// calls: an empty field is filled, a different value is kept and shown unless the row says `replace`,
// `clear` empties one; an unknown value, an impossible date, an unknown or a repeated stamp and a row
// with nothing to change are refused by row; a second apply writes nothing; a stamp changed after the
// preview is left alone; a revert puts back what there was; nothing else of the stamp nor its variants
// moves; and what an export writes the import takes. `agent-api-imports.test.ts` holds what every kind shares.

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
  unknownValues?: { field: string; count: number; values: string[] }[];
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

describe("a file of stamp attributes (#3809)", () => {
  let userId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let otherStampId: string;
  let otherColorId: string;
  let token: string;
  let michelId: string;
  let areaId: string;
  let red: string;
  let blue: string;
  let lozenges: string;
  let thin: string;
  let photogravure: string;

  const preview = (importId: string) => ok<Preview>(token, `/imports/${importId}/preview`);
  const apply = (importId: string) => ok<Applied>(token, `/imports/${importId}/apply`);
  const revert = (importId: string) => ok<Reverted>(token, `/imports/${importId}/revert`);
  const previewed = async (rows: readonly (string | Record<string, unknown>)[]) => {
    const created = await ok<Created>(token, "/imports", { kind: "stamp_attributes" satisfies ImportKind });
    const sent = await send(created.uploadUrl, fileOf(rows));
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    return { importId: created.importId, preview: await preview(created.importId) };
  };

  const stampOf = (data: Record<string, unknown> = {}) =>
    prisma.stamp.create({ data: { collectionId, ...data }, select: { id: true, stampNo: true } });
  const FACTS = {
    denomination: true,
    perforation: true,
    colorId: true,
    watermarkId: true,
    paperId: true,
    printingId: true,
    issuedYear: true,
    issuedMonth: true,
    issuedDay: true,
  } as const;
  const factsOf = (stampId: string) => prisma.stamp.findUniqueOrThrow({ where: { id: stampId }, select: FACTS });
  /** Everything of a stamp but what the file writes. */
  const restOf = (stampId: string) =>
    prisma.stamp.findUniqueOrThrow({
      where: { id: stampId },
      omit: FACTS,
      include: {
        catalogNumbers: { select: { catalogVendorId: true, number: true } },
        translations: { select: { language: true, name: true } },
        issueMemberships: { select: { issueId: true } },
        stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
      },
    });
  const NOTHING = {
    denomination: null,
    perforation: null,
    colorId: null,
    watermarkId: null,
    paperId: null,
    printingId: null,
    issuedYear: null,
    issuedMonth: null,
    issuedDay: null,
  };

  beforeEach(() => {
    resetRateLimits();
  });

  before(async () => {
    const makeUser = async (key: string) => {
      const created = `test-user-importattributes-${key}-${ts}`;
      await prisma.user.create({
        data: {
          id: created,
          name: `Test User importattributes-${key}-${ts}`,
          email: `test-importattributes-${key}-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      return created;
    };
    userId = await makeUser("a");
    const otherUserId = await makeUser("b");
    const makeCollection = async (slug: string, ownerId: string) =>
      (await prisma.collection.create({ data: { slug: `${slug}-${ts}`, name: slug, baseCurrency: "PLN", ownerId } })).id;
    collectionId = await makeCollection("col-importattributes", userId);
    otherCollectionId = await makeCollection("col-importattributes-other", otherUserId);
    red = (await prisma.stampColor.create({ data: { collectionId, name: "Red", sortOrder: 0 } })).id;
    blue = (await prisma.stampColor.create({ data: { collectionId, name: "Blue", sortOrder: 1 } })).id;
    lozenges = (await prisma.stampWatermark.create({ data: { collectionId, name: "Lozenges", sortOrder: 0 } })).id;
    thin = (await prisma.stampPaper.create({ data: { collectionId, name: "Thin paper", sortOrder: 0 } })).id;
    photogravure = (await prisma.stampPrinting.create({ data: { collectionId, name: "Photogravure", sortOrder: 0 } })).id;
    michelId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })).id;
    areaId = (
      await prisma.collectionArea.create({
        data: {
          collectionId,
          name: "Poland",
          primaryCatalogVendorId: michelId,
          collectionAreaVendors: { create: [{ catalogVendorId: michelId }] },
        },
      })
    ).id;
    otherStampId = (await prisma.stamp.create({ data: { collectionId: otherCollectionId, name: "Not yours" } })).id;
    otherColorId = (await prisma.stampColor.create({ data: { collectionId: otherCollectionId, name: "Olive", sortOrder: 0 } })).id;
    token = (await createAssistantToken(userId, collectionId, { label: "attributes import", scope: "read_write", kind: "agent" })).token;
  });

  after(async () => {
    for (const collection of [collectionId, otherCollectionId]) {
      await prisma.agentImport.deleteMany({ where: { collectionId: collection } });
      await prisma.agentFileLink.deleteMany({ where: { collectionId: collection } });
      await prisma.assistantToken.deleteMany({ where: { collectionId: collection } });
      await prisma.stamp.deleteMany({ where: { collectionId: collection } });
      await prisma.stampColor.deleteMany({ where: { collectionId: collection } });
      await prisma.stampWatermark.deleteMany({ where: { collectionId: collection } });
      await prisma.stampPaper.deleteMany({ where: { collectionId: collection } });
      await prisma.stampPrinting.deleteMany({ where: { collectionId: collection } });
      await prisma.collectionArea.deleteMany({ where: { collectionId: collection } });
      await prisma.catalogVendor.deleteMany({ where: { collectionId: collection } });
      await prisma.collection.deleteMany({ where: { id: collection } });
    }
    await prisma.user.deleteMany({ where: { id: { startsWith: "test-user-importattributes-" } } });
  });

  it("is a kind of import, as long as the others", async () => {
    const created = await ok<Created>(token, "/imports", { kind: "stamp_attributes" });
    assert.equal(created.maxRows, IMPORT_MAX_ROWS.stamp_attributes);
    assert.match(created.rowExample, /"denomination": "10 h", "perforation": "comb 11½", "color": "Red"/);
  });

  it("is previewed field by field, a wrong row refused on its own, and nothing is written", async () => {
    const empty = await stampOf();
    const mixed = await stampOf({ perforation: "11½", colorId: blue });
    const same = await stampOf({ denomination: "10 h", colorId: red });
    const keeps = await stampOf({ colorId: blue });
    const replaced = await stampOf({ colorId: blue, issuedMonth: 5 });
    const cleared = await stampOf({ colorId: blue, paperId: thin });
    const bad = await Promise.all(Array.from({ length: 5 }, () => stampOf()));

    const { preview: answer } = await previewed([
      { stampId: empty.id, denomination: "10 h", perforation: "comb 11½", color: "red", issuedYear: 1919, issuedMonth: 7, issuedDay: 1 },
      { stampNo: mixed.stampNo, denomination: "20 h", perforation: "12", color: "Blue" },
      { stampId: same.id, denomination: "10 h", color: red },
      { stampId: keeps.id, color: "Red" },
      { stampId: replaced.id, color: "Red", issuedMonth: 7, replace: true },
      { stampId: cleared.id, clear: ["color", "watermark"] },
      { stampId: bad[0].id, color: "Carmine", paper: "Thick paper" },
      { stampId: bad[1].id, color: "carmine" },
      { stampId: bad[2].id, issuedMonth: 13 },
      { stampId: bad[3].id, issuedDay: 32 },
      { stampId: bad[4].id },
      { stampId: "no-such-stamp", color: "Red" },
      { stampId: otherStampId, color: "Red" },
      { stampNo: empty.stampNo, color: "Blue" },
      { stampId: bad[4].id, color: otherColorId },
    ]);
    assert.deepEqual(
      { rows: answer.rows, write: answer.write, unchanged: answer.unchanged, refused: answer.refused, conflicts: answer.conflicts },
      { rows: 15, write: 4, unchanged: 2, refused: 9, conflicts: 0 }
    );
    const byLine = new Map(answer.problems.map((problem) => [problem.line, problem]));
    assert.match(byLine.get(7)!.reason, /"Carmine" is not a color.*"Thick paper" is not a paper/);
    assert.deepEqual(byLine.get(7)!.accepted, ["Red", "Blue"]);
    assert.match(byLine.get(9)!.reason, /"issuedMonth" must be between 1 and 12/);
    assert.match(byLine.get(10)!.reason, /"issuedDay" must be between 1 and 31/);
    assert.match(byLine.get(11)!.reason, /nothing to change/);
    assert.match(byLine.get(12)!.reason, /No stamp with id/);
    assert.match(byLine.get(13)!.reason, /No stamp with id/);
    assert.match(byLine.get(14)!.reason, /same stamp as line 1/);
    assert.ok(byLine.has(15), "another collection's colour is not one here");
    assert.deepEqual(answer.unknownValues, [
      { field: "color", count: 2, values: ["Carmine", otherColorId] },
      { field: "paper", count: 1, values: ["Thick paper"] },
    ]);

    const result = await resultOf(answer.resultUrl);
    const line = (n: number) => result.find((row) => row.line === n)!;
    assert.deepEqual(line(1), {
      line: 1,
      status: "write",
      stampId: empty.id,
      stampNo: empty.stampNo,
      denomination: "10 h",
      perforation: "comb 11½",
      color: "Red",
      issuedYear: 1919,
      issuedMonth: 7,
      issuedDay: 1,
    });
    assert.equal(line(2).status, "write", "the empty denomination is filled");
    assert.deepEqual(line(2).current, { perforation: "11½" });
    assert.match(line(2).reason!, /already has the perforation "11½", which is left as it is/);
    assert.equal(line(3).status, "unchanged");
    assert.equal(line(3).reason, undefined);
    assert.equal(line(4).status, "unchanged");
    assert.deepEqual(line(4).current, { color: "Blue" });
    assert.deepEqual(line(5).before, { color: "Blue", issuedMonth: 5 });
    assert.equal(line(6).color, null);
    assert.deepEqual(line(6).before, { color: "Blue" });

    assert.deepEqual(await factsOf(empty.id), NOTHING);
    assert.equal(await prisma.stampColor.count({ where: { collectionId } }), 2, "nothing is added to a dictionary");
  });

  it("takes a value added to the dictionary since, when the import is previewed again", async () => {
    const stamp = await stampOf();
    const { importId, preview: first } = await previewed([{ stampId: stamp.id, color: "Green" }]);
    assert.equal(first.refused, 1);
    const green = await prisma.stampColor.create({ data: { collectionId, name: "Green", sortOrder: 2 } });
    const second = await preview(importId);
    assert.deepEqual({ write: second.write, unknown: second.unknownValues }, { write: 1, unknown: [] });
    assert.equal((await apply(importId)).written, 1);
    assert.equal((await factsOf(stamp.id)).colorId, green.id);
  });

  it("is applied once, moves nothing else of the stamp nor its variants, and is reverted to what there was", async () => {
    const full = await stampOf({
      name: "Eagle",
      colnectId: `78${ts}`,
      inscriptions: "POCZTA POLSKA",
      issuedYear: 1919,
      perforation: "11½",
      colorId: blue,
      paperId: thin,
      widthMm: 21.5,
      heightMm: 25.5,
      translations: { create: [{ language: "pl", name: "Orzeł" }] },
      catalogNumbers: { create: [{ catalogVendorId: michelId, number: "9112a" }] },
      stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
      primaryCatalogSortKey: "0000009112a",
    });
    const variant = await stampOf({ parentId: full.id, perforation: "10" });
    const replaced = await stampOf({ colorId: blue, issuedMonth: 5 });
    const before = await Promise.all([full.id, variant.id, replaced.id].map(factsOf));
    const rest = await Promise.all([full.id, variant.id, replaced.id].map(restOf));

    const { importId } = await previewed([
      { stampId: full.id, denomination: "10 h", perforation: "12", watermark: "Lozenges", printing: "Photogravure", issuedMonth: 7, issuedDay: 1, clear: ["paper"] },
      { stampId: replaced.id, color: "Red", issuedMonth: 7, replace: true },
    ]);
    const applied = await apply(importId);
    assert.deepEqual(
      { complete: applied.complete, written: applied.written, refused: applied.refused, changed: applied.changedSincePreview },
      { complete: true, written: 2, refused: 0, changed: 0 }
    );
    const after = {
      denomination: "10 h",
      perforation: "11½",
      colorId: blue,
      watermarkId: lozenges,
      paperId: null,
      printingId: photogravure,
      issuedYear: 1919,
      issuedMonth: 7,
      issuedDay: 1,
    };
    assert.deepEqual(await factsOf(full.id), after, "the perforation that was there is kept");
    assert.deepEqual(await factsOf(replaced.id), { ...NOTHING, colorId: red, issuedMonth: 7 });
    assert.deepEqual(await factsOf(variant.id), before[1], "a variant does not take its parent's");
    assert.deepEqual(await Promise.all([full.id, variant.id, replaced.id].map(restOf)), rest);

    // The collector's change after the import: a second apply does not write over it.
    await prisma.stamp.update({ where: { id: replaced.id }, data: { colorId: null } });
    assert.equal((await apply(importId)).written, 2, "the same counts");
    assert.equal((await factsOf(replaced.id)).colorId, null, "and nothing written a second time");
    await prisma.stamp.update({ where: { id: replaced.id }, data: { colorId: red } });

    const reverted = await revert(importId);
    assert.deepEqual(
      { complete: reverted.complete, reverted: reverted.reverted, changed: reverted.changedSinceImport, refused: reverted.refused },
      { complete: true, reverted: 2, changed: 0, refused: 0 }
    );
    assert.deepEqual(await Promise.all([full.id, variant.id, replaced.id].map(factsOf)), before);
    assert.deepEqual(await Promise.all([full.id, variant.id, replaced.id].map(restOf)), rest);
  });

  it("leaves alone a stamp changed after the preview or after the import, and goes on with the others", async () => {
    const [moved, written, already, aside] = await Promise.all([stampOf(), stampOf(), stampOf(), stampOf()]);
    const { importId } = await previewed([
      { stampId: moved.id, color: "Red", denomination: "5 h" },
      { stampId: written.id, color: "Red", denomination: "5 h" },
      { stampId: already.id, color: "Red" },
      { stampId: aside.id, color: "Red" },
    ]);
    await prisma.stamp.update({ where: { id: moved.id }, data: { colorId: blue } });
    await prisma.stamp.update({ where: { id: already.id }, data: { colorId: red } });
    // A field the row does not name is no change of what it writes.
    await prisma.stamp.update({ where: { id: aside.id }, data: { perforation: "imperf" } });
    const applied = await apply(importId);
    assert.deepEqual(
      { written: applied.written, unchanged: applied.unchanged, changed: applied.changedSincePreview },
      { written: 2, unchanged: 1, changed: 1 }
    );
    assert.match(applied.problems[0].reason, /The stamp's colour held nothing at the preview and holds "Blue" now/);
    assert.deepEqual(await factsOf(moved.id), { ...NOTHING, colorId: blue }, "no part of the row is written");
    assert.deepEqual(await factsOf(aside.id), { ...NOTHING, colorId: red, perforation: "imperf" });

    await prisma.stamp.update({ where: { id: written.id }, data: { denomination: "6 h" } });
    const reverted = await revert(importId);
    assert.deepEqual({ reverted: reverted.reverted, changed: reverted.changedSinceImport }, { reverted: 1, changed: 1 });
    assert.match(reverted.problems[0].reason, /The stamp's denomination was set to "5 h" by the import and holds "6 h" now/);
    assert.deepEqual(await factsOf(written.id), { ...NOTHING, colorId: red, denomination: "6 h" });
  });

  it("writes nothing over a stamp changed between the read and the write", async () => {
    const stamp = await stampOf({ colorId: blue, perforation: "12" });
    const before = await factsOf(stamp.id);
    assert.equal(await writeStampFacts(userId, collectionId, stamp.id, { colorId: red, perforation: "14" }, { colorId: null, perforation: "12" }), false);
    assert.deepEqual(await factsOf(stamp.id), before, "one of the two had moved, so neither is written");
    assert.equal(await writeStampFacts(userId, collectionId, stamp.id, { colorId: red, perforation: "14" }, { colorId: blue, perforation: "12" }), true);
    assert.deepEqual(await factsOf(stamp.id), { ...before, colorId: red, perforation: "14" });
  });

  it("refuses a row whose dictionary value was deleted meanwhile, saying which", async () => {
    const wanted = await prisma.stampColor.create({ data: { collectionId, name: "Violet", sortOrder: 8 } });
    const former = await prisma.stampPaper.create({ data: { collectionId, name: "Laid paper", sortOrder: 9 } });
    const [first, second] = [await stampOf(), await stampOf({ paperId: former.id })];
    const { importId } = await previewed([
      { stampId: first.id, color: "Violet" },
      { stampId: second.id, paper: "Thin paper", replace: true },
    ]);
    await prisma.stampColor.delete({ where: { id: wanted.id } });
    const applied = await apply(importId);
    assert.deepEqual({ written: applied.written, refused: applied.refused }, { written: 1, refused: 1 });
    assert.match(applied.problems[0].reason, /The colour "Violet" has been deleted since the preview/);

    await prisma.stampPaper.delete({ where: { id: former.id } });
    const reverted = await revert(importId);
    assert.deepEqual({ reverted: reverted.reverted, refused: reverted.refused }, { reverted: 0, refused: 1 });
    assert.match(reverted.problems[0].reason, /The paper "Laid paper", which the stamp had before the import, has been deleted since/);
    assert.equal((await factsOf(second.id)).paperId, thin);
  });

  it("takes the values an export writes, as they are written", async () => {
    const source = await stampOf({
      denomination: '10 h "on" 20 h',
      perforation: "11½, line",
      colorId: red,
      watermarkId: lozenges,
      paperId: thin,
      printingId: photogravure,
      issuedYear: 1919,
      issuedMonth: 7,
      issuedDay: 1,
      stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
    });
    const target = await stampOf();
    const exported = await ok<{ url: string }>(token, "/catalogue-exports", { area: "Poland", include: ["stamps"] });
    const row = (await resultOf(exported.url)).find((entry) => entry.stampId === source.id)! as Record<string, unknown>;
    const values = Object.fromEntries(STAMP_ATTRIBUTE_ROW_FIELDS.map((field) => [field, row[field]]));
    assert.deepEqual(Object.values(values).filter((value) => value === undefined), [], "the export carries every field");

    const { importId, preview: answer } = await previewed([{ stampId: target.id, ...values }, { stampId: source.id, ...values }]);
    assert.deepEqual({ write: answer.write, unchanged: answer.unchanged }, { write: 1, unchanged: 1 });
    assert.equal((await apply(importId)).written, 1);
    assert.deepEqual(await factsOf(target.id), await factsOf(source.id));
  });
});
