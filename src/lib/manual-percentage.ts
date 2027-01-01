// A catalogue's manual percentage as it is typed, shown and stored (#3773). Pure, no Prisma import. How it
// enters an estimate is `realization-ratio.ts`'s.

/**
 * **The manual figure is a percent of catalogue wherever a person meets it** (#3773): what a stamp
 * sells for as a share of its catalogue price, `15` for 15%. The column keeps what it has held since
 * #1828, the divisor *catalogue ÷ realised*, with enough places that a percent of two decimals
 * survives the way there and back. So the values typed as divisors kept their exact meaning.
 */
const MIN_CATALOGUE_PERCENT = 0.01;
const MAX_CATALOGUE_PERCENT = 10000;

/**
 * A manual percentage as typed into the catalogue settings (#3773): blank is *none* (null), a decimal
 * comma is accepted beside a point and a `%` after the number, and anything else is `"invalid"`,
 * never silently clamped. Two decimal places.
 */
export function parseCataloguePercent(raw: string): number | null | "invalid" {
  const trimmed = raw.trim().replace(/\s*%$/, "");
  if (trimmed === "") return raw.trim() === "" ? null : "invalid";
  if (!/^\d+([.,]\d+)?$/.test(trimmed)) return "invalid";
  const value = Math.round(Number(trimmed.replace(",", ".")) * 100) / 100;
  if (value < MIN_CATALOGUE_PERCENT || value > MAX_CATALOGUE_PERCENT) return "invalid";
  return value;
}

/** A stored factor as the percent the collector reads: `15` → `6.67`. */
export function percentOfFactor(factor: number): number {
  return Math.round(10000 / factor) / 100;
}

/**
 * The factor to store for a typed percent. Where the percent is the one `stored` is already shown
 * as, that is `stored` itself: a pane saved for another field would otherwise round 15 to the
 * divisor of 6.67% and move every estimate by a little.
 */
export function factorOfPercent(percent: number, stored: number | null = null): number {
  return stored !== null && percentOfFactor(stored) === percent ? stored : 100 / percent;
}

/** The largest factor a page from before #3773 could send. */
const MAX_CATALOGUE_FACTOR = 9999.99;

/**
 * A manual **factor**, which only a page opened before #3773 still sends: blank is *none* (null), a decimal
 * comma is accepted beside a point, and anything that is not a positive number the column can hold
 * is `"invalid"` — never silently clamped, since a factor is a claim the collector is making.
 * Rounded to two places.
 */
export function parseCatalogueFactor(raw: string): number | null | "invalid" {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (!/^\d+([.,]\d+)?$/.test(trimmed)) return "invalid";
  const value = Math.round(Number(trimmed.replace(",", ".")) * 100) / 100;
  if (!(value > 0) || value > MAX_CATALOGUE_FACTOR) return "invalid";
  return value;
}

/**
 * The manual figure as it arrives (#3773): the percent the collector typed, or the divisor a page opened
 * before the percent existed still sends. Null is none.
 */
export type ManualShare = { percent: number } | { factor: number } | null;

/**
 * The manual figure out of a form's two fields. A page opened before #3773 has no percent field and sends
 * the divisor it still shows: read as what it was typed as, never as a percent. With neither field the
 * answer is undefined, which leaves the stored figure as it is.
 */
export function parseManualShare(fields: {
  percent: string | null;
  factor: string | null;
}): ManualShare | undefined | "invalid" {
  if (fields.percent !== null) {
    const percent = parseCataloguePercent(fields.percent);
    return typeof percent === "number" ? { percent } : percent;
  }
  if (fields.factor === null) return undefined;
  const factor = parseCatalogueFactor(fields.factor);
  return typeof factor === "number" ? { factor } : factor;
}
