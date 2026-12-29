import "server-only";
import { assertCollectionOwner } from "./collection-owner";
import { isCountryCode } from "./countries";
import { collectionDb } from "./db-handles";
import {
  ENVELOPE_PLACES,
  envelopeTextSize,
  ENVELOPE_TEXT_SIZES,
  labelCount,
  labelSheet,
  LABEL_SHEETS,
  type EnvelopePlaces,
  type EnvelopeTextSizes,
  type LabelSheetKey,
  type PrinterCorrection,
} from "./envelope-layout";
import { NotFoundError } from "./platform/not-found";

// How a collection's envelopes are printed (#3722): the collector's own address, and what fits the print
// to their printer and their sheets of labels. A collection without a row reads the defaults.
//
// **No buyer's address passes through here**, nor through any other module on the server (the owner,
// 2026-12-28): it is pasted for one print, and the browser lays it out and prints it.

export interface EnvelopeSettingsData extends EnvelopePlaces, EnvelopeTextSizes, PrinterCorrection {
  /** The sender's lines without the country; null where none was typed. */
  senderAddress: string | null;
  /** The country chosen, or the collection's home market. */
  senderCountry: string;
  /** Whether the sender is printed, where there is one. */
  printSender: boolean;
  labelSheet: LabelSheetKey;
  /** The places labels were already printed on, on the sheet in use, counted from 1. */
  usedLabels: number[];
}

export const SENDER_ADDRESS_MAX = 500;
/** More than this is no correction: the paper is in the tray the wrong way. */
export const ENVELOPE_OFFSET_MAX_MM = 50;
/** Further than this from its corner no address is on an envelope a printer takes. */
export const ENVELOPE_PLACE_MAX_MM = 300;

export async function readEnvelopeSettings(ownerId: string, collectionId: string): Promise<EnvelopeSettingsData> {
  const collection = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId, ownerId },
    select: { homeMarket: true, envelopeSettings: true },
  });
  if (!collection) throw new NotFoundError("Collection not found or access denied.");
  const row = collection.envelopeSettings;
  const sheet = labelSheet(row?.labelSheet ?? "");
  return {
    senderAddress: row?.senderAddress ?? null,
    senderCountry: row?.senderCountry ?? collection.homeMarket,
    printSender: row?.printSender ?? true,
    textSize: envelopeTextSize(row?.textSize ?? ""),
    senderTextSize: envelopeTextSize(row?.senderTextSize ?? ""),
    recipientRightMm: Number(row?.recipientRightMm ?? ENVELOPE_PLACES.recipientRightMm),
    recipientBottomMm: Number(row?.recipientBottomMm ?? ENVELOPE_PLACES.recipientBottomMm),
    senderLeftMm: Number(row?.senderLeftMm ?? ENVELOPE_PLACES.senderLeftMm),
    senderTopMm: Number(row?.senderTopMm ?? ENVELOPE_PLACES.senderTopMm),
    offsetXMm: Number(row?.offsetXMm ?? 0),
    offsetYMm: Number(row?.offsetYMm ?? 0),
    labelSheet: sheet.key,
    usedLabels: (row?.usedLabels ?? []).filter((place) => place <= labelCount(sheet)),
  };
}

/** What a page changes: only what it names. */
export type EnvelopeSettingsChange = Partial<EnvelopeSettingsData>;

function offset(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) > ENVELOPE_OFFSET_MAX_MM) {
    throw new Error(`The print can be moved by at most ${ENVELOPE_OFFSET_MAX_MM} mm.`);
  }
  return Math.round(value * 10) / 10;
}

function distance(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > ENVELOPE_PLACE_MAX_MM) {
    throw new Error(`An address is between 0 and ${ENVELOPE_PLACE_MAX_MM} mm from the edge.`);
  }
  return Math.round(value * 10) / 10;
}

/** Save what `change` names. Another sheet of labels is a fresh one, so its used places start empty. */
export async function saveEnvelopeSettings(
  ownerId: string,
  collectionId: string,
  change: EnvelopeSettingsChange
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  if (change.senderAddress && change.senderAddress.length > SENDER_ADDRESS_MAX) {
    throw new Error(`The address is too long: at most ${SENDER_ADDRESS_MAX} characters.`);
  }
  if (change.senderCountry !== undefined && !isCountryCode(change.senderCountry)) {
    throw new Error("Choose a country from the list.");
  }
  for (const size of [change.textSize, change.senderTextSize]) {
    if (size !== undefined && !ENVELOPE_TEXT_SIZES.some((s) => s.key === size)) {
      throw new Error("Choose a text size from the list.");
    }
  }
  if (change.labelSheet !== undefined && !LABEL_SHEETS.some((s) => s.key === change.labelSheet)) {
    throw new Error("Choose a sheet of labels from the list.");
  }
  const data = {
    ...(change.senderAddress !== undefined ? { senderAddress: change.senderAddress?.trim() || null } : {}),
    ...(change.senderCountry !== undefined ? { senderCountry: change.senderCountry } : {}),
    ...(change.printSender !== undefined ? { printSender: change.printSender } : {}),
    ...(change.textSize !== undefined ? { textSize: change.textSize } : {}),
    ...(change.senderTextSize !== undefined ? { senderTextSize: change.senderTextSize } : {}),
    ...(change.recipientRightMm !== undefined ? { recipientRightMm: distance(change.recipientRightMm) } : {}),
    ...(change.recipientBottomMm !== undefined ? { recipientBottomMm: distance(change.recipientBottomMm) } : {}),
    ...(change.senderLeftMm !== undefined ? { senderLeftMm: distance(change.senderLeftMm) } : {}),
    ...(change.senderTopMm !== undefined ? { senderTopMm: distance(change.senderTopMm) } : {}),
    ...(change.offsetXMm !== undefined ? { offsetXMm: offset(change.offsetXMm) } : {}),
    ...(change.offsetYMm !== undefined ? { offsetYMm: offset(change.offsetYMm) } : {}),
    ...(change.labelSheet !== undefined ? { labelSheet: change.labelSheet, usedLabels: [] } : {}),
    ...(change.usedLabels !== undefined ? { usedLabels: usedPlaces(change.usedLabels) } : {}),
  };
  await collectionDb(collectionId).envelopeSettings.upsert({
    where: { collectionId },
    create: { collectionId, ...data },
    update: data,
  });
}

const MOST_LABELS = Math.max(...LABEL_SHEETS.map(labelCount));

function usedPlaces(places: readonly number[]): number[] {
  return [...new Set(places)]
    .filter((place) => Number.isInteger(place) && place >= 1 && place <= MOST_LABELS)
    .sort((a, b) => a - b);
}
