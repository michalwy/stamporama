import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createCollection } from "../../src/lib/shell/collection-setup";
import { createTrade } from "../../src/lib/trades";
import { createTradeShareToken } from "../../src/lib/trade-share";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { POST as postPicks } from "../../src/app/api/p/[token]/picks/route";
import { POST as postTradeProposal } from "../../src/app/api/t/[token]/proposal/route";

// The share-link routes keep answering their visitor's own refusals word for word (#3343): those
// sentences are thrown as `VisitorError`, which the routes hand over; anything else is replaced by a
// fixed sentence (`tests/unit/visitor-error.test.ts`).

const RUN = `share-errors-${Date.now()}`;
const userId = `test-user-${RUN}`;
const PROPOSAL_TOKEN = `stmpd_${RUN}`;
let tradeToken: string;

function post(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.120" },
    body: JSON.stringify(body),
  });
}

describe("share-link routes answer their visitor", () => {
  before(async () => {
    await prisma.user.create({
      data: { id: userId, name: "Test", email: `${RUN}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    const collectionId = (await createCollection(userId, `Share errors ${RUN}`, "EUR")).id;
    // A proposal link whose proposal is gone: the link still opens, a pick is refused.
    await prisma.proposalShareToken.create({
      data: { collectionId, tokenHash: createHash("sha256").update(PROPOSAL_TOKEN, "utf8").digest("hex") },
    });
    const trade = await createTrade(userId, collectionId, { partnerName: `Partner ${RUN}`, currency: "EUR" });
    tradeToken = (await createTradeShareToken(userId, collectionId, trade.id, { showValues: false, expiresAt: null })).token;
    resetRateLimits();
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("with the domain's own sentence when it refuses", async () => {
    const picks = await postPicks(post(`http://localhost/api/p/${PROPOSAL_TOKEN}/picks`, { lotNo: 1, picked: true }), {
      params: Promise.resolve({ token: PROPOSAL_TOKEN }),
    });
    assert.equal(picks.status, 400);
    assert.deepEqual(await picks.json(), { error: "This offer is closed." });

    const proposal = await postTradeProposal(
      post(`http://localhost/api/t/${tradeToken}/proposal`, { lineId: "no-such-line", itemId: null }),
      { params: Promise.resolve({ token: tradeToken }) }
    );
    assert.equal(proposal.status, 400);
    // A trade still being put together is not open to the partner's choice yet: its own sentence.
    assert.deepEqual(await proposal.json(), {
      error: "This list is still being put together, so which copy travels is not open yet.",
    });
  });
});
