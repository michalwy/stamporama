import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createCollection } from "../../src/lib/shell/collection-setup";
import { recordJobRun } from "../../src/lib/platform/job-runs";
import { POST as postMcp } from "../../src/app/api/mcp/route";
import { resetRateLimits } from "../../src/lib/rate-limit-store";

// Counted apart from the other files, which share the database and the caller's address (#3449).
resetRateLimits();

// The administrator's job timing tools over MCP (#3316): `get_job_timing` answers with the panel's
// figures (#3315) and `list_job_runs` pages through the recorded runs with its filters — for an
// administrator's credential, and for nobody else's.
//
// The database is shared with the files running beside this one (#2199) and the job runs are
// instance-wide, so every job here carries this run's marker in its id and every list is narrowed
// to one of those jobs.

const RUN = `jobtools-${Date.now()}`;
const jobId = (name: string) => `${RUN}-${name}`;
const TOOLS = ["get_job_timing", "list_job_runs"];

process.env.ADMIN_EMAILS = `test-${RUN}-admin@example.com`;

interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
}

async function createUser(suffix: string) {
  return prisma.user.create({
    data: {
      id: `test-user-${RUN}-${suffix}`,
      name: `Test ${suffix}`,
      email: `test-${RUN}-${suffix}@example.com`,
      emailVerified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
}

async function mcp(token: string, method: string, params?: unknown) {
  const response = await postMcp(
    new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })
  );
  return (await response.json()) as { result?: Record<string, unknown>; error?: { code: number; message: string } };
}

async function callTool(token: string, name: string, args: Record<string, unknown> = {}) {
  const answer = await mcp(token, "tools/call", { name, arguments: args });
  assert.ok(answer.result, `expected a tool result, got ${JSON.stringify(answer.error)}`);
  const result = answer.result as unknown as ToolResult;
  const isError = result.isError === true;
  const text = result.content[0].text;
  const json = isError ? text.slice(text.indexOf("\n\n") + 2) : text;
  const parsed = JSON.parse(json) as Record<string, unknown>;
  return { isError, body: isError ? ((parsed.error as Record<string, unknown>) ?? parsed) : parsed };
}

async function toolNames(token: string): Promise<string[]> {
  const answer = await mcp(token, "tools/list");
  return ((answer.result?.tools ?? []) as { name: string }[]).map((tool) => tool.name);
}

const HOUR = 60 * 60 * 1000;

describe("the admin job timing tools", () => {
  let adminId: string;
  let collectorId: string;
  let adminToken: string;
  let collectorToken: string;
  const now = Date.now();

  before(async () => {
    adminId = (await createUser("admin")).id;
    collectorId = (await createUser("collector")).id;
    const adminCollection = await createCollection(adminId, `Admin ${RUN}`, "EUR");
    const collectorCollection = await createCollection(collectorId, `Collector ${RUN}`, "EUR");
    adminToken = (await createAssistantToken(adminId, adminCollection.id, { label: "admin", scope: "read", kind: "agent" })).token;
    collectorToken = (
      await createAssistantToken(collectorId, collectorCollection.id, { label: "collector", scope: "read_write", kind: "agent" })
    ).token;

    const runs = [
      { job: jobId("sweep"), startedAt: new Date(now - 3 * HOUR), durationMs: 1_200, outcome: "ok" as const, error: null },
      { job: jobId("sweep"), startedAt: new Date(now - 2 * HOUR), durationMs: 9_000, outcome: "failed" as const, error: "disk full" },
      { job: jobId("sweep"), startedAt: new Date(now - 1 * HOUR), durationMs: 300, outcome: "ok" as const, error: null },
      { job: jobId("other"), startedAt: new Date(now - 1 * HOUR), durationMs: 50, outcome: "ok" as const, error: null },
    ];
    for (const run of runs) await recordJobRun({ ...run, kind: "periodic" });
  });

  after(async () => {
    await prisma.backgroundJobRun.deleteMany({ where: { job: { startsWith: RUN } } });
    await prisma.collection.deleteMany({ where: { ownerId: { in: [adminId, collectorId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [adminId, collectorId] } } });
  });

  it("are offered to an administrator's credential and do not exist for anyone else", async () => {
    assert.deepEqual((await toolNames(adminToken)).filter((name) => TOOLS.includes(name)).sort(), TOOLS);
    assert.deepEqual((await toolNames(collectorToken)).filter((name) => TOOLS.includes(name)), []);
    for (const name of TOOLS) {
      const answer = await mcp(collectorToken, "tools/call", { name, arguments: {} });
      assert.ok(answer.error, name);
      assert.match(answer.error.message, /no tool named/);
    }
  });

  it("summarise every job as the panel does, to a read credential", async () => {
    const answer = await callTool(adminToken, "get_job_timing");
    assert.equal(answer.isError, false);
    assert.equal(answer.body.windowHours, 24);
    assert.equal(answer.body.retentionDays, 30);
    const jobs = answer.body.jobs as Record<string, unknown>[];
    const sweep = jobs.find((job) => job.job === jobId("sweep"));
    assert.deepEqual(sweep, {
      job: jobId("sweep"),
      kind: "periodic",
      lastRunAt: new Date(now - 1 * HOUR).toISOString(),
      lastDurationMs: 300,
      lastOutcome: "ok",
      runs: 3,
      averageMs: 3_500,
      longestMs: 9_000,
      failures: 1,
      lastFailureAt: new Date(now - 2 * HOUR).toISOString(),
      lastError: "disk full",
    });
    const mail = jobs.find((job) => job.job === "mail-worker");
    assert.ok(mail && typeof mail.queueDepth === "number", "a queue worker carries its depth");
    assert.equal(typeof answer.body.eventLoop, "object");
    assert.equal(typeof answer.body.processesAtWork, "number");
  });

  it("list the runs newest first, filtered, a page at a time", async () => {
    const all = await callTool(adminToken, "list_job_runs", { job: jobId("sweep"), limit: 2 });
    assert.equal(all.isError, false);
    assert.equal(all.body.total, 3);
    const page = all.body.items as Record<string, unknown>[];
    assert.deepEqual(page.map((run) => run.durationMs), [300, 9_000]);
    assert.equal(page[1].error, "disk full");
    assert.ok(!("error" in page[0]), "a run that went well carries no error");
    assert.equal(all.body.nextCursor, "2");
    const rest = await callTool(adminToken, "list_job_runs", { job: jobId("sweep"), limit: 2, cursor: "2" });
    assert.deepEqual((rest.body.items as Record<string, unknown>[]).map((run) => run.durationMs), [1_200]);

    const failed = await callTool(adminToken, "list_job_runs", { job: jobId("sweep"), outcome: "failed" });
    assert.deepEqual((failed.body.items as Record<string, unknown>[]).map((run) => run.error), ["disk full"]);

    const slow = await callTool(adminToken, "list_job_runs", { job: jobId("sweep"), min_duration_ms: 1_000 });
    assert.deepEqual((slow.body.items as Record<string, unknown>[]).map((run) => run.durationMs), [9_000, 1_200]);

    const between = await callTool(adminToken, "list_job_runs", {
      job: jobId("sweep"),
      since: new Date(now - 2.5 * HOUR).toISOString(),
      until: new Date(now - 0.5 * HOUR).toISOString(),
    });
    assert.deepEqual((between.body.items as Record<string, unknown>[]).map((run) => run.durationMs), [300, 9_000]);
  });

  it("answer a mistake with a sentence", async () => {
    const badOutcome = await callTool(adminToken, "list_job_runs", { outcome: "crashed" });
    assert.equal(badOutcome.isError, true);
    assert.equal(badOutcome.body.code, "invalid_request");
    const badMoment = await callTool(adminToken, "list_job_runs", { since: "yesterday" });
    assert.equal(badMoment.isError, true);
    assert.match(String(badMoment.body.message), /not a moment/);
    const backwards = await callTool(adminToken, "list_job_runs", { since: "2026-12-17", until: "2026-12-16" });
    assert.equal(backwards.isError, true);
    const tooMany = await callTool(adminToken, "list_job_runs", { limit: 501 });
    assert.equal(tooMany.isError, true);
  });
});
