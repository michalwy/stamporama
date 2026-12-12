import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { POST } from "../../src/app/api/v1/[...path]/route";
import type { AgentChecklistUpdates } from "../../src/lib/agent-api/operations/checklists";
import type { AgentIssueDetail } from "../../src/lib/agent-api/collection-reads";
import type { AgentCreatedStamp } from "../../src/lib/agent-api/operations/catalog-edits";

// **`update_checklists` (#3106), driven through the real route with real tokens.** The pure rules —
// an entry's shape, how stamps move, which warnings — are `tests/unit/checklist-update-rules.test.ts`.
// This file holds the *Done when* as calls: a preview that answers what `apply` would do and writes
// nothing; the same entries applied; an entry refused whole, its earlier writes in the same entry
// rolled back, without stopping the entries after it; `set`, an unchanged entry, a lenient remove, a
// checklist spanning issues, a type change; both warnings; the shape refusals; the batch limit; and a
// read-only token refused.

const ts = Date.now();

interface ApiErrorBody {
  error: { code: string; message: string; accepted?: string[] };
}

async function post(token: string, path: string, body: unknown) {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await POST(request, { params: Promise.resolve({ path: path.split("/").filter(Boolean) }) });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function ok<T>(token: string, path: string, body: unknown): Promise<T> {
  const answer = await post(token, path, body);
  assert.equal(answer.status, 200, `POST ${path} → ${JSON.stringify(answer.body)}`);
  return answer.body as T;
}

type CreatedIssue = AgentIssueDetail & { createdStamps: AgentCreatedStamp[] };
type Answer = AgentChecklistUpdates["entries"][number];
type Done = Extract<Answer, { status: "created" | "updated" | "unchanged" }>;
type Refused = Extract<Answer, { status: "refused" }>;

const done = (answer: Answer): Done => {
  assert.notEqual(answer.status, "refused", JSON.stringify(answer));
  return answer as Done;
};
const refusal = (answer: Answer): Refused => {
  assert.equal(answer.status, "refused", JSON.stringify(answer));
  return answer as Refused;
};
/** `st 12 (Mi·PL 100)` → `Mi·PL 100`. */
const numbers = (stamps: readonly string[]) => stamps.map((s) => s.replace(/^st \d+ \((.*)\)$/, "$1"));

describe("update_checklists (#3106)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let readOnlyToken: string;
  /** Grosik, 1928: Mi 100–103, its own checklist holding all four. */
  let grosik: CreatedIssue;
  /** Later, 1930: Mi 200–201. */
  let later: CreatedIssue;
  let grosikBasic: string;
  let laterBasic: string;
  let imperforate: string;

  const stampsOf = async (checklistId: string) =>
    (
      await prisma.checklistStamp.findMany({
        where: { checklistId },
        orderBy: [{ sortOrder: "asc" }, { stampId: "asc" }],
        select: { stamp: { select: { catalogNumbers: { select: { number: true } } } } },
      })
    ).map((row) => row.stamp.catalogNumbers[0].number);
  const checklistCount = () => prisma.checklist.count({ where: { collectionId } });
  const run = (entries: string[], apply?: boolean) =>
    ok<AgentChecklistUpdates>(token, "/checklists/batch", { entries, ...(apply === undefined ? {} : { apply }) });

  before(async () => {
    userId = `test-user-checklist-updates-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User checklist-updates-${ts}`,
        email: `test-checklist-updates-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-checklist-updates-${ts}`, name: "Checklist updates", baseCurrency: "PLN", ownerId: userId },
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
    token = (await createAssistantToken(userId, collectionId, { label: "checklist updates", scope: "read_write", kind: "agent" })).token;
    readOnlyToken = (
      await createAssistantToken(userId, collectionId, { label: "checklist updates, read", scope: "read", kind: "agent" })
    ).token;
    grosik = await ok<CreatedIssue>(token, "/issues", { area: "Poland", year: 1928, name: "Grosik", catalog_numbers: ["Mi: 100-103"] });
    later = await ok<CreatedIssue>(token, "/issues", { area: "Poland", year: 1930, name: "Later", catalog_numbers: ["Mi: 200-201"] });
    grosikBasic = grosik.checklists[0].checklistId;
    laterBasic = later.checklists[0].checklistId;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.checklist.deleteMany({ where: { collectionId } });
    await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.platform.deleteMany({ where: { collectionId } });
    await prisma.collectionArea.deleteMany({ where: { collectionId } });
    await prisma.catalogVendor.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: collectionId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  const firstEntries = () => [
    `issue_id=${grosik.issueId}\nname=Imperforate\nnames=de: Geschnitten\nstamps=Mi 100\nstamps=Mi 101`,
    `checklist_id=${grosikBasic}\nremove=Mi 103`,
  ];

  it("previews without `apply`: answers what it would do, warns, and writes nothing", async () => {
    const before = await checklistCount();
    const preview = await run(firstEntries());
    assert.equal(preview.applied, false);
    assert.deepEqual([preview.created, preview.updated, preview.unchanged, preview.refused], [1, 1, 0, 0]);
    const created = done(preview.entries[0]);
    assert.equal(created.status, "created");
    assert.equal(created.checklistId, undefined, "a checklist a preview creates has no id");
    assert.equal(created.name, "Imperforate");
    assert.deepEqual(numbers(created.added), ["Mi·PL 100", "Mi·PL 101"]);
    assert.match(created.added[0], /^st \d+ \(Mi·PL 100\)$/);
    const changed = done(preview.entries[1]);
    assert.equal(changed.status, "updated");
    assert.equal(changed.checklistId, grosikBasic);
    assert.deepEqual(numbers(changed.removed), ["Mi·PL 103"]);

    // Mi 100 and 101 would be on two standard checklists of Grosik; Mi 103 on none.
    const two = preview.warnings.filter((w) => w.warning === "on_two_checklists");
    assert.deepEqual(two.map((w) => numbers([w.stamp])[0]).sort(), ["Mi·PL 100", "Mi·PL 101"]);
    for (const w of two) {
      assert.ok(w.warning === "on_two_checklists");
      assert.equal(w.type, "standard");
      assert.equal(w.issueId, grosik.issueId);
      assert.deepEqual(
        w.checklists.map((c) => [c.checklistId ?? null, c.name, c.entry ?? null]),
        [
          [grosikBasic, "Grosik", null],
          [null, "Imperforate", 0],
        ]
      );
    }
    assert.deepEqual(
      preview.warnings.filter((w) => w.warning === "on_no_checklist").map((w) => numbers([w.stamp])[0]),
      ["Mi·PL 103"]
    );

    assert.equal(await checklistCount(), before, "nothing created");
    assert.deepEqual(await stampsOf(grosikBasic), ["100", "101", "102", "103"], "nothing removed");
  });

  it("applies the same entries with `apply: true`", async () => {
    const before = await checklistCount();
    const applied = await run(firstEntries(), true);
    assert.equal(applied.applied, true);
    const created = done(applied.entries[0]);
    assert.ok(created.checklistId);
    imperforate = created.checklistId;
    assert.equal(await checklistCount(), before + 1);
    assert.deepEqual(await stampsOf(imperforate), ["100", "101"]);
    assert.deepEqual(await stampsOf(grosikBasic), ["100", "101", "102"]);
    const row = await prisma.checklist.findUniqueOrThrow({
      where: { id: imperforate },
      select: { issueId: true, kind: true, translations: { select: { language: true, name: true } } },
    });
    assert.equal(row.issueId, grosik.issueId);
    assert.equal(row.kind, "standard");
    assert.deepEqual(row.translations, [{ language: "de", name: "Geschnitten" }]);
    assert.ok(applied.warnings.some((w) => w.warning === "on_two_checklists" && w.checklists.some((c) => c.checklistId === imperforate)));
  });

  it("refuses an entry whole — its rename rolled back with it — and goes on with the others", async () => {
    const answer = await run(
      [
        // A rename and a stamp of another issue: the rename is written, then the add refuses the entry.
        `checklist_id=${grosikBasic}\nname=Renamed\nadd=Mi 200`,
        `checklist_id=${laterBasic}\nname=Later basic\nnames=de: Später`,
        `checklist_id=nope\nadd=Mi 100`,
        `checklist_id=${laterBasic}\nadd=Mi 999`,
      ],
      true
    );
    assert.deepEqual([answer.updated, answer.refused], [1, 3]);
    const notOnIssue = refusal(answer.entries[0]);
    assert.match(notOnIssue.reason, /"Grosik" belongs to the issue "Grosik" and holds only that issue's stamps/);
    assert.deepEqual(numbers(notOnIssue.accepted ?? []), ["Mi·PL 200"]);
    assert.equal((await prisma.checklist.findUniqueOrThrow({ where: { id: grosikBasic } })).name, "Grosik", "the rename went with it");
    assert.deepEqual(await stampsOf(grosikBasic), ["100", "101", "102"]);

    const renamed = done(answer.entries[1]);
    assert.deepEqual(renamed.changed, ["name", "names"]);
    assert.equal((await prisma.checklist.findUniqueOrThrow({ where: { id: laterBasic } })).name, "Later basic");

    assert.match(refusal(answer.entries[2]).reason, /No checklist with id "nope"/);
    assert.match(refusal(answer.entries[3]).reason, /Nothing of this entry was written/);
  });

  it("sets the whole content, answers a change to what is already there as unchanged, and removes leniently", async () => {
    const answer = await run(
      [
        `checklist_id=${grosikBasic}\nset=Mi 100\nset=Mi 101\nset=Mi 102\nset=Mi 103`,
        `checklist_id=${grosikBasic}\nset=Mi 103\nset=Mi 102\nset=Mi 101\nset=Mi 100`,
        `checklist_id=${laterBasic}\nname=Later basic\nremove=Mi 100\nremove=Mi 999`,
      ],
      true
    );
    const set = done(answer.entries[0]);
    assert.equal(set.status, "updated");
    assert.deepEqual(numbers(set.added), ["Mi·PL 103"]);
    assert.deepEqual(set.removed, []);
    assert.deepEqual(await stampsOf(grosikBasic), ["100", "101", "102", "103"]);
    assert.equal(done(answer.entries[1]).status, "unchanged", "a later entry sees what an earlier one wrote");
    const lenient = done(answer.entries[2]);
    assert.equal(lenient.status, "unchanged");
    assert.deepEqual(numbers(lenient.notOnChecklist ?? []), ["Mi·PL 100"]);
    assert.deepEqual(lenient.notFound?.map((n) => n.entry), ["Mi 999"]);
  });

  it("creates a checklist spanning issues without warning of its stamps' own issue checklists", async () => {
    const answer = await run([`spanning=true\nname=Thematic\nstamps=Mi 102\nstamps=Mi 200`], true);
    const created = done(answer.entries[0]);
    assert.ok(created.checklistId);
    assert.equal((await prisma.checklist.findUniqueOrThrow({ where: { id: created.checklistId } })).issueId, null);
    assert.deepEqual(await stampsOf(created.checklistId), ["102", "200"]);
    assert.deepEqual(answer.warnings, []);
  });

  it("changes a checklist's type, after which its stamps sit on one checklist of each type", async () => {
    const answer = await run([`checklist_id=${imperforate}\ntype=specialised`], true);
    assert.deepEqual(done(answer.entries[0]).changed, ["type"]);
    assert.equal((await prisma.checklist.findUniqueOrThrow({ where: { id: imperforate } })).kind, "specialised");
    assert.deepEqual(answer.warnings, []);
  });

  it("refuses entries that are not a new checklist or a change, each on its own", async () => {
    const answer = await run([
      `issue_id=${grosik.issueId}\nspanning=true\nname=Both`,
      `checklist_id=${grosikBasic}\nstamps=Mi 100`,
      `name=Nowhere`,
      `issue_id=${grosik.issueId}\nname=X\nadd=Mi 100`,
      `checklist_id=${grosikBasic}\nset=Mi 100\nadd=Mi 101`,
      `checklist_id=${grosikBasic}`,
      `checklist_id=${grosikBasic}\ncolour=red`,
      `checklist_id=${grosikBasic}\ntype=odd`,
    ]);
    assert.equal(answer.refused, 8);
    const reasons = answer.entries.map((e) => refusal(e).reason);
    assert.match(reasons[0], /one of the two/);
    assert.match(reasons[1], /takes no `issue_id`, `spanning` or `stamps`/);
    assert.match(reasons[2], /one of the two/);
    assert.match(reasons[3], /A new checklist's stamps are `stamps`/);
    assert.match(reasons[4], /`set` is the checklist's whole new content/);
    assert.match(reasons[5], /nothing to change/);
    assert.match(reasons[6], /does not start with a field/);
    assert.match(reasons[7], /"type"/);
  });

  it("refuses more than fifty entries, and a read-only token, before anything is read", async () => {
    const tooMany = await post(token, "/checklists/batch", {
      entries: Array.from({ length: 51 }, () => `checklist_id=${grosikBasic}\nname=Grosik`),
    });
    assert.equal(tooMany.status, 400);
    assert.match((tooMany.body as ApiErrorBody).error.message, /at most 50/);
    const readOnly = await post(readOnlyToken, "/checklists/batch", { entries: [`checklist_id=${grosikBasic}\nname=X`], apply: true });
    assert.equal(readOnly.status, 403);
    assert.equal((await prisma.checklist.findUniqueOrThrow({ where: { id: grosikBasic } })).name, "Grosik");
  });
});
