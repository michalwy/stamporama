import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as REGISTER } from "../../src/app/api/assistant/register/route";
import { POST as MCP } from "../../src/app/api/mcp/route";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { prisma } from "../../src/lib/db";
import { ASSISTANT_REGISTER_LIMIT, MCP_LIMIT } from "../../src/lib/endpoint-rate-limits";
import { resetRateLimits } from "../../src/lib/rate-limit-store";

// The rate limits of the two credential endpoints reachable without a session (#2745): Assistant
// registration and the MCP endpoint. Registration is counted per client address before the request is
// read. The MCP endpoint counts a valid credential's calls per person, and only the calls without one
// per address (#3524).
//
// No address header is configured in this process, so `clientAddress` reads `x-forwarded-for`.

function request(url: string, address: string, body: string, token?: string): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": address,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body,
  });
}

const registerCall = (address: string) =>
  REGISTER(request("http://localhost/api/assistant/register", address, JSON.stringify({ regCode: "nope" })));
const mcpCall = (address: string, token?: string) =>
  MCP(request("http://localhost/api/mcp", address, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), token));

/** `count` calls, twenty at a time, each of which has to answer with `status`. */
async function mcpCalls(count: number, status: number, address: string, token?: string): Promise<void> {
  for (let done = 0; done < count; done += 20) {
    const batch = Array.from({ length: Math.min(20, count - done) }, () => mcpCall(address, token));
    for (const response of await Promise.all(batch)) {
      if (response.status !== status) assert.fail(`after ${done} calls one answered ${response.status}, not ${status}`);
    }
  }
}

async function assertRefused(response: Response): Promise<void> {
  assert.equal(response.status, 429);
  const wait = Number(response.headers.get("Retry-After"));
  assert.ok(wait > 0 && wait <= MCP_LIMIT.windowMs / 1000, `Retry-After was ${wait}`);
}

describe("the registration endpoint's rate limit (#2745)", () => {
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
});

describe("the MCP endpoint's rate limit (#2745, #3524)", () => {
  const people: string[] = [];
  let ann: { first: string; second: string };
  let ben: string;

  /** A person with a collection, and as many tokens to it as asked for. */
  async function person(name: string, tokens: number): Promise<string[]> {
    const id = `mcp-limit-${name}-${Date.now()}`;
    await prisma.user.create({
      data: { id, name, email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    people.push(id);
    const { id: collectionId } = await prisma.collection.create({
      data: { name, slug: id, baseCurrency: "PLN", ownerId: id },
    });
    const made: string[] = [];
    for (let i = 0; i < tokens; i++) {
      made.push((await createAssistantToken(id, collectionId, { scope: "read", kind: "agent" })).token);
    }
    return made;
  }

  before(async () => {
    const [first, second] = await person("ann", 2);
    ann = { first, second };
    [ben] = await person("ben", 1);
  });
  beforeEach(() => resetRateLimits());
  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: { in: people } } });
    await prisma.user.deleteMany({ where: { id: { in: people } } });
  });

  it("gives each person a full allowance at one shared address, and counts one person's tokens and addresses together", async () => {
    const shared = "203.0.113.10";
    await mcpCalls(MCP_LIMIT.limit - 1, 200, shared, ann.first);
    await mcpCalls(1, 200, "203.0.113.11", ann.second);
    await assertRefused(await mcpCall(shared, ann.first));
    await assertRefused(await mcpCall(shared, ann.second));
    await assertRefused(await mcpCall("203.0.113.12", ann.first));

    await mcpCalls(MCP_LIMIT.limit, 200, shared, ben);
    await assertRefused(await mcpCall(shared, ben));

    // None of those calls was the address's: it still has everything it may send without a credential.
    await mcpCalls(MCP_LIMIT.limit, 401, shared);
  });

  it("refuses an address past its allowance of calls without a valid credential, a right guess included", async () => {
    const guessing = "203.0.113.13";
    await mcpCalls(MCP_LIMIT.limit - 1, 401, guessing, "stmpa_guess");
    assert.equal((await mcpCall(guessing, ann.first)).status, 200, "a valid call is not held up before that");
    assert.equal((await mcpCall(guessing)).status, 401, "a call with no credential counts as a wrong one does");
    await assertRefused(await mcpCall(guessing, "stmpa_guess"));
    await assertRefused(await mcpCall(guessing));
    await assertRefused(await mcpCall(guessing, ann.first));
    assert.equal((await mcpCall("203.0.113.14", "stmpa_guess")).status, 401, "another address has its own count");
    assert.equal((await mcpCall("203.0.113.14", ann.first)).status, 200);
  });

  it("answers no more wrong guesses than the allowance when they all arrive at once", async () => {
    await mcpCalls(MCP_LIMIT.limit - 5, 401, "203.0.113.15", "stmpa_guess");
    const answers = await Promise.all(Array.from({ length: 20 }, () => mcpCall("203.0.113.15", "stmpa_guess")));
    assert.equal(answers.filter((answer) => answer.status === 401).length, 5);
    assert.equal(answers.filter((answer) => answer.status === 429).length, 15);
  });
});
