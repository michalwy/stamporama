import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import type { DbTransaction } from "../db";
import { collectionDb, instanceTaskDb } from "../db-handles";
import { readPhotoForAgent, type StoredPhotoRef } from "../agent-pictures";
import { normalizeRole, sortPhotos } from "../photo-order";
import { loadStampLabels } from "../agent-api/operations/stamp-refs";
import { LoggableError } from "../platform/error-text";
import { kickQueue, type JobOutcome } from "../platform/jobs";
import { latestValueWriter } from "../platform/latest-value-writer";
import { PRIORITY_OF } from "../platform/job-classes";
import { sharedQueue, type Asked, type SharedQueueSpec, type Taking } from "../platform/shared-queue";
import { monthSpendMicroUsd, openAiAccess } from "./access";
import { LOOKING_TEXT } from "./batch-send-rules";
import { AI_BLOCKED_TEXT, structuredAnswerText } from "./structured-call";
import { type AiBatchHandler, type AiBatchRequest, cancelAiBatch, submitAiBatch } from "./batches";
import {
  CATALOGUE_FILL_FIELDS,
  CATALOGUE_FILL_PHOTO_EDGE,
  CATALOGUE_FILL_SCHEMA,
  CATALOGUE_FILL_SYSTEM_PROMPT,
  type CatalogueFillField,
  type CatalogueProposalValues,
  catalogueFillText,
  catalogueRunEstimateMicroUsd,
  emptyCatalogueFields,
  MAX_CATALOGUE_FILL_STAMPS,
  readCatalogueAnswer,
  writableFields,
} from "./catalogue-fill-rules";
import { AI_MODELS, DEFAULT_AI_MODEL, currentAiModelId } from "./models";
import { AI_CATALOGUE_FILL_WORKER } from "./queue";
import { logError } from "../platform/server-log";

// Filling the catalogue's empty fields from each stamp's own catalogue photo, through the Batch API
// (#3265; ADR-0089 §12). The collector presses *Fill empty fields from photos* in Settings → AI
// suggestions; the run sends, for each stamp with a photo and an empty field, the photo, its
// catalogue numbers, issue, area and year — and nothing else. Answers come back within a day as
// **proposals**; nothing is written to a stamp until the collector accepts it on the review screen,
// and what is accepted is marked as the AI's (`Stamp.aiFilledFields`).
//
// **A run is a row** (`ai_catalogue_fill_run`, #3452; ADR-0094 §8): the press writes it and wakes its
// worker, which reads the pictures and sends a batch at a time. The row holds the stamps **still to be
// sent**; a batch takes its own out of it as it is recorded, before it leaves, so a run another process
// takes over goes on after the last batch and repeats none.

/** Stamps per provider batch: a few megabytes of pictures each, so a run never holds all of it. */
const STAMPS_PER_BATCH = 250;
/** Pictures read side by side while a run is prepared. */
const PHOTO_READS_AT_ONCE = 6;
/** How often, at most, a run writes down how many pictures it has read. */
const PROGRESS_EVERY_MS = 1_000;
/** A run that could not be sent for this long is given up. */
const GIVE_UP_AFTER_MS = 24 * 3600_000;
const POLL_INTERVAL_MS = 5_000;
/** What a run says that stopped every process that took it (`platform/shared-queue.ts`). */
const RUN_STOPPED_THE_APP_TEXT = "Preparing the run stopped the app more than once, so it was given up.";

// ── Candidates ────────────────────────────────────────────────────────────────────────────────────

const CANDIDATE_WHERE = (collectionId: string) => ({
  collectionId,
  photos: { some: {} },
  OR: [{ denomination: null }, { colorId: null }, { name: null }, { inscriptions: null }],
  // A stamp an earlier run already proposed for is the collector's to decide; it is not asked again.
  aiCatalogueProposals: { none: {} },
});

/** How many stamps a run would send now. */
export async function countCatalogueFillCandidates(collectionId: string): Promise<number> {
  const n = await collectionDb(collectionId).stamp.count({ where: CANDIDATE_WHERE(collectionId) });
  return Math.min(n, MAX_CATALOGUE_FILL_STAMPS);
}

// ── Status for the card ───────────────────────────────────────────────────────────────────────────

export interface CatalogueFillStatus {
  candidates: number;
  /** What a run of `candidates` may cost at most, per model, in micro-dollars. */
  estimates: { model: string; label: string; microUsd: number }[];
  preparing: { done: number; total: number } | null;
  /** Why the last run stopped short, or what the one being prepared waits for. */
  problem: string | null;
  open: { id: string; requests: number; createdAt: string; error: string | null }[];
  pending: number;
  last: { collectedAt: string; succeeded: number; errored: number; costMicroUsd: number; status: string } | null;
}

/** A run's batches that are out: with the provider, or on the way there. */
const openBatches = (collectionId: string) => ({
  collectionId,
  purpose: "catalogue",
  status: { in: ["sending", "in_progress"] },
});

export async function getCatalogueFillStatus(ownerId: string, collectionId: string): Promise<CatalogueFillStatus> {
  await assertCollectionOwner(ownerId, collectionId);
  const [candidates, run, open, pending, last] = await Promise.all([
    countCatalogueFillCandidates(collectionId),
    collectionDb(collectionId).aiCatalogueFillRun.findFirst({
      where: { collectionId },
      orderBy: { createdAt: "desc" },
      select: { status: true, done: true, total: true, error: true },
    }),
    collectionDb(collectionId).aiBatch.findMany({
      where: openBatches(collectionId),
      orderBy: { createdAt: "asc" },
      select: { id: true, requestCount: true, createdAt: true, error: true },
    }),
    collectionDb(collectionId).aiCatalogueProposal.count({ where: { collectionId, status: "pending" } }),
    collectionDb(collectionId).aiBatch.findFirst({
      where: { collectionId, purpose: "catalogue", collectedAt: { not: null } },
      orderBy: { collectedAt: "desc" },
      select: { collectedAt: true, succeeded: true, errored: true, costMicroUsd: true, status: true },
    }),
  ]);
  return {
    candidates,
    estimates: AI_MODELS.map((m) => ({ model: m.id, label: m.label, microUsd: catalogueRunEstimateMicroUsd(m.id, candidates) })),
    preparing: run?.status === "preparing" ? { done: run.done, total: run.total } : null,
    problem: run?.error ?? null,
    open: open.map((b) => ({ id: b.id, requests: b.requestCount, createdAt: b.createdAt.toISOString(), error: b.error })),
    pending,
    last: last?.collectedAt
      ? {
          collectedAt: last.collectedAt.toISOString(),
          succeeded: last.succeeded,
          errored: last.errored,
          costMicroUsd: last.costMicroUsd,
          status: last.status,
        }
      : null,
  };
}

// ── Starting a run ────────────────────────────────────────────────────────────────────────────────

export type StartCatalogueFillResult = { ok: true; stamps: number } | { ok: false; message: string };

/** Why `stamps` stamps do not fit in what is left of the month's limit, or null when they do. Asked at
 *  the press, and again before each of a run's batches leaves. */
async function limitRefusal(collectionId: string, limitCents: number, model: string, stamps: number): Promise<string | null> {
  const estimate = catalogueRunEstimateMicroUsd(model, stamps);
  const spent = await monthSpendMicroUsd(collectionId);
  const limit = limitCents * 10_000;
  if (spent + estimate <= limit) return null;
  const left = Math.max(0, limit - spent);
  return `This run may cost up to ${(estimate / 1_000_000).toFixed(2)} USD and ${(left / 1_000_000).toFixed(2)} USD of this month's limit is left. Raise the limit or wait for the 1st.`;
}

const BEING_PREPARED: StartCatalogueFillResult = { ok: false, message: "A run is being prepared already." };

/**
 * Check everything that can stop a run — the switch, the key, the month's limit against the run's
 * most it can cost, a run already going — and, when nothing does, put it in line to be prepared in the
 * background: reading a thousand pictures takes longer than a press should wait. Nothing is sent
 * when this refuses.
 */
export async function startCatalogueFill(
  ownerId: string,
  collectionId: string,
  input: { model?: string } = {}
): Promise<StartCatalogueFillResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const model = currentAiModelId(input.model ?? "") ?? DEFAULT_AI_MODEL;
  const preparing = await collectionDb(collectionId).aiCatalogueFillRun.count({ where: { collectionId, status: "preparing" } });
  if (preparing > 0) return BEING_PREPARED;
  const running = await collectionDb(collectionId).aiBatch.count({ where: openBatches(collectionId) });
  if (running > 0) return { ok: false, message: "The last run is still being read. Start the next one when it is back." };
  const access = await openAiAccess(collectionId, "suggest");
  if (!access.ok) return { ok: false, message: AI_BLOCKED_TEXT[access.reason] };
  const stamps = await collectionDb(collectionId).stamp.findMany({
    where: CANDIDATE_WHERE(collectionId),
    orderBy: { stampNo: "asc" },
    take: MAX_CATALOGUE_FILL_STAMPS,
    select: { id: true },
  });
  if (stamps.length === 0) return { ok: false, message: "No stamp with a photo has an empty field to fill." };
  const refusal = await limitRefusal(collectionId, access.settings.monthlyLimitCents, model, stamps.length);
  if (refusal) return { ok: false, message: refusal };
  try {
    await collectionDb(collectionId).aiCatalogueFillRun.create({
      data: { collectionId, model, total: stamps.length, stampIds: stamps.map((s) => s.id) },
    });
  } catch (err) {
    // Pressed twice at once: the database lets a collection have one run being prepared.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return BEING_PREPARED;
    throw err;
  }
  kickQueue(AI_CATALOGUE_FILL_WORKER);
  return { ok: true, stamps: stamps.length };
}

/** The stamp's facts sent beside its picture. */
interface StampFacts {
  id: string;
  photo: StoredPhotoRef | null;
  fields: CatalogueFillField[];
  catalogNumbers: string[];
  issue: string | null;
  area: string | null;
  year: number | null;
}

async function loadFacts(ownerId: string, collectionId: string, ids: readonly string[]): Promise<StampFacts[]> {
  const [rows, labels, areas] = await Promise.all([
    collectionDb(collectionId).stamp.findMany({
      where: { id: { in: [...ids] }, collectionId },
      select: {
        id: true,
        name: true,
        denomination: true,
        colorId: true,
        inscriptions: true,
        issuedYear: true,
        photos: { select: { role: true, sortOrder: true, storageBackend: true, storageKey: true, mime: true, width: true, height: true } },
        stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
        issueMemberships: {
          select: { issue: { select: { name: true, year: true } } },
          orderBy: { issueId: "asc" },
          take: 1,
        },
      },
    }),
    loadStampLabels({ ownerId, collectionId }, ids),
    collectionDb(collectionId).collectionArea.findMany({ where: { collectionId }, select: { id: true, name: true, parentId: true } }),
  ]);
  const areaById = new Map(areas.map((a) => [a.id, a]));
  const pathOf = (id: string | undefined): string | null => {
    const names: string[] = [];
    for (let at = id ? areaById.get(id) : undefined; at && names.length < 8; at = at.parentId ? areaById.get(at.parentId) : undefined) {
      names.unshift(at.name);
    }
    return names.length > 0 ? names.join(" › ") : null;
  };
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    const main = row.photos.map((p) => ({ ...p, role: normalizeRole(p.role) })).sort(sortPhotos)[0];
    const issue = row.issueMemberships[0]?.issue ?? null;
    const link = row.stampAreaLinks.find((l) => l.isPrimary) ?? row.stampAreaLinks[0];
    return [
      {
        id,
        photo: main ?? null,
        fields: emptyCatalogueFields(row),
        catalogNumbers: labels.get(id)?.catalogNumbers ?? [],
        issue: issue?.name ?? null,
        area: pathOf(link?.collectionAreaId),
        year: row.issuedYear ?? issue?.year ?? null,
      },
    ];
  });
}

async function requestFor(
  facts: StampFacts,
  model: string,
  colors: readonly string[]
): Promise<AiBatchRequest | null> {
  if (!facts.photo || facts.fields.length === 0) return null;
  let picture;
  try {
    picture = await readPhotoForAgent(facts.photo, CATALOGUE_FILL_PHOTO_EDGE);
  } catch {
    return null; // A photo whose bytes are gone is a stamp to skip, not a run to fail.
  }
  return {
    customId: facts.id,
    params: {
      model,
      // The answer is under 150 tokens; the rest is room for the model's thinking, and for output a
      // schema check may drop without returning it (#3439).
      max_tokens: 1_200,
      system: [{ type: "text", text: CATALOGUE_FILL_SYSTEM_PROMPT }],
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: picture.mimeType as Anthropic.Base64ImageSource["media_type"],
                data: picture.bytes.toString("base64"),
              },
            },
            {
              type: "text",
              text: catalogueFillText({
                catalogNumbers: facts.catalogNumbers,
                issue: facts.issue,
                area: facts.area,
                year: facts.year,
                fields: facts.fields,
                colors,
              }),
            },
          ],
        },
      ],
      output_config: { effort: "low", format: { type: "json_schema", schema: CATALOGUE_FILL_SCHEMA as unknown as Record<string, unknown> } },
    },
  };
}

// ── Preparing a run ───────────────────────────────────────────────────────────────────────────────

/** A run this process prepares. While the row says the same `startedAt`, it is still this one's. */
export interface ClaimedCatalogueRun {
  id: string;
  collectionId: string;
  startedAt: Date;
}

const stillOurs = ({ id, startedAt }: ClaimedCatalogueRun) => ({ id, status: "preparing", startedAt });

/** Runs that can go on. One with a batch whose fate is not known yet waits for it: what that batch
 * carried may have to be sent first. */
const waitingToBePrepared = {
  status: "preparing",
  startedAt: null,
  batches: { none: { status: "sending" } },
} satisfies Prisma.AiCatalogueFillRunWhereInput;

/** Take the collection's run that has waited longest. */
async function takeNext(
  tx: DbTransaction,
  collectionId: string,
  { now }: Taking
): Promise<(ClaimedCatalogueRun & Asked) | null> {
  const next = await tx.aiCatalogueFillRun.findFirst({
    where: { ...waitingToBePrepared, collectionId },
    orderBy: { createdAt: "asc" },
    select: { id: true, collectionId: true, createdAt: true },
  });
  if (!next) return null;
  const { count } = await tx.aiCatalogueFillRun.updateMany({
    where: { id: next.id, status: "preparing", startedAt: null },
    data: { startedAt: now },
  });
  return count === 1 ? { id: next.id, collectionId, startedAt: now, queuedAt: next.createdAt } : null;
}

/** End a run while it is still this process's: all sent, or stopped short and saying why. `recorded` is what
 *  the record of jobs says instead, where `error` holds figures of the collection. */
async function endRun(run: ClaimedCatalogueRun, error: string | null, recorded?: string): Promise<JobOutcome> {
  await collectionDb(run.collectionId).aiCatalogueFillRun.updateMany({
    where: stillOurs(run),
    data: { status: error === null ? "sent" : "failed", error, stampIds: [], finishedAt: new Date() },
  });
  if (error !== null) return { failedBy: new LoggableError(recorded ?? error) };
}

/**
 * Read the pictures and send the run, a batch per {@link STAMPS_PER_BATCH} stamps. Stops as soon as the
 * run is no longer this process's: stopped by the collector, or taken over.
 */
export async function prepareCatalogueRun(
  claimed: ClaimedCatalogueRun,
  held: () => boolean,
  /** Fewer in the tests, which have no hundreds of photos. */
  stampsPerBatch = STAMPS_PER_BATCH
): Promise<JobOutcome> {
  const { collectionId } = claimed;
  const progress = latestValueWriter<number>({
    everyMs: PROGRESS_EVERY_MS,
    write: (done) => collectionDb(collectionId).aiCatalogueFillRun.updateMany({ where: stillOurs(claimed), data: { done } }),
    onError: (err) => logError("[ai-catalogue-fill] writing a run's progress failed", err),
  });
  try {
    while (held()) {
      const run = await collectionDb(collectionId).aiCatalogueFillRun.findFirst({
        where: stillOurs(claimed),
        select: { model: true, total: true, stampIds: true, createdAt: true, collection: { select: { ownerId: true } } },
      });
      if (!run) return;
      if (run.stampIds.length === 0) return await endRun(claimed, null);
      if (Date.now() - run.createdAt.getTime() > GIVE_UP_AFTER_MS) {
        return await endRun(claimed, "The run could not be sent for a day. Start it again.");
      }
      const access = await openAiAccess(collectionId, "suggest");
      if (!access.ok) return await endRun(claimed, AI_BLOCKED_TEXT[access.reason]);
      // With what is already out: it is not in the month's spend until it comes back.
      const out = await collectionDb(collectionId).aiBatch.aggregate({ where: openBatches(collectionId), _sum: { requestCount: true } });
      const refusal = await limitRefusal(
        collectionId,
        access.settings.monthlyLimitCents,
        run.model,
        run.stampIds.length + (out._sum.requestCount ?? 0)
      );
      if (refusal) return await endRun(claimed, refusal, "What is left of the month's limit does not cover the run.");

      const chunk = run.stampIds.slice(0, stampsPerBatch);
      const rest = run.stampIds.slice(stampsPerBatch);
      const before = run.total - run.stampIds.length;
      const requests = await requestsFor(run.collection.ownerId, collectionId, run.model, chunk, (read) =>
        progress.put(before + read)
      );
      const left = { stampIds: rest, done: run.total - rest.length, error: null };
      if (requests.length === 0) {
        await collectionDb(collectionId).aiCatalogueFillRun.updateMany({ where: stillOurs(claimed), data: left });
        continue;
      }
      const sent = await submitAiBatch(
        access.client,
        CATALOGUE_BATCH_HANDLER,
        { collectionId, purpose: "catalogue", model: run.model, requests, runId: claimed.id },
        async (tx) => (await tx.aiCatalogueFillRun.updateMany({ where: stillOurs(claimed), data: left })).count === 1
      );
      if (sent.outcome === "taken") return;
      if (sent.outcome === "refused") return await endRun(claimed, sent.failure.message);
      if (sent.outcome === "unclear") {
        // Back in line, where it waits until the batch has been looked for.
        await collectionDb(collectionId).aiCatalogueFillRun.updateMany({ where: stillOurs(claimed), data: { startedAt: null, error: LOOKING_TEXT } });
        return { failedBy: new LoggableError("The answer to sending a batch never came.") };
      }
    }
  } finally {
    await progress.stop();
  }
}

/** The requests of one batch; `onRead` hears how many of its stamps have been gone through. */
async function requestsFor(
  ownerId: string,
  collectionId: string,
  model: string,
  stampIds: readonly string[],
  onRead: (stamps: number) => void
): Promise<AiBatchRequest[]> {
  const colors = (
    await collectionDb(collectionId).stampColor.findMany({ where: { collectionId }, orderBy: { sortOrder: "asc" }, select: { name: true } })
  ).map((c) => c.name);
  const facts = await loadFacts(ownerId, collectionId, stampIds);
  const requests: AiBatchRequest[] = [];
  for (let i = 0; i < facts.length; i += PHOTO_READS_AT_ONCE) {
    const made = await Promise.all(facts.slice(i, i + PHOTO_READS_AT_ONCE).map((f) => requestFor(f, model, colors)));
    for (const r of made) if (r) requests.push(r);
    onRead(Math.min(stampIds.length, i + PHOTO_READS_AT_ONCE));
  }
  return requests;
}

/** The runs, a queue every working process shares (ADR-0018; #3537): one at a time in each, since a run is
 * mostly pictures being read and scaled, and one at a time in a collection. */
export const catalogueFillQueue: SharedQueueSpec<ClaimedCatalogueRun> = {
  id: AI_CATALOGUE_FILL_WORKER,
  tag: "ai-catalogue-fill",
  pollEveryMs: POLL_INTERVAL_MS,
  classes: ["soon"],
  slots: { any: 1 },
  lane: { any: 1 },
  async waiting(only) {
    const rows = await instanceTaskDb("background_work").aiCatalogueFillRun.groupBy({
      by: ["collectionId"],
      where: { ...waitingToBePrepared, ...only },
      _count: { _all: true },
      _min: { createdAt: true },
    });
    return rows.map(({ collectionId, _count, _min }) => ({
      collectionId,
      class: "soon",
      jobs: _count._all,
      since: _min.createdAt!,
    }));
  },
  // On hold while it is not known what became of a batch of it.
  standing: () => Prisma.sql`
    SELECT r."collectionId", r."id", ${PRIORITY_OF.soon}::int AS "priority", 0 AS "behind", r."createdAt" AS "turn",
           r."createdAt" AS "queuedAt", r."createdAt" AS "since", NULL::int AS "attempts",
           EXISTS (SELECT 1 FROM "ai_batch" b WHERE b."runId" = r."id" AND b."status" = 'sending') AS "later",
           NULL::timestamp AS "until"
    FROM "ai_catalogue_fill_run" r WHERE r."status" = 'preparing' AND r."startedAt" IS NULL`,
  take: takeNext,
  idOf: ({ id }) => id,
  goesOn: async (run) => (await collectionDb(run.collectionId).aiCatalogueFillRun.count({ where: stillOurs(run) })) > 0,
  async running(only) {
    const rows = await instanceTaskDb("background_work").aiCatalogueFillRun.findMany({
      where: { status: "preparing", startedAt: { not: null }, ...only },
      select: { id: true, collectionId: true },
    });
    return rows.map(({ id, collectionId }) => ({ job: id, collectionId }));
  },
  async putBack(tx, id) {
    const { count } = await tx.aiCatalogueFillRun.updateMany({
      where: { id, status: "preparing", startedAt: { not: null } },
      data: { startedAt: null },
    });
    return count > 0;
  },
  async giveUp(tx, id) {
    const { count } = await tx.aiCatalogueFillRun.updateMany({
      where: { id, status: "preparing", startedAt: { not: null } },
      data: { status: "failed", error: RUN_STOPPED_THE_APP_TEXT, stampIds: [], finishedAt: new Date() },
    });
    return count > 0;
  },
  async run(claimed, held) {
    try {
      return await prepareCatalogueRun(claimed, held);
    } catch (err) {
      logError(`[ai-catalogue-fill] preparing run ${claimed.id} failed`, err);
      await endRun(claimed, "The run could not be prepared. Start it again.").catch(() => {});
      return { failedBy: err };
    }
  },
  queueDepth: () => instanceTaskDb("background_work").aiCatalogueFillRun.count({ where: { status: "preparing", startedAt: null } }),
};

export const catalogueFillWorker = sharedQueue(catalogueFillQueue);

/** Stop the run: nothing more of it is sent, and what is out is cancelled at the provider. What the
 *  provider already answered still comes back as proposals. */
export async function cancelCatalogueFill(ownerId: string, collectionId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await collectionDb(collectionId).aiCatalogueFillRun.updateMany({
    where: { collectionId, status: "preparing" },
    data: { status: "canceled", error: null, stampIds: [], finishedAt: new Date() },
  });
  const open = await collectionDb(collectionId).aiBatch.findMany({
    where: { collectionId, purpose: "catalogue", status: "in_progress" },
    select: { id: true },
  });
  for (const b of open) await cancelAiBatch(collectionId, b.id);
}

// ── Collecting ────────────────────────────────────────────────────────────────────────────────────

function answerOf(message: Anthropic.Message): unknown {
  // Refused, cut short, or never in the schema's form (`schema_enforcement_failed`, #3439).
  if (message.stop_reason !== "end_turn") return null;
  try {
    return JSON.parse(structuredAnswerText(message));
  } catch {
    return null;
  }
}

/** Each answer becomes a pending proposal — for the fields still empty now, not when it was sent. */
export const CATALOGUE_BATCH_HANDLER: AiBatchHandler = {
  async begin(tx: DbTransaction, batch) {
    const colors = await tx.stampColor.findMany({ where: { collectionId: batch.collectionId }, select: { id: true, name: true } });
    return async (result) => {
      if (!result.ok) return;
      const stamp = await tx.stamp.findFirst({
        where: { id: result.customId, collectionId: batch.collectionId },
        select: { id: true, name: true, denomination: true, colorId: true, inscriptions: true },
      });
      if (!stamp) return;
      const values = readCatalogueAnswer(answerOf(result.message), emptyCatalogueFields(stamp), colors);
      if (!values) return;
      const data = {
        denomination: values.denomination,
        colorId: values.colorId,
        name: values.name,
        inscriptions: values.inscriptions,
        readout: values.readout,
      };
      await tx.aiCatalogueProposal.upsert({
        where: { batchId_stampId: { batchId: batch.id, stampId: stamp.id } },
        create: { collectionId: batch.collectionId, batchId: batch.id, stampId: stamp.id, ...data },
        update: data,
      });
    };
  },
  // Its stamps go back to the head of the run, unless the run was stopped meanwhile: then they are
  // simply stamps with an empty field again.
  async giveBack(tx, batch) {
    if (!batch.runId) return;
    const run = await tx.aiCatalogueFillRun.findFirst({
      where: { id: batch.runId, status: "preparing" },
      select: { id: true, stampIds: true, total: true },
    });
    if (!run) return;
    const stampIds = [...batch.requestIds, ...run.stampIds];
    await tx.aiCatalogueFillRun.updateMany({
      where: { id: run.id, status: "preparing" },
      data: { stampIds, done: run.total - stampIds.length, error: null },
    });
  },
  // Not sent again by the app. The collector is told, and may start a run for these stamps.
  async lose(tx, batch, why) {
    if (!batch.runId) return;
    await tx.aiCatalogueFillRun.updateMany({
      where: { id: batch.runId, status: "preparing" },
      data: { status: "failed", error: why, stampIds: [], finishedAt: new Date() },
    });
  },
};

// ── Reviewing ─────────────────────────────────────────────────────────────────────────────────────

export interface CatalogueProposalRow {
  id: string;
  stampId: string;
  stampNo: number;
  catalogNumbers: string[];
  photoId: string | null;
  readout: string | null;
  /** The stamp's values now, and the proposal's, for the four fields; a colour by its name. */
  current: Record<CatalogueFillField, string | null>;
  proposed: Record<CatalogueFillField, string | null>;
}

export interface CatalogueProposalGroup {
  key: string;
  /** The issue's title and year, or "No issue". */
  title: string;
  rows: CatalogueProposalRow[];
}

/** The pending proposals, grouped by issue in the catalogue's order. */
export async function listCatalogueProposals(ownerId: string, collectionId: string): Promise<CatalogueProposalGroup[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).aiCatalogueProposal.findMany({
    where: { collectionId, status: "pending" },
    take: MAX_CATALOGUE_FILL_STAMPS,
    orderBy: { stamp: { stampNo: "asc" } },
    select: {
      id: true,
      denomination: true,
      name: true,
      inscriptions: true,
      readout: true,
      color: { select: { name: true } },
      stamp: {
        select: {
          id: true,
          stampNo: true,
          name: true,
          denomination: true,
          inscriptions: true,
          primaryCatalogSortKey: true,
          color: { select: { name: true } },
          photos: { select: { id: true, role: true, sortOrder: true } },
          issueMemberships: {
            select: { issue: { select: { id: true, name: true, year: true } } },
            orderBy: { issueId: "asc" },
            take: 1,
          },
        },
      },
    },
  });
  const labels = await loadStampLabels({ ownerId, collectionId }, rows.map((r) => r.stamp.id));
  const groups = new Map<string, CatalogueProposalGroup & { sort: string }>();
  for (const r of rows) {
    const issue = r.stamp.issueMemberships[0]?.issue ?? null;
    const key = issue?.id ?? "none";
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        title: issue ? [issue.name ?? "Untitled issue", issue.year].filter(Boolean).join(" · ") : "No issue",
        rows: [],
        sort: r.stamp.primaryCatalogSortKey ?? "~",
      });
    }
    const main = r.stamp.photos.map((p) => ({ ...p, role: normalizeRole(p.role) })).sort(sortPhotos)[0];
    groups.get(key)!.rows.push({
      id: r.id,
      stampId: r.stamp.id,
      stampNo: r.stamp.stampNo,
      catalogNumbers: labels.get(r.stamp.id)?.catalogNumbers ?? [],
      photoId: main?.id ?? null,
      readout: r.readout,
      current: {
        denomination: r.stamp.denomination,
        color: r.stamp.color?.name ?? null,
        name: r.stamp.name,
        inscriptions: r.stamp.inscriptions,
      },
      proposed: { denomination: r.denomination, color: r.color?.name ?? null, name: r.name, inscriptions: r.inscriptions },
    });
  }
  return [...groups.values()]
    .sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0))
    .map((g) => ({ key: g.key, title: g.title, rows: g.rows }));
}

function isField(value: unknown): value is CatalogueFillField {
  return typeof value === "string" && (CATALOGUE_FILL_FIELDS as readonly string[]).includes(value);
}

/**
 * Accept proposals: write each one's ticked fields that the stamp still has empty, mark them as the
 * AI's, and close the proposal. A field filled by hand since the run is left as it is. Returns how
 * many fields were written.
 */
export async function acceptCatalogueProposals(
  ownerId: string,
  collectionId: string,
  picks: readonly { proposalId: string; fields: readonly string[] }[],
  now = new Date()
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  let written = 0;
  for (const pick of picks) {
    const ticked = pick.fields.filter(isField);
    written += await collectionDb(collectionId).$transaction(async (tx) => {
      const p = await tx.aiCatalogueProposal.findFirst({
        where: { id: pick.proposalId, collectionId, status: "pending" },
        select: {
          id: true,
          denomination: true,
          colorId: true,
          name: true,
          inscriptions: true,
          readout: true,
          stamp: {
            select: { id: true, name: true, denomination: true, colorId: true, inscriptions: true, aiFilledFields: true },
          },
        },
      });
      if (!p) return 0;
      const values: CatalogueProposalValues = {
        denomination: p.denomination,
        colorId: p.colorId,
        name: p.name,
        inscriptions: p.inscriptions,
        readout: p.readout,
      };
      const fields = writableFields(ticked, values, p.stamp);
      if (fields.length > 0) {
        await tx.stamp.update({
          where: { id: p.stamp.id },
          data: {
            ...(fields.includes("denomination") ? { denomination: values.denomination } : {}),
            ...(fields.includes("color") ? { colorId: values.colorId } : {}),
            ...(fields.includes("name") ? { name: values.name } : {}),
            ...(fields.includes("inscriptions") ? { inscriptions: values.inscriptions } : {}),
            aiFilledFields: [...new Set([...p.stamp.aiFilledFields, ...fields])],
          },
        });
      }
      await tx.aiCatalogueProposal.update({ where: { id: p.id }, data: { status: "accepted", decidedAt: now } });
      return fields.length;
    });
  }
  return written;
}

/** Reject proposals: nothing is written to the stamps. */
export async function rejectCatalogueProposals(
  ownerId: string,
  collectionId: string,
  proposalIds: readonly string[],
  now = new Date()
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  const { count } = await collectionDb(collectionId).aiCatalogueProposal.updateMany({
    where: { id: { in: [...proposalIds] }, collectionId, status: "pending" },
    data: { status: "rejected", decidedAt: now },
  });
  return count;
}
