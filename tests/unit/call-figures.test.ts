import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DURATION_BUCKETS,
  INVALID_INPUT,
  REQUEST_REFUSALS,
  callFiguresText,
  countRefusedRequest,
  countToolCall,
  endOfError,
  startCallFigures,
  stopCallFigures,
} from "../../src/lib/agent-api/call-figures";
import { API_ERROR_CODES } from "../../src/lib/agent-api/errors";

// What a process says of its MCP calls (#3695; ADR-0104). Which call counts as what is seen through the endpoint
// itself, in `tests/integration/agent-api-mcp-figures.test.ts`.

afterEach(stopCallFigures);

const lines = () => callFiguresText().split("\n").filter((line) => line !== "" && !line.startsWith("#"));

describe("the figures of the MCP calls", () => {
  it("are none until they are asked for, and then none of what was before", () => {
    countToolCall({ tool: "get_stamp", end: { outcome: "ok" }, seconds: 1 });
    countRefusedRequest("other");
    assert.equal(callFiguresText(), "");
    startCallFigures(["get_stamp"]);
    assert.ok(lines().every((line) => line.endsWith(" 0")));
  });

  it("start at 0 for what can be named before it happens", () => {
    startCallFigures(["get_stamp", "list_collections"]);
    assert.deepEqual(lines(), [
      'mcp_tool_calls_total{tool="get_stamp",outcome="ok",reason=""} 0',
      'mcp_tool_calls_total{tool="get_stamp",outcome="failed",reason=""} 0',
      'mcp_tool_calls_total{tool="list_collections",outcome="ok",reason=""} 0',
      'mcp_tool_calls_total{tool="list_collections",outcome="failed",reason=""} 0',
      ...["no-token", "wrong-token", "too-many-calls", "too-large", "not-post", "unavailable", "other"].map(
        (reason) => `mcp_requests_refused_total{reason="${reason}"} 0`
      ),
    ]);
  });

  it("add up, each time in every bucket it fits", () => {
    startCallFigures(["get_stamp"]);
    for (const seconds of [0.05, 0.3, 40]) countToolCall({ tool: "get_stamp", end: { outcome: "ok" }, seconds });
    countToolCall({ tool: null, end: { outcome: "refused", reason: "unknown-tool" }, seconds: 0.001 });
    countRefusedRequest("no-token");
    countRefusedRequest("no-token");
    const text = lines();
    for (const line of [
      'mcp_tool_calls_total{tool="get_stamp",outcome="ok",reason=""} 3',
      'mcp_tool_calls_total{tool="other",outcome="refused",reason="unknown-tool"} 1',
      'mcp_tool_call_duration_seconds_count{tool="get_stamp"} 3',
      'mcp_tool_call_duration_seconds_sum{tool="get_stamp"} 40.35',
      'mcp_requests_refused_total{reason="no-token"} 2',
    ]) {
      assert.ok(text.includes(line), `${line}\n\nin\n${text.join("\n")}`);
    }
    const buckets = text.filter((line) => line.startsWith('mcp_tool_call_duration_seconds_bucket{tool="get_stamp"'));
    assert.deepEqual(
      buckets.map((line) => /le="([^"]+)"} (\d+)$/.exec(line)!.slice(1)),
      [["0.05", "1"], ["0.1", "1"], ["0.25", "1"], ["0.5", "2"], ["1", "2"], ["2.5", "2"], ["5", "2"], ["10", "2"], ["30", "2"], ["+Inf", "3"]]
    );
    assert.equal(buckets.length, DURATION_BUCKETS.length + 1);
  });

  it("say what they are in the way Prometheus reads", () => {
    startCallFigures([]);
    const types = callFiguresText().split("\n").filter((line) => line.startsWith("# TYPE"));
    assert.deepEqual(types, [
      "# TYPE mcp_tool_calls_total counter",
      "# TYPE mcp_tool_call_duration_seconds histogram",
      "# TYPE mcp_requests_refused_total counter",
    ]);
  });
});

describe("how a call ended", () => {
  it("is a refusal with a word of ours for every code a tool can answer with, or a failure", () => {
    assert.deepEqual(endOfError("invalid_request"), INVALID_INPUT);
    assert.deepEqual(INVALID_INPUT, { outcome: "refused", reason: "invalid-input" });
    assert.deepEqual(endOfError("not_found"), { outcome: "refused", reason: "not_found" });
    const failures = API_ERROR_CODES.filter((code) => endOfError(code).outcome === "failed");
    assert.deepEqual(failures, ["unavailable", "internal_error"]);
    for (const code of API_ERROR_CODES) {
      const end = endOfError(code);
      if (end.outcome === "refused") assert.match(end.reason, /^[a-z_-]{1,60}$/);
    }
    for (const reason of REQUEST_REFUSALS) assert.match(reason, /^[a-z-]{1,60}$/);
  });
});
