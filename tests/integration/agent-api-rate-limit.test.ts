import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as MCP } from "../../src/app/api/mcp/route";
import { GET } from "../../src/app/api/v1/[...path]/route";
import { GET as DOCUMENT } from "../../src/app/api/v1/openapi.json/route";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { prisma } from "../../src/lib/db";
import { API_ADDRESS_LIMIT, API_LIMIT } from "../../src/lib/endpoint-rate-limits";
import { resetRateLimits, storedRateLimitKey } from "../../src/lib/rate-limit-store";

// The rate limit of `/api/v1` (#3528), through its routes: a valid token's calls are its person's, and
// only calls without one are the address's. The same rule on `/api/mcp`, called as often as its limit
// says, is `credential-endpoint-rate-limits.test.ts`. Here most of a count is written into its row
// after the first call, so that three thousand need not be made.

const RUN = `api-limit-${Date.now()}`;

function headers(address: string, token?: string): Record<string, string> {
  return { "x-forwarded-for": address, ...(token ? { authorization: `Bearer ${token}` } : {}) };
}
const call = (address: string, token?: string, extra: Record<string, string> = {}) =>
  GET(new NextRequest("http://localhost/api/v1/contacts", { headers: { ...headers(address, token), ...extra } }), {
    params: Promise.resolve({ path: ["contacts"] }),
  });
const readDocument = (address: string, token?: string) =>
  DOCUMENT(new NextRequest("http://localhost/api/v1/openapi.json", { headers: headers(address, token) }));
const ping = (address: string, token: string) =>
  MCP(
    new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers(address, token) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    })
  );

const personKey = (id: string) => `api:person:${id}`;
const addressKey = (address: string) => `api:address:${address}`;
const counted = async (key: string) =>
  (await prisma.rateLimitWindow.findUnique({ where: { key: storedRateLimitKey(key) } }))?.count ?? 0;
/** Bring a count that has begun to `count`. */
const bringTo = (key: string, count: number) =>
  prisma.rateLimitWindow.update({ where: { key: storedRateLimitKey(key) }, data: { count } });

async function assertRefused(response: Response): Promise<void> {
  assert.equal(response.status, 429);
  const wait = Number(response.headers.get("Retry-After"));
  assert.ok(wait > 0 && wait <= 60, `Retry-After was ${wait}`);
  const { error } = (await response.json()) as { error: { code: string; message: string } };
  assert.equal(error.code, "rate_limited");
  assert.match(error.message, new RegExp(`Wait ${wait} seconds? and send the same call again`));
}

describe("the rate limit of /api/v1 (#3528)", () => {
  const ann = `${RUN}-ann`;
  const ben = `${RUN}-ben`;
  let annFirst: string, annSecond: string, bens: string;

  before(async () => {
    for (const id of [ann, ben]) {
      await prisma.user.create({
        data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
      await prisma.collection.create({ data: { id: `${id}-c`, name: id, slug: id, baseCurrency: "PLN", ownerId: id } });
    }
    const mint = async (id: string) =>
      (await createAssistantToken(id, `${id}-c`, { scope: "read", kind: "agent" })).token;
    [annFirst, annSecond, bens] = [await mint(ann), await mint(ann), await mint(ben)];
  });
  beforeEach(() => resetRateLimits());
  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: { in: [ann, ben] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ann, ben] } } });
  });

  it("counts a person's calls together, whatever the token, the address or the route, and nobody else's", async () => {
    const shared = "203.0.113.20";
    assert.equal((await call(shared, annFirst)).status, 200);
    await bringTo(personKey(ann), API_LIMIT.limit - 2);
    assert.equal((await readDocument("203.0.113.21", annSecond)).status, 200);
    assert.equal((await call(shared, annSecond)).status, 200, "the last one of the allowance");
    await assertRefused(await call(shared, annFirst));
    await assertRefused(await call("203.0.113.22", annSecond));
    await assertRefused(await readDocument(shared, annFirst));

    assert.equal((await call(shared, bens)).status, 200, "another person at the same address has their own");
    assert.equal(await counted(personKey(ben)), 1);
    assert.equal(await counted(addressKey(shared)), 0, "a valid call is not the address's");
    assert.equal((await ping(shared, annFirst)).status, 200, "nor does the MCP endpoint share the count");
  });

  it("refuses an address past its allowance of calls without a valid token, a right one included", async () => {
    const guessing = "203.0.113.23";
    assert.equal((await call(guessing, "stmpa_guess")).status, 401);
    await bringTo(addressKey(guessing), API_ADDRESS_LIMIT.limit - 2);
    assert.equal((await call(guessing)).status, 401, "a call with no token counts as a wrong one does");
    assert.equal((await call(guessing, annFirst)).status, 200, "a valid call is not held up before that");
    assert.equal((await readDocument(guessing, "stmpa_guess")).status, 401);
    await assertRefused(await call(guessing, "stmpa_guess"));
    await assertRefused(await readDocument(guessing));
    await assertRefused(await call(guessing, annFirst));
    assert.equal((await call("203.0.113.24", "stmpa_guess")).status, 401, "another address has its own count");
  });

  it("answers no more wrong guesses than the allowance when they all arrive at once", async () => {
    const guessing = "203.0.113.25";
    assert.equal((await call(guessing, "stmpa_guess")).status, 401);
    await bringTo(addressKey(guessing), API_ADDRESS_LIMIT.limit - 5);
    const answers = await Promise.all(Array.from({ length: 20 }, () => call(guessing, "stmpa_guess")));
    assert.equal(answers.filter((answer) => answer.status === 401).length, 5);
    assert.equal(answers.filter((answer) => answer.status === 429).length, 15);
  });

  it("counts a call that names a collection the token does not reach for the person", async () => {
    const wrong = await call("203.0.113.26", annFirst, { "Stamporama-Collection": `${ben}` });
    assert.ok(wrong.status >= 400 && wrong.status < 500 && wrong.status !== 401, `answered ${wrong.status}`);
    assert.equal(await counted(personKey(ann)), 1);
    assert.equal(await counted(addressKey("203.0.113.26")), 0);
  });
});
