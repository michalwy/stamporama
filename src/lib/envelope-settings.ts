import "server-only";
import { assertCollectionOwner } from "./collection-owner";
import { isCountryCode } from "./countries";
import { collectionDb } from "./db-handles";
import {
  ENVELOPE_PLACE_MAX_MM,
  ENVELOPE_PLACES,
  ENVELOPE_SIZE_MESSAGE,
  ENVELOPE_TEXT_SIZES,
  envelopeSize,
  envelopeTextSize,
  labelCount,
  labelSheet,
  LABEL_SHEETS,
  PRIORITY_MARKS,
  priorityMark,
  type EnvelopePlaces,
  type EnvelopeSize,
  type EnvelopeStyle,
  type EnvelopeTypeStyle,
  type LabelSheetKey,
} from "./envelope-layout";
import type { EnvelopeTypeSettings } from "@/generated/prisma/client";
import { NotFoundError } from "./platform/not-found";

// How a collection's envelopes are printed (#3722): the collector's own address, and what fits the print
// to their printer and their sheets of labels. A collection without a row reads the defaults.
//
// **No buyer's address passes through here**, nor through any other module on the server (the owner,
// 2026-12-28): it is pasted for one print, and the browser lays it out and prints it.

export interface EnvelopeSettingsData extends EnvelopeStyle {
  /** The sender's lines without the country; null where none was typed. */
  senderAddress: string | null;
  /** The country chosen, or the collection's home market. */
  senderCountry: string;
  labelSheet: LabelSheetKey;
  /** The places labels were already printed on, on the sheet in use, counted from 1. */
  usedLabels: number[];
  /** The sizes of envelope with settings of their own, each with only those (#3744). */
  types: EnvelopeTypeStyle[];
}

export const SENDER_ADDRESS_MAX = 500;
/** More than this is no correction: the paper is in the tray the wrong way. */
export const ENVELOPE_OFFSET_MAX_MM = 50;

export async function readEnvelopeSettings(ownerId: string, collectionId: string): Promise<EnvelopeSettingsData> {
  const collection = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId, ownerId },
    select: { homeMarket: true, envelopeSettings: true, envelopeTypeSettings: true },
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
    countryInTwoLanguages: row?.countryInTwoLanguages ?? true,
    priorityMark: priorityMark(row?.priorityMark ?? ""),
    recipientRightMm: Number(row?.recipientRightMm ?? ENVELOPE_PLACES.recipientRightMm),
    recipientBottomMm: Number(row?.recipientBottomMm ?? ENVELOPE_PLACES.recipientBottomMm),
    senderLeftMm: Number(row?.senderLeftMm ?? ENVELOPE_PLACES.senderLeftMm),
    senderTopMm: Number(row?.senderTopMm ?? ENVELOPE_PLACES.senderTopMm),
    priorityLeftMm: Number(row?.priorityLeftMm ?? ENVELOPE_PLACES.priorityLeftMm),
    priorityTopMm: Number(row?.priorityTopMm ?? ENVELOPE_PLACES.priorityTopMm),
    offsetXMm: Number(row?.offsetXMm ?? 0),
    offsetYMm: Number(row?.offsetYMm ?? 0),
    labelSheet: sheet.key,
    usedLabels: (row?.usedLabels ?? []).filter((place) => place <= labelCount(sheet)),
    types: collection.envelopeTypeSettings.map(typeStyle).filter((type) => Object.keys(type).length > 2),
  };
}

/** A row as the settings its size has of its own: what is null in it is not there. */
function typeStyle(row: EnvelopeTypeSettings): EnvelopeTypeStyle {
  const own = Object.fromEntries(
    Object.entries(row).flatMap(([key, value]) =>
      value === null || key === "collectionId" ? [] : [[key, typeof value === "object" ? Number(value) : value]]
    )
  ) as unknown as EnvelopeTypeStyle;
  if (own.textSize) own.textSize = envelopeTextSize(own.textSize);
  if (own.senderTextSize) own.senderTextSize = envelopeTextSize(own.senderTextSize);
  if (own.priorityMark) own.priorityMark = priorityMark(own.priorityMark);
  return own;
}

/** What a page changes: only what it names. */
export type EnvelopeSettingsChange = Partial<Omit<EnvelopeSettingsData, "types">>;
/** What it changes for one size: null hands the setting back to the common one. */
export type EnvelopeTypeSettingsChange = { [K in keyof EnvelopeStyle]?: EnvelopeStyle[K] | null };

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

const listed = (keys: readonly { key: string }[], value: string) => keys.some((k) => k.key === value);

/** The columns of the settings a size can have of its own that `change` names, checked. */
function styleData<T extends EnvelopeTypeSettingsChange>(change: T) {
  for (const size of [change.textSize, change.senderTextSize]) {
    if (size != null && !listed(ENVELOPE_TEXT_SIZES, size)) throw new Error("Choose a text size from the list.");
  }
  if (change.priorityMark != null && !listed(PRIORITY_MARKS, change.priorityMark)) {
    throw new Error("Choose from the list when the priority mark is printed.");
  }
  const data: Partial<Record<keyof EnvelopeStyle, unknown>> = {};
  for (const key of ["printSender", "textSize", "senderTextSize", "countryInTwoLanguages", "priorityMark"] as const) {
    if (change[key] !== undefined) data[key] = change[key];
  }
  for (const key of Object.keys(ENVELOPE_PLACES) as (keyof EnvelopePlaces)[]) {
    const value = change[key];
    if (value !== undefined) data[key] = value === null ? null : distance(value);
  }
  for (const key of ["offsetXMm", "offsetYMm"] as const) {
    const value = change[key];
    if (value !== undefined) data[key] = value === null ? null : offset(value);
  }
  return data as Pick<T, keyof T & keyof EnvelopeStyle>;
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
  if (change.labelSheet !== undefined && !LABEL_SHEETS.some((s) => s.key === change.labelSheet)) {
    throw new Error("Choose a sheet of labels from the list.");
  }
  const data = {
    ...(change.senderAddress !== undefined ? { senderAddress: change.senderAddress?.trim() || null } : {}),
    ...(change.senderCountry !== undefined ? { senderCountry: change.senderCountry } : {}),
    ...styleData(change),
    ...(change.labelSheet !== undefined ? { labelSheet: change.labelSheet, usedLabels: [] } : {}),
    ...(change.usedLabels !== undefined ? { usedLabels: usedPlaces(change.usedLabels) } : {}),
  };
  await collectionDb(collectionId).envelopeSettings.upsert({
    where: { collectionId },
    create: { collectionId, ...data },
    update: data,
  });
}

/** Save what one size of envelope has of its own (#3744); what `change` does not name stays as it is. */
export async function saveEnvelopeTypeSettings(
  ownerId: string,
  collectionId: string,
  size: EnvelopeSize,
  change: EnvelopeTypeSettingsChange
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const valid = envelopeSize(size.widthMm, size.heightMm);
  if (!valid) throw new Error(ENVELOPE_SIZE_MESSAGE);
  const data = styleData(change);
  await collectionDb(collectionId).envelopeTypeSettings.upsert({
    where: { collectionId_widthMm_heightMm: { collectionId, ...valid } },
    create: { collectionId, ...valid, ...data },
    update: data,
  });
}

const MOST_LABELS = Math.max(...LABEL_SHEETS.map(labelCount));

function usedPlaces(places: readonly number[]): number[] {
  return [...new Set(places)]
    .filter((place) => Number.isInteger(place) && place >= 1 && place <= MOST_LABELS)
    .sort((a, b) => a - b);
}
