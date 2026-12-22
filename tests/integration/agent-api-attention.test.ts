import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createCollectingGoal } from "../../src/lib/collecting-goals";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { setOfferState } from "../../src/lib/offers/lifecycle";
import { addSaleLines, createSale } from "../../src/lib/sales/sale-core";
import { createSaleShareToken, setSaleShareChoiceLocked, verifySaleShareToken } from "../../src/lib/sale-share";
import { confirmBuyerChoice, saveBuyerSetChoice } from "../../src/lib/sale-share-choice";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { buildToolList } from "../../src/lib/agent-api/mcp";
import { GET } from "../../src/app/api/v1/[...path]/route";
import type {
  AgentActionItems,
  AgentCompletenessSummary,
  AgentIncompleteChecklist,
  AgentProfitAndLoss,
} from "../../src/lib/agent-api/attention-reads";
import type { AgentSale } from "../../src/lib/agent-api/sale-reads";
import type { ListResponse } from "../../src/lib/agent-api/list";

// **What needs the collector's attention, through the agent API (#2982)**, driven through the real
// route with a real token.
//
// `tests/unit/agent-api-attention-reads.test.ts` holds the projections and the refusals. What only a
// database can hold is below: that each read answers with its screen's own figures — the bell's
// groups, the profit and loss totals, the Completeness screen's summary of a collecting goal — and that `get_sale` tells
// an agent the state of the buyer's copy-choice link **without ever giving the link itself**.

const ts = Date.now();

function v1(token: string, path: string) {
  const [pathname, search] = path.split("?");
  const url = `http://localhost/api/v1${pathname}${search ? `?${search}` : ""}`;
  return {
    request: new NextRequest(url, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
    }),
    context: {
      params: Promise.resolve({ path: pathname.split("/").filter(Boolean) }),
    },
  };
}

async function read<T>(token: string, path: string): Promise<{ answer: T; raw: string }> {
  const { request, context } = v1(token, path);
  const response = await GET(request, context);
  const raw = await response.text();
  assert.equal(response.status, 200, `GET ${path} → ${raw}`);
  return { answer: JSON.parse(raw) as T, raw };
}

async function refused(
  token: string,
  path: string
): Promise<{ status: number; error: { code: string; message: string } }> {
  const { request, context } = v1(token, path);
  const response = await GET(request, context);
  const answer = await response.json();
  assert.ok(response.status >= 400, `expected a refusal, got ${JSON.stringify(answer)}`);
  return { status: response.status, error: answer.error };
}

describe("the attention reads (#2982)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let shareToken: string;
  let confirmedSaleId: string;
  let lockedSaleId: string;
  let checklistId: string;
  let goalId: string;
  let lineId: string;

  before(async () => {
    userId = `test-user-attention-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User attention-${ts}`,
        email: `test-attention-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-attention-${ts}`,
          name: "Attention",
          baseCurrency: "EUR",
          ownerId: userId,
        },
      })
    ).id;
    const areaId = (
      await prisma.collectionArea.create({
        data: { collectionId, name: "Poland" },
      })
    ).id;
    const conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
    const platformId = (await prisma.platform.create({ data: { collectionId, name: "Colnect" } })).id;

    // ── Completeness: an issue of 1952 with a three-stamp checklist, one stamp held.
    const issue = await prisma.issue.create({
      data: {
        collectionId,
        issueNo: 2982,
        collectionAreaId: areaId,
        name: "Olympic Games",
        year: 1952,
      },
    });
    const stampIds: string[] = [];
    for (const name of ["Runner", "Rower", "Boxer"]) {
      const stamp = await prisma.stamp.create({
        data: { collectionId, name, issuedYear: 1952 },
      });
      await prisma.stampCollectionArea.create({
        data: { stampId: stamp.id, collectionAreaId: areaId, isPrimary: true },
      });
      await prisma.issueMember.create({
        data: { issueId: issue.id, stampId: stamp.id },
      });
      stampIds.push(stamp.id);
    }
    checklistId = (
      await prisma.checklist.create({
        data: {
          collectionId,
          issueId: issue.id,
          name: "Basic set",
          sortOrder: 0,
          stamps: {
            create: stampIds.map((stampId, sortOrder) => ({
              stampId,
              sortOrder,
            })),
          },
        },
      })
    ).id;
    await createItem(userId, collectionId, {
      stampId: stampIds[0],
      conditionId,
      inCollection: true,
    });
    // Completeness is a collecting goal's (#3146): the fifties in Poland, standard checklists.
    goalId = await createCollectingGoal(userId, collectionId, {
      name: "Poland in the fifties",
      presetId: null,
      checklistKinds: ["standard"],
      lines: [{ areaId, yearFrom: 1950, yearTo: 1959, except: false, checklistKinds: null }],
      ladder: [],
    });
    lineId = (await prisma.collectingGoalScope.findFirstOrThrow({ where: { goalId }, select: { id: true } })).id;

    // ── Sales: two, each with a line whose set the buyer is asked to choose.
    async function saleWithPendingLine(): Promise<{
      saleId: string;
      lineId: string;
      setIds: string[];
    }> {
      const offerId = await createOffer(userId, collectionId, {
        platformId,
        url: null,
        price: "5.00",
        currency: "EUR",
        listingDate: null,
      });
      const setIds: string[] = [];
      for (let i = 0; i < 2; i++) {
        const item = await createItem(userId, collectionId, {
          stampId: stampIds[1],
          conditionId,
          forSale: true,
        });
        setIds.push(await addOfferSet(userId, collectionId, offerId, [item.id]));
      }
      await setOfferState(userId, collectionId, offerId, "ready");
      await setOfferState(userId, collectionId, offerId, "active");
      const saleId = await createSale(userId, collectionId, {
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
      const itemIds = (
        await prisma.offerSetItem.findMany({
          where: { offerSetId: setIds[0] },
          select: { itemId: true },
        })
      ).map((row) => row.itemId);
      await addSaleLines(userId, collectionId, saleId, [
        {
          offerId,
          offerSetId: setIds[0],
          price: "5.00",
          itemIds,
          setChoicePending: true,
        },
      ]);
      const line = await prisma.saleLine.findFirstOrThrow({
        where: { saleId },
        select: { id: true },
      });
      return { saleId, lineId: line.id, setIds };
    }

    const confirmed = await saleWithPendingLine();
    confirmedSaleId = confirmed.saleId;
    shareToken = (
      await createSaleShareToken(userId, collectionId, confirmedSaleId, {
        expiresAt: null,
        language: "de",
      })
    ).token;
    const verified = await verifySaleShareToken(shareToken);
    assert.ok(verified.ok);
    await saveBuyerSetChoice(verified.access, confirmed.lineId, confirmed.setIds[1]);
    await confirmBuyerChoice(verified.access);

    const locked = await saleWithPendingLine();
    lockedSaleId = locked.saleId;
    await createSaleShareToken(userId, collectionId, lockedSaleId, { expiresAt: null });
    await setSaleShareChoiceLocked(userId, collectionId, lockedSaleId, true);

    token = (
      await createAssistantToken(userId, collectionId, {
        label: "attention",
        scope: "read",
        kind: "agent",
      })
    ).token;
  });

  after(async () => {
    // Sales first: a sold set and its copies cannot cascade until the sale that took them goes.
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("publishes the three reads, as reads, on both surfaces", () => {
    const tools = new Map(buildToolList(OPERATIONS).map((tool) => [tool.name, tool]));
    for (const name of ["get_action_items", "get_profit_and_loss", "get_completeness_report"]) {
      const operation = OPERATIONS.find((op) => op.name === name);
      assert.ok(operation, name);
      assert.equal(operation.writes, false, name);
      assert.equal(operation.method, "GET", name);
      assert.ok(tools.has(name), `${name} is an MCP tool`);
    }
  });

  it("answers what is waiting with the bell's own groups, a sale whose buyer confirmed among them", async () => {
    const { answer } = await read<AgentActionItems>(token, "/action-items?rows=1");
    const group = answer.groups.find((g) => g.id === "sale-buyer-confirmed");
    assert.ok(group, JSON.stringify(answer));
    assert.equal(group.count, 1);
    assert.equal(group.items.length, 1);
    assert.equal(group.items[0].path, `/c/col-attention-${ts}/sales/${confirmedSaleId}`);
    assert.ok(group.path.startsWith(`/c/col-attention-${ts}/`), group.path);
    assert.ok(answer.total >= 1);

    const tooMany = await refused(token, "/action-items?rows=26");
    assert.equal(tooMany.error.code, "invalid_request");
  });

  it("answers how sales went with the profit and loss screen's figures, and refuses a day that is not one", async () => {
    const { answer } = await read<AgentProfitAndLoss>(token, "/profit-and-loss?by=year");
    assert.equal(answer.baseCurrency, "EUR");
    assert.equal(answer.by, "year");
    assert.equal(answer.total.sales, 2);
    assert.equal(answer.total.salesProfit.copies, 2);
    assert.equal(answer.periods.length, 1);
    assert.deepEqual(
      answer.platforms.map((p) => [p.platform, p.sales]),
      [["Colnect", 2]]
    );

    const empty = await read<AgentProfitAndLoss>(token, "/profit-and-loss?from=2001-01-01&to=2001-12-31");
    assert.equal(empty.answer.total.sales, 0);

    assert.equal((await refused(token, "/profit-and-loss?from=2026-02-30")).error.code, "invalid_request");
    assert.equal(
      (await refused(token, "/profit-and-loss?from=2026-12-02&to=2026-12-01")).error.code,
      "invalid_request"
    );
    assert.equal((await refused(token, "/profit-and-loss?by=week")).error.code, "invalid_request");
  });

  it("answers how complete a collecting goal is with the Completeness screen's figures, by goal and line (#3146)", async () => {
    type Report = ListResponse<AgentIncompleteChecklist> & {
      goal: string;
      goalId: string;
      line?: { lineId: string; areaId: string; yearFrom?: number; yearTo?: number };
      summary: AgentCompletenessSummary;
    };
    const { answer } = await read<Report>(token, "/completeness?goal=Poland%20in%20the%20fifties");
    // Held: the first stamp, and the second through the sale copies still in the collection (a new
    // copy is marked *In collection* unless told otherwise) — the goal reads what the collection
    // holds, whatever the screen's chips used to say.
    assert.equal(answer.goalId, goalId);
    assert.equal(answer.goal, "Poland in the fifties");
    assert.equal(answer.line, undefined);
    assert.deepEqual(answer.summary, {
      positions: 3,
      held: 2,
      percent: 66,
      statuses: { fine: 2, below_line: 0, without_certificate: 0, missing: 1 },
      completeChecklists: 0,
      checklists: 1,
    });
    assert.equal(answer.total, 1);
    assert.deepEqual(answer.items[0], {
      checklistId,
      checklist: "Basic set",
      type: "standard",
      issueId: answer.items[0].issueId,
      issue: "Olympic Games",
      issueYear: 1952,
      held: 2,
      required: 3,
      missing: 1,
    });

    const byLine = await read<Report>(token, `/completeness?goal=${goalId}&line=${lineId}`);
    assert.deepEqual(byLine.answer.line, { lineId, areaId: byLine.answer.line?.areaId, yearFrom: 1950, yearTo: 1959 });
    assert.deepEqual(byLine.answer.summary, answer.summary);

    // No area report any more, and nothing it took: a goal is required, and must be one.
    assert.equal((await refused(token, "/completeness")).error.code, "invalid_request");
    assert.equal((await refused(token, "/completeness?goal=Narnia")).error.code, "invalid_request");
    assert.equal(
      (await refused(token, `/completeness?goal=${goalId}&line=nope`)).error.code,
      "invalid_request"
    );
  });

  it("tells an agent where a sale's follow-up stands — the buyer's link included — and never the link itself", async () => {
    const { answer, raw } = await read<AgentSale>(token, `/sales/${confirmedSaleId}`);
    assert.ok(answer.followUp, raw);
    assert.equal(answer.followUp.buyerLink?.state, "confirmed");
    assert.equal(answer.followUp.buyerLink?.choiceOpen, false);
    assert.equal(answer.followUp.buyerLink?.language, "de");
    assert.ok(answer.followUp.buyerLink?.confirmedByBuyerAt);
    assert.ok(answer.followUp.buyerLink?.lastOpenedAt, "verifying the link counts as the buyer opening it");
    assert.equal(answer.followUp.setChoicesPending, 0);
    assert.deepEqual(answer.followUp.packing, {
      allCopiesPacked: false,
      unpackedCopies: 1,
    });
    assert.ok(answer.lines[0].chosenByBuyerAt, "the line says when the buyer picked its set");
    assert.ok(!raw.includes(shareToken), "the link's token is never in the answer");
    assert.ok(!raw.includes("/s/"), "nor its address");

    const locked = await read<AgentSale>(token, `/sales/${lockedSaleId}`);
    assert.equal(locked.answer.followUp?.buyerLink?.state, "locked");
    assert.equal(locked.answer.followUp?.buyerLink?.lastOpenedAt, null);
    assert.equal(locked.answer.followUp?.setChoicesPending, 1);
    assert.equal(locked.answer.lines[0].chosenByBuyerAt, null);
  });
});
