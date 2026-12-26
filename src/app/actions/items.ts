"use server";

import { ConditionRequiredError } from "@/lib/item-condition";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  createItem,
  updateItem,
  deleteItem,
  disposeItem,
  restoreItem,
  resolveItemVariant,
  getItemStamps,
  getCopyCertificate,
  setItemPlatformExclusion,
} from "@/lib/holdings/copies";
import { getItemListItem, getItemListItems } from "@/lib/holdings/copy-list";
import { setCopyStamp } from "@/lib/item-candidates";
import { setItemKeepThisOne } from "@/lib/collecting-goals";
import type { ItemListItem } from "@/lib/holdings/copy-list";
import type { ItemStampsRead } from "@/lib/holdings/copies";
import type { ItemStampEntryInput } from "@/lib/item-stamps";
import { parseItemStampEntries } from "@/lib/item-stamp-entries";
import {
  getCarrierValuation,
  previewPieceValue,
  setPieceValuation,
  type CarrierValuationRead,
  type PiecePreviewInput,
} from "@/lib/carrier-values";
import {
  isFranking,
  isPiecePrice,
  isValuationMethod,
  type Franking,
  type PiecePrice,
  type ValuationMethod,
} from "@/lib/piece-valuation";
import { getPiecePriceFields, setPiecePrices, type PiecePriceFields } from "@/lib/piece-prices";
import { parseTypedPiecePrices, type TypedPiecePrice } from "@/lib/piece-price-entry";
import { isDisposalReason } from "@/lib/disposal";
import {
  applyPhotoChangeSet,
  applyPhotoPromotions,
  parsePhotoChangeSet,
  parsePhotoPromotions,
} from "@/lib/photos";
import { setItemTagEntries } from "@/lib/tags";
import { parseTagEntries } from "@/lib/tag-entry";
import { setItemFaultEntries } from "@/lib/faults";
import { parseFaultEntries } from "@/lib/fault-entry";
import { parseFaultReductionInput } from "@/lib/fault-reduction";
import {
  parseValueModifierInput,
  readValueModifier,
  type ValueModifierDraft,
} from "@/lib/value-modifier";
import type { CopyValuation, ValueModifier } from "@/lib/valuation";
import {
  cleanCertificateText,
  isCertificateVerdict,
  parseCertificateDateInput,
  type CertificateVerdict,
  type CopyCertificateDetails,
} from "@/lib/certificate-details";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

export type ItemActionState =
  | { status: "idle" }
  /** `copy` names the copy an **add** created, so the caller can link to it. Absent on an edit,
   *  whose caller already holds the copy. */
  | { status: "success"; copy?: { itemId: string; itemNo: number } }
  | { status: "error"; message: string };

/** Result of the quick-offer create path (#241): the freshly created copy, enriched as an
 * {@link ItemListItem} so the flow can hand it straight to the offer step. */
export type CreateItemForOfferState =
  | { status: "success"; item: ItemListItem }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function str(formData: FormData, key: string): string {
  return ((formData.get(key) as string | null) ?? "").trim();
}

function bool(formData: FormData, key: string): boolean {
  return formData.get(key) === "true";
}

interface ItemFields {
  stampId: string;
  /** Null when the form shows no Condition control — a piece has none (#2383); the domain refuses a
   *  loose stamp without one. */
  conditionId: string | null;
  certificateStatusId: string | null;
  /** The certificate's details (#3270), when the form carried their fields; absent leaves them alone. */
  certificate?: CopyCertificateDetails;
  formatId: string | null;
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
  notes: string | null;
  locationId: string | null;
  locationRef: string | null;
  deliveryState: string | null;
  /** Platforms this copy is never listed on (#506), as the form's comma-separated hidden field.
   * Always present (an empty list clears the set) — the form is one of the surfaces that owns the
   * whole answer, unlike the row and bulk toggles which change one platform. */
  excludedPlatformIds: string[];
  /** The copy's value reduction for its faults (#1560), when the form carried the field; absent
   *  leaves it alone, blank or 0 clears it. */
  faultReductionPercent?: number | null;
  /** The copy's value modifier (#2357), when the form carried its fields; absent leaves it alone,
   *  blank figures clear it. */
  valueModifier?: ValueModifier | null;
  /** How the piece was franked and posted (#2359), when the form carried the field. */
  franking?: Franking;
  /** The copy's own valuation method (#2359), when the form carried the field; blank follows the
   *  area. */
  valuationMethod?: ValuationMethod | null;
  /** Main type or unsettled (#2873), when the form asked — only of a copy filed under an umbrella
   *  that can also be the main type. Absent leaves it to the domain's default. */
  asMainType?: boolean;
}

interface ParsedItemFields {
  data: ItemFields;
  error?: string;
}

/** Parse and validate the shared add/edit copy form. Disposition flags, condition and
 * certificate are hidden inputs carrying selected ids. Acquisition/cost now live on the
 * purchase model (ADR-0009), so the copy form no longer captures them. */
function parseItemFields(formData: FormData): ParsedItemFields {
  const stampId = str(formData, "stampId");
  const conditionId = str(formData, "conditionId");
  const certRaw = str(formData, "certificateStatusId");
  // Blank means single — the dictionary holds only the multiples.
  const formatRaw = str(formData, "formatId");

  const data: ItemFields = {
    stampId,
    conditionId: conditionId || null,
    certificateStatusId: certRaw || null,
    formatId: formatRaw || null,
    inCollection: bool(formData, "inCollection"),
    forSale: bool(formData, "forSale"),
    forTrade: bool(formData, "forTrade"),
    notes: str(formData, "notes") || null,
    locationId: str(formData, "locationId") || null,
    // A ref without a location is meaningless; drop it unless a location is set.
    locationRef: str(formData, "locationId")
      ? str(formData, "locationRef") || null
      : null,
    deliveryState: str(formData, "deliveryState") || null,
    excludedPlatformIds: str(formData, "excludedPlatformIds")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  };

  if (formData.has("faultReductionPercent")) {
    const reduction = parseFaultReductionInput(str(formData, "faultReductionPercent"));
    if (!reduction.ok) return { data, error: reduction.message };
    data.faultReductionPercent = reduction.value;
  }
  // The value modifier (#2357): the percentage field stands for all three, present-but-empty in
  // both figures clearing it.
  if (formData.has("valueModifierPercent")) {
    const modifier = parseValueModifierInput(
      str(formData, "valueModifierPercent"),
      str(formData, "valueModifierAmount"),
      str(formData, "valueModifierNote")
    );
    if (!modifier.ok) return { data, error: modifier.message };
    data.valueModifier = modifier.value;
  }

  // A piece's franking and own method (#2359): offered only while the copy is a piece, and absent
  // otherwise, which leaves both alone.
  if (formData.has("franking")) {
    const franking = str(formData, "franking");
    if (!isFranking(franking)) return { data, error: "Choose how the piece was franked." };
    data.franking = franking;
  }
  if (formData.has("valuationMethod")) {
    const method = str(formData, "valuationMethod");
    if (method && !isValuationMethod(method)) return { data, error: "Choose a valuation method." };
    data.valuationMethod = method ? (method as ValuationMethod) : null;
  }

  if (formData.has("asMainType")) data.asMainType = bool(formData, "asMainType");

  // The certificate's details (#3270): the form shows all four together, so the expert field stands
  // for the set — present writes all four, blanks clearing; absent leaves them alone.
  if (formData.has("certificateExpert")) {
    const date = parseCertificateDateInput(str(formData, "certificateDate"));
    if (!date.ok) return { data, error: date.message };
    const verdict = str(formData, "certificateVerdict");
    if (verdict && !isCertificateVerdict(verdict)) {
      return { data, error: "Choose the certificate's verdict." };
    }
    data.certificate = {
      expert: cleanCertificateText(str(formData, "certificateExpert")),
      number: cleanCertificateText(str(formData, "certificateNumber")),
      date: date.value,
      verdict: verdict ? (verdict as CertificateVerdict) : null,
    };
  }

  if (!stampId) return { data, error: "A stamp must be selected." };
  // No condition is a piece's answer (#2383); whether the copy is one is the domain's to say, from
  // its stamps and its format's kind, and a loose stamp without one is refused there in a sentence.
  return { data };
}

/**
 * The stamps a copy carries, as the edit dialog's one hidden JSON field (#746).
 *
 * JSON rather than indexed form fields because the answer is a **list of records in an order**, and
 * three parallel `stamps[2][quantity]` families reconstructed by index is how an order gets lost.
 * The same reason the photo change-set rides as JSON.
 *
 * `undefined` means *the field was not submitted* — add mode, and every other caller of
 * `updateItem` — and leaves the entries alone; that is a different answer from an empty list, which
 * the domain refuses. Malformed JSON is also `undefined`: a copy edit is no place to fail over a
 * field the collector cannot see, and every value the domain actually writes is re-validated there.
 */
function parseItemStamps(formData: FormData): ItemStampEntryInput[] | undefined {
  // The reading is shared with the scan-tile identification, which submits the same list (#750).
  return parseItemStampEntries(formData.get("itemStamps"));
}

/**
 * The candidate set the copy dialog submitted (#1651), as a JSON list of stamp ids in the
 * `candidateStampIds` field. `undefined` when the field was not submitted — the set is then left
 * alone — and an empty list when the dialog dropped one. Malformed JSON reads as not submitted, for
 * `parseItemStamps`' reason; the domain re-validates every id.
 */
function parseCandidateStampIds(formData: FormData): string[] | undefined {
  const raw = formData.get("candidateStampIds");
  if (typeof raw !== "string" || raw === "") return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((id) => typeof id === "string") ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** A piece's computed value beside its stamps' used prices, for the Valuation dialog (#2359). */
export async function getCarrierValuationAction(
  collectionId: string,
  itemId: string,
  typed: TypedPiecePrice[] = [],
  /** The modifier typed in the window and not yet saved (#2398); absent reads the copy's own. */
  modifier?: ValueModifier | null
): Promise<CarrierValuationRead> {
  const session = await getSession();
  return getCarrierValuation(
    session.user.id,
    collectionId,
    itemId,
    parseTypedPiecePrices(typed),
    modifier === undefined ? undefined : readValueModifier(modifier)
  );
}

/** What a piece's stamp price fields open on (#2368), read in each column's condition (#2375). */
export async function getPiecePriceFieldsAction(
  collectionId: string,
  columns: Partial<Record<PiecePrice, string>>,
  stampIds: string[]
): Promise<PiecePriceFields> {
  const session = await getSession();
  const clean: Partial<Record<PiecePrice, string>> = {};
  for (const [price, conditionId] of Object.entries(columns ?? {})) {
    if (isPiecePrice(price) && typeof conditionId === "string") clean[price] = conditionId;
  }
  return getPiecePriceFields(session.user.id, collectionId, { columns: clean, stampIds });
}

/** Save the prices typed on a piece's stamps (#2368) — in identification before the copy is made,
 *  in the Valuation window with its Save. */
export async function setPiecePricesAction(
  collectionId: string,
  prices: TypedPiecePrice[]
): Promise<{ error?: string }> {
  const session = await getSession();
  try {
    await setPiecePrices(session.user.id, collectionId, { prices: parseTypedPiecePrices(prices) });
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : "The prices could not be saved." };
  }
}

/** The value a piece will have, for the identification step before it is written (#2353). */
export async function previewPieceValueAction(
  collectionId: string,
  input: PiecePreviewInput
): Promise<CopyValuation | null> {
  const session = await getSession();
  return previewPieceValue(session.user.id, collectionId, {
    ...input,
    franking: isFranking(input.franking) ? input.franking : null,
    method:
      input.method === undefined ? undefined : isValuationMethod(input.method) ? input.method : null,
    typed: parseTypedPiecePrices(input.typed),
    valueModifier: readValueModifier(input.valueModifier),
  });
}

/** A piece's franking changed in its Valuation window (#2353); the value follows on the re-read. */
export async function setCopyFrankingAction(
  collectionId: string,
  itemId: string,
  franking: Franking
): Promise<{ error?: string }> {
  if (!isFranking(franking)) return { error: "Choose how the piece was franked." };
  const session = await getSession();
  try {
    await setPieceValuation(session.user.id, collectionId, itemId, { franking });
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : "The franking could not be saved." };
  }
}

/** A piece's own method set, or taken off with null, in its Valuation window (#2369); the value
 *  follows on the re-read. */
export async function setCopyValuationMethodAction(
  collectionId: string,
  itemId: string,
  method: ValuationMethod | null
): Promise<{ error?: string }> {
  if (method !== null && !isValuationMethod(method)) return { error: "Choose a valuation method." };
  const session = await getSession();
  try {
    await setPieceValuation(session.user.id, collectionId, itemId, { method });
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : "The valuation method could not be saved." };
  }
}

/** A copy's value modifier changed in its Valuation window (#2398) — the Edit dialog's fields and
 *  reading; blank figures clear it. The value follows on the re-read. */
export async function setCopyValueModifierAction(
  collectionId: string,
  itemId: string,
  draft: ValueModifierDraft
): Promise<{ error?: string }> {
  const modifier = parseValueModifierInput(
    String(draft.percent ?? ""),
    String(draft.amount ?? ""),
    String(draft.note ?? "")
  );
  if (!modifier.ok) return { error: modifier.message };
  const session = await getSession();
  try {
    await updateItem(session.user.id, collectionId, itemId, { valueModifier: modifier.value });
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : "The value modifier could not be saved." };
  }
}

/** A copy's certificate details (#3270), for the copy form opened from any screen. */
export async function getCopyCertificateAction(
  collectionId: string,
  itemId: string
): Promise<CopyCertificateDetails> {
  const session = await getSession();
  return getCopyCertificate(session.user.id, collectionId, itemId);
}

/** The stamps a copy carries, for the dialog that edits them and the copy's own screen (#746). */
export async function getItemStampsAction(
  collectionId: string,
  itemId: string
): Promise<ItemStampsRead> {
  const session = await getSession();
  return getItemStamps(session.user.id, collectionId, itemId);
}

export async function createItemAction(
  collectionId: string,
  formData: FormData
): Promise<ItemActionState> {
  const session = await getSession();
  const { data, error } = parseItemFields(formData);
  if (error) return { status: "error", message: error };
  const changeSet = parsePhotoChangeSet(formData);
  try {
    const item = await createItem(session.user.id, collectionId, {
      ...data,
      candidateStampIds: parseCandidateStampIds(formData),
    });
    countUse(collectionId, used("copies_added", { how_many: 1 }));
    if (changeSet) {
      await applyPhotoChangeSet(session.user.id, collectionId, item.id, changeSet);
    }
    await applyTypedTags(session.user.id, collectionId, item.id, formData, "add");
    await applyChosenFaults(session.user.id, collectionId, item.id, formData, "add");
    return { status: "success", copy: { itemId: item.id, itemNo: item.itemNo } };
  } catch (e) {
    if (e instanceof ConditionRequiredError) return { status: "error", message: e.message };
    return { status: "error", message: "Failed to add copy. Please try again." };
  }
}

/**
 * The tags typed into the copy dialog (#1192), resolved and written after the copy itself.
 *
 * When adding, an empty set writes nothing — the copy was born with none. When editing, the set
 * replaces the copy's tags whenever the dialog submitted one, and an absent field leaves them alone.
 */
async function applyTypedTags(
  ownerId: string,
  collectionId: string,
  itemId: string,
  formData: FormData,
  mode: "add" | "edit"
): Promise<void> {
  const entries = parseTagEntries(formData.get("copyTags"));
  if (!entries || (mode === "add" && entries.length === 0)) return;
  await setItemTagEntries(ownerId, collectionId, itemId, entries);
}

/**
 * The faults chosen in the copy dialog (#1557), resolved and written after the copy itself —
 * {@link applyTypedTags}'s rules: when adding, an empty set writes nothing; when editing, a submitted
 * set replaces the copy's faults and an absent field leaves them alone.
 */
async function applyChosenFaults(
  ownerId: string,
  collectionId: string,
  itemId: string,
  formData: FormData,
  mode: "add" | "edit"
): Promise<void> {
  const entries = parseFaultEntries(formData.get("copyFaults"));
  if (!entries || (mode === "add" && entries.length === 0)) return;
  await setItemFaultEntries(ownerId, collectionId, itemId, entries);
}

/** Create a copy and return it enriched, for the end-to-end quick-offer flow (#241). Same
 * validation and photo handling as {@link createItemAction}; differs only in returning the
 * created {@link ItemListItem} so the caller can seed the offer step with it. */
export async function createItemForOfferAction(
  collectionId: string,
  formData: FormData
): Promise<CreateItemForOfferState> {
  const session = await getSession();
  const { data, error } = parseItemFields(formData);
  if (error) return { status: "error", message: error };
  const changeSet = parsePhotoChangeSet(formData);
  try {
    const created = await createItem(session.user.id, collectionId, data);
    countUse(collectionId, used("copies_added", { how_many: 1 }));
    if (changeSet) {
      await applyPhotoChangeSet(session.user.id, collectionId, created.id, changeSet);
    }
    await applyTypedTags(session.user.id, collectionId, created.id, formData, "add");
    await applyChosenFaults(session.user.id, collectionId, created.id, formData, "add");
    const item = await getItemListItem(session.user.id, collectionId, created.id);
    return { status: "success", item };
  } catch (e) {
    if (e instanceof ConditionRequiredError) return { status: "error", message: e.message };
    return { status: "error", message: "Failed to add copy. Please try again." };
  }
}

/** Copies by id, read as the Copies list reads them — a read, so it throws rather than returning a
 *  state, and the query around it reports the failure. */
export async function getItemListItemsAction(
  collectionId: string,
  itemIds: string[]
): Promise<ItemListItem[]> {
  const session = await getSession();
  return getItemListItems(session.user.id, collectionId, itemIds);
}

export async function updateItemAction(
  collectionId: string,
  itemId: string,
  formData: FormData
): Promise<ItemActionState> {
  const session = await getSession();
  const { data, error } = parseItemFields(formData);
  if (error) return { status: "error", message: error };
  const changeSet = parsePhotoChangeSet(formData);
  try {
    // Re-pointing stampId is handled by the domain (appends ItemVariantHistory).
    await updateItem(session.user.id, collectionId, itemId, {
      ...data,
      variantChangeNote: str(formData, "variantChangeNote") || null,
      // The whole list of stamps on the piece, when the dialog submitted one (#746). It rides in the
      // same call as every other field: one save, one transaction, and the copy cannot come out of
      // it carrying the old cover's stamps and the new one's condition.
      stamps: parseItemStamps(formData),
      // …and the stamps it might be (#1651), when the dialog says.
      candidateStampIds: parseCandidateStampIds(formData),
    });
    // Promotions held back while the copy's stamp change was unsaved (#1878): after the re-point, so
    // they reach the stamp chosen in the dialog, and before the change-set, so a photo promoted and
    // then removed from the copy still has its bytes to duplicate.
    await applyPhotoPromotions(session.user.id, collectionId, itemId, parsePhotoPromotions(formData));
    if (changeSet) {
      await applyPhotoChangeSet(session.user.id, collectionId, itemId, changeSet);
    }
    await applyTypedTags(session.user.id, collectionId, itemId, formData, "edit");
    await applyChosenFaults(session.user.id, collectionId, itemId, formData, "edit");
    // *Keep this one* (#3127), when the form showed its tick box — absent leaves the marker alone.
    if (formData.has("keepThisOneField")) {
      await setItemKeepThisOne(session.user.id, collectionId, itemId, bool(formData, "keepThisOne"));
    }
    return { status: "success" };
  } catch (e) {
    if (e instanceof ConditionRequiredError) return { status: "error", message: e.message };
    return { status: "error", message: "Failed to update copy. Please try again." };
  }
}

/**
 * Identify a copy as one stamp or as two or more it might be (#1651, ADR-0065) — the write behind
 * *Several possible variants…*, narrowing a set and settling it. Every variant of one umbrella is
 * stored as the umbrella, and one stamp makes an ordinary copy.
 */
export async function setCopyStampAction(
  collectionId: string,
  itemId: string,
  stampIds: string[],
  note: string | null
): Promise<ItemActionState> {
  const session = await getSession();
  if (stampIds.length === 0) return { status: "error", message: "Pick at least one stamp." };
  try {
    await setCopyStamp(session.user.id, collectionId, itemId, stampIds, note);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to save the possible variants. Please try again.",
    };
  }
}

/** First-class "Identify variant" action (ADR-0007 §6): re-point an unknown-variant copy
 * to a specific descendant variant, recording the change in its refinement history. */
export async function resolveItemVariantAction(
  collectionId: string,
  itemId: string,
  formData: FormData
): Promise<ItemActionState> {
  const session = await getSession();
  // *Several possible variants…* and *Narrow…* (#1651) submit a set rather than one stamp.
  const candidateStampIds = parseCandidateStampIds(formData);
  if (candidateStampIds && candidateStampIds.length > 1) {
    return setCopyStampAction(collectionId, itemId, candidateStampIds, str(formData, "variantChangeNote") || null);
  }
  const toStampId = str(formData, "stampId");
  if (!toStampId) return { status: "error", message: "A variant must be selected." };
  try {
    await resolveItemVariant(
      session.user.id,
      collectionId,
      itemId,
      toStampId,
      str(formData, "variantChangeNote") || null
    );
    return { status: "success" };
  } catch (e) {
    const message =
      e instanceof Error ? e.message : "Failed to identify variant. Please try again.";
    return { status: "error", message };
  }
}

/** Mark a copy as no longer held (#394/#395). The domain's refusals are surfaced verbatim: they
 * name the offer to withdraw first, or say why the copy cannot be disposed of yet — a blocked path
 * that only said "failed" would be unguessable. */
export async function disposeItemAction(
  collectionId: string,
  itemId: string,
  formData: FormData
): Promise<ItemActionState> {
  const session = await getSession();
  const reason = str(formData, "disposalReason");
  if (!isDisposalReason(reason)) {
    return { status: "error", message: "Pick why this copy is no longer held." };
  }
  try {
    await disposeItem(session.user.id, collectionId, itemId, {
      reason,
      note: str(formData, "disposalNote") || null,
    });
    return { status: "success" };
  } catch (e) {
    const message =
      e instanceof Error ? e.message : "Failed to update this copy. Please try again.";
    return { status: "error", message };
  }
}

/** Set aside copies from one platform, or bring them back (#506). One action for the row's own ⋮
 * entry and the bulk bar, because they are the same decision at two sizes; the domain narrows the
 * ids to the collection and refuses an unknown platform. */
export async function setItemPlatformExclusionAction(
  collectionId: string,
  itemIds: string[],
  platformId: string,
  excluded: boolean
): Promise<ItemActionState> {
  const session = await getSession();
  try {
    await setItemPlatformExclusion(
      session.user.id,
      collectionId,
      itemIds,
      platformId,
      excluded
    );
    return { status: "success" };
  } catch (e) {
    const message =
      e instanceof Error ? e.message : "Failed to update this copy. Please try again.";
    return { status: "error", message };
  }
}

/** Reverse a disposal — the copy turned up again (#394). */
export async function restoreItemAction(
  collectionId: string,
  itemId: string
): Promise<ItemActionState> {
  const session = await getSession();
  try {
    await restoreItem(session.user.id, collectionId, itemId);
    return { status: "success" };
  } catch (e) {
    const message =
      e instanceof Error ? e.message : "Failed to update this copy. Please try again.";
    return { status: "error", message };
  }
}

export async function deleteItemAction(
  collectionId: string,
  itemId: string
): Promise<ItemActionState> {
  const session = await getSession();
  try {
    await deleteItem(session.user.id, collectionId, itemId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to delete copy. Please try again." };
  }
}
