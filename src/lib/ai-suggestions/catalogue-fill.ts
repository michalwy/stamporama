import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { prisma, type DbTransaction } from "../db";
import { readPhotoForAgent, type StoredPhotoRef } from "../agent-pictures";
import { normalizeRole, sortPhotos } from "../photo-order";
import { loadStampLabels } from "../agent-api/operations/stamp-refs";
import { monthSpendMicroUsd, noteAiFailure, openAiAccess } from "./access";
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

// Filling the catalogue's empty fields from each stamp's own catalogue photo, through the Batch API
// (#3265; ADR-0089 §12). The collector presses *Fill empty fields from photos* in Settings → AI
// suggestions; the run sends, for each stamp with a photo and an empty field, the photo, its
// catalogue numbers, issue, area and year — and nothing else. Answers come back within a day as
// **proposals**; nothing is written to a stamp until the collector accepts it on the review screen,
// and what is accepted is marked as the AI's (`Stamp.aiFilledFields`).

/** Stamps per provider batch: a few megabytes of pictures each, so a run never holds all of it. */
const STAMPS_PER_BATCH = 250;
/** Pictures read side by side while a run is prepared. */
const PHOTO_READS_AT_ONCE = 6;

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const owned = await prisma.collection.findFirst({ where: { id: collectionId, ownerId }, select: { id: true } });
  if (!owned) throw new Error("Collection not found.");
}

// ── The run being prepared ─────────────────────────────────────────────────────────────────────────

interface Preparing {
  done: number;
  total: number;
}

const globalForRuns = globalThis as unknown as { catalogueFillRuns?: Map<string, Preparing> };

function preparing(): Map<string, Preparing> {
  if (!globalForRuns.catalogueFillRuns) globalForRuns.catalogueFillRuns = new Map();
  return globalForRuns.catalogueFillRuns;
}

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
  const n = await prisma.stamp.count({ where: CANDIDATE_WHERE(collectionId) });
  return Math.min(n, MAX_CATALOGUE_FILL_STAMPS);
}

// ── Status for the card ───────────────────────────────────────────────────────────────────────────

export interface CatalogueFillStatus {
  candidates: number;
  /** What a run of `candidates` may cost at most, per model, in micro-dollars. */
  estimates: { model: string; label: string; microUsd: number }[];
  preparing: { done: number; total: number } | null;
  open: { id: string; requests: number; createdAt: string; error: string | null }[];
  pending: number;
  last: { collectedAt: string; succeeded: number; errored: number; costMicroUsd: number; status: string } | null;
}

export async function getCatalogueFillStatus(ownerId: string, collectionId: string): Promise<CatalogueFillStatus> {
  await assertCollectionOwner(ownerId, collectionId);
  const [candidates, open, pending, last] = await Promise.all([
    countCatalogueFillCandidates(collectionId),
    prisma.aiBatch.findMany({
      where: { collectionId, purpose: "catalogue", status: "in_progress" },
      orderBy: { createdAt: "asc" },
      select: { id: true, requestCount: true, createdAt: true, error: true },
    }),
    prisma.aiCatalogueProposal.count({ where: { collectionId, status: "pending" } }),
    prisma.aiBatch.findFirst({
      where: { collectionId, purpose: "catalogue", collectedAt: { not: null } },
      orderBy: { collectedAt: "desc" },
      select: { collectedAt: true, succeeded: true, errored: true, costMicroUsd: true, status: true },
    }),
  ]);
  const run = preparing().get(collectionId) ?? null;
  return {
    candidates,
    estimates: AI_MODELS.map((m) => ({ model: m.id, label: m.label, microUsd: catalogueRunEstimateMicroUsd(m.id, candidates) })),
    preparing: run ? { ...run } : null,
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

/**
 * Check everything that can stop a run — the switch, the key, the month's limit against the run's
 * most it can cost, a run already going — and, when nothing does, start preparing it in the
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
  if (preparing().has(collectionId)) return { ok: false, message: "A run is being prepared already." };
  const running = await prisma.aiBatch.count({ where: { collectionId, purpose: "catalogue", status: "in_progress" } });
  if (running > 0) return { ok: false, message: "The last run is still being read. Start the next one when it is back." };
  const access = await openAiAccess(collectionId, "suggest");
  if (!access.ok) return { ok: false, message: AI_BLOCKED_TEXT[access.reason] };
  const stamps = await prisma.stamp.findMany({
    where: CANDIDATE_WHERE(collectionId),
    orderBy: { stampNo: "asc" },
    take: MAX_CATALOGUE_FILL_STAMPS,
    select: { id: true },
  });
  if (stamps.length === 0) return { ok: false, message: "No stamp with a photo has an empty field to fill." };
  const estimate = catalogueRunEstimateMicroUsd(model, stamps.length);
  const spent = await monthSpendMicroUsd(collectionId);
  const limit = access.settings.monthlyLimitCents * 10_000;
  if (spent + estimate > limit) {
    const left = Math.max(0, limit - spent);
    return {
      ok: false,
      message: `This run may cost up to ${(estimate / 1_000_000).toFixed(2)} USD and ${(left / 1_000_000).toFixed(2)} USD of this month's limit is left. Raise the limit or wait for the 1st.`,
    };
  }
  const run: Preparing = { done: 0, total: stamps.length };
  preparing().set(collectionId, run);
  void prepareAndSubmit(ownerId, collectionId, model, access.client, stamps.map((s) => s.id), run)
    .catch((err) => console.error("[ai-catalogue-fill] preparing a run failed", err))
    .finally(() => preparing().delete(collectionId));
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
    prisma.stamp.findMany({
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
    prisma.collectionArea.findMany({ where: { collectionId }, select: { id: true, name: true, parentId: true } }),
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

/** Read the pictures and send the run, a batch per {@link STAMPS_PER_BATCH} stamps. */
export async function prepareAndSubmit(
  ownerId: string,
  collectionId: string,
  model: string,
  client: Anthropic,
  stampIds: readonly string[],
  run: Preparing = { done: 0, total: stampIds.length }
): Promise<number> {
  const colors = (
    await prisma.stampColor.findMany({ where: { collectionId }, orderBy: { sortOrder: "asc" }, select: { name: true } })
  ).map((c) => c.name);
  let batches = 0;
  for (let start = 0; start < stampIds.length; start += STAMPS_PER_BATCH) {
    const facts = await loadFacts(ownerId, collectionId, stampIds.slice(start, start + STAMPS_PER_BATCH));
    const requests: AiBatchRequest[] = [];
    for (let i = 0; i < facts.length; i += PHOTO_READS_AT_ONCE) {
      const made = await Promise.all(facts.slice(i, i + PHOTO_READS_AT_ONCE).map((f) => requestFor(f, model, colors)));
      for (const r of made) if (r) requests.push(r);
      run.done = Math.min(run.total, start + i + PHOTO_READS_AT_ONCE);
    }
    if (requests.length === 0) continue;
    try {
      await submitAiBatch(client, { collectionId, purpose: "catalogue", model, requests });
      batches += 1;
    } catch (err) {
      await noteAiFailure(collectionId, err);
      throw err;
    }
  }
  return batches;
}

/** Stop the run being read. What the provider already answered still comes back as proposals. */
export async function cancelCatalogueFill(ownerId: string, collectionId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const open = await prisma.aiBatch.findMany({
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
  const rows = await prisma.aiCatalogueProposal.findMany({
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
    written += await prisma.$transaction(async (tx) => {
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
  const { count } = await prisma.aiCatalogueProposal.updateMany({
    where: { id: { in: [...proposalIds] }, collectionId, status: "pending" },
    data: { status: "rejected", decidedAt: now },
  });
  return count;
}
