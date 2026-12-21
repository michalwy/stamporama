import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as REGISTER } from "../../src/app/api/assistant/register/route";
import { POST as MCP } from "../../src/app/api/mcp/route";
import { ASSISTANT_REGISTER_LIMIT, MCP_LIMIT } from "../../src/lib/endpoint-rate-limits";
import { resetRateLimits } from "../../src/lib/rate-limit-store";

// The rate limits of the two credential endpoints reachable without a session (#2745): Assistant
// registration and the MCP endpoint. Each is counted per client address **before** the request is
// read or the credential looked at, so the calls below carry nothing valid — what they prove is
// that the limit holds and that it is one address's, not everyone's.
//
// No address header is configured in this process, so `clientAddress` reads `x-forwarded-for`.

function request(url: string, address: string, body: string): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": address },
    body,
  });
}

const registerCall = (address: string) =>
  REGISTER(request("http://localhost/api/assistant/register", address, JSON.stringify({ regCode: "nope" })));
const mcpCall = (address: string) =>
  MCP(request("http://localhost/api/mcp", address, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })));

describe("credential endpoint rate limits (#2745)", () => {
  beforeEach(() => resetRateLimits());

  it("POST /api/assistant/register refuses an address past its allowance, and only that address", async () => {
    for (let i = 0; i < ASSISTANT_REGISTER_LIMIT.limit; i++) {
      assert.equal((await registerCall("203.0.113.1")).status, 400, `call ${i + 1} is let through`);
    }
    const refused = await registerCall("203.0.113.1");
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get("Retry-After")) > 0);
    assert.equal((await registerCall("203.0.113.2")).status, 400, "another address has its own count");
  });

  it("POST /api/mcp refuses an address past its allowance, before the credential is read", async () => {
    for (let i = 0; i < MCP_LIMIT.limit; i++) {
      const status = (await mcpCall("203.0.113.3")).status;
      if (status !== 401) assert.fail(`call ${i + 1} answered ${status}, not the 401 of a missing token`);
    }
    const refused = await mcpCall("203.0.113.3");
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get("Retry-After")) > 0);
    assert.equal((await mcpCall("203.0.113.4")).status, 401, "another address has its own count");
  });
});
