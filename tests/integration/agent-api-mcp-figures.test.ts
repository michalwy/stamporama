import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import net, { type AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { DELETE, GET, POST } from "../../src/app/api/mcp/route";
import { MCP_TOOL_NAMES, operationsForMcpCaller } from "../../src/lib/agent-api/admin-registry";
import { REQUEST_REFUSALS, callFiguresText, startCallFigures, stopCallFigures } from "../../src/lib/agent-api/call-figures";
import { LIST_COLLECTIONS_TOOL, MCP_META, SUPPORTED_MCP_PROTOCOL_VERSIONS } from "../../src/lib/agent-api/mcp";
import { startMcpMetrics } from "../../src/lib/agent-api/mcp-metrics";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { MCP_LIMIT } from "../../src/lib/endpoint-rate-limits";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { prisma } from "./owner-db";

// What is counted of the calls of `/api/mcp` (#3695; ADR-0104), through the endpoint as a client calls it and in both
// eras of the protocol. How the figures are written is in `tests/unit/call-figures.test.ts`; a call whose credential
// could not be checked is in `external-access-tokens.test.ts`.

// Counted apart from the other files, which share the database and the caller's address (#3449).
resetRateLimits();

const stamp = Date.now();
const [MODERN, LEGACY] = [SUPPORTED_MCP_PROTOCOL_VERSIONS[0], "2025-06-18"];

/** The figures as they are published, without the time's buckets and sums, whose values no test can know. */
function read(): Map<string, number> {
  const lines = callFiguresText().split("\n").filter((line) => line !== "" && !line.startsWith("#"));
  return new Map(
    lines
      .filter((line) => !/_seconds_(bucket|sum)/.test(line))
      .map((line) => [line.slice(0, line.lastIndexOf(" ")), Number(line.slice(line.lastIndexOf(" ") + 1))])
  );
}

/** What `work` has added to the figures. */
async function added(work: () => Promise<unknown>): Promise<Record<string, number>> {
  const earlier = read();
  await work();
  return Object.fromEntries(
    [...read()].map(([name, count]) => [name, count - (earlier.get(name) ?? 0)] as const).filter(([, more]) => more !== 0)
  );
}

const oneCall = (tool: string, outcome: string, reason = "") => ({
  [`mcp_tool_calls_total{tool="${tool}",outcome="${outcome}",reason="${reason}"}`]: 1,
  [`mcp_tool_call_duration_seconds_count{tool="${tool}"}`]: 1,
});
const oneRefusal = (reason: string) => ({ [`mcp_requests_refused_total{reason="${reason}"}`]: 1 });

describe("the figures of the MCP endpoint", () => {
  const userId = `test-user-figures-${stamp}`;
  let collectionId: string;
  let token: string;
  let readToken: string;

  before(async () => {
    const now = new Date();
    await prisma.user.create({
      data: { id: userId, name: "Figures", email: `figures-${stamp}@example.com`, emailVerified: true, createdAt: now, updatedAt: now },
    });
    collectionId = (await prisma.collection.create({ data: { slug: `figures-${stamp}`, name: "Figures", baseCurrency: "EUR", ownerId: userId } })).id;
    const make = async (scope: "read" | "read_write") =>
      (await createAssistantToken(userId, collectionId, { label: scope, scope, kind: "agent" })).token;
    [token, readToken] = [await make("read_write"), await make("read")];
  });
  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });
  beforeEach(() => startCallFigures(MCP_TOOL_NAMES));
  afterEach(() => {
    stopCallFigures();
    mock.restoreAll();
  });

  /** One message as a client of this revision sends it. */
  function message(revision: string, method: string, params: Record<string, unknown>, how: { as?: string | null; signal?: AbortSignal } = {}) {
    const modern = revision === MODERN;
    const meta = { _meta: { [MCP_META.protocolVersion]: revision, [MCP_META.clientCapabilities]: {} } };
    const credential = how.as === undefined ? token : how.as;
    return new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "MCP-Protocol-Version": revision,
        ...(modern ? { "Mcp-Method": method, ...(typeof params.name === "string" ? { "Mcp-Name": params.name } : {}) } : {}),
        ...(credential ? { authorization: `Bearer ${credential}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: modern ? { ...params, ...meta } : params }),
      signal: how.signal,
    });
  }
  const raw = (body: string) =>
    new NextRequest("http://localhost/api/mcp", { method: "POST", headers: { authorization: `Bearer ${token}` }, body });

  it("begin at 0 for every tool anybody is offered, whether or not this caller is", async () => {
    const offered = (await operationsForMcpCaller(userId)).map(({ name }) => name);
    assert.deepEqual([...offered, LIST_COLLECTIONS_TOOL].filter((name) => !MCP_TOOL_NAMES.includes(name)), []);
    assert.ok(MCP_TOOL_NAMES.includes("update_feedback"), "an administrator's");
    assert.equal(new Set(MCP_TOOL_NAMES).size, MCP_TOOL_NAMES.length);
    for (const name of MCP_TOOL_NAMES) assert.match(name, /^[a-z_]+$/);
    assert.equal(read().size, MCP_TOOL_NAMES.length * 2 + REQUEST_REFUSALS.length);
  });

  for (const revision of [MODERN, LEGACY]) {
    it(`${revision}: count a call of a tool once, by how it ended`, async () => {
      const call = (name: unknown, args: unknown, as?: string) =>
        added(async () => (await POST(message(revision, "tools/call", { name, arguments: args }, { as }))).text());

      assert.deepEqual(await call("get_collection_vocabulary", {}), oneCall("get_collection_vocabulary", "ok"));
      assert.deepEqual(await call(LIST_COLLECTIONS_TOOL, {}), oneCall(LIST_COLLECTIONS_TOOL, "ok"));
      // An empty list is an answer.
      assert.deepEqual(await call("list_stamps", {}), oneCall("list_stamps", "ok"));

      assert.deepEqual(await call("get_stamp", { stamp_id: "no-such-stamp" }), oneCall("get_stamp", "refused", "not_found"));
      assert.deepEqual(await call("create_area", { name: "Poland" }, readToken), oneCall("create_area", "refused", "forbidden"));
      // Wrong input: noticed by the parser, by the wrapper, and by the SDK before any code of ours runs.
      const wrong = oneCall("list_stamps", "refused", "invalid-input");
      assert.deepEqual(await call("list_stamps", { colour: "Anna Nowak" }), wrong);
      assert.deepEqual(await call("list_stamps", { collection: "Anna Nowak" }), wrong);
      assert.deepEqual(await call("list_stamps", "all"), wrong);

      // No tool of that name, one by an object's own, an administrator's, and one only a view may call.
      const unknown = oneCall("other", "refused", "unknown-tool");
      for (const name of ['Anna Nowak"} 1', "toString", "update_feedback", "get_view_pictures"]) {
        assert.deepEqual(await call(name, {}), unknown, name);
      }
      assert.doesNotMatch(callFiguresText(), /Nowak|toString|Poland|no-such/);
    });

    it(`${revision}: count a tool that broke as failed`, async () => {
      mock.method(console, "error", () => {});
      const operation = OPERATIONS.find(({ name }) => name === "list_stamps")!;
      mock.method(operation, "handler", async () => assert.fail("broken"));
      const work = async () => (await POST(message(revision, "tools/call", { name: "list_stamps", arguments: {} }))).text();
      assert.deepEqual(await added(work), oneCall("list_stamps", "failed"));
    });

    it(`${revision}: count neither what is no call of a tool nor a call whose client has gone`, async () => {
      assert.deepEqual(await added(async () => (await POST(message(revision, "tools/list", {}))).text()), {});

      const client = new AbortController();
      const operation = OPERATIONS.find(({ name }) => name === "list_stamps")!;
      mock.method(operation, "handler", async () => (client.abort(), {}));
      const params = { name: "list_stamps", arguments: {} };
      assert.deepEqual(await added(async () => POST(message(revision, "tools/call", params, { signal: client.signal }))), {});
      assert.ok(client.signal.aborted);
    });

    it(`${revision}: count a call refused before any tool, by why`, async () => {
      const list = (as: string | null) => added(async () => POST(message(revision, "tools/list", {}, { as })));
      assert.deepEqual(await list(null), oneRefusal("no-token"));
      assert.deepEqual(await list("stmpa_Anna_Nowak"), oneRefusal("wrong-token"));
    });
  }

  it("count a call refused for its form", async () => {
    assert.deepEqual(await added(() => GET()), oneRefusal("not-post"));
    assert.deepEqual(await added(() => DELETE()), oneRefusal("not-post"));
    for (const body of ["not JSON", "[]", '"a word"']) assert.deepEqual(await added(() => POST(raw(body))), oneRefusal("other"), body);
    mock.method(console, "warn", () => {});
    assert.deepEqual(await added(() => POST(message("2099-01-01", "tools/list", {}))), oneRefusal("other"));
  });

  it("count the calls over the limit", async () => {
    resetRateLimits();
    const ping = () => POST(message(LEGACY, "ping", {}, { as: null }));
    for (let sent = 0; sent < MCP_LIMIT.limit; sent += 20) await Promise.all(Array.from({ length: Math.min(20, MCP_LIMIT.limit - sent) }, ping));
    assert.deepEqual(await added(ping), oneRefusal("too-many-calls"));
    resetRateLimits();
  });
});

describe("the page of figures", () => {
  afterEach(() => {
    stopCallFigures();
    mock.restoreAll();
  });

  it("is not there without a port: nothing listens and nothing is counted", async () => {
    const listen = mock.method(net.Server.prototype, "listen");
    assert.equal(await startMcpMetrics({ PORT: "3000", STAMPORAMA_WORKER_PORT: "3001" }), null);
    assert.equal(listen.mock.callCount(), 0);
    await GET();
    assert.equal(callFiguresText(), "");
  });

  it("answers on its port with the three figures", async () => {
    mock.method(console, "log", () => {});
    const server = await startMcpMetrics({ STAMPORAMA_METRICS_PORT: "0" });
    try {
      await GET();
      const page = await (await fetch(`http://127.0.0.1:${(server!.address() as AddressInfo).port}/metrics`)).text();
      assert.match(page, /^mcp_tool_calls_total\{tool="list_stamps",outcome="failed",reason=""\} 0$/m);
      assert.match(page, /^# TYPE mcp_tool_call_duration_seconds histogram$/m);
      assert.match(page, /^mcp_requests_refused_total\{reason="not-post"\} 1$/m);
    } finally {
      server?.close();
    }
  });
});
