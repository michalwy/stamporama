"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  createStamp,
  createVariant,
  updateStamp,
  getStampMainTypeOption,
  getStampChildCount,
  getStampSubtypeAssignment,
  setVariantsColnectAsParent,
  setStampColnectAsParent,
  upsertStampCatalogNumber,
  deleteStampCatalogNumber,
  getStampCatalogPrices,
  getStampPriceDetails,
  getBulkQuickCatalogPriceContext,
  quickSetCatalogPrices,
  getStampTranslations,
  STAMP_TRANSLATION_FIELDS,
} from "@/lib/stamps";
import { updateStampWithCatalog, deleteStamp } from "@/lib/shell/stamp-tree-writes";
import { getQuickCatalogPriceContext, getStampListItem } from "@/lib/shell/stamp-reads";
import { getCollectionAreas, type AreaCatalogEntry } from "@/lib/areas";
import { getIssueCatalogPrefixes } from "@/lib/issue-prefix";
import {
  buildAreaVendorMaps,
  catalogChipLabels,
  groupIssuePrefixRows,
  type CatalogChipLabel,
} from "@/lib/area-vendor";
import type {
  BulkQuickPriceCatalog,
  BulkQuickPriceRow,
  BulkQuickPriceSubject,
  StampSubtypeAssignment,
  QuickCatalogPriceContext,
} from "@/lib/stamps";
import {
  applyStampPhotoChangeSet,
  listStampPhotos,
  parsePhotoChangeSet,
  promoteCopyPhotoToStamp,
  type EditablePhotoSummary,
  type PhotoRole,
} from "@/lib/photos";
import { getStampMarketEvidenceByStamp } from "@/lib/market-values";
import type { StampMarketEvidence } from "@/lib/market-values";
import { getStampEstimatedValue } from "@/lib/estimated-values";
import type { StampEstimatedValue } from "@/lib/estimated-values";
import { getStampPurchaseCosts } from "@/lib/purchase-costs";
import { getStampSelectionSubtrees } from "@/lib/stamp-selection";
import type { StampSelectionAnswer } from "@/lib/stamp-tree-selection";
import type { StampPurchaseCosts } from "@/lib/purchase-costs";
import type {
  CatalogPriceInput,
  QuickCatalogPriceEntry,
  StampCatalogPriceDisplay,
  StampPriceDetails,
} from "@/lib/stamps";
import { enforceStampCatalogDuplicates } from "@/lib/duplicate-catalog";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { parsePriceCellInput } from "@/lib/catalog-price-mark";
import { quickSetRowCatalogPrices } from "@/lib/variant-prices";
import { parseTranslationValues } from "@/lib/translations";
import { parseStampAttributes, parseStampSizeInput } from "@/lib/stamp-attribute-kinds";
import { setStampTagEntries } from "@/lib/tags";
import { parseTagEntries } from "@/lib/tag-entry";
import { UmbrellaPricesUnanswered } from "@/lib/umbrella-prices";
import {
  UMBRELLA_PRICES_FIELD,
  umbrellaPricesPolicyFrom,
  type UmbrellaPricesQuestionState,
} from "@/lib/umbrella-prices-question";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

export type StampActionState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string }
  // An edit that would make the parent of a priced stamp an umbrella, handed back unperformed until
  // the collector says whether the parent keeps its own prices (#1573).
  | UmbrellaPricesQuestionState;

/** Result of loading quick-price context: the resolved target + any existing amount. */
export type QuickPriceContextState =
  | { status: "success"; context: QuickCatalogPriceContext }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

/** Load the quick catalog-price editor's context (target catalog/edition/currency and the
 * current amount) for a stamp at a condition × certificate (#121). The editor prices the
 * **single**; `displayFormatId` is only the format the caller is showing, and it buys the read-only
 * line saying what the typed figure works out at for a copy in that format (#343). */
export async function getQuickCatalogPriceContextAction(
  collectionId: string,
  stampId: string,
  conditionId: string,
  certificateStatusId: string | null,
  displayFormatId: string | null = null
): Promise<QuickPriceContextState> {
  const session = await getSession();
  try {
    const context = await getQuickCatalogPriceContext(
      session.user.id,
      collectionId,
      stampId,
      conditionId,
      certificateStatusId,
      displayFormatId
    );
    return { status: "success", context };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Could not load catalog context.",
    };
  }
}

/** Quickly set catalog values for a stamp at a condition × certificate, one per catalog vendor
 * active on the stamp's area — each lands on that catalog's latest edition (#170), **at the
 * single**, whatever format the calling screen is showing (see `quickSetCatalogPrices`). `entries`
 * carries raw amount strings from the inputs; only non-empty ones are submitted. */
export async function quickSetCatalogPricesAction(
  collectionId: string,
  stampId: string,
  conditionId: string,
  certificateStatusId: string | null,
  entries: Array<{ catalogNameId: string; amount: string }>
): Promise<StampActionState> {
  const session = await getSession();
  const parsed: QuickCatalogPriceEntry[] = [];
  for (const e of entries) {
    const cell = parseQuickPriceEntry(e.amount);
    if (cell === null) continue;
    if (cell === "invalid") {
      return { status: "error", message: "Enter a valid non-negative amount, - or ?." };
    }
    parsed.push({ catalogNameId: e.catalogNameId, amount: cell });
  }
  if (parsed.length === 0) {
    return { status: "error", message: "Enter at least one catalog value." };
  }
  try {
    await quickSetCatalogPrices(session.user.id, collectionId, stampId, conditionId, certificateStatusId, parsed);
    countUse(collectionId, used("catalogue_prices_set", { how_many: parsed.length }));
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to set the catalog price.",
    };
  }
}

/** One quick-price input read: a figure, a mark (`-` does not exist, `?` not determinable — #1615),
 *  null for a blank input, which submits nothing, or `"invalid"`. */
function parseQuickPriceEntry(raw: string): QuickCatalogPriceEntry["amount"] | null | "invalid" {
  const cell = parsePriceCellInput(raw);
  if (cell.kind === "empty") return null;
  if (cell.kind === "invalid") return "invalid";
  return cell.kind === "mark" ? cell.mark : cell.amount;
}

/** Result of loading the bulk quick-price grid's context (#720): its columns and one row per
 *  subject, with whatever is already recorded. */
export type BulkQuickPriceContextState =
  | { status: "success"; catalogs: BulkQuickPriceCatalog[]; rows: BulkQuickPriceRow[] }
  | { status: "error"; message: string };

/** Load the quick catalog-price context for many `stamp × condition × certificate` subjects at once
 *  (#720) — the offer-wide grid's read. One round trip for a whole listing, where the per-row dialog
 *  makes one per row; see `getBulkQuickCatalogPriceContext` for what it deliberately leaves out. */
export async function getBulkQuickCatalogPriceContextAction(
  collectionId: string,
  subjects: BulkQuickPriceSubject[]
): Promise<BulkQuickPriceContextState> {
  const session = await getSession();
  try {
    const { catalogs, rows } = await getBulkQuickCatalogPriceContext(session.user.id, collectionId, subjects);
    return { status: "success", catalogs, rows };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Could not load catalog context.",
    };
  }
}

/** One row of a bulk save: a subject and the amounts typed for it, raw from the inputs. */
export interface BulkQuickPriceRowInput extends BulkQuickPriceSubject {
  entries: Array<{ catalogNameId: string; amount: string }>;
}

/** How a bulk save ended. `savedRows` is stated on both outcomes because a refusal part-way through
 *  has already written the rows before it — the grid reloads on that number rather than guessing. */
export type BulkQuickPriceSaveState =
  | { status: "success"; savedRows: number }
  | { status: "error"; message: string; savedRows: number };

/**
 * Set catalog values for **many** subjects in one submit (#720), each row landing exactly where the
 * per-row quick editor would put it: `quickSetCatalogPrices`, the latest edition of each catalog, at
 * the single. One save for a whole listing, which is the walk the offer's Items card exists to end.
 *
 * Every amount is **parsed before anything is written**: a typo in the last row must not leave the
 * first ten written and the grid claiming success. A row with no non-blank entry is *skipped* rather
 * than refused — a grid lists rows the collector may have nothing to say about, unlike the one-row
 * dialog where an empty submit is a mistake. A blank cell therefore records nothing and **deletes
 * nothing**: removing a price is an act on the stamp's own Prices tab, where what is being removed
 * is on screen.
 *
 * The writes are sequential and a failure stops there, reporting how many rows went in. Nothing is
 * rolled back: each row is an independent fact, and unwriting nine good rows because the tenth's
 * catalog vanished would throw away exactly the typing this dialog exists to save.
 *
 * A row may be **an umbrella's unsettled row** (#3214, `unsettledRowId`) — a checklist run's, whose
 * values are saved through here: its figure goes to the umbrella's unsettled price on the same cell.
 */
export async function quickSetCatalogPricesBulkAction(
  collectionId: string,
  rows: BulkQuickPriceRowInput[]
): Promise<BulkQuickPriceSaveState> {
  const session = await getSession();
  const parsed: Array<{ row: BulkQuickPriceRowInput; entries: QuickCatalogPriceEntry[] }> = [];
  for (const row of rows) {
    const entries: QuickCatalogPriceEntry[] = [];
    for (const e of row.entries) {
      const cell = parseQuickPriceEntry(e.amount);
      if (cell === null) continue;
      if (cell === "invalid") {
        return {
          status: "error",
          message: "Enter a valid non-negative amount, - or ?.",
          savedRows: 0,
        };
      }
      entries.push({ catalogNameId: e.catalogNameId, amount: cell });
    }
    if (entries.length > 0) parsed.push({ row, entries });
  }
  if (parsed.length === 0) {
    return { status: "error", message: "Enter at least one catalog value.", savedRows: 0 };
  }
  let savedRows = 0;
  let savedPrices = 0;
  for (const { row, entries } of parsed) {
    try {
      // A stamp's row is `quickSetCatalogPrices`' own; a checklist run's unsettled row (#3214) goes
      // to the umbrella's unsettled price on the same cell.
      await quickSetRowCatalogPrices(
        session.user.id,
        collectionId,
        row.stampId,
        row.conditionId,
        row.certificateStatusId,
        entries
      );
      savedRows += 1;
      savedPrices += entries.length;
    } catch (e) {
      countUse(collectionId, used("catalogue_prices_set", { how_many: savedPrices }));
      return {
        status: "error",
        message: e instanceof Error ? e.message : "Failed to set the catalog prices.",
        savedRows,
      };
    }
  }
  countUse(collectionId, used("catalogue_prices_set", { how_many: savedPrices }));
  return { status: "success", savedRows };
}

// Price cells are serialized as `catalogPrice_<editionId>~<conditionId>~<certId>~<formatId>`
// (an empty segment means "none" for the certificate and "single" for the format; `~` never
// occurs in a cuid). The format segment is trailing and optional, so a payload written before
// formats existed still parses — `split` simply yields undefined for it.
// Currency is per-edition: `catalogCurrency_<editionId>`.
function parseCatalogPrices(formData: FormData): CatalogPriceInput[] {
  const prices: CatalogPriceInput[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("catalogPrice_")) continue;
    const [catalogEditionId, conditionId, certRaw, formatRaw] = key
      .slice("catalogPrice_".length)
      .split("~");
    if (!catalogEditionId || !conditionId) continue;
    const currency = ((formData.get(`catalogCurrency_${catalogEditionId}`) as string | null) ?? "").trim();
    if (!currency) continue;
    const axes = {
      catalogEditionId,
      conditionId,
      certificateStatusId: certRaw ? certRaw : null,
      formatId: formatRaw ? formatRaw : null,
      currency,
    };
    // `-` and `?` record that the catalogue gives no price (#1615); blank records nothing.
    const cell = parsePriceCellInput(value as string);
    if (cell.kind === "mark") {
      prices.push({ ...axes, price: null, mark: cell.mark });
      continue;
    }
    const price = normalizeDecimalInput((value as string).trim());
    if (!price) continue;
    if (isNaN(Number(price))) continue;
    prices.push({ ...axes, price });
  }
  return prices;
}

function parseIssuedDate(formData: FormData): {
  issuedDay: number | undefined;
  issuedMonth: number | undefined;
  issuedYear: number | undefined;
  error?: string;
} {
  const dayRaw = ((formData.get("issuedDay") as string | null) ?? "").trim();
  const monthRaw = ((formData.get("issuedMonth") as string | null) ?? "").trim();
  const yearRaw = ((formData.get("issuedYear") as string | null) ?? "").trim();
  const issuedDay = dayRaw ? parseInt(dayRaw, 10) : undefined;
  const issuedMonth = monthRaw ? parseInt(monthRaw, 10) : undefined;
  const issuedYear = yearRaw ? parseInt(yearRaw, 10) : undefined;
  if (yearRaw && (isNaN(issuedYear!) || issuedYear! < 1840 || issuedYear! > 2100)) {
    return { issuedDay, issuedMonth, issuedYear, error: "Issued year must be a valid year (1840–2100)." };
  }
  if (monthRaw && (isNaN(issuedMonth!) || issuedMonth! < 1 || issuedMonth! > 12)) {
    return { issuedDay, issuedMonth, issuedYear, error: "Issued month must be between 1 and 12." };
  }
  if (dayRaw && (isNaN(issuedDay!) || issuedDay! < 1 || issuedDay! > 31)) {
    return { issuedDay, issuedMonth, issuedYear, error: "Issued day must be between 1 and 31." };
  }
  return { issuedDay, issuedMonth, issuedYear };
}

export async function createStampAction(
  collectionId: string,
  formData: FormData
): Promise<StampActionState> {
  const session = await getSession();
  const name = ((formData.get("name") as string | null) ?? "").trim() || undefined;
  const { issuedDay, issuedMonth, issuedYear, error } = parseIssuedDate(formData);
  if (error) return { status: "error", message: error };
  try {
    await createStamp(session.user.id, collectionId, { name, issuedDay, issuedMonth, issuedYear });
    countUse(collectionId, used("stamps_created", { how_many: 1 }));
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to create stamp. Please try again." };
  }
}

export async function createVariantAction(
  collectionId: string,
  parentId: string,
  formData: FormData
): Promise<StampActionState> {
  const session = await getSession();
  const name = ((formData.get("name") as string | null) ?? "").trim() || undefined;
  const { issuedDay, issuedMonth, issuedYear, error } = parseIssuedDate(formData);
  if (error) return { status: "error", message: error };
  try {
    await createVariant(session.user.id, collectionId, parentId, { name, issuedDay, issuedMonth, issuedYear });
    countUse(collectionId, used("stamps_created", { how_many: 1 }));
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to create variant. Please try again." };
  }
}

export async function updateStampAction(
  collectionId: string,
  stampId: string,
  formData: FormData
): Promise<StampActionState> {
  const session = await getSession();
  const nameRaw = ((formData.get("name") as string | null) ?? "").trim();
  const name = nameRaw || null;
  const dayRaw = ((formData.get("issuedDay") as string | null) ?? "").trim();
  const monthRaw = ((formData.get("issuedMonth") as string | null) ?? "").trim();
  const yearRaw = ((formData.get("issuedYear") as string | null) ?? "").trim();
  const issuedDay = dayRaw ? parseInt(dayRaw, 10) : null;
  const issuedMonth = monthRaw ? parseInt(monthRaw, 10) : null;
  const issuedYear = yearRaw ? parseInt(yearRaw, 10) : null;
  if (yearRaw && (isNaN(issuedYear!) || issuedYear! < 1840 || issuedYear! > 2100)) {
    return { status: "error", message: "Issued year must be a valid year (1840–2100)." };
  }
  if (monthRaw && (isNaN(issuedMonth!) || issuedMonth! < 1 || issuedMonth! > 12)) {
    return { status: "error", message: "Issued month must be between 1 and 12." };
  }
  if (dayRaw && (isNaN(issuedDay!) || issuedDay! < 1 || issuedDay! > 31)) {
    return { status: "error", message: "Issued day must be between 1 and 31." };
  }
  try {
    await updateStamp(session.user.id, collectionId, stampId, { name, issuedDay, issuedMonth, issuedYear });
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to update stamp. Please try again." };
  }
}

export async function updateStampWithCatalogAction(
  collectionId: string,
  stampId: string,
  formData: FormData
): Promise<StampActionState> {
  const session = await getSession();
  const nameRaw = ((formData.get("name") as string | null) ?? "").trim();
  const name = nameRaw || null;
  const { issuedDay, issuedMonth, issuedYear, error } = parseIssuedDate(formData);
  if (error) return { status: "error", message: error };

  const catalogNumbers: { catalogVendorId: string; number: string }[] = [];
  for (const [key, value] of formData.entries()) {
    if (key.startsWith("catalogNumber_")) {
      const catalogVendorId = key.slice("catalogNumber_".length);
      const num = (value as string).trim();
      if (num) catalogNumbers.push({ catalogVendorId, number: num });
    }
  }

  const hasPriceEntries = Array.from(formData.keys()).some((k) => k.startsWith("catalogPrice_"));
  const catalogPrices = hasPriceEntries ? parseCatalogPrices(formData) : undefined;

  // Which checklists of the edited stamp's issue it should be on afterwards (#531). Present only
  // when the form rendered the picker, which needs an issue to render against — absent means the
  // caller is not managing checklists and every membership is left alone.
  const checklistIds = formData.has("checklistIds")
    ? ((formData.get("checklistIds") as string) || "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean)
    : undefined;
  const checklistIssueId = (formData.get("checklistIssueId") as string | null) || null;
  // Whether the form's list carried the specialised checklists (#1617); without them a place on one
  // is not the form's to remove.
  const checklistsIncludeSpecialised = formData.get("checklistsIncludeSpecialised") === "true";

  // Colnect item-ID (#247): present only when the edit form rendered the field.
  // Absent → undefined → leave the stored value untouched.
  const colnectId = formData.has("colnectId")
    ? ((formData.get("colnectId") as string).trim() || null)
    : undefined;

  // Subtype fields are present only when the edit form renders them (child stamps).
  // `undefined` leaves the stored values untouched.
  const subtypeId = formData.has("subtypeId")
    ? ((formData.get("subtypeId") as string) || null)
    : undefined;
  // Rendered only for an umbrella (#2873); absent leaves the stored value alone.
  const canBeMainTypeRaw = formData.get("canBeMainType") as string | null;
  const canBeMainType = canBeMainTypeRaw === null ? undefined : canBeMainTypeRaw === "true";
  // Rendered only for a child (#3053); absent leaves the stored value alone.
  const colnectAsParentRaw = formData.get("colnectAsParent") as string | null;
  const colnectAsParent = colnectAsParentRaw === null ? undefined : colnectAsParentRaw === "true";
  const overrideRaw = formData.get("actsAsVariantOverride") as string | null;
  const actsAsVariantOverride =
    overrideRaw === null
      ? undefined
      : overrideRaw === "true"
        ? true
        : overrideRaw === "false"
          ? false
          : null;

  const photoChangeSet = parsePhotoChangeSet(formData);

  // Catalogue attributes (#736), present only when the form rendered them — a dictionary select is
  // absent while its dictionary is empty, and every one of them is absent until the stored values
  // have loaded. Absent → undefined → the stored value is left alone; a blank clears it.
  const attributes = parseStampAttributes(formData);
  // The size (#763) is read apart from them, because a figure this app cannot make sense of is
  // reported rather than stored: saving it as *no size* would leave the stamp borrowing its
  // neighbour's, which is a measurement the collector never took.
  const size = parseStampSizeInput(formData);
  if (size.error) return { status: "error", message: size.error };

  // Block-mode duplicate guard (#85): reject before mutating when the collection
  // blocks duplicate catalog identities. Warn mode passes through (the form shows
  // the non-blocking warning instead).
  const blockMessage = await enforceStampCatalogDuplicates(
    session.user.id,
    collectionId,
    stampId,
    catalogNumbers
  );
  if (blockMessage) return { status: "error", message: blockMessage };

  try {
    await updateStampWithCatalog(session.user.id, collectionId, stampId, {
      name,
      issuedDay: issuedDay ?? null,
      issuedMonth: issuedMonth ?? null,
      issuedYear: issuedYear ?? null,
      catalogNumbers,
      catalogPrices,
      colnectId,
      checklistIds,
      checklistIssueId,
      checklistsIncludeSpecialised,
      subtypeId,
      actsAsVariantOverride,
      canBeMainType,
      colnectAsParent,
      ...attributes,
      ...size.input,
      translations: parseTranslationValues(formData, STAMP_TRANSLATION_FIELDS),
      umbrellaPrices: umbrellaPricesPolicyFrom(formData.get(UMBRELLA_PRICES_FIELD)),
    });
    if (photoChangeSet) {
      await applyStampPhotoChangeSet(session.user.id, collectionId, stampId, photoChangeSet);
    }
    // The whole set of tags, when the dialog submitted one (#1192). The dialog submits nothing until
    // the stamp's stored tags have loaded, so a quick save cannot take them off.
    const tagEntries = parseTagEntries(formData.get("stampTags"));
    if (tagEntries) await setStampTagEntries(session.user.id, collectionId, stampId, tagEntries);
    return { status: "success" };
  } catch (e) {
    if (e instanceof UmbrellaPricesUnanswered) {
      return { status: "umbrella-prices", umbrellas: e.umbrellas };
    }
    return { status: "error", message: "Failed to update stamp. Please try again." };
  }
}

/** A stamp's stored per-language names (#296), for seeding the edit dialog's translation fields.
 * Fetched by id like the subtype assignment and the photos, so no caller's row shape has to carry
 * them. */
export async function getStampTranslationsAction(
  collectionId: string,
  stampId: string
): Promise<Record<string, string>> {
  const session = await getSession();
  return getStampTranslations(session.user.id, collectionId, stampId);
}

/** Load a stamp's committed photos for the edit dialog's photo tab (#137). Metadata only — the
 * collection-scoped serving route addresses variant bytes by photo id. */
export async function listStampPhotosAction(
  collectionId: string,
  stampId: string
): Promise<EditablePhotoSummary[]> {
  const session = await getSession();
  const photos = await listStampPhotos(session.user.id, collectionId, stampId);
  return photos.map((p) => ({
    id: p.id,
    role: p.role,
    title: p.title,
    sourceUrl: p.sourceUrl,
    sortOrder: p.sortOrder,
  }));
}

/** Promote a copy photo to its stamp (#137): create an independent duplicated `Photo` on the
 * stamp the copy is identified to. The copy keeps its own photo unchanged. */
export async function promoteCopyPhotoAction(
  collectionId: string,
  photoId: string,
  role: PhotoRole,
  title: string | null
): Promise<StampActionState> {
  const session = await getSession();
  try {
    await promoteCopyPhotoToStamp(session.user.id, collectionId, photoId, { role, title });
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to promote photo. Please try again." };
  }
}

export async function deleteStampAction(
  collectionId: string,
  stampId: string,
  mode: "cascade" | "reparent" = "cascade"
): Promise<StampActionState> {
  const session = await getSession();
  try {
    await deleteStamp(session.user.id, collectionId, stampId, mode);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to delete stamp. Please try again." };
  }
}

export async function getStampChildCountAction(
  collectionId: string,
  stampId: string
): Promise<{ count: number } | { error: string }> {
  const session = await getSession();
  try {
    const count = await getStampChildCount(session.user.id, collectionId, stampId);
    return { count };
  } catch {
    return { error: "Failed to check stamp children." };
  }
}

/** Flag or unflag every variant of an umbrella as *on Colnect as its parent item* (#3053). */
export async function setVariantsColnectAsParentAction(
  collectionId: string,
  umbrellaId: string,
  value: boolean
): Promise<{ status: "success"; updated: number } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    const { updated } = await setVariantsColnectAsParent(session.user.id, collectionId, umbrellaId, value);
    return { status: "success", updated };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : "Could not update the variants." };
  }
}

/** One stamp listed on Colnect as its parent item, or not (#3053), from the Items window (#3058). */
export async function setStampColnectAsParentAction(
  collectionId: string,
  stampId: string,
  value: boolean
): Promise<{ status: "success" } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    await setStampColnectAsParent(session.user.id, collectionId, stampId, value);
    return { status: "success" };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : "Could not update the stamp." };
  }
}

export async function getStampSubtypeAssignmentAction(
  collectionId: string,
  stampId: string
): Promise<StampSubtypeAssignment> {
  const session = await getSession();
  return getStampSubtypeAssignment(session.user.id, collectionId, stampId);
}

export async function upsertStampCatalogNumberAction(
  collectionId: string,
  stampId: string,
  catalogVendorId: string,
  formData: FormData
): Promise<StampActionState> {
  const session = await getSession();
  const number = ((formData.get("number") as string | null) ?? "").trim();
  if (!number) return { status: "error", message: "Catalog number is required." };
  try {
    await upsertStampCatalogNumber(session.user.id, collectionId, stampId, catalogVendorId, number);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to save catalog number. Please try again." };
  }
}

export async function deleteStampCatalogNumberAction(
  collectionId: string,
  stampId: string,
  catalogVendorId: string
): Promise<StampActionState> {
  const session = await getSession();
  try {
    await deleteStampCatalogNumber(session.user.id, collectionId, stampId, catalogVendorId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to delete catalog number. Please try again." };
  }
}

export async function getStampMainTypeOptionAction(
  collectionId: string,
  stampId: string
): Promise<{ isUmbrella: boolean; canBeMainType: boolean }> {
  const session = await getSession();
  return getStampMainTypeOption(session.user.id, collectionId, stampId);
}

export async function getStampCatalogPricesAction(
  collectionId: string,
  stampId: string
): Promise<StampCatalogPriceDisplay[]> {
  const session = await getSession();
  return getStampCatalogPrices(session.user.id, collectionId, stampId);
}

export async function getStampPriceDetailsAction(
  collectionId: string,
  stampId: string
): Promise<StampPriceDetails> {
  const session = await getSession();
  return getStampPriceDetails(session.user.id, collectionId, stampId);
}

/** What the market paid for this stamp, per `condition × certificate × format` key with evidence
 * (#457; ADR-0022 §8), with the markets it was judged by and the results from other markets left
 * out of it (#1634). Read on demand beside the catalogue prices in the Valuation dialog — nothing
 * is stored, so a lot's final price edited on the auctions screen changes the next answer. */
export async function getStampMarketValueAction(
  collectionId: string,
  stampId: string
): Promise<StampMarketEvidence> {
  const session = await getSession();
  return getStampMarketEvidenceByStamp(session.user.id, collectionId, stampId);
}

/** What this stamp is **likely** worth where nothing has been recorded for it: catalogue value ×
 * the learned realization ratio (#602; #520). An extrapolation, never a measurement — a key the
 * market has actually measured is left to the Market value section and absent here. Read on demand
 * beside the two figures above it; nothing is stored (ADR-0022 §7). */
export async function getStampEstimatedValueAction(
  collectionId: string,
  stampId: string
): Promise<StampEstimatedValue> {
  const session = await getSession();
  return getStampEstimatedValue(session.user.id, collectionId, stampId);
}

/** What the collector has paid for this stamp, per `condition × certificate × format` key over the
 * copies still held (#560). The third answer in the Valuation dialog, and the only one that is a
 * fact about this collection rather than about the stamp. Read on demand like the two beside it:
 * a lot closing freezes a cost basis, and the next read shows it. */
export async function getStampPurchaseCostsAction(
  collectionId: string,
  stampId: string
): Promise<StampPurchaseCosts> {
  const session = await getSession();
  return getStampPurchaseCosts(session.user.id, collectionId, stampId);
}

/** What a selection on the Issues list's stamp tree reaches (#808): which ticked stamps still exist,
 * and every stamp below each at any depth — the subtree a tick carries, on ADR-0048 §7's walk. Read
 * whenever the ticks change; nothing is stored, the selection being the screen's own state. */
export async function getStampSelectionSubtreesAction(
  collectionId: string,
  stampIds: string[]
): Promise<StampSelectionAnswer> {
  const session = await getSession();
  return getStampSelectionSubtrees(session.user.id, collectionId, stampIds);
}

/** What the shared stamp editor needs to open over one stamp from a screen that only knows its id
 * (#3112): the Identify *Set condition* step names its pick by chips and carries no stamp row. The
 * vendors are the stamp's area's as its first issue overrides them (#377) — the stamp page's own
 * resolution — and `chips` are its numbers as that step draws them, so the step can redraw them
 * after a save without a list row to re-read. */
export async function getStampEditContextAction(collectionId: string, stampId: string): Promise<StampEditContext> {
  const session = await getSession();
  const stamp = await getStampListItem(session.user.id, collectionId, stampId);
  const [areas, prefixRows] = await Promise.all([
    getCollectionAreas(session.user.id, collectionId),
    getIssueCatalogPrefixes(session.user.id, collectionId),
  ]);
  const maps = buildAreaVendorMaps(areas, groupIssuePrefixRows(prefixRows));
  const vendorMap = maps.vendorMapFor(stamp.areaId, stamp.issues[0]?.issueId ?? null);
  const primaryVendorId = maps.primaryVendorByArea.get(stamp.areaId ?? "") ?? null;
  const catalogNumbers = stamp.catalogNumbers.map((cn) => ({
    catalogVendorId: cn.catalogVendorId,
    number: cn.number,
  }));
  return {
    stamp: {
      name: stamp.name,
      issuedDay: stamp.issuedDay,
      issuedMonth: stamp.issuedMonth,
      issuedYear: stamp.issuedYear,
      catalogNumbers,
      colnectId: stamp.colnectId,
    },
    areaVendors: [...vendorMap.values()],
    chips: catalogChipLabels(catalogNumbers, vendorMap, primaryVendorId),
  };
}

export interface StampEditContext {
  stamp: {
    name: string | null;
    issuedDay: number | null;
    issuedMonth: number | null;
    issuedYear: number | null;
    catalogNumbers: { catalogVendorId: string; number: string }[];
    colnectId: string | null;
  };
  areaVendors: AreaCatalogEntry[];
  chips: CatalogChipLabel[];
}
