import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { recordAgentImportOutcome } from "../../src/lib/agent-imports";
import { findCatalogDuplicatesForCandidates, findCatalogDuplicatesForContexts } from "../../src/lib/duplicate-catalog";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { IMPORT_MAX_LINE_CHARS, IMPORT_MAX_ROWS, readIssuePayload } from "../../src/lib/agent-api/imports";
import { loadCatalogueWorld } from "../../src/lib/agent-api/operations/catalog-edits";
import { applyIssueRow } from "../../src/lib/agent-api/operations/imports";
import type { AgentIssueDetail } from "../../src/lib/agent-api/collection-reads";
import type { AgentCreatedStamp } from "../../src/lib/agent-api/operations/catalog-edits";
import { POST } from "../../src/app/api/v1/[...path]/route";
import { GET as FILE_GET, PUT as FILE_PUT } from "../../src/app/api/files/[key]/route";

// **A file of new issues and a file of translations (#3110) through the real routes with a real
// token.** The *Done when* as calls: each is previewed and applied through the import operations
// with its single operation's own outcomes per row — `create_issues`' for an issue, with a row whose
// stamps exist counted as the collision it is, `set_translations`' for a translation, with one that
// has a translation kept — a refused row stops no other, and a second apply writes nothing.
// `agent-api-imports.test.ts` holds what every kind shares.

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
  reason: string;
  accepted?: string[];
}

interface Preview {
  rows: number;
  write: number;
  unchanged: number;
  refused: number;
  conflicts: number;
  problemCount: number;
  problems: Problem[];
  resultUrl: string;
}

interface Applied {
  complete: boolean;
  written: number;
  unchanged: number;
  changedSincePreview: number;
  refused: number;
  remaining: number;
  problems: { line: number; outcome: string; reason: string }[];
  resultUrl: string;
}

type ResultRow = { line: number; status: string; reason?: string; outcome?: string; outcomeReason?: string } & Record<string, unknown>;
type CreatedIssue = AgentIssueDetail & { createdStamps: AgentCreatedStamp[] };
type Row = string | Record<string, unknown>;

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

const fileOf = (rows: readonly Row[]) => `${rows.map((row) => (typeof row === "string" ? row : JSON.stringify(row))).join("\n")}\n`;

describe("files of new issues and of translations (#3110)", () => {
  let userId: string;
  let collectionId: string;
  let otherUserId: string;
  let otherCollectionId: string;
  let otherIssueId: string;
  let token: string;
  let polandId: string;
  let michelId: string;
  /** Each test takes catalogue numbers of its own, so no test reads another's stamps. */
  let series = 0;
  const numbers = () => {
    series += 1;
    return series * 100;
  };

  const context = () => ({ ownerId: userId, collectionId });

  const create = (kind: string) => ok<Created>(token, "/imports", { kind });
  const preview = (importId: string) => ok<Preview>(token, `/imports/${importId}/preview`);
  const apply = (importId: string) => ok<Applied>(token, `/imports/${importId}/apply`);
  const previewed = async (kind: string, rows: readonly Row[]) => {
    const created = await create(kind);
    const sent = await send(created.uploadUrl, fileOf(rows));
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    return { importId: created.importId, preview: await preview(created.importId) };
  };
  const resultOf = async (url: string): Promise<ResultRow[]> => {
    const key = keyOf(url);
    const response = await FILE_GET(new NextRequest(`http://localhost/api/files/${key}`, { method: "GET" }), {
      params: Promise.resolve({ key }),
    });
    assert.equal(response.status, 200);
    return (await response.text())
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as ResultRow);
  };

  /** An issue made by the tool, as a collector or another call makes one. */
  const issueOf = (name: string, from: number, count: number, extra: Record<string, unknown> = {}) =>
    ok<CreatedIssue>(token, "/issues", { area: "Poland", year: 1928, name, catalog_numbers: [`Mi: ${from}-${from + count - 1}`], ...extra });
  const issueCount = () => prisma.issue.count({ where: { collectionId } });
  const issuesNamed = (name: string) => prisma.issue.findMany({ where: { collectionId, name }, select: { id: true, year: true } });
  const michelNumbersOf = async (issueId: string) =>
    (
      await prisma.stampCatalogNumber.findMany({
        where: { catalogVendorId: michelId, stamp: { issueMemberships: { some: { issueId } } } },
        select: { number: true },
      })
    )
      .map((row) => Number(row.number))
      .sort((a, b) => a - b);
  const germanOf = async (issueId: string) =>
    (await prisma.issueTranslation.findFirst({ where: { issueId, language: "de" }, select: { name: true } }))?.name ?? null;
  const translate = (entries: string[], replace = false) => ok(token, "/translations", { language: "de", translations: entries, replace });

  beforeEach(() => {
    resetRateLimits();
  });

  before(async () => {
    const makeUser = async (key: string) => {
      const created = `test-user-importissues-${key}-${ts}`;
      await prisma.user.create({
        data: {
          id: created,
          name: `Test User importissues-${key}-${ts}`,
          email: `test-importissues-${key}-${ts}@example.com`,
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
        data: { slug: `col-importissues-${ts}`, name: "Issues from a file", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-importissues-other-${ts}`, name: "Somebody else's", baseCurrency: "EUR", ownerId: otherUserId },
      })
    ).id;
    michelId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })).id;
    const fischerId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } })).id;
    // A grouping-only area above the one that holds issues.
    const europe = await prisma.collectionArea.create({ data: { collectionId, name: "Europe", assignable: false, sortOrder: 0 } });
    polandId = (
      await prisma.collectionArea.create({
        data: {
          collectionId,
          name: "Poland",
          parentId: europe.id,
          catalogPrefix: "PL",
          primaryCatalogVendorId: michelId,
          collectionAreaVendors: {
            create: [
              { catalogVendorId: michelId, areaPrefix: null },
              { catalogVendorId: fischerId, areaPrefix: null },
            ],
          },
        },
      })
    ).id;
    // A marketplace listing in German is what makes German a translation language (#293).
    await prisma.platform.create({ data: { collectionId, name: "Delcampe", titleLanguage: "de" } });
    const otherArea = await prisma.collectionArea.create({ data: { collectionId: otherCollectionId, name: "Poland", sortOrder: 0 } });
    otherIssueId = (
      await prisma.issue.create({ data: { collectionId: otherCollectionId, issueNo: 1, collectionAreaId: otherArea.id, name: "Not yours" } })
    ).id;
    token = (await createAssistantToken(userId, collectionId, { label: "issue import", scope: "read_write", kind: "agent" })).token;
  });

  after(async () => {
    for (const collection of [collectionId, otherCollectionId]) {
      await prisma.agentImport.deleteMany({ where: { collectionId: collection } });
      await prisma.agentFileLink.deleteMany({ where: { collectionId: collection } });
      await prisma.assistantToken.deleteMany({ where: { collectionId: collection } });
      await prisma.checklist.deleteMany({ where: { collectionId: collection } });
      await prisma.issueMember.deleteMany({ where: { issue: { collectionId: collection } } });
      await prisma.stamp.deleteMany({ where: { collectionId: collection } });
      await prisma.issue.deleteMany({ where: { collectionId: collection } });
      await prisma.stampCondition.deleteMany({ where: { collectionId: collection } });
      await prisma.platform.deleteMany({ where: { collectionId: collection } });
      await prisma.collectionArea.deleteMany({ where: { collectionId: collection, parentId: { not: null } } });
      await prisma.collectionArea.deleteMany({ where: { collectionId: collection } });
      await prisma.catalogVendor.deleteMany({ where: { collectionId: collection } });
      await prisma.collection.deleteMany({ where: { id: collection } });
    }
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
    await prisma.$disconnect();
  });

  // ── Issues ──────────────────────────────────────────────────────────────

  describe("a file of issues", () => {
    it("is previewed as `create_issue` would judge each row, with the stamps that exist as conflicts, and writes nothing", async () => {
      const held = await issueOf("Already here", numbers(), 2);
      const from = numbers();
      const count = await issueCount();
      const { preview: answer } = await previewed("issues", [
        // Two catalogues, a translated name: four stamps.
        { area: "Poland", year: 1950, name: "Definitives", names: { de: "Freimarken" }, catalogNumbers: [`Mi: ${from}-${from + 3}`, `Fi: ${from + 1000}-${from + 1003}`] },
        // Declared ranges and no stamps.
        { area: "Poland", year: 1951, name: "Ranges only", catalogNumbers: [`Mi: ${from + 10}-${from + 11}`], generateStamps: false },
        // A stamp of the collection has the number.
        { area: "Poland", name: "Twice", catalogNumbers: [`Mi: ${held.createdStamps[0].catalogNumbers[0].replace(/^Mi·PL /, "")}`] },
        // The first row creates two of these.
        { area: "Poland", name: "Overlap", catalogNumbers: [`Mi: ${from + 2}-${from + 4}`] },
        // The tool's own refusals, each on its row.
        { area: "Nowhere", name: "No such area" },
        { area: "Europe", name: "Grouping only" },
        { area: "Poland", year: 3000 },
        { area: "Poland", catalogNumbers: [`Mi: ${from + 20}-${from + 21}`], stampsFrom: ["Fi"] },
        { name: "No area" },
        // Not a row.
        { area: "Poland", catalog_numbers: [`Mi: ${from + 30}`] },
        // An issue with a name and nothing else.
        { area: "Poland", name: "Bare" },
        // Free again: the overlapping row created nothing.
        { area: "Poland", name: "After the overlap", catalogNumbers: [`Mi: ${from + 4}`] },
      ]);

      assert.deepEqual(
        [answer.rows, answer.write, answer.unchanged, answer.refused, answer.conflicts, answer.problemCount],
        [12, 4, 0, 6, 2, 8]
      );
      assert.deepEqual(
        answer.problems.map((problem) => [problem.line, problem.status]),
        [
          [3, "conflict"],
          [4, "conflict"],
          [5, "refused"],
          [6, "refused"],
          [7, "refused"],
          [8, "refused"],
          [9, "refused"],
          [10, "refused"],
        ]
      );
      const problem = (line: number) => answer.problems.find((entry) => entry.line === line)!;
      // The tool's sentence for a number the collection has, and the stamp that has it.
      assert.match(problem(3).reason, /^Mi·PL \d+ is already /);
      assert.deepEqual(problem(3).accepted, [held.createdStamps[0].stampId]);
      assert.equal(
        problem(4).reason,
        `An earlier line of this file already creates Mi·PL ${from + 2} (line 1), Mi·PL ${from + 3} (line 1). A catalogue number names one stamp here: take the numbers out of one of the two rows, or leave this row out.`
      );
      assert.match(problem(5).reason, /Nowhere/);
      assert.ok(problem(5).accepted?.includes("Poland"), JSON.stringify(problem(5)));
      assert.match(problem(6).reason, /^"Europe" is a grouping-only area/);
      assert.match(problem(7).reason, /year/);
      assert.equal(
        problem(8).reason,
        '"stampsFrom" names "Fi", which has no entry in "catalogNumbers". Stamps are generated from the numbers given there.',
        "the tool's sentence, in the file's spelling"
      );
      assert.match(problem(9).reason, /area/);
      assert.match(problem(10).reason, /"catalog_numbers" is not a field of an issues row/);

      const rows = await resultOf(answer.resultUrl);
      assert.deepEqual(
        rows.map((row) => row.status),
        ["write", "write", "conflict", "conflict", "refused", "refused", "refused", "refused", "refused", "refused", "write", "write"]
      );
      assert.deepEqual(
        { area: rows[0].area, year: rows[0].year, name: rows[0].name, stamps: rows[0].stamps, catalogNumbers: rows[0].catalogNumbers },
        { area: "Poland", year: 1950, name: "Definitives", stamps: 4, catalogNumbers: [`Mi: ${from}-${from + 3}`, `Fi: ${from + 1000}-${from + 1003}`] }
      );
      assert.equal(rows[1].stamps, 0);
      assert.equal(rows[10].stamps, 0);
      assert.equal(rows.some((row) => "payload" in row || "body" in row || "issueId" in row), false);

      assert.equal(await issueCount(), count, "nothing was created");
    });

    it("is applied through the tool's own write, names what each row made, and creates nothing the second time", async () => {
      const from = numbers();
      const count = await issueCount();
      const { importId, preview: answer } = await previewed("issues", [
        { area: "Poland", year: 1950, name: `Definitives ${from}`, names: { de: "Freimarken" }, catalogNumbers: [`Mi: ${from}-${from + 3}`, `Fi: ${from + 1000}-${from + 1003}`] },
        { area: "Nowhere", name: "No such area" },
        { area: "Poland", year: 1951, name: `Ranges only ${from}`, catalogNumbers: [`Mi: ${from + 10}-${from + 11}`], generateStamps: false },
        { area: "Poland", name: `Bare ${from}` },
      ]);
      assert.deepEqual([answer.write, answer.refused, answer.conflicts], [3, 1, 0]);

      const first = await apply(importId);
      assert.deepEqual(
        [first.complete, first.written, first.unchanged, first.changedSincePreview, first.refused, first.remaining],
        [true, 3, 0, 0, 0, 0]
      );
      assert.equal(await issueCount(), count + 3);
      const [definitives] = await issuesNamed(`Definitives ${from}`);
      assert.equal(definitives.year, 1950);
      assert.equal(await germanOf(definitives.id), "Freimarken");
      assert.deepEqual(await michelNumbersOf(definitives.id), [from, from + 1, from + 2, from + 3]);
      const [ranges] = await issuesNamed(`Ranges only ${from}`);
      assert.deepEqual(await michelNumbersOf(ranges.id), [], "declared, not generated");

      // The result file names what each row made: the issue, and its stamps in the order of their numbers.
      const rows = await resultOf(first.resultUrl);
      assert.deepEqual(
        rows.map((row) => [row.line, row.status, row.outcome ?? null]),
        [
          [1, "write", "written"],
          [2, "refused", null],
          [3, "write", "written"],
          [4, "write", "written"],
        ]
      );
      assert.equal(rows[0].issueId, definitives.id);
      const stampIds = rows[0].stampIds as string[];
      assert.equal(stampIds.length, 4);
      const made = await prisma.stampCatalogNumber.findMany({ where: { catalogVendorId: michelId, stampId: { in: stampIds } }, select: { stampId: true, number: true } });
      assert.deepEqual(
        stampIds.map((stampId) => Number(made.find((row) => row.stampId === stampId)?.number)),
        [from, from + 1, from + 2, from + 3]
      );
      assert.deepEqual([rows[0].area, rows[0].stamps], ["Poland", 4], "and the rest of the row's detail is kept");
      assert.deepEqual([rows[2].issueId, rows[2].stampIds], [ranges.id, []]);

      // The created issue is the one `create_issue` makes: it comes with its checklist.
      assert.equal(await prisma.checklist.count({ where: { issueId: definitives.id } }), 1);

      const second = await apply(importId);
      assert.deepEqual([second.complete, second.written, second.remaining], [true, 3, 0]);
      assert.equal(await issueCount(), count + 3, "nothing was created twice");
    });

    it("answers a row the tool refuses at the write as refused, and goes on with the next", async () => {
      const from = numbers();
      const { importId, preview: answer } = await previewed("issues", [
        { area: "Poland", name: `Taken meanwhile ${from}`, catalogNumbers: [`Mi: ${from}-${from + 1}`] },
        { area: "Poland", name: `Still free ${from}`, catalogNumbers: [`Mi: ${from + 10}`] },
      ]);
      assert.deepEqual([answer.write, answer.conflicts], [2, 0]);
      // Meanwhile a stamp takes one of the first row's numbers.
      const taker = await issueOf("Meanwhile", from + 1, 1);

      const applied = await apply(importId);
      assert.deepEqual([applied.complete, applied.written, applied.refused, applied.changedSincePreview], [true, 1, 1, 0]);
      assert.deepEqual(applied.problems.map((problem) => [problem.line, problem.outcome]), [[1, "refused"]]);
      assert.match(applied.problems[0].reason, new RegExp(`^Mi·PL ${from + 1} is already `));
      assert.equal((await issuesNamed(`Taken meanwhile ${from}`)).length, 0, "nothing of the refused row was created");
      assert.equal((await issuesNamed(`Still free ${from}`)).length, 1);
      assert.deepEqual(await michelNumbersOf(taker.issueId), [from + 1]);
    });

    it("does not create an issue for a row that another call answered for while this one was writing it", async () => {
      const from = numbers();
      const { importId } = await previewed("issues", [{ area: "Poland", name: `Made once ${from}`, catalogNumbers: [`Mi: ${from}`] }]);
      const stored = await prisma.agentImportRow.findFirstOrThrow({ where: { importId, line: 1 }, select: { payload: true, detail: true } });
      const payload = readIssuePayload(JSON.parse(stored.payload ?? "null"));
      assert.ok(payload, "the preview kept what the apply writes");
      const world = await loadCatalogueWorld(context());

      assert.equal(await recordAgentImportOutcome(collectionId, importId, 1, "written", null), true);
      await applyIssueRow(context(), world, importId, { line: 1, detail: stored.detail }, payload);
      assert.equal((await issuesNamed(`Made once ${from}`)).length, 0, "the issue went with the record that was refused");

      // And a row nobody answered for is created with its record, once.
      const fresh = await previewed("issues", [{ area: "Poland", name: `Made once ${from}`, catalogNumbers: [`Mi: ${from}`] }]);
      const freshRow = await prisma.agentImportRow.findFirstOrThrow({
        where: { importId: fresh.importId, line: 1 },
        select: { payload: true, detail: true },
      });
      const written = await applyIssueRow(
        context(),
        world,
        fresh.importId,
        { line: 1, detail: freshRow.detail },
        readIssuePayload(JSON.parse(freshRow.payload ?? "null"))
      );
      assert.equal(written.outcome, "written");
      const [made] = await issuesNamed(`Made once ${from}`);
      const after = await prisma.agentImportRow.findFirstOrThrow({ where: { importId: fresh.importId, line: 1 }, select: { outcome: true, detail: true } });
      assert.equal(after.outcome, "written");
      assert.equal((JSON.parse(after.detail ?? "{}") as { issueId?: string }).issueId, made.id);
    });

    it("finds the stamps that exist for many issues at once exactly as the single check finds them", async () => {
      const held = await issueOf("Held", numbers(), 3);
      const own = await issueOf("Own prefix", numbers(), 2, { prefixes: ["Mi: SP"] });
      const number = (stamp: AgentCreatedStamp) => stamp.catalogNumbers[0].replace(/^Mi·\S+ /, "");
      const entries = [
        // The area's prefix: two held, one free.
        { context: { areaId: polandId }, candidates: [number(held.createdStamps[0]), number(held.createdStamps[2]), "99999"] },
        // The same numbers under another prefix are other stamps.
        { context: { areaId: polandId, prefixes: { [michelId]: { prefix: "XX", joined: false } } }, candidates: [number(held.createdStamps[0])] },
        // The own prefix of an issue that has stamps under it.
        { context: { areaId: polandId, prefixes: { [michelId]: { prefix: "SP", joined: false } } }, candidates: [number(own.createdStamps[1])] },
        { context: { areaId: polandId }, candidates: [] },
      ].map((entry) => ({ context: entry.context, candidates: entry.candidates.map((value) => ({ catalogVendorId: michelId, number: value })) }));

      const many = await findCatalogDuplicatesForContexts(userId, collectionId, entries);
      assert.equal(many.length, entries.length);
      for (const [at, entry] of entries.entries()) {
        const single = await findCatalogDuplicatesForCandidates(userId, collectionId, entry.context, entry.candidates, null);
        assert.deepEqual(
          many[at].filter((check) => check.stamps.length > 0).map((check) => [check.label, check.stamps.map((stamp) => stamp.stampId).sort()]),
          single.map((group) => [group.label, group.stamps.map((stamp) => stamp.stampId).sort()]),
          `entry ${at}`
        );
        assert.equal(many[at].length, entry.candidates.length, "every candidate comes back, held or not");
      }
      assert.deepEqual(many[0].map((check) => check.stamps.length), [1, 1, 0]);
      assert.deepEqual(many[1].map((check) => check.stamps.length), [0]);
      assert.deepEqual(many[2].map((check) => [check.label, check.stamps.length]), [[`Mi·SP ${number(own.createdStamps[1])}`, 1]]);
      // Another collection's owner reaches nothing.
      await assert.rejects(findCatalogDuplicatesForContexts(otherUserId, collectionId, entries));
    });

    it("takes as many rows as the other kinds, and longer lines", async () => {
      const created = await create("issues");
      assert.equal(created.maxRows, IMPORT_MAX_ROWS.issues);
      assert.match(created.rowExample, /"catalogNumbers"/);
      const from = numbers();
      const listed = Array.from({ length: 400 }, (_, at) => from * 1000 + at * 2).join(", ");
      const line = JSON.stringify({ area: "Poland", name: `Long ${from}`, catalogNumbers: [`Mi: ${listed}`], generateStamps: false });
      assert.ok(line.length > IMPORT_MAX_LINE_CHARS.colnect_ids && line.length < IMPORT_MAX_LINE_CHARS.issues);
      const sent = await send(created.uploadUrl, `${line}\n`);
      assert.equal(sent.status, 201, JSON.stringify(sent.body));
    });
  });

  // ── Translations ────────────────────────────────────────────────────────

  describe("a file of translations", () => {
    it("is previewed as `set_translations` would judge each row, keeps a translation that is there, and writes nothing", async () => {
      const from = numbers();
      const plain = await issueOf(`Plain ${from}`, from, 1);
      const same = await issueOf(`Same ${from}`, from + 10, 1, { names: ["de: Gleich"] });
      const kept = await issueOf(`Kept ${from}`, from + 20, 1, { names: ["de: Alt"] });
      const replaced = await issueOf(`Replaced ${from}`, from + 30, 1, { names: ["de: Alt"] });
      const condition = await prisma.stampCondition.create({ data: { collectionId, name: `Mint ${from}`, abbreviation: `M${from}`, sortOrder: from } });
      const own = (await prisma.collection.findUniqueOrThrow({ where: { id: collectionId }, select: { defaultLanguage: true } })).defaultLanguage;

      const { preview: answer } = await previewed("translations", [
        { key: `issue.name.${plain.issueId}`, language: "de", text: "Einfach" },
        { key: `issue.name.${same.issueId}`, language: "de", text: "Gleich" },
        { key: `issue.name.${kept.issueId}`, language: "de", text: "Neu" },
        { key: `issue.name.${replaced.issueId}`, language: "DE", text: "Neu", replace: true },
        { key: "issue.name.cmnosuchissue", language: "de", text: "X" },
        // A generated stamp has no name of its own: there is nothing to translate.
        { key: `stamp.name.${plain.createdStamps[0].stampId}`, language: "de", text: "X" },
        { key: `issue.name.${plain.issueId}`, language: own, text: "X" },
        { key: `issue.name.${plain.issueId}`, language: "fr", text: "X" },
        { key: `issue.title.${plain.issueId}`, language: "de", text: "X" },
        { key: `issue.name.${plain.issueId}`, language: "de", text: "Nochmal" },
        { key: `issue.name.${otherIssueId}`, language: "de", text: "X" },
        { key: `condition.abbreviation.${condition.id}`, language: "de", text: "pf" },
      ]);

      assert.deepEqual(
        [answer.rows, answer.write, answer.unchanged, answer.refused, answer.conflicts, answer.problemCount],
        [12, 3, 2, 7, 0, 7]
      );
      assert.deepEqual(answer.problems.map((problem) => problem.line), [5, 6, 7, 8, 9, 10, 11]);
      const reason = (line: number) => answer.problems.find((problem) => problem.line === line)?.reason ?? "";
      assert.match(reason(5), /^This key names no text in this collection: issue\.name\.cmnosuchissue\./);
      assert.match(reason(6), /^This text is empty in the collection's own language, so there is nothing to translate/);
      assert.match(reason(7), new RegExp(`^"${own}" is this collection's own language`));
      assert.match(reason(8), /^"fr" is not a language this collection lists or prints in/);
      assert.deepEqual(answer.problems.find((problem) => problem.line === 8)?.accepted, ["de"]);
      assert.match(reason(9), /which is not a text's key/);
      assert.equal(reason(10), "It names the same text as line 1, which was read first. Send each text once.");
      assert.match(reason(11), /^This key names no text in this collection/, "another collection's text is none of this one's");

      const rows = await resultOf(answer.resultUrl);
      assert.deepEqual(
        rows.map((row) => row.status),
        ["write", "unchanged", "unchanged", "write", "refused", "refused", "refused", "refused", "refused", "refused", "refused", "write"]
      );
      assert.deepEqual({ key: rows[0].key, language: rows[0].language, text: rows[0].text, before: rows[0].before }, {
        key: `issue.name.${plain.issueId}`,
        language: "de",
        text: "Einfach",
        before: undefined,
      });
      assert.equal(rows[1].reason, undefined, "already as wanted");
      assert.equal(rows[2].reason, 'The text already has a translation — "Alt" — and is left as it is. A row replaces one only with "replace": true.');
      assert.equal(rows[2].current, "Alt");
      assert.deepEqual([rows[3].language, rows[3].before], ["de", "Alt"]);

      assert.equal(await germanOf(plain.issueId), null, "nothing was written");
      assert.equal(await germanOf(replaced.issueId), "Alt");
    });

    it("is applied through the tool's own write, and writes nothing the second time", async () => {
      const from = numbers();
      const plain = await issueOf(`Plain ${from}`, from, 1);
      const kept = await issueOf(`Kept ${from}`, from + 20, 1, { names: ["de: Alt"] });
      const replaced = await issueOf(`Replaced ${from}`, from + 30, 1, { names: ["de: Alt"] });
      const condition = await prisma.stampCondition.create({ data: { collectionId, name: `Mint ${from}`, abbreviation: `M${from}`, sortOrder: from } });
      const { importId } = await previewed("translations", [
        { key: `issue.name.${plain.issueId}`, language: "de", text: "Einfach" },
        { key: `issue.name.${kept.issueId}`, language: "de", text: "Neu" },
        { key: "issue.name.cmnosuchissue", language: "de", text: "X" },
        { key: `issue.name.${replaced.issueId}`, language: "de", text: "Neu", replace: true },
        { key: `condition.abbreviation.${condition.id}`, language: "de", text: "pf" },
      ]);

      const first = await apply(importId);
      assert.deepEqual(
        [first.complete, first.written, first.unchanged, first.changedSincePreview, first.refused, first.remaining],
        [true, 3, 0, 0, 0, 0]
      );
      assert.equal(await germanOf(plain.issueId), "Einfach");
      assert.equal(await germanOf(kept.issueId), "Alt", "kept");
      assert.equal(await germanOf(replaced.issueId), "Neu");
      assert.equal(
        (await prisma.stampConditionTranslation.findFirst({ where: { stampConditionId: condition.id, language: "de" } }))?.abbreviation,
        "pf"
      );
      const rows = await resultOf(first.resultUrl);
      assert.deepEqual(
        rows.map((row) => [row.line, row.status, row.outcome ?? null]),
        [
          [1, "write", "written"],
          [2, "unchanged", null],
          [3, "refused", null],
          [4, "write", "written"],
          [5, "write", "written"],
        ]
      );

      // Changed by hand afterwards; a second apply leaves it.
      await translate([`issue.name.${plain.issueId}: Von Hand`], true);
      const second = await apply(importId);
      assert.deepEqual([second.complete, second.written, second.remaining], [true, 3, 0]);
      assert.equal(await germanOf(plain.issueId), "Von Hand");
    });

    it("leaves alone a translation that is not what the preview found, and writes the others", async () => {
      const from = numbers();
      const translated = await issueOf(`Translated meanwhile ${from}`, from, 1);
      const changed = await issueOf(`Changed meanwhile ${from}`, from + 10, 1, { names: ["de: Alt"] });
      const done = await issueOf(`Done meanwhile ${from}`, from + 20, 1);
      const gone = await prisma.stampCondition.create({ data: { collectionId, name: `Gone ${from}`, abbreviation: `G${from}`, sortOrder: from } });
      const emptied = await issueOf(`Emptied meanwhile ${from}`, from + 30, 1);
      const untouched = await issueOf(`Untouched ${from}`, from + 40, 1);
      const { importId, preview: answer } = await previewed("translations", [
        { key: `issue.name.${translated.issueId}`, language: "de", text: "Aus der Datei" },
        { key: `issue.name.${changed.issueId}`, language: "de", text: "Aus der Datei", replace: true },
        { key: `issue.name.${done.issueId}`, language: "de", text: "Schon da" },
        { key: `condition.name.${gone.id}`, language: "de", text: "Weg" },
        { key: `issue.name.${emptied.issueId}`, language: "de", text: "Leer" },
        { key: `issue.name.${untouched.issueId}`, language: "de", text: "Unberührt" },
      ]);
      assert.deepEqual([answer.write, answer.refused], [6, 0]);

      await translate([`issue.name.${translated.issueId}: Inzwischen`]);
      await translate([`issue.name.${changed.issueId}: Geändert`], true);
      await translate([`issue.name.${done.issueId}: Schon da`]);
      await prisma.stampCondition.delete({ where: { id: gone.id } });
      // The text itself emptied: there is nothing left to translate, which is the tool's refusal.
      await prisma.issue.update({ where: { id: emptied.issueId }, data: { name: null } });

      const applied = await apply(importId);
      assert.deepEqual(
        [applied.complete, applied.written, applied.unchanged, applied.changedSincePreview, applied.refused],
        [true, 1, 1, 3, 1]
      );
      assert.deepEqual(
        applied.problems.map((problem) => [problem.line, problem.outcome]),
        [
          [1, "changed_since_preview"],
          [2, "changed_since_preview"],
          [4, "changed_since_preview"],
          [5, "refused"],
        ]
      );
      assert.match(applied.problems[3].reason, /^This text is empty in the collection's own language/);
      assert.equal(await germanOf(emptied.issueId), null);
      assert.equal(
        applied.problems[0].reason,
        'The translation held nothing at the preview and holds "Inzwischen" now, so the row was left alone. Preview a new import to decide on what is there now.'
      );
      assert.match(applied.problems[1].reason, /held "Alt" at the preview and holds "Geändert" now/);
      assert.match(applied.problems[2].reason, /^The text is no longer in this collection/);
      assert.equal(await germanOf(translated.issueId), "Inzwischen");
      assert.equal(await germanOf(changed.issueId), "Geändert");
      assert.equal(await germanOf(untouched.issueId), "Unberührt");
    });

    it("checks the language again at the write: one the collection no longer keeps is the tool's refusal", async () => {
      const from = numbers();
      const issue = await issueOf(`Language gone ${from}`, from, 1);
      const { importId } = await previewed("translations", [{ key: `issue.name.${issue.issueId}`, language: "de", text: "Zu spät" }]);
      await prisma.platform.updateMany({ where: { collectionId }, data: { titleLanguage: null } });
      try {
        const applied = await apply(importId);
        assert.deepEqual([applied.complete, applied.written, applied.refused], [true, 0, 1]);
        assert.match(applied.problems[0].reason, /keeps no translations/);
        assert.equal(await germanOf(issue.issueId), null);
      } finally {
        await prisma.platform.updateMany({ where: { collectionId }, data: { titleLanguage: "de" } });
      }
    });
  });
});
