// What the intake step's catalogue-value field is holding, and the one rule that decides whether it
// is worth writing (#593).
//
// Pure — no DOM, no React, no Prisma — and separate from the field that draws it for the reason
// `tile-photo-roles.ts` is separate from the list it filters: the rule is what must not drift, and
// it is the thing worth a test rather than a screen.

import { settlePriceMarkInput } from "./catalog-price-mark";
import { normalizeDecimalInput } from "./decimal-input";
import type { VariantPriceRestriction } from "./variant-prices";

/** What the field is holding, read by the intake dialog's submit. */
export interface IntakeCatalogValue {
  /** The primary catalogue the figure would land on (its latest edition), or null when the stamp's
   * area has none — in which case there is no field on screen either. */
  catalogNameId: string | null;
  /** That catalogue's currency, the figure's own (#2398); null with no catalogue. Read only by the
   *  intake step, so a checklist run's cells leave it out. */
  currency?: string | null;
  /** Exactly what is in the input. Blank is the ordinary case, not a missing answer: the paper
   * catalogue is not always to hand, and this step must never start blocking on it. */
  amount: string;
  /** What is already on file for the chosen condition × certificate, at the single, so an untouched
   * prefill is not written back as though it were an edit. */
  recorded: string | null;
  /**
   * Still reading the context for the axes currently chosen.
   *
   * A submit while this is true must write **nothing**: the figure on screen belongs to the answer
   * that has just been left, and writing it would be exactly the silent reassignment onto a newly
   * chosen condition that #593 exists to prevent.
   */
  loading: boolean;
}

export const EMPTY_INTAKE_CATALOG_VALUE: IntakeCatalogValue = {
  catalogNameId: null,
  currency: null,
  amount: "",
  recorded: null,
  loading: false,
};

/**
 * The one entry to write, or **null when there is nothing to write** — which is most intakes.
 *
 * Three ways to be nothing, and they are different: no catalogue to write to, a blank field (the
 * ordinary case), and a prefill nobody changed. That last one is compared as a **number** rather
 * than as text: the recorded value arrives as `12.00`, a collector who retypes it as `12` or `12,00`
 * has changed nothing, and a textual comparison would send a pointless write on every intake of an
 * already-priced stamp.
 */
export function catalogValueEntry(
  value: IntakeCatalogValue
): { catalogNameId: string; amount: string } | null {
  const amount = value.amount.trim();
  if (!value.catalogNameId || amount === "" || value.loading) return null;
  if (value.recorded != null) {
    // A mark typed again (`-` over a recorded `—`, #1615) is unchanged too.
    const mark = settlePriceMarkInput(amount);
    if (mark !== null && mark === settlePriceMarkInput(value.recorded)) return null;
    const typed = Number(normalizeDecimalInput(amount));
    // An unparseable figure is *not* silently treated as unchanged — the action is the one place
    // that judges an amount, and it refuses with a message the collector can act on.
    if (Number.isFinite(typed) && typed === Number(value.recorded)) return null;
  }
  return { catalogNameId: value.catalogNameId, amount };
}

/**
 * What the value is keyed on — a change to either part of it re-reads, and drops what was typed.
 *
 * The stamp is in it beside the two chosen axes, because the intake dialog is re-used for the
 * next pick without unmounting, and a catalogue price is a fact about a stamp before it is a fact
 * about a condition.
 *
 * **The chosen format is deliberately not in the key**, and this figure is always the *single's*
 * price whatever format the copy is being filed as. A paper catalogue quotes singles; the block of
 * four the collector happens to be holding is not a separate quotation, it is that figure times the
 * format's factor, which is exactly how `pickFormatCatalogPrice` values a non-single copy. Filing
 * the figure under the chosen format instead would write a block's row from a single's quotation and
 * then stop the factor from ever applying. It is also what the quick-CV dialog on a copy row
 * already does, and the two surfaces write the same fact, so they must write it to the same row.
 */
export function catalogValueSubjectKey(
  stampId: string,
  conditionId: string,
  certificateStatusId: string
): string {
  return `${stampId}|${conditionId}|${certificateStatusId}`;
}

/**
 * The axes an **umbrella's** variant price grid is narrowed to when it is opened from the intake
 * step (#1317): the condition, certificate and format the step is currently answering, in the
 * grid's own vocabulary — blank is *no certificate* and *single*, the axes' nulls, not "unset".
 *
 * Unlike the one figure above, the **format is one of them**. The field files a single's quotation
 * whatever the format; the grid is #633's narrowing, which fixes all three axes of the copy in hand,
 * and on a multiple's tab it draws the single-derived figures as placeholders rather than writing
 * them. Null until a condition is chosen: a grid narrowed to no condition has no column to draw.
 */
export function variantGridRestriction(
  conditionId: string,
  certificateStatusId: string,
  formatId: string
): VariantPriceRestriction | null {
  if (!conditionId) return null;
  return {
    conditionId,
    certificateStatusId: certificateStatusId || null,
    formatId: formatId || null,
  };
}

/** One catalogue value already on file for the stamp, as the quick-price context reports it
 * (`QuickCatalogPriceReference`) — only the parts the intake step's *on file* list reads (#3115). */
export interface CatalogValueOnFile {
  catalogNameId: string;
  editionYear: number;
  price: string;
  mark: string | null;
  currency: string;
  isTarget: boolean;
  sameAxes: boolean;
}

/**
 * The values on file the intake step lists under its field (#3115), split the way the list draws
 * them: those for the condition × certificate being answered (at the single) first, then the rest.
 *
 * The row the field itself reads — the primary catalogue's latest edition on the same axes — is left
 * out: it is already in the input, prefilled, so listing it would offer to type a figure over itself.
 * Order within each part is the context's, newest edition first.
 */
export function splitValuesOnFile<T extends CatalogValueOnFile>(
  values: readonly T[],
  primaryCatalogNameId: string
): { same: T[]; other: T[] } {
  const same: T[] = [];
  const other: T[] = [];
  for (const v of values) {
    if (v.isTarget && v.catalogNameId === primaryCatalogNameId) continue;
    (v.sameAxes ? same : other).push(v);
  }
  return { same, other };
}

/**
 * Whether a value on file can be typed into the field by *Use* (#3115). The field writes the
 * primary catalogue in its own currency, so a figure in another currency is shown for reference
 * only — copying 12 EUR in as 12 PLN would be a wrong number that looks right. A mark (`-`, `?`)
 * says the catalogue gives no price, which carries no currency, so it can always be taken.
 */
export function canUseValueOnFile(
  value: Pick<CatalogValueOnFile, "mark" | "currency">,
  fieldCurrency: string
): boolean {
  return value.mark != null || value.currency === fieldCurrency;
}
