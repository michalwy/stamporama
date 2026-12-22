import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createCollectingGoal, listCollectingGoals } from "../../src/lib/collecting-goals";
import { getGoalBoard } from "../../src/lib/collecting-goal-reads";
import { createItem } from "../../src/lib/holdings/copies";
import { quickSetCatalogPrices } from "../../src/lib/stamps";
import { isApiError } from "../../src/lib/agent-api/errors";
import { readCollectionVocabulary } from "../../src/lib/agent-api/operations/vocabulary";
import { readGoalPositions } from "../../src/lib/agent-api/operations/goals";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { buildToolList } from "../../src/lib/agent-api/mcp";
import { POST, PATCH } from "../../src/app/api/v1/[...path]/route";
import { POST as MCP_POST } from "../../src/app/api/mcp/route";
import type { ParsedParams } from "../../src/lib/agent-api/types";
import type { AgentGoalWritten, AgentConditionPriorityWritten, AgentCertificateRequirementsWritten, AgentOrderWritten } from "../../src/lib/agent-api/operations/goal-writes";
import { resetRateLimits } from "../../src/lib/rate-limit-store";

// Counted apart from the other files, which share the database and the caller's address (#3449).
resetRateLimits();

// The collecting goals, written through the agent API (#3177) — on the owner's word of 2026-12-13.
// Each write is the editor's own domain call, so what this file holds is that a goal made here reads
// exactly as one made on the screen, that an edit restates what it was not sent, that a shared preset
// or set changes every goal naming it, that the screen's refusals come back as tool errors, and that
// a `read` token and another collection are refused.

const ts = Date.now();

type Context = { ownerId: string; collectionId: string };

async function call<T>(context: Context, name: string, params: Record<string, unknown>): Promise<T> {
  const operation = OPERATIONS.find((entry) => entry.name === name);
  assert.ok(operation, `${name} is not in the registry`);
  return (await operation.handler(context, params as ParsedParams)) as T;
}

async function refusal(run: () => Promise<unknown>): Promise<{ code: string; message: string; accepted?: readonly string[] }> {
  try {
    await run();
  } catch (error) {
    assert.ok(isApiError(error), `expected an API refusal, got ${String(error)}`);
    return { code: error.code, message: error.message, accepted: error.accepted };
  }
  assert.fail("expected a refusal");
}

/** A vocabulary entry with its ids taken off, to compare two goals' shapes. */
function shape(entry: unknown): unknown {
  return JSON.parse(
    JSON.stringify(entry, (key, value) => (key === "id" || key === "lineId" ? undefined : value))
  );
}

describe("the collecting goal writes of the agent API (#3177)", () => {
  let userId: string;
  let context: Context;
  let otherContext: Context;
  let readToken: string;
  let writeToken: string;
  let mnh: string, used: string;
  let poland: string;
  let hpair: string;
  let otherGoal: string;

  before(async () => {
    userId = `test-user-agent-goal-writes-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Agent Goal Writes",
        email: `test-agent-goal-writes-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const collection = async (suffix: string) =>
      (
        await prisma.collection.create({
          data: { slug: `agent-goal-writes-${suffix}-${ts}`, name: `Goal writes ${suffix}`, baseCurrency: "PLN", ownerId: userId },
        })
      ).id;
    const collectionId = await collection("main");
    const otherId = await collection("other");
    context = { ownerId: userId, collectionId };
    otherContext = { ownerId: userId, collectionId: otherId };

    const condition = async (name: string, abbreviation: string, sortOrder: number, priceOnly = false) =>
      (await prisma.stampCondition.create({ data: { collectionId, name, abbreviation, sortOrder, priceOnly } })).id;
    mnh = await condition("Mint never hinged", "MNH", 0);
    await condition("Mint hinged", "MH", 1);
    used = await condition("Used", "U", 2);
    await condition("Price column", "PC", 3, true);
    await prisma.certificateStatus.create({ data: { collectionId, name: "Guarantee", abbreviation: "Gw", sortOrder: 0 } });
    await prisma.certificateStatus.create({ data: { collectionId, name: "Photo certificate", abbreviation: "Fot", sortOrder: 1 } });
    hpair = (await prisma.stampFormat.create({ data: { collectionId, name: "Horizontal pair", abbreviation: "HP", sortOrder: 0 } })).id;
    await prisma.stampFormat.create({ data: { collectionId, name: "Vertical pair", abbreviation: "VP", sortOrder: 1 } });
    await prisma.stampFormat.create({ data: { collectionId, name: "Cover", abbreviation: "Cv", sortOrder: 2, pieceKind: "on_cover" } });
    const europe = (await prisma.collectionArea.create({ data: { collectionId, name: "Europe" } })).id;
    poland = (await prisma.collectionArea.create({ data: { collectionId, name: "Poland", parentId: europe } })).id;
    await prisma.collectionArea.create({ data: { collectionId, name: "Germany", parentId: europe } });

    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const catalogNameId = (await prisma.catalogName.create({ data: { vendorId: vendor.id, name: "Michel", currency: "PLN" } })).id;
    await prisma.catalogEdition.create({ data: { catalogNameId, year: 2025 } });
    await prisma.collectionArea.update({ where: { id: poland }, data: { primaryCatalogNameId: catalogNameId } });
    const issue = (await prisma.issue.create({ data: { collectionId, issueNo: 9900, collectionAreaId: poland, name: "Definitives", year: 1925 } })).id;
    const stamps: string[] = [];
    for (const number of ["1", "2", "3"]) {
      stamps.push(
        (
          await prisma.stamp.create({
            data: {
              collectionId,
              name: `Stamp ${number}`,
              issuedYear: 1925,
              catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
              stampAreaLinks: { create: [{ collectionAreaId: poland, isPrimary: true }] },
            },
          })
        ).id
      );
    }
    await prisma.issueMember.createMany({ data: stamps.map((stampId, i) => ({ issueId: issue, stampId, sortOrder: i })) });
    await prisma.checklist.create({
      data: { collectionId, issueId: issue, name: "Basic", kind: "standard", stamps: { create: stamps.map((stampId, i) => ({ stampId, sortOrder: i })) } },
    });
    // Stamp 1 held mint, worth 2,000 PLN, no certificate; stamp 2 held used; stamp 3 missing.
    await createItem(userId, collectionId, { stampId: stamps[0], conditionId: mnh, inCollection: true, deliveryState: "delivered" });
    await createItem(userId, collectionId, { stampId: stamps[1], conditionId: used, inCollection: true, deliveryState: "delivered" });
    await quickSetCatalogPrices(userId, collectionId, stamps[0], mnh, null, [{ catalogNameId, amount: 2000 }]);

    // The other collection: an area of the same name and a goal of its own.
    const otherArea = (await prisma.collectionArea.create({ data: { collectionId: otherId, name: "Poland" } })).id;
    otherGoal = await createCollectingGoal(userId, otherId, {
      name: "Elsewhere",
      presetId: null,
      checklistKinds: ["standard"],
      lines: [{ areaId: otherArea, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
      ladder: [],
    });

    readToken = (await createAssistantToken(userId, collectionId, { label: "goal writes, read", scope: "read", kind: "agent" })).token;
    writeToken = (await createAssistantToken(userId, collectionId, { label: "goal writes", scope: "read_write", kind: "agent" })).token;
  });

  after(async () => {
    const collections = await prisma.collection.findMany({ where: { ownerId: userId }, select: { id: true } });
    for (const { id: collectionId } of collections) {
      await prisma.item.deleteMany({ where: { collectionId } });
      await prisma.collectingGoal.deleteMany({ where: { collectionId } });
      await prisma.conditionPreset.deleteMany({ where: { collectionId } });
      await prisma.certificatePreset.deleteMany({ where: { collectionId } });
      await prisma.checklist.deleteMany({ where: { collectionId } });
      await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
      await prisma.issue.deleteMany({ where: { collectionId } });
      await prisma.stamp.deleteMany({ where: { collectionId } });
      await prisma.collection.delete({ where: { id: collectionId } });
    }
    await prisma.user.delete({ where: { id: userId } });
  });

  it("creates a condition preset and a certificate set, read back as the vocabulary states them", async () => {
    const preset = await call<AgentConditionPriorityWritten>(context, "create_condition_priority", {
      name: "Mint first",
      tiers: ["MNH", "MH, Used"],
      good_enough_tiers: 2,
    });
    assert.deepEqual(shape(preset.conditionPriority), {
      name: "Mint first",
      tiers: [["Mint never hinged"], ["Mint hinged", "Used"]],
      goodEnoughTiers: 2,
    });
    assert.deepEqual(preset.goals, []);

    const set = await call<AgentCertificateRequirementsWritten>(context, "create_certificate_requirements", {
      name: "Usual",
      certificate_ladder: ["1000: Guarantee", "5000: Photo certificate"],
    });
    assert.deepEqual(shape(set.certificateRequirements), {
      name: "Usual",
      certificateLadder: [
        { fromValue: "1000.00", certificates: ["Guarantee"] },
        { fromValue: "5000.00", certificates: ["Photo certificate"] },
      ],
    });
    const vocabulary = await readCollectionVocabulary(context);
    assert.deepEqual(vocabulary.certificateRequirementSets.map((row) => row.name), ["Usual"]);
  });

  it("creates a goal that reads exactly as one made on the screen", async () => {
    const written = await call<AgentGoalWritten>(context, "create_collecting_goal", {
      name: "Poland interwar",
      condition_priority: "Mint first",
      scope: ["area=Poland; from=1918; to=1939"],
      certificate_requirements: "Usual",
    });
    assert.equal(written.before, undefined);
    assert.deepEqual(written.now, {
      positions: 3,
      stamps: 3,
      statuses: { fine: 1, below_line: 0, without_certificate: 1, missing: 1 },
    });

    const vocabulary = await readCollectionVocabulary(context);
    const screenMade = await createCollectingGoal(userId, context.collectionId, {
      name: "Poland interwar, screen",
      presetId: vocabulary.conditionPriorities[0].id,
      checklistKinds: ["standard"],
      lines: [{ areaId: poland, yearFrom: 1918, yearTo: 1939, except: false, checklistKinds: null }],
      certPresetId: vocabulary.certificateRequirementSets[0].id,
      ladder: [],
    });
    const after = await readCollectionVocabulary(context);
    const api = after.collectingGoals.find((goal) => goal.id === written.goal.id)!;
    const screen = after.collectingGoals.find((goal) => goal.id === screenMade)!;
    assert.deepEqual({ ...(shape(api) as object), name: "" }, { ...(shape(screen) as object), name: "" });
    assert.deepEqual(shape(written.goal), shape(api));

    for (const status of ["missing", "below_line", "without_certificate"]) {
      const viaApi = await readGoalPositions(context, { goal: "Poland interwar", status });
      const viaScreen = await readGoalPositions(context, { goal: "Poland interwar, screen", status });
      assert.deepEqual(viaApi.items, viaScreen.items, status);
    }
    await prisma.collectingGoal.delete({ where: { id: screenMade } });
  });

  it("changes only what is sent, and answers the figures before and after", async () => {
    const before = (await readCollectionVocabulary(context)).collectingGoals.find((goal) => goal.name === "Poland interwar")!;
    const renamed = await call<AgentGoalWritten>(context, "update_collecting_goal", { goal_id: "Poland interwar", name: "Poland 1918–1939" });
    assert.deepEqual({ ...(shape(renamed.goal) as object), name: "" }, { ...(shape(before) as object), name: "" });
    assert.equal(renamed.goal.name, "Poland 1918–1939");
    assert.deepEqual(renamed.before, renamed.now);

    // Pausing keeps the goal and its lines.
    const paused = await call<AgentGoalWritten>(context, "update_collecting_goal", { goal_id: "Poland 1918–1939", paused: true });
    assert.equal(paused.goal.paused, true);
    // A line is rewritten with its goal on every save, as on the screen: same line, a new id.
    assert.deepEqual(shape(paused.goal.scope), shape(renamed.goal.scope));
    const resumed = await call<AgentGoalWritten>(context, "update_collecting_goal", { goal_id: renamed.goal.id, paused: false });
    assert.equal(resumed.goal.paused, undefined);

    // Its own ladder replaces the set; clearing it asks for no certificate.
    const own = await call<AgentGoalWritten>(context, "update_collecting_goal", {
      goal_id: renamed.goal.id,
      certificate_ladder: ["3000: Photo certificate"],
    });
    assert.equal(own.goal.certificateRequirements, undefined);
    assert.deepEqual(own.goal.certificateLadder, [{ fromValue: "3000.00", certificates: ["Photo certificate"] }]);
    assert.equal(own.now.statuses.without_certificate, 0);
    assert.equal(own.before!.statuses.without_certificate, 1);
    const none = await call<AgentGoalWritten>(context, "update_collecting_goal", { goal_id: renamed.goal.id, clear: ["certificate_ladder"] });
    assert.deepEqual(none.goal.certificateLadder, []);
    assert.equal(none.goal.conditionPriority, "Mint first");
  });

  it("collects by format, keeps a row's id across an edit, and refuses a line asking for a row it lost", async () => {
    const goal = await call<AgentGoalWritten>(context, "update_collecting_goal", {
      goal_id: "Poland 1918–1939",
      formats: ["(single)", "Horizontal pair or Vertical pair"],
      scope: ["area=Poland; from=1918; to=1939; formats=Vertical pair"],
    });
    assert.deepEqual(
      goal.goal.formats?.map((row) => row.name),
      ["(single)", "Horizontal pair or Vertical pair"]
    );
    assert.deepEqual(goal.goal.scope[0].formats, ["Horizontal pair or Vertical pair"]);
    assert.equal(goal.now.positions, 3);
    const pairRow = goal.goal.formats![1].id;

    // Rows re-sent: the pair row keeps its id; the line's choice follows it.
    const reordered = await call<AgentGoalWritten>(context, "update_collecting_goal", {
      goal_id: goal.goal.id,
      formats: ["Horizontal pair or Vertical pair", "(single)"],
    });
    assert.equal(reordered.goal.formats![0].id, pairRow);
    assert.deepEqual(reordered.goal.scope[0].formats, ["Horizontal pair or Vertical pair"]);

    const lost = await refusal(() =>
      call(context, "update_collecting_goal", { goal_id: goal.goal.id, formats: ["(single)"] })
    );
    assert.match(lost.message, /Scope line 1 \(Poland\) asks for a format row the goal no longer has/);

    // A piece is the domain's refusal, relayed.
    const piece = await refusal(() => call(context, "update_collecting_goal", { goal_id: goal.goal.id, formats: ["Cover"], scope: ["area=Poland"] }));
    assert.equal(piece.code, "invalid_request");
    assert.match(piece.message, /no piece/);

    // Back to any format: the lines' choices go with the rows.
    const any = await call<AgentGoalWritten>(context, "update_collecting_goal", { goal_id: goal.goal.id, clear: ["formats"] });
    assert.equal(any.goal.formats, undefined);
    assert.equal(any.goal.scope[0].formats, undefined);
    assert.equal(any.now.positions, 3);
    assert.ok(hpair);
  });

  it("changes every goal naming a preset or a set, and says so", async () => {
    // A second goal on the shared set.
    await call<AgentGoalWritten>(context, "create_collecting_goal", {
      name: "Poland, certified",
      scope: ["area=Poland"],
      certificate_requirements: "Usual",
    });
    const preset = await call<AgentConditionPriorityWritten>(context, "update_condition_priority", {
      priority_id: "Mint first",
      good_enough_tiers: 1,
    });
    assert.deepEqual(preset.goals.map((goal) => goal.goal), ["Poland 1918–1939"]);
    // Raising the line puts the used copy below it; one tier for every condition lifts it again.
    assert.equal(preset.goals[0].before!.statuses.below_line, 0);
    assert.equal(preset.goals[0].now.statuses.below_line, 1);
    const lifted = await call<AgentConditionPriorityWritten>(context, "update_condition_priority", {
      priority_id: "Mint first",
      tiers: ["MNH, MH, Used"],
    });
    assert.deepEqual(lifted.conditionPriority.tiers, [["Mint never hinged", "Mint hinged", "Used"]]);
    assert.equal(lifted.conditionPriority.goodEnoughTiers, 1);
    assert.equal(lifted.goals[0].before!.statuses.below_line, 1);
    assert.equal(lifted.goals[0].now.statuses.below_line, 0);

    const set = await call<AgentCertificateRequirementsWritten>(context, "update_certificate_requirements", {
      set_id: "Usual",
      certificate_ladder: ["5000: Photo certificate"],
    });
    assert.deepEqual(set.goals.map((goal) => goal.goal), ["Poland, certified"]);
    assert.equal(set.goals[0].before!.statuses.without_certificate, 1);
    assert.equal(set.goals[0].now.statuses.without_certificate, 0);
  });

  it("puts goals, presets and sets in order: those named first", async () => {
    const goals = await call<AgentOrderWritten>(context, "order_collecting_goals", { goals: ["Poland, certified"] });
    assert.deepEqual(goals, { order: ["Poland, certified", "Poland 1918–1939"], changed: true });
    assert.deepEqual((await listCollectingGoals(userId, context.collectionId)).map((goal) => goal.name), goals.order);
    const again = await call<AgentOrderWritten>(context, "order_collecting_goals", { goals: ["Poland, certified"] });
    assert.equal(again.changed, false);

    await call(context, "create_condition_priority", { name: "Anything", tiers: ["Used"] });
    const presets = await call<AgentOrderWritten>(context, "order_condition_priorities", { priorities: ["Anything"] });
    assert.deepEqual(presets.order, ["Anything", "Mint first"]);
    await call(context, "create_certificate_requirements", { name: "Strict", certificate_ladder: ["0: Photo certificate"] });
    const sets = await call<AgentOrderWritten>(context, "order_certificate_requirements", { sets: ["Strict", "Usual"] });
    assert.deepEqual(sets.order, ["Strict", "Usual"]);
  });

  it("relays the screen's refusals and its own", async () => {
    const taken = await refusal(() => call(context, "create_collecting_goal", { name: "Poland, certified", scope: ["area=Poland"] }));
    assert.match(taken.message, /already exists/);
    const both = await refusal(() =>
      call(context, "update_collecting_goal", { goal_id: "Poland, certified", certificate_requirements: "Usual", certificate_ladder: ["1: Guarantee"] })
    );
    assert.match(both.message, /not both/);
    const priceOnly = await refusal(() => call(context, "create_condition_priority", { name: "Prices", tiers: ["PC"] }));
    assert.match(priceOnly.message, /price column only/);
    const area = await refusal(() => call(context, "create_collecting_goal", { name: "Nowhere", scope: ["area=Atlantis"] }));
    assert.ok(area.accepted?.includes("Poland"));
    const lineFormats = await refusal(() =>
      call(context, "update_collecting_goal", { goal_id: "Poland, certified", scope: ["area=Poland; formats=(single)"] })
    );
    assert.match(lineFormats.message, /collects any format/);
    const nothing = await refusal(() => call(context, "update_collecting_goal", { goal_id: "Poland, certified" }));
    assert.match(nothing.message, /Nothing to change/);
    const cleared = await refusal(() => call(context, "update_collecting_goal", { goal_id: "Poland, certified", clear: ["scope"] }));
    assert.deepEqual(cleared.accepted, ["condition_priority", "certificate_requirements", "certificate_ladder", "formats"]);
  });

  it("never reaches another collection's goals, nor writes with a read token", async () => {
    const other = await refusal(() => call(context, "update_collecting_goal", { goal_id: otherGoal, name: "Taken over" }));
    assert.equal(other.code, "invalid_request");
    assert.equal((await prisma.collectingGoal.findUniqueOrThrow({ where: { id: otherGoal } })).name, "Elsewhere");
    const otherVocabulary = await readCollectionVocabulary(otherContext);
    assert.deepEqual(otherVocabulary.conditionPriorities, []);
    assert.deepEqual(otherVocabulary.certificateRequirementSets, []);

    const send = async (method: "POST" | "PATCH", path: string, token: string, body: unknown) => {
      const handler = method === "POST" ? POST : PATCH;
      const response = await handler(
        new NextRequest(`http://localhost/api/v1${path}`, {
          method,
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ path: path.split("/").filter(Boolean) }) }
      );
      return { status: response.status, body: await response.json() };
    };
    for (const [method, path, body] of [
      ["POST", "/goals", { name: "By read token", scope: ["area=Poland"] }],
      ["PATCH", `/goals/${encodeURIComponent("Poland, certified")}`, { name: "By read token" }],
      ["POST", "/goals/order", { goals: ["Poland 1918–1939"] }],
      ["POST", "/condition-priorities", { name: "By read token", tiers: ["MNH"] }],
      ["PATCH", "/condition-priorities/Anything", { name: "By read token" }],
      ["POST", "/condition-priorities/order", { priorities: ["Mint first"] }],
      ["POST", "/certificate-requirements", { name: "By read token", certificate_ladder: ["1: Guarantee"] }],
      ["PATCH", "/certificate-requirements/Strict", { name: "By read token" }],
      ["POST", "/certificate-requirements/order", { sets: ["Usual"] }],
    ] as const) {
      const answer = await send(method, path, readToken, body);
      assert.equal(answer.status, 403, `${method} ${path} → ${JSON.stringify(answer.body)}`);
    }
    // And through the MCP wrapper: a tool error naming the scope that works.
    const mcp = await MCP_POST(
      new NextRequest("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${readToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "update_collecting_goal", arguments: { goal_id: "Poland, certified", name: "By read token" } },
        }),
      })
    );
    const mcpBody = (await mcp.json()) as { result?: { isError?: boolean; content: { text: string }[] } };
    assert.equal(mcpBody.result?.isError, true);
    assert.match(mcpBody.result?.content[0].text ?? "", /read_write/);
    assert.equal((await listCollectingGoals(userId, context.collectionId)).some((goal) => goal.name === "By read token"), false);

    // The same call with a read_write token goes through the wire.
    const ok = await send("POST", "/goals", writeToken, { name: "On the wire", scope: ["area=Poland; from=1925; to=1925"], checklist_kinds: ["standard"] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((ok.body as AgentGoalWritten).now.positions, 3);
    assert.equal((await getGoalBoard(userId, context.collectionId)).length, 3);
  });

  it("publishes nine writing tools and no delete", () => {
    const names = OPERATIONS.filter((operation) => /goal|condition_priorit|certificate_requirements/.test(operation.name) && operation.writes)
      .map((operation) => operation.name)
      .sort();
    assert.deepEqual(names, [
      "create_certificate_requirements",
      "create_collecting_goal",
      "create_condition_priority",
      "order_certificate_requirements",
      "order_collecting_goals",
      "order_condition_priorities",
      "update_certificate_requirements",
      "update_collecting_goal",
      "update_condition_priority",
    ]);
    const tools = buildToolList(OPERATIONS).map((tool) => tool.name);
    for (const name of names) assert.ok(tools.includes(name), `${name} is an MCP tool`);
    assert.ok(!OPERATIONS.some((operation) => /^(delete|remove)_.*(goal|priorit|certificate)/.test(operation.name)));
  });
});
