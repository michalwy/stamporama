import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/items";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createWant } from "../../src/lib/wants";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { buildOpenApiDocument } from "../../src/lib/agent-api/openapi";
import { buildToolList } from "../../src/lib/agent-api/mcp";
import { GET, PATCH, POST } from "../../src/app/api/v1/[...path]/route";
import type { AgentWant } from "../../src/lib/agent-api/want-reads";
import type { AgentMissingWantsPreview } from "../../src/lib/agent-api/want-writes";
import type { ListResponse } from "../../src/lib/agent-api/list";

// **Writing wants through the agent API (#2981), driven through the real route with a real token.**
//
// `tests/unit/agent-api-want-writes.test.ts` holds how an acceptance set is read. What only a
// database can hold is everything below: that each write reaches the want list through the very
// function the screen calls, answers with the want in `list_wants`' own shape, leaves alone what it
// was not told to change, and that *Add missing to want list* skips what is held and what is already
// wanted — so a second run writes nothing.

const ts = Date.now();

function v1(token: string, method: string, path: string, body?: unknown) {
  const [pathname, search] = path.split("?");
  const url = `http://localhost/api/v1${pathname}${search ? `?${search}` : ""}`;
  return {
    request: new NextRequest(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    context: { params: Promise.resolve({ path: pathname.split("/").filter(Boolean) }) },
  };
}

const HANDLERS = { GET, POST, PATCH } as const;

async function call<T>(token: string, method: keyof typeof HANDLERS, path: string, body?: unknown): Promise<T> {
  const { request, context } = v1(token, method, path, body);
  const response = await HANDLERS[method](request, context);
  const answer = await response.json();
  assert.equal(response.status, 200, `${method} ${path} → ${JSON.stringify(answer)}`);
  return answer as T;
}

async function refused(
  token: string,
  method: keyof typeof HANDLERS,
  path: string,
  body?: unknown
): Promise<{ status: number; error: { code: string; message: string; accepted?: string[] } }> {
  const { request, context } = v1(token, method, path, body);
  const response = await HANDLERS[method](request, context);
  const answer = await response.json();
  assert.ok(response.status >= 400, `expected a refusal, got ${JSON.stringify(answer)}`);
  return { status: response.status, error: answer.error };
}

describe("the want writes (#2981)", () => {
  let userId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let token: string;
  let readOnlyToken: string;

  let issueId: string;
  let checklistId: string;
  /** On the checklist and held in MNH. */
  let heldStampId: string;
  /** On the checklist, held by nobody. */
  let gapStampId: string;
  /** On the checklist, held by nobody, and already carrying an open want for anything. */
  let wantedGapStampId: string;
  /** On no checklist. */
  let looseStampId: string;
  let foreignWantId: string;

  before(async () => {
    userId = `test-user-wantwrites-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User wantwrites-${ts}`,
        email: `test-wantwrites-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-wantwrites-${ts}`, name: "Want writes", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-wantwrites-other-${ts}`, name: "Want writes, other", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;

    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const areaId = (
      await prisma.collectionArea.create({
        data: { collectionId, name: "Poland", catalogPrefix: "PL", primaryCatalogVendorId: vendor.id },
      })
    ).id;
    const mnhId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 },
      })
    ).id;
    await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 1 } });
    await prisma.certificateStatus.create({ data: { collectionId, name: "PZF", abbreviation: "PZF", sortOrder: 0 } });
    await prisma.stampFormat.create({ data: { collectionId, name: "Pair", abbreviation: "Pr", sortOrder: 0 } });

    const issue = await prisma.issue.create({
      data: { collectionId, issueNo: 2981, collectionAreaId: areaId, name: "Castles", year: 1951 },
    });
    issueId = issue.id;

    async function stamp(name: string, number: string, onIssue = true): Promise<string> {
      const row = await prisma.stamp.create({ data: { collectionId, name, issuedYear: 1951 } });
      await prisma.stampCollectionArea.create({ data: { stampId: row.id, collectionAreaId: areaId, isPrimary: true } });
      if (onIssue) await prisma.issueMember.create({ data: { issueId: issue.id, stampId: row.id } });
      await prisma.stampCatalogNumber.create({ data: { stampId: row.id, catalogVendorId: vendor.id, number } });
      return row.id;
    }
    heldStampId = await stamp("Wawel", "700");
    gapStampId = await stamp("Malbork", "701");
    wantedGapStampId = await stamp("Niedzica", "702");
    looseStampId = await stamp("Loose", "703", false);

    checklistId = (
      await prisma.checklist.create({
        data: {
          collectionId,
          issueId,
          name: "Basic set",
          sortOrder: 0,
          stamps: {
            create: [
              { stampId: heldStampId, sortOrder: 0 },
              { stampId: gapStampId, sortOrder: 1 },
              { stampId: wantedGapStampId, sortOrder: 2 },
            ],
          },
        },
      })
    ).id;

    await createItem(userId, collectionId, { stampId: heldStampId, conditionId: mnhId, inCollection: true });
    await createWant(userId, collectionId, {
      stampId: wantedGapStampId,
      conditionIds: [],
      certificateStatusIds: [],
      formatIds: [],
      priority: "normal",
      notes: null,
    });

    // A want in another collection of the same owner: the token is pinned to the first, so this one
    // must be refused as unknown rather than edited.
    const otherStamp = await prisma.stamp.create({ data: { collectionId: otherCollectionId, name: "Elsewhere" } });
    foreignWantId = (
      await createWant(userId, otherCollectionId, {
        stampId: otherStamp.id,
        conditionIds: [],
        certificateStatusIds: [],
        formatIds: [],
        priority: "normal",
        notes: null,
      })
    ).ids[0];

    token = (await createAssistantToken(userId, collectionId, { label: "wants", scope: "read_write", kind: "agent" }))
      .token;
    readOnlyToken = (
      await createAssistantToken(userId, collectionId, { label: "wants, read only", scope: "read", kind: "agent" })
    ).token;
  });

  after(async () => {
    const ids = [collectionId, otherCollectionId];
    await prisma.assistantToken.deleteMany({ where: { collectionId: { in: ids } } });
    await prisma.wantCondition.deleteMany({ where: { want: { collectionId: { in: ids } } } });
    await prisma.wantCertificateStatus.deleteMany({ where: { want: { collectionId: { in: ids } } } });
    await prisma.wantFormat.deleteMany({ where: { want: { collectionId: { in: ids } } } });
    await prisma.want.deleteMany({ where: { collectionId: { in: ids } } });
    await prisma.item.deleteMany({ where: { collectionId: { in: ids } } });
    await prisma.checklistStamp.deleteMany({ where: { checklist: { collectionId } } });
    await prisma.checklist.deleteMany({ where: { collectionId } });
    await prisma.stampCatalogNumber.deleteMany({ where: { stamp: { collectionId } } });
    await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.stampCollectionArea.deleteMany({ where: { stamp: { collectionId } } });
    await prisma.stamp.deleteMany({ where: { collectionId: { in: ids } } });
    await prisma.collectionArea.deleteMany({ where: { collectionId } });
    await prisma.stampFormat.deleteMany({ where: { collectionId } });
    await prisma.certificateStatus.deleteMany({ where: { collectionId } });
    await prisma.stampCondition.deleteMany({ where: { collectionId } });
    await prisma.catalogVendor.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it("is published once, in the document and the tool list, with `writes` declared honestly", () => {
    const document = buildOpenApiDocument(OPERATIONS, { appVersion: "test" }) as {
      paths: Record<string, Record<string, { operationId: string }>>;
    };
    const published = new Set(
      Object.values(document.paths).flatMap((methods) => Object.values(methods).map((op) => op.operationId))
    );
    const tools = buildToolList(OPERATIONS).map((tool) => tool.name);
    const byName = new Map(OPERATIONS.map((operation) => [operation.name, operation.writes]));
    for (const [name, writes] of [
      ["create_want", true],
      ["update_want", true],
      ["preview_missing_wants", false],
      ["add_missing_wants", true],
    ] as const) {
      assert.ok(published.has(name), `${name} is not in the document`);
      assert.ok(tools.includes(name), `${name} is not a tool`);
      assert.equal(byName.get(name), writes, `${name} must declare writes: ${writes}`);
    }
  });

  it("creates a want for one stamp, named by catalogue number, on stated terms", async () => {
    const answer = await call<{ created: number; skipped: number; wants: AgentWant[] }>(token, "POST", "/wants", {
      stamp: "Mi 703",
      conditions: ["MNH"],
      certificates: ["(no certificate)", "PZF"],
      priority: "high",
      note: "Only with full gum",
    });
    assert.equal(answer.created, 1);
    assert.equal(answer.skipped, 0);
    const [want] = answer.wants;
    assert.equal(want.stampId, looseStampId);
    assert.deepEqual(want.conditions, ["Mint Never Hinged"]);
    assert.deepEqual([...want.certificates].sort(), ["(no certificate)", "PZF"]);
    assert.deepEqual(want.formats, ["(any)"]);
    assert.equal(want.priority, "high");
    assert.equal(want.notes, "Only with full gum");
    assert.equal(want.closedAt, undefined);
  });

  it("edits only what it is sent: narrows, widens back to any, and leaves the rest", async () => {
    const { stampNo } = await prisma.stamp.findUniqueOrThrow({ where: { id: gapStampId }, select: { stampNo: true } });
    const created = await call<{ wants: AgentWant[] }>(token, "POST", "/wants", {
      stamp: `st ${stampNo}`,
      formats: ["(single)", "Pair"],
      note: "first note",
    });
    const wantId = created.wants[0].wantId;

    const narrowed = await call<AgentWant>(token, "PATCH", `/wants/${wantId}`, { conditions: ["U"] });
    assert.deepEqual(narrowed.conditions, ["Used"]);
    assert.deepEqual([...narrowed.formats].sort(), ["(single)", "Pair"], "an axis not sent keeps its set");
    assert.equal(narrowed.notes, "first note");
    assert.equal(narrowed.priority, "normal");

    const widened = await call<AgentWant>(token, "PATCH", `/wants/${wantId}`, {
      conditions: ["(any)"],
      formats: [],
      priority: "low",
      clear_note: true,
    });
    assert.deepEqual(widened.conditions, ["(any)"]);
    assert.deepEqual(widened.formats, ["(any)"]);
    assert.equal(widened.priority, "low");
    assert.equal(widened.notes, undefined);
    assert.equal(widened.stampId, gapStampId, "an edit never moves a want to another stamp");
  });

  it("closes and reopens a want, and closing twice keeps the first moment", async () => {
    const created = await call<{ wants: AgentWant[] }>(token, "POST", "/wants", { stamp: heldStampId });
    const wantId = created.wants[0].wantId;

    const closed = await call<AgentWant>(token, "PATCH", `/wants/${wantId}`, { status: "closed" });
    assert.ok(closed.closedAt);
    const again = await call<AgentWant>(token, "PATCH", `/wants/${wantId}`, { status: "closed" });
    assert.equal(again.closedAt, closed.closedAt);

    const reopened = await call<AgentWant>(token, "PATCH", `/wants/${wantId}`, { status: "open" });
    assert.equal(reopened.closedAt, undefined);
    // Held already, and a want for it is still the collector's to have: the copy tally says so.
    assert.equal(reopened.copiesOfStamp.held, 1);
  });

  it("wants a whole checklist on the same terms, skipping a stamp already wanted", async () => {
    // Every open want of the checklist's stamps but the seeded one is closed first, so the count is
    // about this call alone.
    await prisma.want.updateMany({
      where: { collectionId, stampId: { in: [heldStampId, gapStampId] }, closedAt: null },
      data: { closedAt: new Date() },
    });
    const answer = await call<{ created: number; skipped: number; wants: AgentWant[] }>(token, "POST", "/wants", {
      checklist_id: checklistId,
      priority: "low",
    });
    assert.equal(answer.created, 2, "held and gap; the open want on the third skips it");
    assert.equal(answer.skipped, 1);
    assert.deepEqual(answer.wants.map((w) => w.priority), ["low", "low"]);
  });

  it("previews and adds an issue's missing stamps, and a second run writes nothing", async () => {
    await prisma.want.updateMany({ where: { collectionId, closedAt: null }, data: { closedAt: new Date() } });
    await createWant(userId, collectionId, {
      stampId: wantedGapStampId,
      conditionIds: [],
      certificateStatusIds: [],
      formatIds: [],
      priority: "normal",
      notes: null,
    });

    const preview = await call<AgentMissingWantsPreview>(token, "GET", `/wants/missing?issue_ids=${issueId}`);
    assert.equal(preview.issues, 1);
    assert.equal(preview.issuesWithoutChecklist, 0);
    assert.equal(preview.missing, 2, "the held stamp is not missing");
    assert.equal(preview.toCreate, 1, "the open want for anything covers the third");
    assert.deepEqual(preview.stamps.map((s) => s.stampId), [gapStampId]);
    assert.ok(preview.stamps[0].catalogNumbers.some((n) => n.includes("701")), JSON.stringify(preview.stamps[0]));
    assert.equal(preview.stampsTruncated, false);

    const added = await call<{ created: number; missing: number; alreadyWanted: number }>(token, "POST", "/wants/missing", {
      issue_ids: [issueId],
      priority: "high",
    });
    assert.deepEqual(added, { created: 1, missing: 2, alreadyWanted: 1 });
    const list = await call<ListResponse<AgentWant>>(token, "GET", `/wants?stamp_id=${gapStampId}`);
    assert.equal(list.items.length, 1);
    assert.equal(list.items[0].priority, "high");

    const second = await call<{ created: number }>(token, "POST", "/wants/missing", { issue_ids: [issueId] });
    assert.equal(second.created, 0);
  });

  it("refuses what it cannot do, and changes nothing", async () => {
    const before = await prisma.want.count({ where: { collectionId } });

    const nothing = await refused(token, "PATCH", `/wants/${foreignWantId}`, {});
    assert.equal(nothing.status, 404, "an unknown want is refused before the empty edit is");
    const own = await prisma.want.findFirstOrThrow({ where: { collectionId }, select: { id: true } });
    const empty = await refused(token, "PATCH", `/wants/${own.id}`, {});
    assert.equal(empty.error.code, "invalid_request");
    const noteTwice = await refused(token, "PATCH", `/wants/${own.id}`, { note: "x", clear_note: true });
    assert.equal(noteTwice.error.code, "invalid_request");

    const both = await refused(token, "POST", "/wants", { stamp: heldStampId, checklist_id: checklistId });
    assert.equal(both.error.code, "invalid_request");
    const neither = await refused(token, "POST", "/wants", {});
    assert.equal(neither.error.code, "invalid_request");

    const unknownStamp = await refused(token, "POST", "/wants", { stamp: "Mi 999999" });
    assert.ok(unknownStamp.status === 400 || unknownStamp.status === 404, JSON.stringify(unknownStamp));

    const badCondition = await refused(token, "POST", "/wants", { stamp: heldStampId, conditions: ["Superb"] });
    assert.ok(badCondition.error.accepted?.some((name) => name.startsWith("Mint Never Hinged")), JSON.stringify(badCondition));

    const mixedAny = await refused(token, "POST", "/wants", { stamp: heldStampId, conditions: ["(any)", "MNH"] });
    assert.equal(mixedAny.error.code, "invalid_request");

    const foreign = await refused(token, "PATCH", `/wants/${foreignWantId}`, { priority: "high" });
    assert.equal(foreign.status, 404);
    const foreignStatus = await refused(token, "PATCH", `/wants/${foreignWantId}`, { status: "closed" });
    assert.equal(foreignStatus.status, 404);

    const foreignIssue = await refused(token, "POST", "/wants/missing", { issue_ids: [issueId, "not-an-issue"] });
    assert.equal(foreignIssue.status, 404);

    assert.equal(await prisma.want.count({ where: { collectionId } }), before);
    const untouched = await prisma.want.findUniqueOrThrow({ where: { id: foreignWantId } });
    assert.equal(untouched.closedAt, null);
  });

  it("refuses every write to a read-only token, and lets it preview", async () => {
    for (const [method, path, body] of [
      ["POST", "/wants", { stamp: heldStampId }],
      ["PATCH", `/wants/${foreignWantId}`, { priority: "high" }],
      ["PATCH", `/wants/${foreignWantId}`, { status: "closed" }],
      ["POST", "/wants/missing", { issue_ids: [issueId] }],
    ] as const) {
      const refusal = await refused(readOnlyToken, method, path, body);
      assert.equal(refusal.status, 403, `${method} ${path}`);
      assert.equal(refusal.error.code, "forbidden");
    }
    const preview = await call<AgentMissingWantsPreview>(readOnlyToken, "GET", `/wants/missing?issue_ids=${issueId}`);
    assert.equal(preview.issues, 1);
  });
});
