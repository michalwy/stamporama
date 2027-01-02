import "server-only";
import { collectionDb } from "../db-handles";
import { replaceAuctionLotLines } from "../auctions";
import type { AuctionLotLineInput } from "../auction-lines";
import { recommendBidForLines } from "../bid-recommendations";
import { loadSearchStampGoals } from "../collection-search-goals";
import { noteAiFailure, noteAiKeyWorked, openAiAccess, recordAiUsage } from "./access";
import { MAX_LOT_CHECK_PHOTOS, MAX_STAMPS_PER_PHOTO } from "./lot-check-rules";
import { readLot } from "./read-lot";
import { AI_BLOCKED_TEXT } from "./structured-call";
import {
  LOT_NO_ANSWER_TEXT,
  lotIntroText,
  type LotGrade,
  type LotPhoto,
  type ProposedLotLine,
} from "./lot-read-rules";

// **Read lot** (#3266; ADR-0089 §11): what the capture window and the lot's contents dialog call.
// The read proposes; nothing is written until the collector presses Save lines, and then it is the
// ordinary write of a lot's lines. The photos and the description are used for the request and kept
// nowhere — only the ledger row (tokens and cost) and, once accepted, the lines remain.

/** The goal statuses a proposal mentions: the ones that say a goal still wants the stamp. */
const WANTED_STATUSES = new Set(["missing", "without_certificate", "below_line"]);

/** One proposed line as the collector sees it before saving. */
export interface LotReadLineView extends ProposedLotLine {
  /** Catalogue numbers as the catalogue prints them, `Fi 348`. */
  catalogNumbers: string[];
  stampName: string | null;
  issue: string | null;
  year: number | null;
  /** The grades in the collection's words — one, several (`MNH | MH`), or `unknown`. */
  conditionLabel: string;
  /** What the collector's goals say of the stamp, where a goal still wants it. */
  goals: { goalName: string; headline: string }[];
}

/** A bid figure pair as the proposal shows it: the all-in figure and the hammer price within it. */
export interface LotReadFigure {
  allIn: string;
  bid: string | null;
}

export interface LotReadProposal {
  readout: string;
  lines: LotReadLineView[];
  /** Lines the model named that could not be checked — dropped, and said. */
  dropped: number;
  /** True when the page's photos could not be fetched and the read went by the description. */
  photosDropped: boolean;
  /** The three-figure recommendation for the proposed lines, in the sale's currency; null when no
   *  line is priced. The lot screen's own computation (`recommendBidForLines`). */
  recommendation: { currency: string; floor: LotReadFigure; fair: LotReadFigure; walkAway: LotReadFigure } | null;
  /** How many lines the lot has now — Save lines replaces them. */
  existingLines: number;
  costMicroUsd: number;
}

export type LotReadAnswer = { ok: true; proposal: LotReadProposal } | { ok: false; message: string };

async function findLot(ownerId: string, collectionId: string, lotId: string) {
  return collectionDb(collectionId).auctionLot.findFirst({
    where: { id: lotId, auctionSale: { collectionId, collection: { ownerId } } },
    select: {
      id: true,
      title: true,
      lotNo: true,
      notStamps: true,
      purchaseLotId: true,
      purchaseExpenseId: true,
      _count: { select: { lines: true } },
      auctionSale: {
        select: {
          currency: true,
          premiumPercent: true,
          premiumFixed: true,
          platform: { select: { name: true } },
        },
      },
    },
  });
}

async function gradesOf(collectionId: string): Promise<LotGrade[]> {
  const rows = await collectionDb(collectionId).stampCondition.findMany({
    where: { collectionId },
    select: { id: true, name: true, abbreviation: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, name: r.name, abbreviation: r.abbreviation || null }));
}

/** What the collector reads about each proposed stamp: its numbers, name and issue. */
async function describeStamps(collectionId: string, stampIds: readonly string[]) {
  const rows = await collectionDb(collectionId).stamp.findMany({
    where: { id: { in: [...stampIds] }, collectionId },
    select: {
      id: true,
      name: true,
      issuedYear: true,
      catalogNumbers: { select: { number: true, catalogVendor: { select: { abbreviation: true } } } },
      issueMemberships: { select: { issue: { select: { name: true, year: true } } }, take: 1 },
    },
  });
  return new Map(
    rows.map((r) => {
      const issue = r.issueMemberships[0]?.issue ?? null;
      return [
        r.id,
        {
          catalogNumbers: r.catalogNumbers
            .map((c) => `${c.catalogVendor.abbreviation} ${c.number}`.trim())
            .sort((a, b) => a.localeCompare(b)),
          stampName: r.name,
          issue: issue?.name ?? null,
          year: r.issuedYear ?? issue?.year ?? null,
        },
      ];
    })
  );
}

function conditionLabel(ids: readonly string[], grades: readonly LotGrade[]): string {
  if (ids.length === 0) return "unknown";
  const byId = new Map(grades.map((g) => [g.id, g.abbreviation || g.name]));
  return ids.map((id) => byId.get(id) ?? "?").join(" | ");
}

/** A proposed line as the lot's lines are written: one grade settled, several open, or unknown;
 *  no certificate and the single, which is what a read of a listing can say. */
export function proposedLineInput(line: { stampId: string; conditionIds: readonly string[]; quantity: number }): AuctionLotLineInput {
  return {
    stampId: line.stampId,
    conditionId: line.conditionIds.length === 1 ? line.conditionIds[0] : null,
    possibleConditionIds: line.conditionIds.length > 1 ? [...line.conditionIds] : [],
    certificateStatusId: null,
    formatId: null,
    quantity: line.quantity,
  };
}

/**
 * Read a lot with the AI and return the proposal. `description` and `photos` are what the page
 * showed (the capture window) or what the collector gave (the contents dialog); at least one.
 */
export async function readAuctionLotWithAi(
  ownerId: string,
  collectionId: string,
  lotId: string,
  input: { description: string; photos: readonly LotPhoto[] }
): Promise<LotReadAnswer> {
  const lot = await findLot(ownerId, collectionId, lotId);
  if (!lot) return { ok: false, message: "This lot no longer exists." };
  if (lot.purchaseLotId || lot.purchaseExpenseId) {
    return { ok: false, message: "This lot has been settled into a purchase; its lines are history." };
  }
  if (lot.notStamps) return { ok: false, message: "This lot is marked as not stamps." };
  if (input.description === "" && input.photos.length === 0) {
    return { ok: false, message: "Give the lot's description or at least one photo to read." };
  }

  const access = await openAiAccess(collectionId, "suggest");
  if (!access.ok) return { ok: false, message: AI_BLOCKED_TEXT[access.reason] };

  const grades = await gradesOf(collectionId);
  const intro = lotIntroText({
    platform: lot.auctionSale.platform?.name ?? null,
    title: lot.title,
    lotNo: lot.lotNo,
    description: input.description,
    photos: input.photos.length,
    grades,
  });
  const started = Date.now();
  const read = await readLot({
    client: access.client,
    model: access.model,
    context: { ownerId, collectionId },
    intro,
    photos: input.photos,
    grades,
  });
  if (read.turns > 0) {
    await recordAiUsage(collectionId, {
      purpose: "lot",
      model: access.model,
      usage: read.usage,
      costMicroUsd: read.costMicroUsd,
      turns: read.turns,
      durationMs: Date.now() - started,
    });
  }
  if (read.result.kind === "error") {
    const failure = await noteAiFailure(collectionId, read.result.error);
    return { ok: false, message: failure.message };
  }
  await noteAiKeyWorked(collectionId);
  if (read.result.kind === "no_answer") return { ok: false, message: LOT_NO_ANSWER_TEXT[read.result.why] };

  const { lines, readout, dropped, photosDropped } = read.result;
  const stampIds = [...new Set(lines.map((l) => l.stampId))];
  const currency = lot.auctionSale.currency;
  const [described, goals, bid] = await Promise.all([
    describeStamps(collectionId, stampIds),
    loadSearchStampGoals(ownerId, collectionId, stampIds),
    lines.length > 0
      ? recommendBidForLines(collectionId, currency, lines.map(proposedLineInput), {
          premiumPercent: lot.auctionSale.premiumPercent?.toFixed(2) ?? null,
          premiumFixed: lot.auctionSale.premiumFixed?.toFixed(2) ?? null,
        })
      : Promise.resolve(null),
  ]);
  const rec = bid?.recommendation ?? null;
  return {
    ok: true,
    proposal: {
      readout,
      dropped,
      photosDropped,
      existingLines: lot._count.lines,
      costMicroUsd: read.costMicroUsd,
      recommendation:
        rec && rec.fair && rec.floor && rec.walkAway
          ? { currency, floor: rec.floor, fair: rec.fair, walkAway: rec.walkAway }
          : null,
      lines: lines.map((line) => {
        const about = described.get(line.stampId);
        return {
          ...line,
          catalogNumbers: about?.catalogNumbers ?? [],
          stampName: about?.stampName ?? null,
          issue: about?.issue ?? null,
          year: about?.year ?? null,
          conditionLabel: conditionLabel(line.conditionIds, grades),
          goals: (goals.get(line.stampId) ?? [])
            .filter((g) => WANTED_STATUSES.has(g.status))
            .map((g) => ({ goalName: g.goalName, headline: g.headline })),
        };
      }),
    },
  };
}

/** The most lines one save takes: every stamp of a lot checked from as many full photos as it may have (#3817). */
export const MAX_SAVED_LOT_LINES = MAX_LOT_CHECK_PHOTOS * MAX_STAMPS_PER_PHOTO;

/**
 * Save the lines the collector accepted, replacing the lot's lines. Each line is checked again
 * (the stamp and the grades must be the collection's) by the write itself.
 */
export async function saveAuctionLotReadLines(
  ownerId: string,
  collectionId: string,
  lotId: string,
  lines: readonly { stampId: string; conditionIds: readonly string[]; quantity: number }[]
): Promise<void> {
  await replaceAuctionLotLines(ownerId, collectionId, lotId, lines.map(proposedLineInput));
}

/** A request body's lines, shaped — or null when one is not a line. */
export function parseSavedLotLines(value: unknown): { stampId: string; conditionIds: string[]; quantity: number }[] | null {
  if (!Array.isArray(value) || value.length > MAX_SAVED_LOT_LINES) return null;
  const out: { stampId: string; conditionIds: string[]; quantity: number }[] = [];
  for (const entry of value) {
    const row = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const stampId = typeof row.stampId === "string" ? row.stampId.trim() : "";
    const quantity = row.quantity;
    const conditionIds = Array.isArray(row.conditionIds) ? row.conditionIds : [];
    if (!stampId || typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) return null;
    if (!conditionIds.every((id): id is string => typeof id === "string" && id.trim() !== "")) return null;
    out.push({ stampId, quantity, conditionIds: [...new Set(conditionIds.map((id) => id.trim()))] });
  }
  return out;
}
