import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createItem } from "../../src/lib/holdings/copies";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { IMPORT_MAX_ROWS, readIssueStampsPayload, readStampVariantsPayload, type ImportKind } from "../../src/lib/agent-api/imports";
import { loadCatalogueWorld, type AgentCreatedStamp } from "../../src/lib/agent-api/operations/catalog-edits";
import { applyIssueStampsRow, applyStampVariantsRow } from "../../src/lib/agent-api/operations/imports";
import type { AgentIssueDetail } from "../../src/lib/agent-api/collection-reads";
import { POST } from "../../src/app/api/v1/[...path]/route";
import { GET as FILE_GET, PUT as FILE_PUT } from "../../src/app/api/files/[key]/route";

// **Files of stamps added to existing issues and of variants added to existing stamps (#3789)**,
// through the real routes with a real token. The *Done when* as calls: a file of each kind is
// previewed, applied and reverted, its stamps being what `add_issue_stamps` and `add_stamp_variants`
// make; the result file's `stampIds` make the file of variants; a second apply writes nothing; a row
// that cannot be written is answered on its own and the others go on; and a row whose stamps have
// since gained a copy is refused by the revert and left whole.

const ts = Date.now();

interface Created {
  importId: string;
  uploadUrl: string;
  maxRows: number;
  rowExample: string;
}

interface Problem {
  line: number;
  status: string;
  outcome: string;
  reason: string;
  accepted?: string[];
}

interface Preview {
  write: number;
  refused: number;
  conflicts: number;
  problems: Problem[];
  warningCount?: number;
  warnings?: { line: number; warning: string; stampId?: string; stamp?: string }[];
  resultUrl: string;
}

interface Applied {
  complete: boolean;
  written: number;
  changedSincePreview: number;
  refused: number;
  problems: Problem[];
  resultUrl: string;
}

interface Reverted {
  complete: boolean;
  reverted: number;
  unchanged: number;
  changedSinceImport: number;
  refused: number;
  problems: Problem[];
  resultUrl: string;
}

type Row = Record<string, unknown>;
type ResultRow = { line: number; status: string; reason?: string; outcome?: string; stampIds?: string[] } & Row;
type CreatedIssue = AgentIssueDetail & { createdStamps: AgentCreatedStamp[] };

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
  return { status: response.status, body: (await response.json()) as Row };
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

describe("files of stamps for existing issues and of variants (#3789)", () => {
  let userId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let otherIssueId: string;
  let token: string;
  let michelId: string;
  let fischerId: string;
  let perforationId: string;
  let conditionId: string;
  let editionId: string;
  /** Each test takes catalogue numbers of its own, so no test reads another's stamps. */
  let series = 0;
  const numbers = () => (series += 1) * 100;

  const context = () => ({ ownerId: userId, collectionId });
  const previewed = async (kind: ImportKind, rows: readonly Row[]) => {
    const created = await ok<Created>(token, "/imports", { kind });
    const sent = await send(created.uploadUrl, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    return { importId: created.importId, preview: await ok<Preview>(token, `/imports/${created.importId}/preview`) };
  };
  const apply = (importId: string) => ok<Applied>(token, `/imports/${importId}/apply`);
  const revert = (importId: string) => ok<Reverted>(token, `/imports/${importId}/revert`);
  /** An import whose every row is written, and the rows of its result file. */
  const applied = async (kind: ImportKind, rows: readonly Row[]) => {
    const { importId, preview } = await previewed(kind, rows);
    assert.equal(preview.write, rows.length, JSON.stringify(preview.problems));
    const answer = await apply(importId);
    assert.equal(answer.complete, true);
    assert.equal(answer.written, rows.length, JSON.stringify(answer.problems));
    return { importId, preview, rows: await resultOf(answer.resultUrl) };
  };

  const issueOf = (from: number, count = 2) =>
    ok<CreatedIssue>(token, "/issues", { area: "Poland", year: 1928, name: `Series ${from}`, catalog_numbers: [`Mi: ${from}-${from + count - 1}`] });
  /** An issue with no stamp and no checklist. */
  const emptyIssue = async () =>
    (
      await prisma.issue.create({
        // Far above the numbers the issues the tools create here take.
        data: { collectionId, name: "Empty", year: 1930, issueNo: 9_000 + numbers(), collectionAreaId: (await prisma.collectionArea.findFirstOrThrow({ where: { collectionId } })).id },
      })
    ).id;
  /** What a stamp is, without what names it: two stamps made the same way read the same. */
  const shapeOf = async (stampId: string) => {
    const stamp = await prisma.stamp.findUniqueOrThrow({
      where: { id: stampId },
      omit: { id: true, stampNo: true, createdAt: true, primaryCatalogSortKey: true },
      include: {
        catalogNumbers: { select: { catalogVendorId: true } },
        stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
        issueMemberships: { select: { issueId: true } },
      },
    });
    const checklists = await prisma.checklistStamp.findMany({ where: { stampId }, select: { checklistId: true } });
    return { ...stamp, checklists };
  };
  const numberOf = async (stampId: string) =>
    (await prisma.stampCatalogNumber.findFirstOrThrow({ where: { stampId, catalogVendorId: michelId } })).number;
  const left = (stampIds: readonly string[]) => prisma.stamp.count({ where: { id: { in: [...stampIds] } } });
  const addCopy = (stampId: string) => createItem(userId, collectionId, { stampId, conditionId, inCollection: true, deliveryState: "delivered" });
  const mainType = async (stampId: string) => (await prisma.stamp.findUniqueOrThrow({ where: { id: stampId } })).canBeMainType;

  beforeEach(() => {
    resetRateLimits();
  });

  before(async () => {
    const makeCollection = async (key: string) => {
      const owner = `test-user-importadd-${key}-${ts}`;
      await prisma.user.create({
        data: { id: owner, name: owner, email: `test-importadd-${key}-${ts}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
      const collection = await prisma.collection.create({
        data: { slug: `col-importadd-${key}-${ts}`, name: `Added from a file ${key}`, baseCurrency: "PLN", ownerId: owner },
      });
      const michel = await prisma.catalogVendor.create({ data: { collectionId: collection.id, name: "Michel", abbreviation: "Mi" } });
      const fischer = await prisma.catalogVendor.create({ data: { collectionId: collection.id, name: "Fischer", abbreviation: "Fi" } });
      const area = await prisma.collectionArea.create({
        data: {
          collectionId: collection.id,
          name: "Poland",
          primaryCatalogVendorId: michel.id,
          collectionAreaVendors: { create: [{ catalogVendorId: michel.id }, { catalogVendorId: fischer.id }] },
        },
      });
      return { owner, collectionId: collection.id, michelId: michel.id, fischerId: fischer.id, areaId: area.id };
    };
    const mine = await makeCollection("a");
    const other = await makeCollection("b");
    ({ owner: userId, collectionId, michelId, fischerId } = mine);
    otherCollectionId = other.collectionId;
    otherIssueId = (await prisma.issue.create({ data: { collectionId: otherCollectionId, name: "Not yours", issueNo: 1, collectionAreaId: other.areaId } })).id;
    const subtype = (name: string, sortOrder: number, actsAsVariant = true, isDefault = false) =>
      prisma.stampSubtype.create({ data: { collectionId, name, sortOrder, actsAsVariant, isDefault } });
    await subtype("Color", 0, true, true);
    perforationId = (await subtype("Perforation", 1)).id;
    await subtype("Forgery", 2, false);
    conditionId = (await prisma.stampCondition.create({ data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 } })).id;
    const book = await prisma.catalogName.create({ data: { vendorId: michelId, name: "Michel Polen", currency: "EUR" } });
    editionId = (await prisma.catalogEdition.create({ data: { catalogNameId: book.id, year: 2024 } })).id;
    token = (await createAssistantToken(userId, collectionId, { label: "adding import", scope: "read_write", kind: "agent" })).token;
  });

  after(async () => {
    for (const collection of [collectionId, otherCollectionId]) {
      await prisma.agentImport.deleteMany({ where: { collectionId: collection } });
      await prisma.agentFileLink.deleteMany({ where: { collectionId: collection } });
      await prisma.assistantToken.deleteMany({ where: { collectionId: collection } });
      await prisma.item.deleteMany({ where: { collectionId: collection } });
      await prisma.checklist.deleteMany({ where: { collectionId: collection } });
      await prisma.issueMember.deleteMany({ where: { issue: { collectionId: collection } } });
      await prisma.stampCatalogPrice.deleteMany({ where: { stamp: { collectionId: collection } } });
      await prisma.stamp.deleteMany({ where: { collectionId: collection, parentId: { not: null } } });
      await prisma.stamp.deleteMany({ where: { collectionId: collection } });
      await prisma.issue.deleteMany({ where: { collectionId: collection } });
      await prisma.stampSubtype.deleteMany({ where: { collectionId: collection } });
      await prisma.stampCondition.deleteMany({ where: { collectionId: collection } });
      await prisma.collectionArea.deleteMany({ where: { collectionId: collection } });
      await prisma.catalogEdition.deleteMany({ where: { catalogName: { vendor: { collectionId: collection } } } });
      await prisma.catalogName.deleteMany({ where: { vendor: { collectionId: collection } } });
      await prisma.catalogVendor.deleteMany({ where: { collectionId: collection } });
      await prisma.collection.deleteMany({ where: { id: collection } });
    }
    await prisma.user.deleteMany({ where: { id: { startsWith: "test-user-importadd-", endsWith: `-${ts}` } } });
    await prisma.$disconnect();
  });

  it("are kinds of import, with the row each takes", async () => {
    const stamps = await ok<Created>(token, "/imports", { kind: "issue_stamps" });
    assert.equal(stamps.maxRows, IMPORT_MAX_ROWS.issue_stamps);
    assert.match(stamps.rowExample, /"issueId".*"catalogNumbers"/);
    const variants = await ok<Created>(token, "/imports", { kind: "stamp_variants" });
    assert.match(variants.rowExample, /"stampId".*"numbers".*"subtype"/);
  });

  it("add what the tools add, give the new ids in order, make the second file from the first, and write nothing twice", async () => {
    const from = numbers();
    const issue = await issueOf(from);
    const byTool = await ok<{ createdStamps: AgentCreatedStamp[] }>(token, `/issues/${issue.issueId}/stamps`, { catalog_numbers: [`Mi: ${from}Zf`] });

    const first = await applied("issue_stamps", [
      { issueId: issue.issueId, catalogNumbers: [`Mi: ${from + 10}Zf, ${from + 11}Zf`, `Fi: ${from + 10}, ${from + 11}`] },
      { issueId: issue.issueId, catalogNumbers: [`Mi: ${from + 12}`], checklist: "none" },
    ]);
    const [pair, single] = first.rows;
    assert.equal(pair.stampIds?.length, 2);
    assert.deepEqual(await Promise.all(pair.stampIds!.map(numberOf)), [`${from + 10}Zf`, `${from + 11}Zf`]);
    assert.equal(single.checklistId, null, "on no checklist, as the row said");
    const madeByTool = await shapeOf(byTool.createdStamps[0].stampId);
    assert.equal(pair.checklistId, madeByTool.checklists[0].checklistId, "the issue's first standard checklist");
    for (const stampId of pair.stampIds!) {
      assert.deepEqual(await shapeOf(stampId), { ...madeByTool, catalogNumbers: [{ catalogVendorId: michelId }, { catalogVendorId: fischerId }] });
    }
    assert.deepEqual((await shapeOf(single.stampIds![0])).checklists, []);

    const variantsByTool = await ok<{ createdStamps: AgentCreatedStamp[] }>(token, `/stamps/${byTool.createdStamps[0].stampId}/variants`, {
      numbers: "l",
      subtype: "Perforation",
    });
    const second = await applied("stamp_variants", pair.stampIds!.map((stampId) => ({ stampId, numbers: "l, p, d", subtype: "Perforation" })));
    assert.equal(second.preview.warningCount ?? 0, 0);
    assert.deepEqual(second.rows[0].numbers, [`${from + 10}Zfl`, `${from + 10}Zfp`, `${from + 10}Zfd`]);
    assert.deepEqual(await Promise.all(second.rows[0].stampIds!.map(numberOf)), second.rows[0].numbers);
    const made = await shapeOf(second.rows[1].stampIds![2]);
    assert.equal(made.parentId, pair.stampIds![1]);
    assert.equal(made.subtypeId, perforationId);
    assert.deepEqual(made, { ...(await shapeOf(variantsByTool.createdStamps[0].stampId)), parentId: made.parentId });

    // A repeated apply answers the same counts and creates nothing.
    const count = () => prisma.stamp.count({ where: { collectionId } });
    const before = await count();
    assert.equal((await apply(first.importId)).written, 2);
    assert.equal((await apply(second.importId)).written, 2);
    assert.equal(await count(), before);

    // Reverted in the wrong order, the stamps stay with their variants, and a revert of the variants goes through.
    const early = await revert(first.importId);
    assert.deepEqual({ reverted: early.reverted, changed: early.changedSinceImport }, { reverted: 1, changed: 1 });
    assert.match(early.problems[0].reason, /has variants of its own now, so the row was left alone/);
    assert.equal(await left(pair.stampIds!), 2);
    assert.equal((await revert(second.importId)).reverted, 2);
    assert.equal(await left(second.rows.flatMap((row) => row.stampIds!)), 0);
    assert.equal(await left(pair.stampIds!), 2, "the base stamps stay");
    assert.equal(await prisma.issue.count({ where: { id: issue.issueId } }), 1);
  });

  it("take back an import's stamps, off their checklists, and leave the issue as it was", async () => {
    const from = numbers();
    const issue = await issueOf(from);
    const { importId, rows } = await applied("issue_stamps", [{ issueId: issue.issueId, catalogNumbers: [`Mi: ${from + 10}-${from + 12}`] }]);
    const checklistId = rows[0].checklistId as string;
    assert.equal(rows[0].checklistCreated, undefined, "the issue had it already");
    assert.equal(await prisma.checklistStamp.count({ where: { checklistId } }), 5);

    assert.equal((await revert(importId)).reverted, 1);
    assert.equal(await left(rows[0].stampIds!), 0);
    assert.equal(await prisma.checklistStamp.count({ where: { checklistId } }), 2, "the checklist stays with its own stamps");
    assert.equal(await prisma.stamp.count({ where: { issueMemberships: { some: { issueId: issue.issueId } } } }), 2);
    assert.equal((await revert(importId)).reverted, 1, "and a second revert answers the same");
  });

  it("make the issue's checklist where it has none, and take it back with its last stamps — unless it holds others", async () => {
    const from = numbers();
    const [empty, kept] = [await emptyIssue(), await emptyIssue()];
    const { importId, rows } = await applied("issue_stamps", [
      { issueId: empty, catalogNumbers: [`Mi: ${from}`] },
      { issueId: empty, catalogNumbers: [`Mi: ${from + 1}`] },
      { issueId: kept, catalogNumbers: [`Mi: ${from + 2}`] },
    ]);
    assert.deepEqual(rows.map((row) => row.checklistCreated ?? false), [true, false, true]);
    assert.equal(rows[1].checklistId, rows[0].checklistId);
    // The collector adds a stamp of theirs to the second issue.
    await ok(token, `/issues/${kept}/stamps`, { catalog_numbers: [`Mi: ${from + 3}`] });

    const reverted = await revert(importId);
    assert.equal(reverted.reverted, 3);
    assert.equal(await left(rows.flatMap((row) => row.stampIds!)), 0);
    assert.equal(await prisma.checklist.count({ where: { issueId: empty } }), 0, "the one the import made is gone again");
    assert.equal(await prisma.checklist.count({ where: { id: rows[2].checklistId as string } }), 1);
    const after = await resultOf(reverted.resultUrl);
    assert.match(String(after[2].revertReason), /was kept: it holds other stamps/);
  });

  it("answer each row of stamps that cannot be added on its own, and go on with the others", async () => {
    const from = numbers();
    const issue = await issueOf(from);
    const elsewhere = await issueOf(from + 50);
    const foreignList = (await prisma.checklist.findFirstOrThrow({ where: { issueId: elsewhere.issueId } })).id;
    const before = await prisma.stamp.count({ where: { collectionId } });
    const at = (catalogNumbers: string[], more: Row = {}): Row => ({ issueId: issue.issueId, catalogNumbers, ...more });
    const { importId, preview } = await previewed("issue_stamps", [
      at([`Mi: ${from + 10}-${from + 11}`]),
      at([`Mi: ${from}`]), // the collection has it
      at([`Mi: ${from + 11}-${from + 12}`]), // line 1 creates it
      { ...at([`Mi: ${from + 13}`]), issueId: "no-such-issue" },
      { ...at([`Mi: ${from + 13}`]), issueId: otherIssueId },
      at([`Mi: ${from + 13}`], { checklist: foreignList }),
      at([`Mi: ${from + 13}`], { sizePreset: "No such size" }),
      at([`Sc: ${from + 13}`]),
      at([`Mi: ${from + 12}`]), // line 3 created nothing, so its number is free
    ]);
    assert.deepEqual({ write: preview.write, conflicts: preview.conflicts, refused: preview.refused }, { write: 2, conflicts: 2, refused: 5 });
    const byLine = new Map(preview.problems.map((problem) => [problem.line, problem]));
    assert.equal(byLine.get(2)!.status, "conflict");
    assert.match(byLine.get(3)!.reason, /earlier line of this file already creates .*\(line 1\)/);
    assert.match(byLine.get(4)!.reason, /No issue with id "no-such-issue"/);
    assert.match(byLine.get(5)!.reason, /No issue with id/, "another collection's issue is not one here");
    assert.match(byLine.get(6)!.reason, /own checklists or `none`/);
    assert.ok(byLine.get(6)!.accepted?.includes("none"));
    assert.ok(byLine.has(7));
    assert.ok(byLine.has(8));
    assert.equal(await prisma.stamp.count({ where: { collectionId } }), before, "a preview writes nothing");

    // Somebody takes a number between the preview and the apply.
    await ok(token, `/issues/${elsewhere.issueId}/stamps`, { catalog_numbers: [`Mi: ${from + 12}`] });
    const answer = await apply(importId);
    assert.deepEqual({ written: answer.written, refused: answer.refused }, { written: 1, refused: 1 });
    assert.equal(answer.problems[0].line, 9);
    assert.equal(await prisma.stamp.count({ where: { collectionId } }), before + 3);
  });

  it("answer each row of variants that cannot be added on its own, and go on with the others", async () => {
    const from = numbers();
    const issue = await issueOf(from, 3);
    const other = await issueOf(from + 50);
    const [a, b, shared] = issue.createdStamps.map((stamp) => stamp.stampId);
    await prisma.issueMember.create({ data: { issueId: other.issueId, stampId: shared, sortOrder: 9 } });
    const { stampNo } = await prisma.stamp.findUniqueOrThrow({ where: { id: b } });
    const { importId, preview } = await previewed("stamp_variants", [
      { stampId: a, numbers: "a-b" },
      { stampNo, numbers: `${from + 1}a`, numberMode: "full" },
      { stampId: a, numbers: "b-c" }, // line 1 creates it
      { stampId: a, numbers: `${from + 51}`, numberMode: "full" }, // the collection has it
      { stampId: "no-such-stamp", numbers: "a" },
      { stampId: a, numbers: "x", subtype: "No such kind" },
      { stampId: shared, numbers: "a" },
      { stampId: shared, numbers: "a", issueId: other.issueId },
      { stampId: b, numbers: "F", subtype: "Forgery", baseCanBeMainType: true }, // an umbrella since line 2
      { stampId: other.createdStamps[0].stampId, numbers: "F", subtype: "Forgery", baseCanBeMainType: true },
    ]);
    assert.deepEqual({ write: preview.write, conflicts: preview.conflicts, refused: preview.refused }, { write: 4, conflicts: 2, refused: 4 });
    const byLine = new Map(preview.problems.map((problem) => [problem.line, problem]));
    assert.match(byLine.get(3)!.reason, /\(line 1\)/);
    assert.equal(byLine.get(4)!.status, "conflict");
    assert.match(byLine.get(5)!.reason, /No stamp with id/);
    assert.ok(byLine.get(6)!.accepted?.includes("Perforation"));
    assert.match(byLine.get(7)!.reason, /several issues\. Name the one its variants belong to in "issueId"/);
    assert.deepEqual(byLine.get(7)!.accepted?.sort(), [issue.issueId, other.issueId].sort());
    assert.match(byLine.get(10)!.reason, /"baseCanBeMainType" is an umbrella's option/);

    // The base stamp of line 1 is renumbered after the preview: its row would now make other variants.
    await prisma.stampCatalogNumber.updateMany({ where: { stampId: a, catalogVendorId: michelId }, data: { number: `${from + 40}` } });
    const answer = await apply(importId);
    assert.deepEqual({ written: answer.written, changed: answer.changedSincePreview }, { written: 3, changed: 1 });
    assert.match(answer.problems[0].reason, /no longer makes the variants the preview showed/);
    assert.equal(await prisma.stamp.count({ where: { parentId: a } }), 0);
    assert.equal(await mainType(b), true);
    const filed = (await resultOf(answer.resultUrl))[7];
    assert.deepEqual((await shapeOf(filed.stampIds![0])).issueMemberships, [{ issueId: other.issueId }]);

    assert.equal((await revert(importId)).reverted, 3);
    assert.equal(await mainType(b), false, "the option the row set goes back with its variants");
  });

  it("say that a base stamp keeps prices of its own, and keep them", async () => {
    const from = numbers();
    const issue = await issueOf(from, 3);
    const [priced, main, free] = issue.createdStamps.map((stamp) => stamp.stampId);
    for (const stampId of [priced, main]) {
      await prisma.stampCatalogPrice.create({ data: { stampId, catalogEditionId: editionId, conditionId, currency: "EUR", price: "3.00" } });
    }
    const { preview, rows } = await applied("stamp_variants", [
      { stampId: priced, numbers: "a" },
      { stampId: priced, numbers: "b" },
      { stampId: main, numbers: "a", baseCanBeMainType: true },
      { stampId: free, numbers: "a" },
    ]);
    assert.deepEqual(preview.warnings?.map(({ line, warning, stampId }) => ({ line, warning, stampId })), [{ line: 1, warning: "own_prices_kept", stampId: priced }]);
    const before = await resultOf(preview.resultUrl);
    for (const read of [before, rows]) {
      assert.equal((read[0].ownPricesKept as { priceCount: number }).priceCount, 1);
      assert.deepEqual(read.slice(1).map((row) => row.ownPricesKept), [undefined, undefined, undefined]);
    }
    assert.equal(await prisma.stampCatalogPrice.count({ where: { stampId: priced } }), 1);
  });

  it("leave a row whole when one of its stamps has gained a copy, was filed elsewhere, or is changed as a main type since", async () => {
    const from = numbers();
    const issue = await issueOf(from, 3);
    const other = await issueOf(from + 50);
    const [a, b, c] = issue.createdStamps.map((stamp) => stamp.stampId);
    const stamps = await applied("issue_stamps", [
      { issueId: issue.issueId, catalogNumbers: [`Mi: ${from + 10}-${from + 11}`] },
      { issueId: issue.issueId, catalogNumbers: [`Mi: ${from + 12}-${from + 13}`] },
      { issueId: issue.issueId, catalogNumbers: [`Mi: ${from + 14}-${from + 15}`] },
    ]);
    const variants = await applied("stamp_variants", [
      { stampId: a, numbers: "a-b" },
      { stampId: b, numbers: "a", baseCanBeMainType: true },
      { stampId: c, numbers: "a-b" },
    ]);
    await addCopy(stamps.rows[0].stampIds![1]);
    await prisma.issueMember.updateMany({ where: { stampId: stamps.rows[1].stampIds![0] }, data: { issueId: other.issueId } });
    // One of the third row's stamps was deleted by hand: the other still goes.
    await prisma.stamp.delete({ where: { id: stamps.rows[2].stampIds![0] } });
    await addCopy(variants.rows[0].stampIds![0]);
    await prisma.stamp.update({ where: { id: b }, data: { canBeMainType: false } });
    await prisma.stamp.update({ where: { id: variants.rows[2].stampIds![1] }, data: { parentId: b } });

    const first = await revert(stamps.importId);
    assert.deepEqual({ reverted: first.reverted, changed: first.changedSinceImport, refused: first.refused }, { reverted: 1, changed: 1, refused: 1 });
    const byLine = new Map(first.problems.map((problem) => [problem.line, problem]));
    assert.match(byLine.get(1)!.reason, /cop/i);
    assert.match(byLine.get(2)!.reason, /no longer filed only where the import filed it/);
    assert.deepEqual(await Promise.all(stamps.rows.map((row) => left(row.stampIds!))), [2, 2, 0]);

    const second = await revert(variants.importId);
    assert.deepEqual({ reverted: second.reverted, changed: second.changedSinceImport, refused: second.refused }, { reverted: 1, changed: 1, refused: 1 });
    assert.deepEqual(await Promise.all(variants.rows.map((row) => left(row.stampIds!))), [2, 0, 2]);
    assert.equal(await mainType(b), false, "changed by the collector since, so not put back");
  });

  it("create a row once however often it is applied: the outcome is recorded with the stamps", async () => {
    const from = numbers();
    const issue = await issueOf(from);
    const stampId = issue.createdStamps[0].stampId;
    const world = await loadCatalogueWorld(context());
    const rowOf = async (importId: string) =>
      prisma.agentImportRow.findFirstOrThrow({ where: { importId }, select: { line: true, detail: true, payload: true } });

    // Each row is answered for by another caller between its reading and its write.
    const stamps = await previewed("issue_stamps", [{ issueId: issue.issueId, catalogNumbers: [`Mi: ${from + 10}`] }]);
    const variants = await previewed("stamp_variants", [{ stampId, numbers: "a" }]);
    const [stampsRow, variantsRow] = [await rowOf(stamps.importId), await rowOf(variants.importId)];
    await prisma.agentImportRow.updateMany({ where: { importId: { in: [stamps.importId, variants.importId] } }, data: { outcome: "unchanged" } });
    const before = await prisma.stamp.count({ where: { collectionId } });
    assert.deepEqual(
      await applyIssueStampsRow(context(), world, stamps.importId, stampsRow, readIssueStampsPayload(JSON.parse(stampsRow.payload!))),
      { outcome: "unchanged" }
    );
    assert.deepEqual(
      await applyStampVariantsRow(context(), world, variants.importId, variantsRow, readStampVariantsPayload(JSON.parse(variantsRow.payload!))),
      { outcome: "unchanged" }
    );
    assert.equal(await prisma.stamp.count({ where: { collectionId } }), before, "the write is rolled back with the record it could not make");
  });
});
