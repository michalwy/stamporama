import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { recordAgentImportOutcome } from "../../src/lib/agent-imports";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { IMPORT_MAX_LINE_CHARS, IMPORT_MAX_ROWS, readChecklistPayload } from "../../src/lib/agent-api/imports";
import { applyChecklistImportRow } from "../../src/lib/agent-api/operations/checklists";
import { applyChecklistRow } from "../../src/lib/agent-api/operations/imports";
import type { AgentIssueDetail } from "../../src/lib/agent-api/collection-reads";
import type { AgentCreatedStamp } from "../../src/lib/agent-api/operations/catalog-edits";
import { POST } from "../../src/app/api/v1/[...path]/route";
import { GET as FILE_GET, PUT as FILE_PUT } from "../../src/app/api/files/[key]/route";

// **A file of checklist changes (#3109) through the real routes with a real token.** The *Done
// when* as calls: a file whose rows are entries of `update_checklists` is previewed with that
// tool's own outcomes and warnings per row, and nothing is written; the apply writes exactly the
// rows counted as `write`, and nothing the second time — a new checklist is there once; a refused
// row stops no other; and a row whose checklist changed after the preview is left alone.
// `agent-api-imports.test.ts` holds what every kind shares (links, tokens, the three operations),
// `agent-api-checklist-updates.test.ts` the rules of the tool itself.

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

interface Warning {
  line: number;
  warning: string;
  stampId: string;
  stamp: string;
  type?: string;
  issueId?: string;
  checklists?: { checklistId?: string; name: string; line?: number }[];
}

interface Preview {
  rows: number;
  write: number;
  unchanged: number;
  refused: number;
  conflicts: number;
  problemCount: number;
  problems: Problem[];
  warningCount?: number;
  warnings?: Warning[];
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

describe("a file of checklist changes (#3109)", () => {
  let userId: string;
  let collectionId: string;
  let otherUserId: string;
  let otherCollectionId: string;
  let otherStampId: string;
  let token: string;
  /** Each test's issues take catalogue numbers of their own, so no test reads another's stamps. */
  let series = 0;

  const context = () => ({ ownerId: userId, collectionId });

  /** An issue of four stamps and the checklist it comes with, which holds all four. */
  const issueOf = async (name: string) => {
    series += 1;
    const from = series * 100;
    const issue = await ok<CreatedIssue>(token, "/issues", {
      area: "Poland",
      year: 1928,
      name,
      catalog_numbers: [`Mi: ${from}-${from + 3}`],
    });
    return {
      issueId: issue.issueId,
      basic: issue.checklists[0].checklistId,
      /** The stamps' ids, and their short numbers. */
      ids: issue.createdStamps.map((stamp) => stamp.stampId),
      nos: issue.createdStamps.map((stamp) => stamp.stampNo),
      from,
    };
  };

  const create = () => ok<Created>(token, "/imports", { kind: "checklists" });
  const preview = (importId: string) => ok<Preview>(token, `/imports/${importId}/preview`);
  const apply = (importId: string) => ok<Applied>(token, `/imports/${importId}/apply`);
  const previewed = async (rows: readonly Row[]) => {
    const created = await create();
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

  /** A checklist's stamps in its order, by their Michel numbers. */
  const stampsOf = async (checklistId: string) =>
    (
      await prisma.checklistStamp.findMany({
        where: { checklistId },
        orderBy: [{ sortOrder: "asc" }, { stampId: "asc" }],
        select: { stamp: { select: { catalogNumbers: { select: { number: true } } } } },
      })
    ).map((row) => Number(row.stamp.catalogNumbers[0].number));
  const checklistsOf = async (issueId: string) =>
    (await prisma.checklist.findMany({ where: { issueId }, orderBy: { sortOrder: "asc" }, select: { name: true } })).map((c) => c.name);
  const named = async (issueId: string, name: string) => (await prisma.checklist.findFirstOrThrow({ where: { issueId, name }, select: { id: true } })).id;
  const germanNameOf = async (checklistId: string) =>
    (await prisma.checklistTranslation.findFirst({ where: { checklistId, language: "de" }, select: { name: true } }))?.name ?? null;
  /** One entry of `update_checklists`, applied — what a collector or another call does meanwhile. */
  const meanwhile = async (entry: string) => {
    const answer = await ok<{ entries: { status: string }[] }>(token, "/checklists/batch", { entries: [entry], apply: true });
    assert.ok(["created", "updated"].includes(answer.entries[0].status), JSON.stringify(answer));
  };

  beforeEach(() => {
    resetRateLimits();
  });

  before(async () => {
    const makeUser = async (key: string) => {
      const created = `test-user-importchecklists-${key}-${ts}`;
      await prisma.user.create({
        data: {
          id: created,
          name: `Test User importchecklists-${key}-${ts}`,
          email: `test-importchecklists-${key}-${ts}@example.com`,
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
        data: { slug: `col-importchecklists-${ts}`, name: "Checklists from a file", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-importchecklists-other-${ts}`, name: "Somebody else's", baseCurrency: "EUR", ownerId: otherUserId },
      })
    ).id;
    const michelId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })).id;
    await prisma.collectionArea.create({
      data: {
        collectionId,
        name: "Poland",
        catalogPrefix: "PL",
        primaryCatalogVendorId: michelId,
        collectionAreaVendors: { create: [{ catalogVendorId: michelId, areaPrefix: null }] },
      },
    });
    // A marketplace listing in German is what makes German a translation language (#293).
    await prisma.platform.create({ data: { collectionId, name: "Delcampe", titleLanguage: "de" } });
    const otherArea = await prisma.collectionArea.create({ data: { collectionId: otherCollectionId, name: "Poland", sortOrder: 0 } });
    otherStampId = (
      await prisma.stamp.create({
        data: {
          collectionId: otherCollectionId,
          name: "Not yours",
          stampAreaLinks: { create: [{ collectionAreaId: otherArea.id, isPrimary: true }] },
        },
      })
    ).id;
    token = (await createAssistantToken(userId, collectionId, { label: "checklist import", scope: "read_write", kind: "agent" })).token;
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
      await prisma.platform.deleteMany({ where: { collectionId: collection } });
      await prisma.collectionArea.deleteMany({ where: { collectionId: collection } });
      await prisma.catalogVendor.deleteMany({ where: { collectionId: collection } });
      await prisma.collection.deleteMany({ where: { id: collection } });
    }
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
    await prisma.$disconnect();
  });

  // ── The preview ─────────────────────────────────────────────────────────

  describe("the preview", () => {
    it("answers each row as `update_checklists` would, with the tool's warnings by line, and writes nothing", async () => {
      const grosik = await issueOf("Grosik");
      const later = await issueOf("Later");
      const { preview: answer } = await previewed([
        // A new checklist: stamps by id and by short number, a translated name.
        { issueId: grosik.issueId, name: "Imperforate", names: { de: "Geschnitten" }, stamps: [grosik.ids[0], grosik.nos[1]] },
        // A change: one stamp off, and one that names nothing.
        { checklistId: grosik.basic, remove: [grosik.nos[3], 999_999_999] },
        // Already as asked.
        { checklistId: later.basic, add: [later.ids[0]] },
        // No such checklist.
        { checklistId: "cmnosuchchecklist", add: [grosik.ids[0]] },
        // The tool's field names are not the file's.
        { checklist_id: later.basic, add: [later.ids[1]] },
        // A new checklist and a change at once: the tool's own reader refuses it.
        { issueId: later.issueId, name: "Extra", add: [later.ids[1]] },
        // A stamp of another collection.
        { checklistId: later.basic, add: [otherStampId] },
        // A stamp of another issue on an issue's checklist: the tool's own rule.
        { checklistId: later.basic, add: [grosik.ids[2]] },
      ]);

      assert.deepEqual(
        [answer.rows, answer.write, answer.unchanged, answer.refused, answer.conflicts, answer.problemCount],
        [8, 2, 1, 5, 0, 5]
      );
      assert.deepEqual(
        answer.problems.map((problem) => [problem.line, problem.status]),
        [4, 5, 6, 7, 8].map((line) => [line, "refused"])
      );
      const reason = (line: number) => answer.problems.find((problem) => problem.line === line)?.reason ?? "";
      assert.match(reason(4), /^No checklist with id "cmnosuchchecklist" is in this collection\./);
      assert.match(reason(5), /"checklist_id"/);
      assert.match(reason(5), /checklistId/, "the refusal names the fields a row may carry");
      assert.equal(
        reason(6),
        "A new checklist's stamps are `stamps`; `add`, `remove` and `set` change one named by `checklistId`.",
        "the tool's sentence, in the file's spelling"
      );
      assert.match(reason(7), new RegExp(`^"add" names "${otherStampId}", which is no stamp of this collection\\.`));
      assert.match(reason(8), /^"Later" belongs to the issue "Later" and holds only that issue's stamps; st \d+ \(Mi·PL 102\) is filed under another\./);
      assert.deepEqual(answer.problems.find((problem) => problem.line === 8)?.accepted, [grosik.ids[2]]);

      // The tool's warnings, each on the row that brings it about: the first two stamps would be on
      // two standard checklists of Grosik, the fourth on none.
      assert.equal(answer.warningCount, 3);
      const warnings = answer.warnings ?? [];
      assert.deepEqual(
        warnings.map((warning) => [warning.line, warning.warning, warning.stampId]),
        [
          [1, "on_two_checklists", grosik.ids[0]],
          [1, "on_two_checklists", grosik.ids[1]],
          [2, "on_no_checklist", grosik.ids[3]],
        ]
      );
      assert.match(warnings[0].stamp, /^st \d+ \(Mi·PL 100\)$/);
      assert.deepEqual([warnings[0].type, warnings[0].issueId], ["standard", grosik.issueId]);
      assert.deepEqual(warnings[0].checklists, [
        { checklistId: grosik.basic, name: "Grosik" },
        { name: "Imperforate", line: 1 },
      ]);

      // The result file: every row, with what it would do.
      const rows = await resultOf(answer.resultUrl);
      assert.deepEqual(
        rows.map((row) => [row.line, row.status]),
        [
          [1, "write"],
          [2, "write"],
          [3, "unchanged"],
          [4, "refused"],
          [5, "refused"],
          [6, "refused"],
          [7, "refused"],
          [8, "refused"],
        ]
      );
      assert.deepEqual(
        { name: rows[0].name, creates: rows[0].creates, added: rows[0].added, removed: rows[0].removed, checklistId: rows[0].checklistId },
        { name: "Imperforate", creates: true, added: [grosik.ids[0], grosik.ids[1]], removed: [], checklistId: undefined }
      );
      assert.equal((rows[0].warnings as unknown[]).length, 2);
      assert.deepEqual(
        { checklistId: rows[1].checklistId, name: rows[1].name, removed: rows[1].removed, notFound: rows[1].notFound },
        { checklistId: grosik.basic, name: "Grosik", removed: [grosik.ids[3]], notFound: ["st 999999999"] }
      );
      assert.deepEqual(rows[1].warnings, [{ warning: "on_no_checklist", stampId: grosik.ids[3] }]);
      assert.equal(rows[2].checklistId, later.basic);
      assert.equal(rows.some((row) => "payload" in row || "expect" in row), false, "what the apply carries is not the reader's");

      // Nothing was written.
      assert.deepEqual(await checklistsOf(grosik.issueId), ["Grosik"]);
      assert.deepEqual(await stampsOf(grosik.basic), [100, 101, 102, 103]);
    });

    it("lets a later row see what an earlier one would do, and names the rows of a warning", async () => {
      const issue = await issueOf("Chain");
      const { preview: answer } = await previewed([
        { checklistId: issue.basic, remove: [issue.ids[0], issue.ids[1]] },
        // Unchanged were it read against the collection as it stands: the first row took the stamp off.
        { checklistId: issue.basic, add: [issue.ids[0]] },
        { issueId: issue.issueId, name: "Shades", stamps: [issue.ids[2]] },
        { issueId: issue.issueId, name: "Papers", stamps: [issue.ids[1]] },
      ]);
      assert.deepEqual([answer.write, answer.unchanged, answer.refused], [4, 0, 0]);
      const rows = await resultOf(answer.resultUrl);
      assert.deepEqual(rows[1].added, [issue.ids[0]]);
      // The third stamp would be on the issue's checklist and on Shades; the second moved to Papers alone.
      assert.deepEqual(
        (answer.warnings ?? []).map((warning) => [warning.line, warning.warning, warning.stampId, warning.checklists]),
        [
          [
            3,
            "on_two_checklists",
            issue.ids[2],
            [
              { checklistId: issue.basic, name: "Chain" },
              { name: "Shades", line: 3 },
            ],
          ],
        ]
      );
    });

    it("refuses a row that is not an entry: an unknown field, a list that is none, an empty list", async () => {
      const issue = await issueOf("Shapes");
      const { preview: answer } = await previewed([
        { checklistId: issue.basic, add: [issue.ids[0]], colour: "red" },
        { checklistId: issue.basic, add: "all" },
        { checklistId: issue.basic, set: [] },
        { checklistId: issue.basic },
        { checklistId: issue.basic, add: [issue.ids[0]], remove: [issue.nos[0]] },
        "[1, 2]",
      ]);
      assert.deepEqual([answer.write, answer.unchanged, answer.refused], [0, 0, 6]);
      const reasons = answer.problems.map((problem) => problem.reason);
      assert.match(reasons[0], /"colour"/);
      assert.match(reasons[1], /"add"/);
      assert.match(reasons[2], /"set"/);
      assert.equal(
        reasons[3],
        "The entry names a checklist and nothing to change. Add `name`, `names`, `clearNames`, `type`, `add`, `remove` or `set`, or leave the entry out."
      );
      assert.match(reasons[4], /^The entry both adds and removes st \d+ \(Mi·PL \d+\)\./);
    });
  });

  // ── The apply ───────────────────────────────────────────────────────────

  describe("the apply", () => {
    it("writes exactly the rows the preview counted as `write`, and nothing the second time", async () => {
      const grosik = await issueOf("Grosik II");
      const later = await issueOf("Later II");
      const { importId } = await previewed([
        { issueId: grosik.issueId, name: "Imperforate", names: { de: "Geschnitten" }, stamps: [grosik.ids[0], grosik.nos[1]] },
        { checklistId: grosik.basic, name: "Perforated", remove: [grosik.nos[3]] },
        { checklistId: later.basic, add: [later.ids[0]] },
        { checklistId: "cmnosuchchecklist", add: [grosik.ids[0]] },
        { checklistId: later.basic, set: [later.ids[2], later.ids[0]] },
      ]);

      const first = await apply(importId);
      assert.deepEqual(
        [first.complete, first.written, first.unchanged, first.changedSincePreview, first.refused, first.remaining],
        [true, 3, 0, 0, 0, 0]
      );
      assert.deepEqual(await checklistsOf(grosik.issueId), ["Perforated", "Imperforate"]);
      const imperforate = await named(grosik.issueId, "Imperforate");
      assert.deepEqual(await stampsOf(imperforate), [grosik.from, grosik.from + 1]);
      assert.equal(await germanNameOf(imperforate), "Geschnitten");
      assert.deepEqual(await stampsOf(grosik.basic), [grosik.from, grosik.from + 1, grosik.from + 2]);
      // An issue's checklist reads in its issue's order, whatever order a `set` names (#2208).
      assert.deepEqual(await stampsOf(later.basic), [later.from, later.from + 2]);

      const rows = await resultOf(first.resultUrl);
      assert.deepEqual(
        rows.map((row) => [row.line, row.status, row.outcome ?? null]),
        [
          [1, "write", "written"],
          [2, "write", "written"],
          [3, "unchanged", null],
          [4, "refused", null],
          [5, "write", "written"],
        ]
      );
      // The checklist the first row made is named on its row from here on (#3110).
      assert.equal(rows[0].checklistId, imperforate);
      assert.deepEqual([rows[0].name, rows[0].creates], ["Imperforate", true], "and the rest of the row's detail is kept");

      // A second call: the import is applied, and the new checklist is there once.
      const second = await apply(importId);
      assert.deepEqual([second.complete, second.written, second.remaining], [true, 3, 0]);
      assert.deepEqual(await checklistsOf(grosik.issueId), ["Perforated", "Imperforate"]);
      assert.deepEqual(await stampsOf(later.basic), [later.from, later.from + 2]);
    });

    it("leaves alone a row whose checklist is not what the preview found, and writes the others", async () => {
      const renamed = await issueOf("Renamed");
      const refilled = await issueOf("Refilled");
      const reordered = await issueOf("Reordered");
      const translated = await issueOf("Translated");
      const deleted = await issueOf("Deleted");
      const untouched = await issueOf("Untouched");
      // A second checklist on the last-but-one issue, to be deleted after the preview.
      await meanwhile(`issue_id=${deleted.issueId}\nname=Going\nstamps=st ${deleted.nos[0]}`);
      const going = await named(deleted.issueId, "Going");

      const { importId, preview: answer } = await previewed([
        { checklistId: renamed.basic, remove: [renamed.ids[3]] },
        { checklistId: refilled.basic, name: "Refilled, all" },
        { checklistId: reordered.basic, remove: [reordered.ids[3]] },
        { checklistId: translated.basic, remove: [translated.ids[3]] },
        { checklistId: going, add: [deleted.ids[1]] },
        { checklistId: untouched.basic, remove: [untouched.ids[3]] },
      ]);
      assert.deepEqual([answer.write, answer.refused], [6, 0]);

      // Meanwhile: a name, the stamps, their order, a translated name, and a checklist gone.
      await meanwhile(`checklist_id=${renamed.basic}\nname=Renamed since`);
      await meanwhile(`checklist_id=${refilled.basic}\nremove=st ${refilled.nos[0]}`);
      const placed = await ok<{ placed: number }>(token, `/checklists/${reordered.basic}/order`, {
        stamps: [`Mi ${reordered.from + 1}`, `Mi ${reordered.from}`],
      });
      assert.equal(placed.placed, 2, JSON.stringify(placed));
      await meanwhile(`checklist_id=${translated.basic}\nnames=de: Übersetzt`);
      await prisma.checklist.delete({ where: { id: going } });

      const applied = await apply(importId);
      assert.deepEqual(
        [applied.complete, applied.written, applied.changedSincePreview, applied.refused, applied.remaining],
        [true, 1, 5, 0, 0],
        JSON.stringify(applied.problems)
      );
      assert.deepEqual(
        applied.problems.map((problem) => [problem.line, problem.outcome]),
        [1, 2, 3, 4, 5].map((line) => [line, "changed_since_preview"])
      );
      assert.match(applied.problems[0].reason, /^The checklist "Renamed since" has changed since the preview/);
      assert.match(applied.problems[4].reason, /^The checklist is no longer in this collection/);

      // Each left as the collector made it — and the one nobody touched written.
      assert.deepEqual(await stampsOf(renamed.basic), [0, 1, 2, 3].map((at) => renamed.from + at));
      assert.deepEqual(await checklistsOf(refilled.issueId), ["Refilled"]);
      assert.deepEqual(await stampsOf(reordered.basic), [1, 0, 2, 3].map((at) => reordered.from + at));
      assert.deepEqual(await stampsOf(translated.basic), [0, 1, 2, 3].map((at) => translated.from + at));
      assert.deepEqual(await stampsOf(untouched.basic), [0, 1, 2].map((at) => untouched.from + at));
    });

    it("writes two rows of one checklist one after the other, and neither when the first is left alone", async () => {
      const whole = await issueOf("Whole chain");
      const broken = await issueOf("Broken chain");
      const { importId } = await previewed([
        { checklistId: whole.basic, remove: [whole.ids[3]] },
        { checklistId: whole.basic, name: "Whole chain, short", remove: [whole.ids[2]] },
        { checklistId: broken.basic, remove: [broken.ids[3]] },
        { checklistId: broken.basic, remove: [broken.ids[2]] },
      ]);
      await meanwhile(`checklist_id=${broken.basic}\nremove=st ${broken.nos[0]}`);

      const applied = await apply(importId);
      assert.deepEqual([applied.written, applied.changedSincePreview, applied.refused], [2, 2, 0]);
      assert.deepEqual(await stampsOf(whole.basic), [whole.from, whole.from + 1]);
      assert.deepEqual(await checklistsOf(whole.issueId), ["Whole chain, short"]);
      // The second row was worked out on top of the first, which was not written: it is left alone too.
      assert.deepEqual(await stampsOf(broken.basic), [broken.from + 1, broken.from + 2, broken.from + 3]);
    });

    it("answers a row the tool refuses at the write as refused, and goes on with the next", async () => {
      const issue = await issueOf("Moved away");
      const next = await issueOf("Next");
      await meanwhile(`checklist_id=${issue.basic}\nremove=st ${issue.nos[3]}`);
      const { importId, preview: answer } = await previewed([
        { checklistId: issue.basic, add: [issue.ids[3]] },
        { issueId: next.issueId, name: "After the refusal", stamps: [next.ids[0]] },
      ]);
      assert.deepEqual([answer.write, answer.refused], [2, 0]);
      // The stamp leaves the issue: the checklist is as the preview found it, and may no longer hold it.
      await prisma.issueMember.deleteMany({ where: { issueId: issue.issueId, stampId: issue.ids[3] } });

      const applied = await apply(importId);
      assert.deepEqual([applied.complete, applied.written, applied.changedSincePreview, applied.refused], [true, 1, 0, 1]);
      assert.deepEqual(applied.problems.map((problem) => [problem.line, problem.outcome]), [[1, "refused"]]);
      assert.match(applied.problems[0].reason, /holds only that issue's stamps/);
      assert.deepEqual(await stampsOf(issue.basic), [issue.from, issue.from + 1, issue.from + 2]);
      assert.deepEqual(await checklistsOf(next.issueId), ["Next", "After the refusal"]);
    });

    it("writes a row and its record together or not at all", async () => {
      const issue = await issueOf("Together");
      const create = { kind: "create" as const, issueId: issue.issueId, name: "Never made", stampIds: [issue.ids[0]] };
      await assert.rejects(
        applyChecklistImportRow(context(), create, async () => {
          throw new Error("the record could not be written");
        }),
        /the record could not be written/
      );
      assert.deepEqual(await checklistsOf(issue.issueId), ["Together"], "the checklist went with its record");

    });

    it("does not write a row that another call answered for while this one was writing it", async () => {
      const issue = await issueOf("Answered");
      const { importId } = await previewed([{ issueId: issue.issueId, name: "Made once", stamps: [issue.ids[0]] }]);
      const stored = await prisma.agentImportRow.findFirstOrThrow({ where: { importId, line: 1 }, select: { payload: true, detail: true } });
      const payload = readChecklistPayload(JSON.parse(stored.payload ?? "null"));
      assert.ok(payload, "the preview kept what the apply writes");

      // The row as this call read it has no outcome; another call records one before the write.
      assert.equal(await recordAgentImportOutcome(collectionId, importId, 1, "written", null), true);
      assert.equal(await recordAgentImportOutcome(collectionId, importId, 1, "refused", "late"), false, "a row is answered for once");
      await applyChecklistRow(context(), importId, { line: 1, detail: stored.detail }, payload);
      assert.deepEqual(await checklistsOf(issue.issueId), ["Answered"], "the checklist went with the record that was refused");
      const row = await prisma.agentImportRow.findFirstOrThrow({ where: { importId, line: 1 }, select: { outcome: true, outcomeReason: true } });
      assert.deepEqual([row.outcome, row.outcomeReason], ["written", null]);

      // And a row nobody answered for is written with its record, once.
      const fresh = await previewed([{ issueId: issue.issueId, name: "Made once", stamps: [issue.ids[0]] }]);
      const freshRow = await prisma.agentImportRow.findFirstOrThrow({
        where: { importId: fresh.importId, line: 1 },
        select: { payload: true, detail: true },
      });
      const written = await applyChecklistRow(
        context(),
        fresh.importId,
        { line: 1, detail: freshRow.detail },
        readChecklistPayload(JSON.parse(freshRow.payload ?? "null"))
      );
      assert.equal(written.outcome, "written");
      assert.deepEqual(await checklistsOf(issue.issueId), ["Answered", "Made once"]);
      assert.equal(
        (await prisma.agentImportRow.findFirstOrThrow({ where: { importId: fresh.importId, line: 1 }, select: { outcome: true } })).outcome,
        "written"
      );
    });
  });

  // ── The file's limits ───────────────────────────────────────────────────

  describe("the file's limits", () => {
    it("are the kind's: fewer rows than the other kinds, and lines long enough for a checklist's stamps", async () => {
      const created = await create();
      assert.equal(created.maxRows, IMPORT_MAX_ROWS.checklists);
      assert.ok(IMPORT_MAX_ROWS.checklists < IMPORT_MAX_ROWS.colnect_ids);
      assert.match(created.rowExample, /checklistId/);

      const tooMany = await send(created.uploadUrl, '{"checklistId":"x","add":[1]}\n'.repeat(IMPORT_MAX_ROWS.checklists + 1));
      assert.equal(tooMany.status, 413, JSON.stringify(tooMany.body));
      assert.match(String(tooMany.body.error), new RegExp(`more than ${IMPORT_MAX_ROWS.checklists} rows`));

      // A line longer than the other kinds take, on the same link: the refusal spent nothing.
      const issue = await issueOf("Long line");
      const padding = Array.from({ length: 600 }, (_, at) => 900_000_000 + at);
      const line = JSON.stringify({ checklistId: issue.basic, remove: [issue.nos[3], ...padding] });
      assert.ok(line.length > IMPORT_MAX_LINE_CHARS.colnect_ids && line.length < IMPORT_MAX_LINE_CHARS.checklists);
      const sent = await send(created.uploadUrl, `${line}\n`);
      assert.equal(sent.status, 201, JSON.stringify(sent.body));
      const answer = await preview(created.importId);
      assert.deepEqual([answer.rows, answer.write, answer.refused], [1, 1, 0]);

      // The same line is too long for a kind whose rows are short.
      const other = await ok<Created>(token, "/imports", { kind: "colnect_ids" });
      const refused = await send(other.uploadUrl, `${line}\n`);
      assert.equal(refused.status, 400, JSON.stringify(refused.body));
    });
  });
});
