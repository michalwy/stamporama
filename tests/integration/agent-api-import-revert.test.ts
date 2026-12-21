import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createItem } from "../../src/lib/holdings/copies";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { IMPORT_REVERTIBLE_MS } from "../../src/lib/agent-api/imports";
import { revertImportRows } from "../../src/lib/agent-api/operations/imports";
import { createAgentImport } from "../../src/lib/agent-imports";
import type { AgentIssueDetail } from "../../src/lib/agent-api/collection-reads";
import type { AgentCreatedStamp } from "../../src/lib/agent-api/operations/catalog-edits";
import { POST } from "../../src/app/api/v1/[...path]/route";
import { POST as MCP_POST } from "../../src/app/api/mcp/route";
import { GET as FILE_GET, PUT as FILE_PUT } from "../../src/app/api/files/[key]/route";

// **Undoing a whole file import (#3111) through the real routes with a real token.** The *Done when*
// as calls: `revert_import` puts back every row an applied import wrote whose target still holds the
// written value — for every kind: a Colnect ID, a catalogue number, a price and a translation go back
// to what they were (an empty one emptied again), a changed checklist gets back its name, translated
// names and stamps, and what an import created is deleted (a checklist; an issue with its stamps) —
// it reports a row changed since as `changed_since_import`, and a second call writes nothing. And
// the owner's two decisions (2026-12-13): a created stamp that has since gained a copy is not
// deleted — its row is refused and the issue stays whole — and an import applied more than seven
// days ago can no longer be reverted, its record deleted.

const ts = Date.now();

interface Created {
  importId: string;
  uploadUrl: string;
}

interface Preview {
  write: number;
}

interface Applied {
  complete: boolean;
  written: number;
  revertibleUntil?: string;
  resultUrl: string;
}

interface Reverted {
  importId: string;
  kind: string;
  complete: boolean;
  reverted: number;
  unchanged: number;
  changedSinceImport: number;
  refused: number;
  remaining: number;
  problemCount: number;
  problems: { line: number; outcome: string; reason: string }[];
  resultUrl: string;
}

interface ApiErrorBody {
  error: { code: string; message: string };
}

type ResultRow = { line: number; outcome?: string; revertOutcome?: string; revertReason?: string } & Record<string, unknown>;
type CreatedIssue = AgentIssueDetail & { createdStamps: AgentCreatedStamp[] };
type Row = Record<string, unknown>;

async function api(token: string, path: string, body: unknown = {}) {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await POST(request, { params: Promise.resolve({ path: path.split("/").filter(Boolean) }) });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function ok<T>(token: string, path: string, body: unknown = {}): Promise<T> {
  const answer = await api(token, path, body);
  assert.equal(answer.status, 200, `POST ${path} → ${JSON.stringify(answer.body)}`);
  return answer.body as T;
}

async function refused(token: string, path: string, body: unknown = {}) {
  const answer = await api(token, path, body);
  return { status: answer.status, error: (answer.body as ApiErrorBody).error };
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

const fileOf = (rows: readonly Row[]) => `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;

describe("revert_import (#3111)", () => {
  let userId: string;
  let collectionId: string;
  let otherUserId: string;
  let otherCollectionId: string;
  let token: string;
  let readOnlyToken: string;
  let otherToken: string;
  let michelId: string;
  let fischerId: string;
  let mnhId: string;
  let editionId: string;
  /** Each test takes catalogue numbers of its own, so no test reads another's stamps. */
  let series = 0;
  const numbers = () => {
    series += 1;
    return series * 100;
  };

  const context = () => ({ ownerId: userId, collectionId });

  /** An import of `rows`, previewed and applied to the end. */
  const applied = async (kind: string, rows: readonly Row[]) => {
    const created = await ok<Created>(token, "/imports", { kind });
    const sent = await send(created.uploadUrl, fileOf(rows));
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const preview = await ok<Preview>(token, `/imports/${created.importId}/preview`);
    assert.equal(preview.write, rows.length, "every row of these files is one to write");
    const answer = await ok<Applied>(token, `/imports/${created.importId}/apply`);
    assert.equal(answer.complete, true);
    assert.equal(answer.written, rows.length);
    return { importId: created.importId, applied: answer };
  };
  const revert = (importId: string, as = token) => ok<Reverted>(as, `/imports/${importId}/revert`);

  /** An issue made by the tool, as a collector or another call makes one. */
  const issueOf = (name: string, from: number, count: number) =>
    ok<CreatedIssue>(token, "/issues", { area: "Poland", year: 1928, name, catalog_numbers: [`Mi: ${from}-${from + count - 1}`] });
  const colnectOf = async (stampId: string) =>
    (await prisma.stamp.findUniqueOrThrow({ where: { id: stampId }, select: { colnectId: true } })).colnectId;
  const numbersOf = async (stampId: string) => {
    const rows = await prisma.stampCatalogNumber.findMany({
      where: { stampId },
      select: { number: true, catalogVendor: { select: { abbreviation: true } } },
    });
    return Object.fromEntries(rows.map((row) => [row.catalogVendor.abbreviation, row.number]));
  };
  const priceOf = async (stampId: string) =>
    (await prisma.stampCatalogPrice.findFirst({ where: { stampId, catalogEditionId: editionId, conditionId: mnhId }, select: { price: true } }))
      ?.price?.toFixed(2) ?? null;
  const germanOf = async (issueId: string) =>
    (await prisma.issueTranslation.findFirst({ where: { issueId, language: "de" }, select: { name: true } }))?.name ?? null;
  const checklistStamps = async (checklistId: string) =>
    (await prisma.checklistStamp.findMany({ where: { checklistId }, select: { stampId: true }, orderBy: { sortOrder: "asc" } })).map(
      (row) => row.stampId
    );

  beforeEach(() => {
    resetRateLimits();
  });

  before(async () => {
    const makeUser = async (key: string) => {
      const created = `test-user-importrevert-${key}-${ts}`;
      await prisma.user.create({
        data: {
          id: created,
          name: `Test User importrevert-${key}-${ts}`,
          email: `test-importrevert-${key}-${ts}@example.com`,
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
        data: { slug: `col-importrevert-${ts}`, name: "Reverted imports", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-importrevert-other-${ts}`, name: "Somebody else's", baseCurrency: "EUR", ownerId: otherUserId },
      })
    ).id;
    michelId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })).id;
    fischerId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } })).id;
    await prisma.collectionArea.create({
      data: {
        collectionId,
        name: "Poland",
        catalogPrefix: "PL",
        primaryCatalogVendorId: michelId,
        sortOrder: 0,
        collectionAreaVendors: {
          create: [
            { catalogVendorId: michelId, areaPrefix: null },
            { catalogVendorId: fischerId, areaPrefix: null },
          ],
        },
      },
    });
    mnhId = (await prisma.stampCondition.create({ data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 } })).id;
    const michelPolen = await prisma.catalogName.create({ data: { vendorId: michelId, name: "Michel Polen", currency: "EUR" } });
    editionId = (await prisma.catalogEdition.create({ data: { catalogNameId: michelPolen.id, year: 2024 } })).id;
    // A marketplace listing in German is what makes German a translation language (#293).
    await prisma.platform.create({ data: { collectionId, name: "Delcampe", titleLanguage: "de" } });
    token = (await createAssistantToken(userId, collectionId, { label: "import revert", scope: "read_write", kind: "agent" })).token;
    readOnlyToken = (await createAssistantToken(userId, collectionId, { label: "import revert, read", scope: "read", kind: "agent" })).token;
    otherToken = (
      await createAssistantToken(otherUserId, otherCollectionId, { label: "somebody else's", scope: "read_write", kind: "agent" })
    ).token;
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
      await prisma.stamp.deleteMany({ where: { collectionId: collection } });
      await prisma.issue.deleteMany({ where: { collectionId: collection } });
      await prisma.stampCondition.deleteMany({ where: { collectionId: collection } });
      await prisma.platform.deleteMany({ where: { collectionId: collection } });
      await prisma.collectionArea.deleteMany({ where: { collectionId: collection } });
      await prisma.catalogEdition.deleteMany({ where: { catalogName: { vendor: { collectionId: collection } } } });
      await prisma.catalogName.deleteMany({ where: { vendor: { collectionId: collection } } });
      await prisma.catalogVendor.deleteMany({ where: { collectionId: collection } });
      await prisma.collection.deleteMany({ where: { id: collection } });
    }
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
    await prisma.$disconnect();
  });

  it("puts Colnect IDs back — an empty one emptied again — leaves a row changed since alone, and writes nothing the second time", async () => {
    const issue = await issueOf("Colnect", numbers(), 3);
    const [a, b, c] = issue.createdStamps.map((stamp) => stamp.stampId);
    await prisma.stamp.update({ where: { id: a }, data: { colnectId: `${ts}1` } });
    const { importId, applied: answer } = await applied("colnect_ids", [
      { stampId: a, colnectId: `${ts}2` },
      { stampId: b, colnectId: `${ts}3` },
      { stampId: c, colnectId: `${ts}4` },
    ]);
    assert.ok(answer.revertibleUntil, "an apply that wrote says until when it can be reverted");
    assert.ok(Math.abs(Date.parse(answer.revertibleUntil) - (Date.now() + IMPORT_REVERTIBLE_MS)) < 60_000);
    // The collector changes one of them after the import.
    await prisma.stamp.update({ where: { id: c }, data: { colnectId: `${ts}9` } });

    const reverted = await revert(importId);
    assert.equal(reverted.complete, true);
    assert.equal(reverted.reverted, 2);
    assert.equal(reverted.changedSinceImport, 1);
    assert.equal(reverted.problemCount, 1);
    assert.equal(reverted.problems[0].line, 3);
    assert.equal(reverted.problems[0].outcome, "changed_since_import");
    assert.equal(await colnectOf(a), `${ts}1`);
    assert.equal(await colnectOf(b), null);
    assert.equal(await colnectOf(c), `${ts}9`, "a later change is not undone");

    const again = await revert(importId);
    assert.deepEqual(
      { reverted: again.reverted, changed: again.changedSinceImport, remaining: again.remaining, complete: again.complete },
      { reverted: 2, changed: 1, remaining: 0, complete: true }
    );
    assert.equal(await colnectOf(a), `${ts}1`);

    const rows = await resultOf(again.resultUrl);
    assert.deepEqual(
      rows.map((row) => [row.line, row.outcome, row.revertOutcome]),
      [
        [1, "written", "reverted"],
        [2, "written", "reverted"],
        [3, "written", "changed_since_import"],
      ]
    );
    assert.match(rows[2].revertReason ?? "", /left alone/);
  });

  it("puts catalogue numbers back and takes off a number the import added", async () => {
    const from = numbers();
    const issue = await issueOf("Numbers", from, 2);
    const [a, b] = issue.createdStamps.map((stamp) => stamp.stampId);
    const before = { a: await numbersOf(a), b: await numbersOf(b) };
    const { importId } = await applied("catalog_numbers", [
      { stampId: a, catalogNumbers: [`Mi: ${from}x`] },
      { stampId: b, catalogNumbers: [`Fi: ${from + 5000}`] },
    ]);
    assert.equal((await numbersOf(b)).Fi, String(from + 5000));

    const reverted = await revert(importId);
    assert.equal(reverted.reverted, 2);
    assert.deepEqual(await numbersOf(a), before.a);
    assert.deepEqual(await numbersOf(b), before.b, "the Fischer number the import added is gone again");
  });

  it("puts a price back and empties a cell the import filled", async () => {
    const issue = await issueOf("Prices", numbers(), 2);
    const [a, b] = issue.createdStamps.map((stamp) => stamp.stampId);
    await prisma.stampCatalogPrice.create({ data: { stampId: a, catalogEditionId: editionId, conditionId: mnhId, currency: "EUR", price: "3.00" } });
    const { importId } = await applied("prices", [
      { stampId: a, edition: "Michel Polen 2024", condition: "MNH", amount: "4.50" },
      { stampId: b, edition: "Michel Polen 2024", condition: "MNH", amount: "7.00" },
    ]);
    assert.equal(await priceOf(a), "4.50");

    const reverted = await revert(importId);
    assert.equal(reverted.reverted, 2);
    assert.equal(await priceOf(a), "3.00");
    assert.equal(await priceOf(b), null);
  });

  it("puts a translation back and takes off one the import added", async () => {
    const first = await issueOf("Airmail", numbers(), 1);
    const second = await issueOf("Charity", numbers(), 1);
    await ok(token, "/translations", { language: "de", translations: [`issue.name.${first.issueId}: Flugpost`] });
    const { importId } = await applied("translations", [
      { key: `issue.name.${first.issueId}`, language: "de", text: "Luftpost", replace: true },
      { key: `issue.name.${second.issueId}`, language: "de", text: "Wohlfahrt" },
    ]);
    assert.equal(await germanOf(second.issueId), "Wohlfahrt");

    const reverted = await revert(importId);
    assert.equal(reverted.reverted, 2);
    assert.equal(await germanOf(first.issueId), "Flugpost");
    assert.equal(await germanOf(second.issueId), null);
  });

  it("deletes a checklist the import created, puts back one it changed, and leaves one changed since alone", async () => {
    const issue = await issueOf("Checklists", numbers(), 4);
    const [s1, s2, s3, s4] = issue.createdStamps.map((stamp) => stamp.stampId);
    const make = (name: string, stamps: string[]) =>
      ok<{ entries: { checklistId: string }[] }>(token, "/checklists/batch", {
        entries: [[`spanning=true`, `name=${name}`, ...stamps.map((id) => `stamps=${id}`)].join("\n")],
        apply: true,
      });
    // Two spanning checklists as the collector has them before the import.
    const kept = (await make(`Kept ${ts}`, [s1, s2])).entries[0].checklistId;
    const touched = (await make(`Touched ${ts}`, [s1])).entries[0].checklistId;
    assert.ok(kept && touched);

    const { importId, applied: answer } = await applied("checklists", [
      { checklistId: kept, name: `Renamed ${ts}`, names: { de: "Umbenannt" }, add: [s3], remove: [s1] },
      { spanning: true, name: `New ${ts}`, stamps: [s4, s2] },
      { checklistId: touched, add: [s2] },
    ]);
    const made = (await resultOf(answer.resultUrl)).find((row) => row.line === 2)?.checklistId as string;
    assert.ok(made, "the result file names the checklist the row created");
    // The collector works on the third after the import.
    await ok(token, "/checklists/batch", { entries: [`checklist_id=${touched}\nadd=${s4}`], apply: true });

    const reverted = await revert(importId);
    assert.equal(reverted.reverted, 2);
    assert.equal(reverted.changedSinceImport, 1);
    assert.equal(reverted.problems[0].line, 3);

    const back = await prisma.checklist.findUniqueOrThrow({
      where: { id: kept },
      select: { name: true, translations: { select: { language: true } } },
    });
    assert.equal(back.name, `Kept ${ts}`);
    assert.deepEqual(back.translations, [], "the German name the import gave it is gone");
    assert.deepEqual(await checklistStamps(kept), [s1, s2]);
    assert.equal(await prisma.checklist.count({ where: { id: made } }), 0, "the checklist the import made is deleted");
    assert.deepEqual(await checklistStamps(touched), [s1, s2, s4], "a checklist changed since is left as it is");
  });

  it("deletes the issues an import created with their stamps — but not one whose stamp has since gained a copy", async () => {
    const fromA = numbers();
    const fromB = numbers();
    const issues = await prisma.issue.count({ where: { collectionId } });
    const { importId, applied: answer } = await applied("issues", [
      { area: "Poland", year: 1960, name: `Gone ${ts}`, catalogNumbers: [`Mi: ${fromA}-${fromA + 2}`] },
      { area: "Poland", year: 1961, name: `Held ${ts}`, catalogNumbers: [`Mi: ${fromB}-${fromB + 1}`] },
    ]);
    const rows = await resultOf(answer.resultUrl);
    const gone = rows[0] as ResultRow & { issueId: string; stampIds: string[] };
    const held = rows[1] as ResultRow & { issueId: string; stampIds: string[] };
    assert.equal(gone.stampIds.length, 3);
    // A copy of one stamp of the second issue arrives after the import.
    await createItem(userId, collectionId, { stampId: held.stampIds[1], conditionId: mnhId, inCollection: true, deliveryState: "delivered" });

    const reverted = await revert(importId);
    assert.equal(reverted.reverted, 1);
    assert.equal(reverted.refused, 1);
    assert.equal(reverted.problems[0].line, 2);
    assert.equal(reverted.problems[0].outcome, "refused");
    assert.match(reverted.problems[0].reason, /cop/i, "the reason names the copy that holds the stamp");

    assert.equal(await prisma.issue.count({ where: { id: gone.issueId } }), 0);
    assert.equal(await prisma.stamp.count({ where: { id: { in: gone.stampIds } } }), 0, "its stamps went with it");
    assert.equal(await prisma.issue.count({ where: { id: held.issueId } }), 1);
    assert.equal(await prisma.stamp.count({ where: { id: { in: held.stampIds } } }), 2, "the issue with a copy stays whole");
    assert.equal(await prisma.issue.count({ where: { collectionId } }), issues + 1);

    // A second call writes nothing and answers the same.
    const again = await revert(importId);
    assert.deepEqual([again.reverted, again.refused, again.complete], [1, 1, true]);
    assert.equal(await prisma.stamp.count({ where: { id: { in: held.stampIds } } }), 2);
  });

  it("leaves alone an issue that has gained a stamp the import did not create", async () => {
    const from = numbers();
    const { importId, applied: answer } = await applied("issues", [
      { area: "Poland", year: 1962, name: `Grown ${ts}`, catalogNumbers: [`Mi: ${from}-${from + 1}`] },
    ]);
    const made = (await resultOf(answer.resultUrl))[0] as ResultRow & { issueId: string; stampIds: string[] };
    await ok(token, `/issues/${made.issueId}/stamps`, { catalog_numbers: [`Mi: ${from + 2}`] });

    const reverted = await revert(importId);
    assert.equal(reverted.changedSinceImport, 1);
    assert.equal(await prisma.issue.count({ where: { id: made.issueId } }), 1);
    assert.equal(await prisma.issueMember.count({ where: { issueId: made.issueId } }), 3);
  });

  it("goes on where it stopped when a call runs out of time, from the last line back", async () => {
    const issue = await issueOf("In parts", numbers(), 3);
    const stamps = issue.createdStamps.map((stamp) => stamp.stampId);
    const { importId } = await applied(
      "colnect_ids",
      stamps.map((stampId, i) => ({ stampId, colnectId: `${ts}5${i}` }))
    );
    const first = await revertImportRows(context(), importId, 0);
    assert.equal(first.complete, false);
    assert.equal(first.reverted, 1);
    assert.equal(first.remaining, 2);
    assert.equal(await colnectOf(stamps[2]), null, "the last line goes first");
    assert.equal(await colnectOf(stamps[0]), `${ts}50`);

    // Once a revert has started, the import is not applied any further.
    const applyAgain = await refused(token, `/imports/${importId}/apply`);
    assert.equal(applyAgain.status, 400);
    assert.match(applyAgain.error.message, /reverted/);

    const rest = await revert(importId);
    assert.equal(rest.complete, true);
    assert.equal(rest.reverted, 3);
    assert.equal(await colnectOf(stamps[0]), null);
    const record = await prisma.agentImport.findUniqueOrThrow({ where: { id: importId }, select: { status: true, revertedAt: true } });
    assert.equal(record.status, "reverted");
    assert.ok(record.revertedAt);
  });

  it("refuses an import applied more than seven days ago and deletes its record; create_import sweeps such imports too", async (t) => {
    // The clock moves, not the records into the past (#3244, as #3144 did for file links). The sweep
    // in `create_import` deletes the expired imports of *every* collection, and the integration files
    // run at once against one database, so a record backdated past its seven days is fair game for
    // any other file's `create_import` before this case gets to it — and the revert then answers 404,
    // not 400. So no record here is ever expired on the real clock while the case runs.
    const issue = await issueOf("Too late", numbers(), 2);
    const [a, b] = issue.createdStamps.map((stamp) => stamp.stampId);
    const late = await applied("colnect_ids", [{ stampId: a, colnectId: `${ts}71` }]);
    const swept = await applied("colnect_ids", [{ stampId: b, colnectId: `${ts}72` }]);

    // `late` keeps its real `appliedAt`; only `Date` is mocked, and only for the revert, which
    // refuses — deleting its own record and nothing else — before anything is swept or minted.
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + IMPORT_REVERTIBLE_MS + 60_000 });
    const answer = await refused(token, `/imports/${late.importId}/revert`);
    t.mock.timers.reset();
    assert.equal(answer.status, 400);
    assert.match(answer.error.message, /more than 7 days ago/);
    assert.equal(await prisma.agentImport.count({ where: { id: late.importId } }), 0, "its record is deleted");
    assert.equal(await colnectOf(a), `${ts}71`, "nothing is put back");
    assert.equal((await refused(token, `/imports/${late.importId}/revert`)).status, 404);

    // The next import made sweeps the other one, as unapplied imports are swept. `swept` is an hour
    // short of its seven days, so no sweep on the real clock — this file's or another's — can take it
    // while the case runs; the import made two hours on is the one that finds it expired. That clock
    // is a sweep's argument and goes no further: two hours on reaches only records some test has
    // already put about seven days back, and no file link (the route would mint one, and sweep
    // every link expired by then).
    const hour = 60 * 60 * 1000;
    await prisma.agentImport.update({ where: { id: swept.importId }, data: { appliedAt: new Date(Date.now() - IMPORT_REVERTIBLE_MS + hour) } });
    assert.equal(await prisma.agentImport.count({ where: { id: swept.importId } }), 1, "not expired yet on the real clock");
    await createAgentImport(collectionId, "colnect_ids", new Date(Date.now() + 2 * hour));
    assert.equal(await prisma.agentImport.count({ where: { id: swept.importId } }), 0);
  });

  it("refuses an import never applied, a read token, and another collection's import; it is an MCP tool", async () => {
    const created = await ok<Created>(token, "/imports", { kind: "colnect_ids" });
    const early = await refused(token, `/imports/${created.importId}/revert`);
    assert.equal(early.status, 400);
    assert.match(early.error.message, /Nothing of this import has been applied/);

    const issue = await issueOf("Scope", numbers(), 1);
    const { importId } = await applied("colnect_ids", [{ stampId: issue.createdStamps[0].stampId, colnectId: `${ts}81` }]);
    const readOnly = await refused(readOnlyToken, `/imports/${importId}/revert`);
    assert.equal(readOnly.status, 403);
    assert.equal(readOnly.error.code, "forbidden");
    const elsewhere = await refused(otherToken, `/imports/${importId}/revert`);
    assert.equal(elsewhere.status, 404);
    assert.equal(await colnectOf(issue.createdStamps[0].stampId), `${ts}81`);

    const request = new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "revert_import", arguments: { import_id: importId } } }),
    });
    const body = (await (await MCP_POST(request)).json()) as { result?: { isError?: boolean; content: { type: string; text: string }[] } };
    assert.notEqual(body.result?.isError, true, body.result?.content[0].text);
    assert.equal((JSON.parse(body.result!.content[0].text) as Reverted).reverted, 1);
    assert.equal(await colnectOf(issue.createdStamps[0].stampId), null);
  });
});
