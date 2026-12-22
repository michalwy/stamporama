import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import sharp from "sharp";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");

import { prisma } from "../../src/lib/db";
import { getStorage } from "../../src/lib/storage";
import { variantKey } from "../../src/lib/storage/keys";
import { saveAiApiKey } from "../../src/lib/ai-suggestions/settings";
import { pollAiBatches } from "../../src/lib/ai-suggestions/batches";
import {
  CATALOGUE_BATCH_HANDLER,
  acceptCatalogueProposals,
  countCatalogueFillCandidates,
  listCatalogueProposals,
  rejectCatalogueProposals,
  startCatalogueFill,
} from "../../src/lib/ai-suggestions/catalogue-fill";
import { claimNextCatalogueRun, prepareCatalogueRun } from "./fixtures/ai-claims";

// **Catalogue fill from photos** (#3265; ADR-0089 §12): a run sends each stamp's photo and catalogue
// facts through the Batch API; the answers come back as proposals for the empty fields only, and
// nothing reaches a stamp until the collector accepts it. `globalThis.fetch` plays the provider's
// batch endpoints.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const realFetch = globalThis.fetch;

interface Call {
  method: string;
  url: string;
  body: Record<string, unknown> | null;
}

let calls: Call[] = [];

function stubBatches(answers: Record<string, unknown>, state: { ended: boolean }): void {
  calls = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null });
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "request-id": "req_test" } });
    const batch = (ended: boolean) => ({
      id: "msgbatch_test",
      type: "message_batch",
      processing_status: ended ? "ended" : "in_progress",
      request_counts: { processing: ended ? 0 : 2, succeeded: ended ? 2 : 0, errored: 0, canceled: 0, expired: 0 },
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      ended_at: ended ? new Date().toISOString() : null,
      archived_at: null,
      cancel_initiated_at: null,
      results_url: ended ? "https://api.anthropic.com/v1/messages/batches/msgbatch_test/results" : null,
    });
    if (method === "POST" && url.endsWith("/v1/messages/batches")) return json(batch(false));
    if (url.endsWith("/results")) {
      const lines = Object.entries(answers).map(([customId, answer]) =>
        JSON.stringify({
          custom_id: customId,
          result: {
            type: "succeeded",
            message: {
              id: `msg_${customId}`,
              type: "message",
              role: "assistant",
              model: "claude-haiku-5-5",
              content: [{ type: "text", text: JSON.stringify(answer) }],
              stop_reason: "end_turn",
              stop_sequence: null,
              usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
            },
          },
        })
      );
      return new Response(lines.join("\n"), { status: 200, headers: { "content-type": "application/binary" } });
    }
    if (url.includes("/v1/messages/batches/msgbatch_test")) return json(batch(state.ended));
    throw new Error(`The test provider does not know ${method} ${url}`);
  }) as typeof fetch;
}

describe("Filling empty catalogue fields from photos (#3265)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let red: string;
  let empty: string; // a photo and every field empty
  let partly: string; // a photo and only the inscriptions empty
  let noPhoto: string;
  let full: string;

  async function photo(stampId: string, n: string): Promise<void> {
    const key = `test/ai-fill-${ts}-${n}`;
    const png = await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 200, g: 30, b: 30 } } }).png().toBuffer();
    await getStorage("filesystem").put(variantKey(key, "full", "image/png"), png, "image/png", "work");
    await prisma.photo.create({
      data: { stampId, role: "main", storageBackend: "filesystem", storageKey: key, mime: "image/png", width: 40, height: 50, sizeBytes: png.length },
    });
  }

  before(async () => {
    userId = `test-user-ai-fill-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: `Test ${userId}`, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({ data: { slug: `col-ai-fill-${ts}`, name: "AI fill", baseCurrency: "EUR", ownerId: userId } })
    ).id;
    red = (await prisma.stampColor.create({ data: { collectionId, name: "Red", sortOrder: 0 } })).id;
    const blue = (await prisma.stampColor.create({ data: { collectionId, name: "Blue", sortOrder: 1 } })).id;
    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } });
    const europe = (await prisma.collectionArea.create({ data: { collectionId, name: "Europe" } })).id;
    const poland = (await prisma.collectionArea.create({ data: { collectionId, name: "Poland", parentId: europe } })).id;
    const issueId = (
      await prisma.issue.create({ data: { collectionId, issueNo: 1, collectionAreaId: poland, name: "Uhlan", year: 1920 } })
    ).id;
    const stamp = async (number: string, data: Record<string, unknown>) => {
      const row = await prisma.stamp.create({
        data: {
          collectionId,
          ...data,
          catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
          stampAreaLinks: { create: [{ collectionAreaId: poland, isPrimary: true }] },
        },
      });
      await prisma.issueMember.create({ data: { issueId, stampId: row.id } });
      return row.id;
    };
    empty = await stamp("100", {});
    partly = await stamp("101", { name: "Uhlan", denomination: "1 Mk", colorId: blue });
    noPhoto = await stamp("102", {});
    full = await stamp("103", { name: "Uhlan", denomination: "2 Mk", colorId: blue, inscriptions: "POCZTA POLSKA" });
    await photo(empty, "a");
    await photo(partly, "b");
    await photo(full, "d");
    globalThis.fetch = (async () => {
      throw new Error("no provider call expected");
    }) as typeof fetch;
    await saveAiApiKey(userId, collectionId, KEY);
    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { enabled: true } });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("counts only stamps with a photo and an empty field", async () => {
    assert.equal(await countCatalogueFillCandidates(collectionId), 2);
    void noPhoto;
    void full;
  });

  it("refuses a run the month's limit cannot cover, before anything is sent", async () => {
    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { monthlyLimitCents: 1 } });
    await prisma.aiUsage.create({
      data: { collectionId, purpose: "check", model: "claude-haiku-5-5", inputTokens: 1, outputTokens: 1, costMicroUsd: 9_900 },
    });
    stubBatches({}, { ended: false });
    const refused = await startCatalogueFill(userId, collectionId);
    assert.equal(refused.ok, false);
    assert.match(refused.ok ? "" : refused.message, /may cost up to/);
    assert.equal(calls.length, 0, "nothing reaches the provider");
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { monthlyLimitCents: 500 } });
  });

  it("sends each stamp's photo and catalogue facts, and collects the answers as proposals", async () => {
    const state = { ended: false };
    stubBatches(
      {
        [empty]: { denomination: "10 Mk", color: "red", design: "Uhlan on horseback", inscriptions: "POCZTA POLSKA / 10 MK", readout: "A red stamp with a rider." },
        // Fields that are not empty are dropped whatever the answer says; a colour outside the
        // dictionary is dropped too.
        [partly]: { denomination: "5 Mk", color: "Purple", design: "Rider", inscriptions: "POCZTA POLSKA", readout: "A rider." },
      },
      state
    );
    assert.deepEqual(await startCatalogueFill(userId, collectionId, { model: "claude-haiku-5-5" }), { ok: true, stamps: 2 });
    assert.equal(calls.length, 0, "the press sends nothing itself");
    const run = await claimNextCatalogueRun(collectionId);
    assert.ok(run);
    assert.equal(await prepareCatalogueRun(run), undefined);
    assert.equal(await prisma.aiBatch.count({ where: { collectionId, runId: run.id, status: "in_progress" } }), 1);

    const create = calls.find((c) => c.method === "POST");
    assert.ok(create?.body);
    const requests = create.body.requests as { custom_id: string; params: Record<string, unknown> }[];
    assert.deepEqual(requests.map((r) => r.custom_id).sort(), [empty, partly].sort());
    const first = requests.find((r) => r.custom_id === empty)!;
    const content = (first.params.messages as { content: { type: string; text?: string }[] }[])[0].content;
    assert.equal(content[0].type, "image");
    const text = content[1].text ?? "";
    assert.match(text, /Fi 100/);
    assert.match(text, /Issue: Uhlan/);
    assert.match(text, /Area: Europe › Poland/);
    assert.match(text, /Year: 1920/);
    assert.match(text, /Red, Blue/);
    assert.match(text, /Propose: denomination, color, design, inscriptions/);
    const second = requests.find((r) => r.custom_id === partly)!;
    const secondText = (second.params.messages as { content: { type: string; text?: string }[] }[])[0].content[1].text ?? "";
    assert.match(secondText, /Propose: inscriptions\./);

    // Not ended yet: nothing collected.
    assert.equal(await pollAiBatches({ catalogue: CATALOGUE_BATCH_HANDLER }, collectionId), 0);
    state.ended = true;
    assert.equal(await pollAiBatches({ catalogue: CATALOGUE_BATCH_HANDLER }, collectionId), 1);

    const batch = await prisma.aiBatch.findFirstOrThrow({ where: { collectionId } });
    assert.equal(batch.status, "collected");
    assert.equal(batch.succeeded, 2);
    const ledger = await prisma.aiUsage.findMany({ where: { collectionId } });
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].purpose, "catalogue");
    // Haiku: 2 × (1000 in × 0.1 + 100 out × 0.5) micro-dollars, halved for the batch.
    assert.equal(ledger[0].costMicroUsd, 150);

    const proposals = await prisma.aiCatalogueProposal.findMany({ where: { collectionId }, orderBy: { stampId: "asc" } });
    const a = proposals.find((p) => p.stampId === empty)!;
    assert.equal(a.denomination, "10 Mk");
    assert.equal(a.colorId, red);
    assert.equal(a.name, "Uhlan on horseback");
    const b = proposals.find((p) => p.stampId === partly)!;
    assert.equal(b.denomination, null);
    assert.equal(b.colorId, null);
    assert.equal(b.name, null);
    assert.equal(b.inscriptions, "POCZTA POLSKA");

    // Stamps are untouched until accepted.
    const untouched = await prisma.stamp.findUniqueOrThrow({ where: { id: empty } });
    assert.equal(untouched.denomination, null);
    assert.deepEqual(untouched.aiFilledFields, []);

    // A collected batch is collected once.
    assert.equal(await pollAiBatches({ catalogue: CATALOGUE_BATCH_HANDLER }, collectionId), 0);
    // A stamp proposed for is not a candidate again.
    assert.equal(await countCatalogueFillCandidates(collectionId), 0);

    const groups = await listCatalogueProposals(userId, collectionId);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].title, "Uhlan · 1920");
    assert.equal(groups[0].rows.length, 2);
    assert.equal(groups[0].rows.find((r) => r.stampId === empty)?.proposed.color, "Red");
  });

  it("accepts only ticked fields still empty, marks them the AI's, and an edit takes the mark off", async () => {
    // The collector names the stamp by hand after the run: the proposal's name is not written.
    await prisma.stamp.update({ where: { id: empty }, data: { name: "Uhlan" } });
    const a = await prisma.aiCatalogueProposal.findFirstOrThrow({ where: { stampId: empty } });
    const written = await acceptCatalogueProposals(userId, collectionId, [
      { proposalId: a.id, fields: ["denomination", "name", "color"] },
    ]);
    assert.equal(written, 2);
    const after = await prisma.stamp.findUniqueOrThrow({ where: { id: empty } });
    assert.equal(after.name, "Uhlan");
    assert.equal(after.denomination, "10 Mk");
    assert.equal(after.colorId, red);
    assert.equal(after.inscriptions, null, "an unticked field is not written");
    assert.deepEqual([...after.aiFilledFields].sort(), ["color", "denomination"]);
    assert.equal((await prisma.aiCatalogueProposal.findUniqueOrThrow({ where: { id: a.id } })).status, "accepted");

    await prisma.stamp.update({ where: { id: empty }, data: { denomination: "10 marek" } });
    const edited = await prisma.stamp.findUniqueOrThrow({ where: { id: empty } });
    assert.deepEqual(edited.aiFilledFields, ["color"]);
  });

  it("rejecting writes nothing", async () => {
    const b = await prisma.aiCatalogueProposal.findFirstOrThrow({ where: { stampId: partly } });
    assert.equal(await rejectCatalogueProposals(userId, collectionId, [b.id]), 1);
    const stamp = await prisma.stamp.findUniqueOrThrow({ where: { id: partly } });
    assert.equal(stamp.inscriptions, null);
    assert.deepEqual(stamp.aiFilledFields, []);
    assert.equal((await listCatalogueProposals(userId, collectionId)).length, 0);
  });
});
