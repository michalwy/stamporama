"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  createPurchase,
  updatePurchase,
  setPurchaseStatus,
  markPurchaseCompleted,
  markPurchaseDoneAtDesk,
  setPurchaseNote,
  reopenCompletedPurchase,
  deletePurchase,
  startPurchaseOnPhone,
  type CheckedLotBought,
  type PurchaseCreateInput,
  type PurchaseStatus,
} from "@/lib/purchases";
import { lotCheckToBuy } from "@/lib/ai-suggestions/lot-check";
import { isPurchaseKind } from "@/lib/purchase-kind";
import { isPurchaseStatus } from "@/lib/purchase-status";
import { readPhonePurchaseFields } from "@/lib/phone-purchase-rules";
import {
  createPurchaseExpense,
  deletePurchaseExpense,
  updatePurchaseExpense,
  type PurchaseExpenseInput,
} from "@/lib/purchase-expenses";
import {
  createLot,
  createLotWithStamps,
  updateLot,
  deleteLot,
  removeLotItem,
  removeLotItems,
  attachItemsToLot,
  moveItemsToLot,
  moveCopiesToDocument,
  intakeStamps,
  closeLot,
  reopenLot,
  markPurchaseArrived,
  bulkUpdateLotItems,
  bulkUpdateLotItemsScoped,
  updateLotCopy,
  readLotBulkScope,
  resolveTouchedLots,
  type IntakeWriteTouched,
  type LotBulkChanges,
  type LotCopyRowFields,
} from "@/lib/lots";
import { confirmCopyApiReviews } from "@/lib/lot-copies-api";
import { addPurchasePhotos, parsePhotoChangeSet, removePurchasePhoto } from "@/lib/photos";
import { normalizeDecimalInput, roundAmount } from "@/lib/decimal-input";
import { parseFaultReductionInput } from "@/lib/fault-reduction";
import { parseValueModifierInput } from "@/lib/value-modifier";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

export type PurchaseActionState =
  | { status: "idle" }
  /** `lotIds` is set by the bulk copy writes (#1409): the lots the copies they reached sit in. */
  | { status: "success"; id?: string; lotIds?: string[] }
  | { status: "error"; message: string };

/** Create returns the new purchase's id so the caller can navigate straight to its
 * detail view (#139). */
export type CreatePurchaseActionState =
  /** `warning` (#2011): the purchase was saved but something beside it was not — its photos. */
  | { status: "success"; id: string; warning?: string }
  | { status: "error"; message: string };

/** Result of a lot-close attempt exposed to the client: success, a friendly error, or a
 * structured block naming the copies that must be fixed before the lot can close. */
export type CloseLotActionState =
  | { status: "success" }
  | { status: "error"; message: string }
  | {
      status: "blocked";
      reason: "missing-price" | "zero-weight" | "empty" | "trade-cost-pending";
      itemIds: string[];
      message: string;
    };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function str(formData: FormData, key: string): string {
  return ((formData.get(key) as string | null) ?? "").trim();
}

function optionalStr(formData: FormData, key: string): string | null {
  const v = str(formData, key);
  return v || null;
}

/** The three disposition flags an intake form can preset on its copies (#160). A flag counts
 * as on only when its field is the string "true"; absent fields default off. */
function parseDisposition(formData: FormData): {
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
} {
  return {
    inCollection: str(formData, "inCollection") === "true",
    forSale: str(formData, "forSale") === "true",
    forTrade: str(formData, "forTrade") === "true",
  };
}

/** A price string → number in whole cents precision, or `null` when blank/invalid. */
function parseMoney(raw: string): number | null {
  if (!raw) return null;
  const n = Number(normalizeDecimalInput(raw));
  if (!Number.isFinite(n) || n < 0) return null;
  return Number(roundAmount(n));
}

/** A lot's price field (#1323): a blank field is `null` — which the domain accepts only on an
 * opening balance, as *no opening value* — and anything typed must be a valid amount. `undefined`
 * means the field held something that is not one. */
function parseLotPrice(formData: FormData): number | null | undefined {
  const raw = str(formData, "price");
  if (!raw) return null;
  return parseMoney(raw) ?? undefined;
}

/** Parse the purchase header from the dialog form. The order's line items — inventory
 * lots and non-inventory expenses — are not captured here; they are managed during lot
 * intake (#121). */
function parseFields(formData: FormData): { data: PurchaseCreateInput; error?: string } {
  const purchasedAt = str(formData, "purchasedAt");
  if (!purchasedAt) return { data: {} as PurchaseCreateInput, error: "A date is required." };
  const currency = str(formData, "currency");
  if (!currency) return { data: {} as PurchaseCreateInput, error: "A currency is required." };
  const statusRaw = str(formData, "status");
  const status: PurchaseStatus = isPurchaseStatus(statusRaw) ? statusRaw : "preparing";
  const kindRaw = str(formData, "kind");
  const kind = isPurchaseKind(kindRaw) ? kindRaw : "purchase";

  // An opening balance's header is a title, a date and a currency and nothing else (#1323); the
  // domain nulls the rest whatever arrives, so only what it reads is parsed.
  if (kind === "opening_balance") {
    const title = str(formData, "title");
    if (!title) return { data: {} as PurchaseCreateInput, error: "A title is required." };
    return { data: { kind, title, purchasedAt, currency } };
  }

  return {
    data: {
      kind,
      contactId: optionalStr(formData, "contactId"),
      contactName: optionalStr(formData, "contactName"),
      platformId: optionalStr(formData, "platformId"),
      platformName: optionalStr(formData, "platformName"),
      purchasedAt,
      currency,
      shippingCost: parseMoney(str(formData, "shippingCost")),
      status,
    },
  };
}

/** The checked lot a purchase is made of (#3817): what was paid and what it was, off the form; its stamps, off the
 *  check as it stands. Null for a purchase without one. */
async function readBoughtLot(
  ownerId: string,
  collectionId: string,
  formData: FormData
): Promise<{ bought: CheckedLotBought } | { error: string } | null> {
  const checkId = str(formData, "lotCheckId");
  if (!checkId) return null;
  const price = parseMoney(str(formData, "lotPrice"));
  if (price === null) return { error: "How much was paid for the lot?" };
  const lot = await lotCheckToBuy(ownerId, collectionId, checkId);
  if (!lot) return { error: "This lot check no longer exists." };
  return { bought: { ...lot.bought, price, title: optionalStr(formData, "lotTitle") } };
}

export async function createPurchaseAction(
  collectionId: string,
  formData: FormData
): Promise<CreatePurchaseActionState> {
  const session = await getSession();
  const { data, error } = parseFields(formData);
  if (error) return { status: "error", message: error };
  try {
    const lot = await readBoughtLot(session.user.id, collectionId, formData);
    if (lot && "error" in lot) return { status: "error", message: lot.error };
    const purchase = await createPurchase(session.user.id, collectionId, data, lot?.bought);
    countUse(collectionId, used("purchase_created"));
    return { status: "success", id: purchase.id };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to create purchase. Please try again.",
    };
  }
}

export async function updatePurchaseAction(
  collectionId: string,
  purchaseId: string,
  formData: FormData
): Promise<PurchaseActionState> {
  const session = await getSession();
  const { data, error } = parseFields(formData);
  if (error) return { status: "error", message: error };
  try {
    await updatePurchase(session.user.id, collectionId, purchaseId, data);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to update purchase. Please try again.",
    };
  }
}

/** Set a purchase's delivery status inline from the detail view (#141). Only handles the
 * `preparing` / `in_transit` transitions; marking arrived has copy side-effects and goes
 * through `markPurchaseArrivedAction`. */
export async function setPurchaseStatusAction(
  collectionId: string,
  purchaseId: string,
  status: PurchaseStatus
): Promise<PurchaseActionState> {
  const session = await getSession();
  if (status === "arrived") {
    return { status: "error", message: "Use “Mark arrived” to mark a purchase arrived." };
  }
  if (status === "completed") {
    return { status: "error", message: "Use “Mark completed” to mark a purchase completed." };
  }
  try {
    await setPurchaseStatus(session.user.id, collectionId, purchaseId, status);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to update status. Please try again.",
    };
  }
}

export async function deletePurchaseAction(
  collectionId: string,
  purchaseId: string
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await deletePurchase(session.user.id, collectionId, purchaseId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to delete purchase. Please try again.",
    };
  }
}

// --- Lot lifecycle + intake (ADR-0009 §3/§5, #121) -------------------------

export async function createLotAction(
  collectionId: string,
  purchaseId: string,
  formData: FormData
): Promise<PurchaseActionState> {
  const session = await getSession();
  const price = parseLotPrice(formData);
  if (price === undefined) return { status: "error", message: "Enter a valid amount." };
  try {
    const lotId = await createLot(
      session.user.id,
      collectionId,
      purchaseId,
      price,
      optionalStr(formData, "title")
    );
    return { status: "success", id: lotId };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to add lot. Please try again.",
    };
  }
}

/** Create a lot and identify stamps into it in one step (the "add lot with stamps" flow,
 * #121). Expects the combined form: title/price plus the intake selection (stampId or
 * checklistId) and condition/certificate/location. */
export async function createLotWithStampsAction(
  collectionId: string,
  purchaseId: string,
  formData: FormData
): Promise<PurchaseActionState> {
  const session = await getSession();
  const price = parseLotPrice(formData);
  if (price === undefined) return { status: "error", message: "Enter a valid amount." };
  const conditionId = str(formData, "conditionId");
  if (!conditionId) return { status: "error", message: "A condition must be selected." };
  const stampId = optionalStr(formData, "stampId");
  const checklistId = optionalStr(formData, "checklistId");
  if (!stampId && !checklistId) {
    return { status: "error", message: "Select a stamp or a checklist to add." };
  }
  try {
    // Same as above: a lot's copies start out ordered, so the review waits for delivery.
    const { lotId, count } = await createLotWithStamps(session.user.id, collectionId, purchaseId, {
      price,
      title: optionalStr(formData, "title"),
      stampId,
      checklistId,
      conditionId,
      certificateStatusId: optionalStr(formData, "certificateStatusId"),
      locationId: optionalStr(formData, "locationId"),
      locationRef: optionalStr(formData, "locationRef"),
      photoChangeSet: parsePhotoChangeSet(formData),
      formatId: optionalStr(formData, "formatId"),
      ...parseDisposition(formData),
    });
    countUse(collectionId, used("copies_added", { how_many: count }));
    return { status: "success", id: lotId };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to add lot. Please try again.",
    };
  }
}

export async function updateLotAction(
  collectionId: string,
  lotId: string,
  formData: FormData
): Promise<PurchaseActionState> {
  const session = await getSession();
  const price = parseLotPrice(formData);
  if (price === undefined) return { status: "error", message: "Enter a valid amount." };
  try {
    await updateLot(session.user.id, collectionId, lotId, { price, title: optionalStr(formData, "title") });
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to update lot. Please try again.",
    };
  }
}

export async function deleteLotAction(
  collectionId: string,
  lotId: string
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await deleteLot(session.user.id, collectionId, lotId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to delete lot. Please try again.",
    };
  }
}

/** An expense's label and price from its dialog (#1390): both are required, and the price is an
 * amount like any other on the order. */
function parseExpense(formData: FormData): PurchaseExpenseInput | string {
  const label = str(formData, "label");
  if (!label) return "An expense needs a label.";
  const price = parseMoney(str(formData, "price"));
  if (price === null) return "Enter a valid amount.";
  return { label, price };
}

export async function createPurchaseExpenseAction(
  collectionId: string,
  purchaseId: string,
  formData: FormData
): Promise<PurchaseActionState> {
  const session = await getSession();
  const input = parseExpense(formData);
  if (typeof input === "string") return { status: "error", message: input };
  try {
    const id = await createPurchaseExpense(session.user.id, collectionId, purchaseId, input);
    return { status: "success", id };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to add expense. Please try again.",
    };
  }
}

export async function updatePurchaseExpenseAction(
  collectionId: string,
  expenseId: string,
  formData: FormData
): Promise<PurchaseActionState> {
  const session = await getSession();
  const input = parseExpense(formData);
  if (typeof input === "string") return { status: "error", message: input };
  try {
    await updatePurchaseExpense(session.user.id, collectionId, expenseId, input);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to update expense. Please try again.",
    };
  }
}

export async function deletePurchaseExpenseAction(
  collectionId: string,
  expenseId: string
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await deletePurchaseExpense(session.user.id, collectionId, expenseId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to delete expense. Please try again.",
    };
  }
}

/**
 * The collector's *Confirm* on copies the agent API added or corrected (#2551): the named copies, or
 * every marked copy of a lot. The only door that takes the marker off.
 */
export async function confirmCopyApiReviewsAction(
  collectionId: string,
  scope: { itemIds: string[] } | { lotId: string }
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await confirmCopyApiReviews(session.user.id, collectionId, scope);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to confirm. Please try again.",
    };
  }
}

export async function removeLotItemAction(
  collectionId: string,
  itemId: string
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await removeLotItem(session.user.id, collectionId, itemId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to remove copy. Please try again.",
    };
  }
}

/** Outcome of *Remove from lot…* on the selection bar (#3010): how many copies were deleted, the
 *  ones refused with the reason, and the lots they left. */
export type RemoveCopiesActionState =
  | { status: "success"; removed: number; refusals: { copy: string; reason: string }[]; lotIds: string[] }
  | { status: "error"; message: string };

/** Delete the ticked copies of a purchase (#3010) — an id list in `itemIds`, or the selection bar's
 *  scope (`scoped=true`) in the fields `readLotBulkScope` reads. */
export async function removeLotItemsAction(
  collectionId: string,
  purchaseId: string,
  formData: FormData
): Promise<RemoveCopiesActionState> {
  const session = await getSession();
  const itemIds = str(formData, "itemIds")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const copies =
    formData.get("scoped") === "true"
      ? { scope: readLotBulkScope((name) => formData.get(name)?.toString() ?? null) }
      : { itemIds };
  try {
    const result = await removeLotItems(session.user.id, collectionId, purchaseId, copies);
    return {
      status: "success",
      removed: result.removed,
      refusals: result.refused.map(({ copy, reason }) => ({ copy, reason })),
      lotIds: result.lotIds,
    };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to remove copies. Please try again.",
    };
  }
}

/** Outcome of an attach (#388). A per-copy refusal is reported, not thrown: one copy stuck on a
 * closed lot is no reason to abandon the rest of the selection. */
export type AttachCopiesActionState =
  | { status: "success"; attached: number; refusals: string[] }
  | { status: "error"; message: string };

/** Attach copies that already exist to an open lot (#388) — for a copy entered by hand before the
 * order was recorded, or one filed under the wrong purchase. `allowRelink` is set only once the
 * collector has confirmed the warning naming the purchase being left. */
export async function attachCopiesToLotAction(
  collectionId: string,
  lotId: string,
  itemIds: string[],
  allowRelink: boolean
): Promise<AttachCopiesActionState> {
  const session = await getSession();
  try {
    const result = await attachItemsToLot(session.user.id, collectionId, lotId, itemIds, { allowRelink });
    return {
      status: "success",
      attached: result.attached,
      refusals: result.refused.map((r) => r.reason),
    };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to attach copies. Please try again.",
    };
  }
}

/** Outcome of a move between lots of one purchase (#1918). Refusals are per copy and named — the
 * rest of the selection moves. `lotIds` is every lot it touched, for the screen to re-read. */
export type MoveCopiesActionState =
  | {
      status: "success";
      moved: number;
      refusals: { copy: string; reason: string }[];
      lotIds: string[];
    }
  | { status: "error"; message: string };

/** Move copies to another lot of the same purchase (#1918): the copy ids as `itemIds`, or the
 * selection bar's scope in the fields `readLotBulkScope` reads. */
export async function moveCopiesToLotAction(
  collectionId: string,
  lotId: string,
  formData: FormData
): Promise<MoveCopiesActionState> {
  const session = await getSession();
  const itemIds = str(formData, "itemIds")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const copies =
    formData.get("scoped") === "true"
      ? { scope: readLotBulkScope((name) => formData.get(name)?.toString() ?? null) }
      : { itemIds };
  try {
    const result = await moveItemsToLot(session.user.id, collectionId, lotId, copies);
    return {
      status: "success",
      moved: result.moved,
      refusals: result.refused.map(({ copy, reason }) => ({ copy, reason })),
      lotIds: result.lotIds,
    };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to move copies. Please try again.",
    };
  }
}

/** Outcome of *Move copies to…* (#2123): how many moved, every lot of this screen they left, and
 * the document and lot they went to. */
export type MoveCopiesToDocumentActionState =
  | { status: "success"; moved: number; fromLotIds: string[]; purchaseId: string; lotId: string }
  | { status: "error"; message: string };

/** Move every copy of a purchase (`sourcePurchaseId`) or of one lot (`sourceLotId`) to a lot of
 * another document (#2123): an existing open lot as `targetLotId`, or a new one on
 * `targetPurchaseId`, titled and priced from `title` and `price` as *Add lot* is. */
export async function moveCopiesToDocumentAction(
  collectionId: string,
  formData: FormData
): Promise<MoveCopiesToDocumentActionState> {
  const session = await getSession();
  const sourceLotId = optionalStr(formData, "sourceLotId");
  const sourcePurchaseId = optionalStr(formData, "sourcePurchaseId");
  const targetLotId = optionalStr(formData, "targetLotId");
  const targetPurchaseId = optionalStr(formData, "targetPurchaseId");
  const source = sourceLotId
    ? { lotId: sourceLotId }
    : sourcePurchaseId
      ? { purchaseId: sourcePurchaseId }
      : null;
  if (!source) return { status: "error", message: "Nothing to move." };
  let destination;
  if (targetLotId) {
    destination = { lotId: targetLotId };
  } else if (targetPurchaseId) {
    const price = parseLotPrice(formData);
    if (price === undefined) return { status: "error", message: "Enter a valid amount." };
    destination = { purchaseId: targetPurchaseId, title: optionalStr(formData, "title"), price };
  } else {
    return { status: "error", message: "Choose where to move the copies." };
  }
  try {
    const result = await moveCopiesToDocument(session.user.id, collectionId, source, destination);
    return {
      status: "success",
      moved: result.moved,
      fromLotIds: result.fromLotIds,
      purchaseId: result.purchaseId,
      lotId: result.lotId,
    };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to move copies. Please try again.",
    };
  }
}

/** Identify stamps into an open lot (intake, ADR-0009 §5, #121). The client sends either a
 * single `stampId` or a `checklistId` (which fans out to the stamps on it, #531), plus a
 * shared condition and optional certificate. Every created copy is `ordered` and not yet in
 * the collection; cost-basis stays pending until the lot closes. */
export async function intakeStampsAction(
  collectionId: string,
  lotId: string,
  formData: FormData
): Promise<PurchaseActionState> {
  const session = await getSession();
  const conditionId = str(formData, "conditionId");
  if (!conditionId) return { status: "error", message: "A condition must be selected." };
  const stampId = optionalStr(formData, "stampId");
  const checklistId = optionalStr(formData, "checklistId");
  if (!stampId && !checklistId) {
    return { status: "error", message: "Select a stamp or a checklist to add." };
  }
  try {
    const copies = await intakeStamps(session.user.id, collectionId, { lotId }, {
      stampId,
      checklistId,
      conditionId,
      certificateStatusId: optionalStr(formData, "certificateStatusId"),
      locationId: optionalStr(formData, "locationId"),
      locationRef: optionalStr(formData, "locationRef"),
      photoChangeSet: parsePhotoChangeSet(formData),
      formatId: optionalStr(formData, "formatId"),
      ...parseDisposition(formData),
    });
    countUse(collectionId, used("copies_added", { how_many: copies.length }));
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to add copies. Please try again.",
    };
  }
}

export async function closeLotAction(
  collectionId: string,
  lotId: string
): Promise<CloseLotActionState> {
  const session = await getSession();
  try {
    const result = await closeLot(session.user.id, collectionId, lotId);
    if (result.ok) return { status: "success" };
    // A trade lot's block is about somebody else's order, so the domain names it (#644) — there is
    // nothing this layer could add that would not be a second wording of the same refusal.
    const message =
      result.message ??
      (result.reason === "missing-price"
        ? `Cannot close: ${result.itemIds.length} cop${result.itemIds.length === 1 ? "y lacks" : "ies lack"} a primary-catalog price for their condition. Add the catalog price, or fix the copy.`
        : result.reason === "zero-weight"
          ? "Cannot close: the lot has a cost to split but every copy has a zero catalog price."
          : "Cannot close an empty lot. Identify at least one copy first.");
    return { status: "blocked", reason: result.reason, itemIds: result.itemIds, message };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to close lot. Please try again.",
    };
  }
}

export async function reopenLotAction(
  collectionId: string,
  lotId: string
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await reopenLot(session.user.id, collectionId, lotId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to reopen lot. Please try again.",
    };
  }
}

/** Mark a purchase arrived: status → arrived, its `ordered` copies → `to_sort`, and (when a
 * location is chosen) file every order copy into it (#121). */
export async function markPurchaseArrivedAction(
  collectionId: string,
  purchaseId: string,
  formData: FormData
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await markPurchaseArrived(session.user.id, collectionId, purchaseId, {
      locationId: optionalStr(formData, "locationId"),
    });
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to mark arrived. Please try again.",
    };
  }
}

/** Mark an arrived purchase, or an opening balance, completed — its sorting is done (#1449,
 * #1461). Whatever is still left was stated on the screen before this was sent; it is never a
 * refusal. */
export async function markPurchaseCompletedAction(
  collectionId: string,
  purchaseId: string
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await markPurchaseCompleted(session.user.id, collectionId, purchaseId);
    countUse(collectionId, used("purchase_completed"));
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to mark completed. Please try again.",
    };
  }
}

/**
 * Start a purchase on the phone (#2006, ADR-0072): seller, amount and currency, date, and optionally
 * the stamps bought and a description. The rules of what it writes are `startPurchaseOnPhone`'s.
 */
export async function startPhonePurchaseAction(
  collectionId: string,
  formData: FormData
): Promise<CreatePurchaseActionState> {
  const session = await getSession();
  const read = readPhonePurchaseFields(
    {
      sellerContactId: str(formData, "sellerContactId"),
      sellerName: str(formData, "sellerName"),
      amount: str(formData, "amount"),
      currency: str(formData, "currency"),
      purchasedAt: str(formData, "purchasedAt"),
      description: str(formData, "description"),
      stampIds: formData.getAll("stampId").map(String),
      photoUploadIds: formData.getAll("photoUploadId").map(String),
      lotCheckId: str(formData, "lotCheckId"),
    },
    new Date().toISOString().slice(0, 10)
  );
  if ("error" in read) return { status: "error", message: read.error };
  try {
    const { id, photoError } = await startPurchaseOnPhone(session.user.id, collectionId, read.input);
    countUse(collectionId, used("purchase_created"));
    return photoError ? { status: "success", id, warning: photoError } : { status: "success", id };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to start the purchase. Please try again.",
    };
  }
}

/** *Done at the desk* (#2006): take the *started on the phone — to complete* mark off a purchase. */
export async function markPurchaseDoneAtDeskAction(
  collectionId: string,
  purchaseId: string
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await markPurchaseDoneAtDesk(session.user.id, collectionId, purchaseId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to take the mark off. Please try again.",
    };
  }
}

/** Write, rewrite or clear an intake document's note (#2378); a blank one clears it. */
export async function setPurchaseNoteAction(
  collectionId: string,
  purchaseId: string,
  note: string
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await setPurchaseNote(session.user.id, collectionId, purchaseId, note);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to save the note. Please try again.",
    };
  }
}

/** Add photos to a purchase (#2011): staged uploads, from the phone's camera or the desk's picker. */
export async function addPurchasePhotosAction(
  collectionId: string,
  purchaseId: string,
  uploadIds: string[]
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await addPurchasePhotos(session.user.id, collectionId, purchaseId, uploadIds);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to add the photos. Please try again.",
    };
  }
}

/** Remove one of a purchase's photos (#2011). */
export async function removePurchasePhotoAction(
  collectionId: string,
  purchaseId: string,
  photoId: string
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await removePurchasePhoto(session.user.id, collectionId, purchaseId, photoId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to remove the photo. Please try again.",
    };
  }
}

/** Move a completed purchase back to arrived, or an opening balance back in progress (#1449, #1461). */
export async function reopenCompletedPurchaseAction(
  collectionId: string,
  purchaseId: string
): Promise<PurchaseActionState> {
  const session = await getSession();
  try {
    await reopenCompletedPurchase(session.user.id, collectionId, purchaseId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to move the order back. Please try again.",
    };
  }
}

/** Bulk sorting change over a set of copies (#121): file them into a location and/or mark
 * them sorted. `itemIds` is a comma-separated list; `locationId` present (even blank = clear)
 * applies a location change; `markSorted=true` moves not-yet-sorted copies to delivered. */
/** Parse the shared bulk-change fields (location / delivery / disposition / mark-sorted) off a
 * form, present in both the id-list and scoped bulk actions. */
function parseBulkChanges(formData: FormData): LotBulkChanges {
  const changes: LotBulkChanges = {};
  // A present `locationId` field (even empty) signals a location change; absent means leave it.
  if (formData.has("locationId")) changes.locationId = optionalStr(formData, "locationId");
  // The ref card's identifier, written in the same act as the filing (#565). Present-but-empty clears it,
  // which is how a card is taken off a batch that no longer sits on one.
  if (formData.has("locationRef")) changes.locationRef = optionalStr(formData, "locationRef");
  const deliveryState = optionalStr(formData, "deliveryState");
  if (deliveryState) changes.deliveryState = deliveryState;
  // A present disposition field (value "true"/"false") signals a flag change; absent leaves it.
  if (formData.has("inCollection")) changes.inCollection = str(formData, "inCollection") === "true";
  if (formData.has("forSale")) changes.forSale = str(formData, "forSale") === "true";
  if (formData.has("forTrade")) changes.forTrade = str(formData, "forTrade") === "true";
  if (str(formData, "markSorted") === "true") changes.markSorted = true;
  // The disposition's own "leave as is" (#274): no flag fields are sent, and the mark-sorted
  // default of `inCollection` is suppressed.
  if (str(formData, "keepDisposition") === "true") changes.keepDisposition = true;
  // The three identity axes (#723). Condition has no "none" — a copy is always in some grade — so
  // an empty field is read as *no opinion* rather than as a value; the other two follow the
  // location's rule, where present-but-empty is the null value (no certificate, single).
  const conditionId = optionalStr(formData, "conditionId");
  if (conditionId) changes.conditionId = conditionId;
  if (formData.has("certificateStatusId")) {
    changes.certificateStatusId = optionalStr(formData, "certificateStatusId");
  }
  if (formData.has("formatId")) changes.formatId = optionalStr(formData, "formatId");
  // The tags the pass puts on and takes off (#1181), each a comma-separated list of ids. Two
  // fields rather than one, because this axis is the only one that is not *a value the copies now
  // have*: a copy carries any number of tags, so the change is stated as what to add and what to
  // remove, and everything unnamed is left alone.
  const addTagIds = idList(formData, "addTagIds");
  if (addTagIds.length > 0) changes.addTagIds = addTagIds;
  const removeTagIds = idList(formData, "removeTagIds");
  if (removeTagIds.length > 0) changes.removeTagIds = removeTagIds;
  // The faults the pass puts on and takes off (#1557), the tags' shape: a copy carries any number.
  const addFaultIds = idList(formData, "addFaultIds");
  if (addFaultIds.length > 0) changes.addFaultIds = addFaultIds;
  const removeFaultIds = idList(formData, "removeFaultIds");
  if (removeFaultIds.length > 0) changes.removeFaultIds = removeFaultIds;
  // The value reduction for faults (#1560): present-but-empty clears it, the location's rule. A
  // value that does not parse is refused with its own sentence rather than written as a clear.
  if (formData.has("faultReductionPercent")) {
    const reduction = parseFaultReductionInput(str(formData, "faultReductionPercent"));
    if (!reduction.ok) throw new Error(reduction.message);
    changes.faultReductionPercent = reduction.value;
  }
  // The value modifier (#2357), the reduction's rule: present with both figures empty clears it.
  if (formData.has("valueModifierPercent")) {
    const modifier = parseValueModifierInput(
      str(formData, "valueModifierPercent"),
      str(formData, "valueModifierAmount"),
      str(formData, "valueModifierNote")
    );
    if (!modifier.ok) throw new Error(modifier.message);
    changes.valueModifier = modifier.value;
  }
  return changes;
}

/** A comma-separated id field off a form, empties dropped. */
function idList(formData: FormData, name: string): string[] {
  return str(formData, name)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function bulkUpdateLotItemsAction(
  collectionId: string,
  formData: FormData
): Promise<PurchaseActionState> {
  const session = await getSession();
  const itemIds = str(formData, "itemIds")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (itemIds.length === 0) {
    return { status: "error", message: "No copies selected." };
  }
  try {
    // Sent by the purchase's own screen, so a move it makes names the purchase (#2277); the Copies
    // list's Bulk edit sends none.
    const purchaseId = str(formData, "purchaseId");
    const { lotIds } = await bulkUpdateLotItems(
      session.user.id,
      collectionId,
      itemIds,
      parseBulkChanges(formData),
      purchaseId ? { source: "purchase", sourceId: purchaseId } : { source: "bulk_edit" }
    );
    return { status: "success", lotIds };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to update copies. Please try again.",
    };
  }
}

/** One copy's edit from its own row on the intake screen (#2262): the same change fields as
 * {@link bulkUpdateLotItemsAction}, answered with the row's fields as they now stand. */
export async function updateLotCopyAction(
  collectionId: string,
  itemId: string,
  formData: FormData
): Promise<
  | { status: "success"; copy: LotCopyRowFields; lotIds: string[] }
  | { status: "error"; message: string }
> {
  const session = await getSession();
  try {
    const { lotIds, copy } = await updateLotCopy(
      session.user.id,
      collectionId,
      itemId,
      parseBulkChanges(formData)
    );
    return { status: "success", copy, lotIds };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to update the copy. Please try again.",
    };
  }
}

/** Bulk-update every copy a server-resolved scope holds, so a selection covering whole issue
 * groups or a whole lot is correct for lots with more copies than one loaded page (#172/#571).
 * Change fields are the same as {@link bulkUpdateLotItemsAction}. */
export async function bulkUpdateLotItemsScopedAction(
  formData: FormData
): Promise<PurchaseActionState> {
  const session = await getSession();
  const collectionId = str(formData, "collectionId");
  if (!collectionId) {
    return { status: "error", message: "Missing collection." };
  }
  const scope = readLotBulkScope((name) => formData.get(name)?.toString() ?? null);
  if (!scope.lotId && !scope.purchaseId) {
    return { status: "error", message: "No lot selected." };
  }
  try {
    const { lotIds } = await bulkUpdateLotItemsScoped(
      session.user.id,
      collectionId,
      scope,
      parseBulkChanges(formData)
    );
    return { status: "success", lotIds };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to update copies. Please try again.",
    };
  }
}

/** Which lots of this order a write on its screen touched (#1409), so the screen re-reads those
 *  and leaves the rest alone — see `resolveTouchedLots`. */
export async function resolveTouchedLotsAction(
  collectionId: string,
  purchaseId: string,
  touched: IntakeWriteTouched
): Promise<{ status: "success"; lotIds: string[] } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    return {
      status: "success",
      lotIds: await resolveTouchedLots(session.user.id, collectionId, purchaseId, touched),
    };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to read what changed.",
    };
  }
}
