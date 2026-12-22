import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { askForPictureJob, type PictureJobAnswer } from "./picture-jobs";
import {
  cardToTurnOver,
  sheetToCut,
  sheetToRead,
  tileToTurn,
  type BackTurnoverReport,
  type CutBox,
  type CutReport,
  type ScanOwner,
  type SheetSide,
} from "./scan-sheets";
import type { Box } from "./scan-boxes";

// Asking for what is done with a stored card scan (#3577; ADR-0099). Each of these decodes the whole scan,
// so the request only checks what is asked and writes it down; `picture-job-worker.ts` does it.
//
// **What can be refused is refused here**, before anything is queued: at once, in the words the work itself
// would use, and without a job that names something of another collection. The work checks again, because
// the card may have changed by the time its turn comes.

/** What each kind of job is given. */
export interface ScanJobInputs {
  "propose-cut": { sheetId: string };
  "pick-piece": { sheetId: string; x: number; y: number };
  cut: { sheetId: string; boxes: readonly CutBox[] };
  "turn-backs": { owner: ScanOwner; batchNo: number; turnover: string };
  "turn-tile": { tileId: string; side: SheetSide; turn: number };
}

function ask<T, Kind extends keyof ScanJobInputs = keyof ScanJobInputs>(
  collectionId: string,
  kind: Kind,
  input: ScanJobInputs[Kind]
): Promise<PictureJobAnswer<T>> {
  return askForPictureJob<T>(collectionId, { kind, input: input as unknown as Prisma.InputJsonValue });
}

/** Propose the cut of a scan (`proposeCut`). */
export async function askForProposedCut(ownerId: string, collectionId: string, sheetId: string) {
  await sheetToRead(ownerId, collectionId, sheetId);
  return ask<Box[]>(collectionId, "propose-cut", { sheetId });
}

/** Find the piece under a point (`pickBox`); null when its edges cannot be made out. */
export async function askForPieceAt(
  ownerId: string,
  collectionId: string,
  sheetId: string,
  { x, y }: { x: number; y: number }
) {
  await sheetToRead(ownerId, collectionId, sheetId);
  return ask<Box | null>(collectionId, "pick-piece", { sheetId, x, y });
}

/** Cut a scan into its tiles (`commitCut`). */
export async function askForCut(
  ownerId: string,
  collectionId: string,
  sheetId: string,
  boxes: readonly CutBox[]
) {
  await sheetToCut(ownerId, collectionId, sheetId, boxes);
  return ask<CutReport>(collectionId, "cut", { sheetId, boxes });
}

/** Say how a card's backs were made, and pair them again (`setBackTurnover`). */
export async function askForBackTurnover(ownerId: string, owner: ScanOwner, batchNo: number, turnover: string) {
  await cardToTurnOver(ownerId, owner, batchNo, turnover);
  const { collectionId, purchaseId } = owner;
  return ask<BackTurnoverReport>(collectionId, "turn-backs", {
    owner: { collectionId, purchaseId },
    batchNo,
    turnover,
  });
}

/** Stand one side of a tile the right way up (`turnTileSide`). */
export async function askForTileTurn(
  ownerId: string,
  collectionId: string,
  tileId: string,
  side: SheetSide,
  turn: number
) {
  await tileToTurn(ownerId, collectionId, tileId, side, turn);
  return ask<null>(collectionId, "turn-tile", { tileId, side, turn });
}
