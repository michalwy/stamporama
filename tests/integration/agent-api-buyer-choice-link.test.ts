import { randomBytes } from "node:crypto";
process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createSale, setSaleStatus } from "../../src/lib/sales/sale-core";
import { createSaleShareToken, setSaleShareChoiceLocked, verifySaleShareToken } from "../../src/lib/sale-share";
import { confirmBuyerChoice } from "../../src/lib/sale-share-choice";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { buildToolList } from "../../src/lib/agent-api/mcp";
import { CLIENT_LINKS_SETTING } from "../../src/lib/client-links-setting";
import { GET } from "../../src/app/api/v1/[...path]/route";
import type { AgentBuyerChoiceLink } from "../../src/lib/agent-api/sale-reads";

// **The address of the buyer's copy-choice link, on request (#3678)**, through the real route with
// real tokens of both scopes. `tests/unit/agent-api-sale-reads.test.ts` holds every refusal's words;
// here is what a database and a token decide: that the address given opens that sale's page and no
// other, that a `read` token and another collection's token get none, and that asking leaves no trace.

const ts = Date.now();
const ORIGIN = "https://stamps.example.test";

const SAVED = { app: process.env.BETTER_AUTH_URL, links: process.env[CLIENT_LINKS_SETTING] };
function setEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

async function ask(token: string, saleId: string) {
  const path = `/sales/${saleId}/buyer-choice-link`;
  const response = await GET(
    new NextRequest(`http://localhost/api/v1${path}`, { headers: { authorization: `Bearer ${token}` } }),
    { params: Promise.resolve({ path: path.split("/").filter(Boolean) }) }
  );
  const raw = await response.text();
  return { status: response.status, raw, body: JSON.parse(raw) };
}

describe("get_buyer_choice_link (#3678)", () => {
  let userId: string;
  let collectionId: string;
  let platformId: string;
  let token: string;
  let readToken: string;
  let otherToken: string;

  const newSale = () =>
    createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      externalRef: null,
      transactionUrl: null,
      soldAt: new Date(),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
  async function linked(expiresAt: Date | null = null) {
    const saleId = await newSale();
    const link = await createSaleShareToken(userId, collectionId, saleId, { expiresAt, language: "de" });
    return { saleId, secret: link.token };
  }
  async function refused(saleId: string, reason: RegExp, secret?: string) {
    const answer = await ask(token, saleId);
    assert.equal(answer.status, 400, answer.raw);
    assert.equal(answer.body.error.code, "invalid_request");
    assert.match(answer.body.error.message, reason);
    assert.ok(!answer.raw.includes("/s/") && !(secret && answer.raw.includes(secret)), "no address in a refusal");
  }

  before(async () => {
    setEnv("BETTER_AUTH_URL", ORIGIN);
    setEnv(CLIENT_LINKS_SETTING, undefined);
    userId = `test-user-choicelink-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User choicelink-${ts}`,
        email: `test-choicelink-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const collection = (slug: string) =>
      prisma.collection.create({ data: { slug: `${slug}-${ts}`, name: slug, baseCurrency: "EUR", ownerId: userId } });
    collectionId = (await collection("col-choicelink")).id;
    const otherId = (await collection("col-choicelink-other")).id;
    platformId = (await prisma.platform.create({ data: { collectionId, name: "Colnect" } })).id;
    const mint = async (id: string, scope: "read" | "read_write") =>
      (await createAssistantToken(userId, id, { label: scope, scope, kind: "agent" })).token;
    token = await mint(collectionId, "read_write");
    readToken = await mint(collectionId, "read");
    otherToken = await mint(otherId, "read_write");
  });

  after(async () => {
    setEnv("BETTER_AUTH_URL", SAVED.app);
    setEnv(CLIENT_LINKS_SETTING, SAVED.links);
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it("is published as a read, on both surfaces", () => {
    const operation = OPERATIONS.find((op) => op.name === "get_buyer_choice_link");
    assert.equal(operation?.writes, false);
    const tool = buildToolList(OPERATIONS).find((t) => t.name === "get_buyer_choice_link");
    assert.deepEqual(tool?.annotations, { readOnlyHint: true });
    assert.deepEqual(
      OPERATIONS.filter((op) => op.needsWriteScope !== undefined).map((op) => op.name),
      ["get_buyer_choice_link"]
    );
  });

  it("gives the address of an open link, which opens that sale's page, and leaves no visit", async () => {
    const expiresAt = new Date(Date.now() + 86_400_000);
    const { saleId, secret } = await linked(expiresAt);
    await linked();
    const visits = () => prisma.shareLinkVisit.count({ where: { shareLink: { subjectId: saleId } } });
    const before = await prisma.saleShareToken.findUniqueOrThrow({ where: { saleId } });
    const visitsBefore = await visits();

    const { status, raw, body } = await ask(token, saleId);
    assert.equal(status, 200, raw);
    const { saleNo } = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { saleNo: true } });
    const expected: AgentBuyerChoiceLink = {
      saleId,
      saleNo,
      url: `${ORIGIN}/s/${secret}`,
      expiresAt: expiresAt.toISOString(),
      language: "de",
    };
    assert.deepEqual(body, expected);

    assert.deepEqual(await prisma.saleShareToken.findUniqueOrThrow({ where: { saleId } }), before);
    assert.equal(before.lastUsedAt, null);
    assert.equal(await visits(), visitsBefore);

    const opened = await verifySaleShareToken(body.url.split("/s/")[1], { touch: false });
    assert.ok(opened.ok);
    assert.equal(opened.access.saleId, saleId);
  });

  it("starts the address with the installation's own for client links, where it has one", async () => {
    const { saleId, secret } = await linked();
    setEnv(CLIENT_LINKS_SETTING, "https://links.example.test");
    try {
      assert.equal((await ask(token, saleId)).body.url, `https://links.example.test/s/${secret}`);
    } finally {
      setEnv(CLIENT_LINKS_SETTING, undefined);
    }
  });

  it("refuses a read token, saying why and giving no address", async () => {
    const { saleId, secret } = await linked();
    const answer = await ask(readToken, saleId);
    assert.equal(answer.status, 403);
    assert.equal(answer.body.error.code, "forbidden");
    assert.match(answer.body.error.message, /choose copies in the buyer's place.*`read_write`/);
    assert.ok(!answer.raw.includes(secret));
  });

  it("does not find a sale of another collection", async () => {
    const { saleId, secret } = await linked();
    const answer = await ask(otherToken, saleId);
    assert.equal(answer.status, 404);
    assert.ok(!answer.raw.includes(secret));
  });

  it("refuses a link that takes no more choices, each with its own reason", async () => {
    await refused(await newSale(), /has no copy-choice link/);

    const locked = await linked();
    await setSaleShareChoiceLocked(userId, collectionId, locked.saleId, true);
    await refused(locked.saleId, /collector has locked/, locked.secret);

    const confirmed = await linked();
    const access = await verifySaleShareToken(confirmed.secret);
    assert.ok(access.ok);
    await confirmBuyerChoice(access.access);
    await refused(confirmed.saleId, /buyer has confirmed/, confirmed.secret);

    const expired = await linked(new Date(Date.now() - 60_000));
    await refused(expired.saleId, /has expired/, expired.secret);

    const packed = await linked();
    await setSaleStatus(userId, collectionId, packed.saleId, "packed");
    await refused(packed.saleId, /already packed/, packed.secret);

    const unreadable = await linked();
    await prisma.saleShareToken.update({ where: { saleId: unreadable.saleId }, data: { tokenSealed: null } });
    await refused(unreadable.saleId, /before Stamporama kept a copy/, unreadable.secret);
  });
});
