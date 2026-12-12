"use client";

import { StalePriceIcon } from "@/app/c/[collectionSlug]/shared/stale-price-icon";
import { createContext, Fragment, useContext } from "react";
import { COLNECT_STRIP_COLUMN, ColnectPriceCellsEmpty } from "../prepare/prepare-colnect-market";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { describeCostGaps, describeCostMarks, describeMissingCost, type CostGaps } from "@/lib/offer-cost";
import {
  describeCatalogueSource,
  describeEstimateBasis,
  describeEstimateNote,
  describeMarketTrendNote,
  describePartialEstimate,
  FALLBACK_ESTIMATE_HINT,
  formatPriceMargin,
  isStatedSource,
  marginSign,
  offerPriceRows,
  PRICE_SCALE_LABEL,
  priceScale,
  priceVsOwn,
  priceZones,
  restsOnFallback,
  type OfferPriceFigureSummary,
  type OfferPriceRow,
  type OfferPriceRowKey,
  type PriceMargin,
  type PriceScaleKey,
  type PriceScaleZoneKey,
  type PriceZone,
} from "@/lib/offer-price-table";
import { trendStatement } from "@/lib/price-trend";
import { describeLastSaleNote, isoDay, type EarlierOffers, type LastSale } from "@/lib/earlier-offers-rules";

/** The `OfferDetail` fields the table reads. */
export interface OfferPriceTableOffer {
  currency: string;
  baseCurrency: string;
  /** The offer's own price; `0.00` while it has none. */
  price: string;
  priceBase: string | null;
  platformName: string;
  platformMinimumPrice: string | null;
  suggestedPrice: string | null;
  suggestedEstimate: OfferPriceFigureSummary["suggestedEstimate"];
  /** No Estimated, but some set has an estimate for only some of its stamps (#3047). Absent reads as
   *  none. */
  estimatePartial?: OfferPriceFigureSummary["estimatePartial"];
  catalogPrice: string | null;
  catalogNames: string[];
  catalogUnpricedSets: number;
  catalogFaultReducedCount: number;
  /** Copies behind the catalogue figure read from an older catalogue edition (#3070), of how many.
   *  Absent reads as none. */
  catalogOlderEditionCount?: number;
  catalogPricedCopies?: number;
  catalogFullPrice: string | null;
  marketPrice: { amount: string; valuedSets: number; copies: number; noEvidenceCopies: number } | null;
  marketUnconvertible: boolean;
  /** Market brought to today by the price trend (#2461); null when no trend applies. */
  marketTrendPrice: OfferPriceFigureSummary["marketTrendPrice"];
  costPrice: string | null;
  costUnconvertible: boolean;
  setsTotals: { setCount: number; copyCount: number; costEstimated: boolean; costOpening: boolean; costGaps: CostGaps };
  /** The two *Last sale* rows' figures (#2521); absent on a surface that does not draw them. */
  earlierOffers?: Pick<EarlierOffers, "lastSale" | "lastSaleUnconvertible">;
}

const MUTED: React.CSSProperties = { color: "var(--color-text-muted)" };

/** The Catalogue figure's older-edition marker (#3070): drawn when any copy behind it is read from an
 *  older catalogue edition, its hover saying how many. */
function CatalogueOlderEdition({ offer }: { offer: OfferPriceTableOffer }) {
  const count = offer.catalogOlderEditionCount ?? 0;
  if (count === 0 || offer.catalogPrice === null) return null;
  return (
    <span style={{ marginLeft: "0.3rem" }}>
      <StalePriceIcon count={count} of={offer.catalogPricedCopies} />
    </span>
  );
}
/** A missing catalogue value that can be typed from here (#2220): the gap's amber, as a link. */
const FILL_LINK: React.CSSProperties = {
  padding: 0,
  background: "none",
  border: "none",
  font: "inherit",
  color: "var(--color-warning)",
  textDecoration: "underline",
  textUnderlineOffset: "2px",
  cursor: "pointer",
};
const HEADING: React.CSSProperties = { ...MUTED, fontWeight: 500, justifySelf: "end" };

/** A margin's colour, by its sign: a profit green, a loss the warning colour, nothing muted — for
 *  *Profit over cost* and *Your price vs* alike (#2477). */
function marginColor(margin: PriceMargin | null): string {
  const sign = margin ? marginSign(margin) : 0;
  return sign < 0 ? "var(--color-warning)" : sign > 0 ? "var(--color-success)" : "var(--color-text-muted)";
}

/** How many trends the Market trend tooltip names before it counts the rest. */
const TRENDS_NAMED = 3;

const sets = (n: number) => `${n} set${n === 1 ? "" : "s"}`;
const copies = (n: number) => `${n} cop${n === 1 ? "y" : "ies"}`;

/** What each figure is, for the hover on its name. Every one is per set, since a buyer takes one
 *  set; what a figure rests on beyond its bracketed note — the ratio's bucket and sample, the sets it
 *  leaves out — is said here and not on the row (#1839). */
function about(row: OfferPriceRow, offer: OfferPriceTableOffer, ownLabel: string, editable: boolean): string {
  const setCount = offer.setsTotals.setCount;
  switch (row.key) {
    case "minimum":
      return row.amount === null
        ? `${offer.platformName} has no minimum price set`
        : `The lowest ${offer.platformName} is worth listing on, set on the platform`;
    case "catalogue": {
      const parts = ["Average catalogue value per set, in this offer's currency"];
      const source = describeCatalogueSource(offer.catalogNames);
      if (source) parts.push(source);
      if (offer.catalogUnpricedSets > 0) parts.push(`${sets(offer.catalogUnpricedSets)} unpriced`);
      if (offer.catalogFaultReducedCount > 0 && offer.catalogFullPrice) {
        parts.push(
          `${copies(offer.catalogFaultReducedCount)} lowered for faults; ${offer.catalogFullPrice} ${offer.currency} without the reductions`
        );
      }
      return parts.join(" — ");
    }
    case "estimated": {
      const parts = ["The suggested price: catalogue value × the realisation ratio learned from recorded results, per set"];
      const estimate = offer.suggestedEstimate;
      const partial = offer.estimatePartial ?? null;
      if (estimate) {
        parts.push(describeEstimateBasis(estimate.source));
        if (estimate.valuedSets < setCount) parts.push(`${estimate.valuedSets} of ${sets(setCount)}`);
        if (estimate.partialSets) {
          parts.push(`${sets(estimate.partialSets)} left out: some of their stamps have no catalogue value`);
        }
        if (restsOnFallback(estimate.source)) parts.push(FALLBACK_ESTIMATE_HINT);
      } else if (row.amount === null && partial) {
        // A set some of whose stamps have no catalogue value has no Estimated (#3047); what the others
        // come to is said, and is not a price.
        parts.push(
          `No estimate: only ${describePartialEstimate(partial)} have a catalogue value, which come to ${partial.amount} ${offer.currency} per set — fill in the missing catalogue values`
        );
      }
      return parts.join(" — ");
    }
    case "market": {
      if (row.amount === null) {
        return offer.marketUnconvertible
          ? `Recorded results exist, but no rate converts them into ${offer.currency}`
          : "No recorded results for these copies yet";
      }
      const market = offer.marketPrice!;
      const without = market.noEvidenceCopies > 0 ? `; ${copies(market.noEvidenceCopies)} without any` : "";
      return `What recorded results paid per set — ${copies(market.copies)} with results${without}`;
    }
    case "marketTrend": {
      const trend = offer.marketTrendPrice!;
      const parts = [
        "What recorded results paid per set, each result brought to today by its stamp's price trend — Market is the plain median",
      ];
      if (trend.trendedCopies < trend.copies) {
        parts.push(`${trend.trendedCopies} of ${copies(trend.copies)} with results trended, the rest at their median`);
      }
      const shown = trend.trends.slice(0, TRENDS_NAMED).map(trendStatement);
      const more = trend.trends.length - shown.length;
      parts.push(more > 0 ? `${shown.join("; ")}; ${more} more` : shown.join("; "));
      return parts.join(" — ");
    }
    case "lastSalePlatform":
    case "lastSaleAny": {
      const any = row.key === "lastSaleAny";
      const where = any ? "on any platform" : `on ${offer.platformName}`;
      const sale = offer.earlierOffers?.lastSale[any ? "any" : "platform"] ?? null;
      if (row.amount === null || !sale) {
        return offer.earlierOffers?.lastSaleUnconvertible[any ? "any" : "platform"]
          ? `These stamps in this condition sold ${where}, but no rate converts the amount into ${offer.currency}`
          : `No earlier offer of these stamps in this condition has sold ${where}`;
      }
      return [
        `What these stamps in this condition last sold for ${where}, per set — what the sale recorded, not the listed price`,
        describeLastSaleSources(sale, setCount),
      ]
        .filter(Boolean)
        .join(" — ");
    }
    case "cost": {
      const parts = ["What the copies cost per set"];
      if (offer.setsTotals.costEstimated) parts.push("partly an estimate, while their lot is open");
      if (offer.setsTotals.costOpening) {
        parts.push("including the opening values of copies from an opening balance, which were never money spent");
      }
      // A missing cost's why is its note; a figure's tooltip names the copies it leaves out.
      const gaps = row.amount === null ? [] : describeCostGaps(offer.setsTotals.costGaps);
      if (gaps.length > 0) parts.push(`left out: ${gaps.join(", ")}`);
      return parts.join(" — ");
    }
    case "own":
      return editable ? `${ownLabel} — click it to change it` : ownLabel;
  }
}

/** The short note in brackets after a row's name (#1839): what the figure is, and nothing more. Since
 *  #1843 only Estimated, Cost and the offer's own price carry one; the catalogue's book and Market's
 *  reason for being empty are the tooltip's. A Cost with no figure says why instead (#2333, #2436). */
function note(row: OfferPriceRow, offer: OfferPriceTableOffer): { text: string; warn: boolean } | null {
  switch (row.key) {
    case "estimated":
      if (row.amount === null && offer.estimatePartial) {
        // Partial (#3047): the stamps that have an estimate, never drawn as the price.
        return {
          text: `partial: ${offer.estimatePartial.amount} for ${describePartialEstimate(offer.estimatePartial)}`,
          warn: true,
        };
      }
      return offer.suggestedEstimate
        ? {
            // A fallback-based estimate says so on the row (#3049), not only in its hover.
            text: restsOnFallback(offer.suggestedEstimate.source)
              ? `${describeEstimateNote(offer.suggestedEstimate.ratio)}, fallback`
              : describeEstimateNote(offer.suggestedEstimate.ratio),
            // An estimate resting on a figure the collector typed must never read as learned (#1828).
            warn: isStatedSource(offer.suggestedEstimate.source),
          }
        : null;
    case "marketTrend":
      return offer.marketTrendPrice ? { text: describeMarketTrendNote(offer.marketTrendPrice.trends), warn: false } : null;
    case "lastSalePlatform":
    case "lastSaleAny": {
      const any = row.key === "lastSaleAny";
      const sale = offer.earlierOffers?.lastSale[any ? "any" : "platform"] ?? null;
      return row.amount !== null && sale ? { text: describeLastSaleNote(sale, any), warn: false } : null;
    }
    case "cost": {
      // A missing cost says why (#2333, #2436); a figure says what is under it — an estimate, opening values.
      if (row.amount === null) {
        const why = describeMissingCost({
          unconvertible: offer.costUnconvertible ? { from: offer.baseCurrency, to: offer.currency } : null,
          gaps: offer.setsTotals.costGaps,
          copyCount: offer.setsTotals.copyCount,
        });
        return why.length > 0 ? { text: why.join(", "), warn: true } : null;
      }
      const marks = describeCostMarks({
        estimated: offer.setsTotals.costEstimated,
        opening: offer.setsTotals.costOpening,
      });
      return marks ? { text: marks, warn: false } : null;
    }
    case "own":
      return offer.priceBase ? { text: `≈ ${offer.priceBase} ${offer.baseCurrency}`, warn: false } : null;
    default:
      return null;
  }
}

const NAME: Record<Exclude<OfferPriceRowKey, "own">, string> = {
  minimum: "Minimum",
  catalogue: "Catalogue",
  estimated: "Estimated",
  market: "Market",
  marketTrend: "Market trend",
  lastSalePlatform: "Last sale · this platform",
  lastSaleAny: "Last sale · any platform",
  cost: "Cost",
};

/** The sales behind a *Last sale* figure, for its tooltip — each offer, platform, date and amount, and
 *  how many of the offer's sets have one where the sets differ. */
function describeLastSaleSources(sale: LastSale, setCount: number): string {
  const each = sale.sources.map((s) => `#${s.offerNo} on ${s.platformName}, ${isoDay(s.soldAt)}: ${s.amount}`);
  const parts = [each.join("; ")];
  if (sale.valuedSets < setCount) parts.push(`${sale.valuedSets} of ${sets(setCount)}`);
  return parts.join(" — ");
}

/** The table's rows for `offer` — its own price the saved one — so the price table and the Colnect
 *  market's zones (#2523) read the same figures. */
function offerTableRows(offer: OfferPriceTableOffer) {
  return withPartialEstimate(offer, offerPriceRows({
    minimum: offer.platformMinimumPrice,
    catalogue: offer.catalogPrice,
    estimated: offer.suggestedPrice,
    market: offer.marketPrice?.amount ?? null,
    marketTrend: offer.marketTrendPrice?.amount ?? null,
    lastSalePlatform: offer.earlierOffers ? (offer.earlierOffers.lastSale.platform?.amount ?? null) : undefined,
    lastSaleAny: offer.earlierOffers ? (offer.earlierOffers.lastSale.any?.amount ?? null) : undefined,
    cost: offer.costPrice,
    own: offer.price === "0.00" ? null : offer.price,
  }));
}

/** The rows with an Estimated row drawn empty where there is only a partial estimate (#3047), so the
 *  table says why there is no suggestion rather than leaving the row out as though nothing were known. */
function withPartialEstimate(offer: OfferPriceTableOffer, rows: OfferPriceRow[]): OfferPriceRow[] {
  if (!offer.estimatePartial || rows.some((row) => row.key === "estimated")) return rows;
  const at = rows.findIndex((row) => row.key !== "minimum" && row.key !== "catalogue");
  const empty: OfferPriceRow = { key: "estimated", amount: null, margin: null };
  return at === -1 ? [...rows, empty] : [...rows.slice(0, at), empty, ...rows.slice(at)];
}

/** The offer's price zones (#2497) in prices, for the Colnect market's strips to tint their axes in
 *  (#2523) — worked out once for the offer, the zones the price scale draws. */
export function offerPriceZones(offer: OfferPriceTableOffer): PriceZone[] {
  return priceZones(offerTableRows(offer));
}

/**
 * The offer's price area as a small table (#1829), made to read without its tooltips (#1839): headed
 * columns — the row's name with a short note in brackets, *Price*, *Profit over cost*, and since #2477
 * *Your price vs* (the offer's own price against each row's, {@link priceVsOwn}) — the
 * platform's minimum, the catalogue value, Estimated value (the suggestion), what the market paid,
 * Market trend under Market when a price trend applies (#2461), what the same stamps last sold for on
 * this platform and on any (#2521, drawn where the offer carries them), what the copies cost, and the
 * offer's own price last. Every figure is per set and in the offer's
 * currency. A figure that does not exist is left out (#1184), except Minimum and Market, drawn `—`
 * (#1843), and the offer's own price, which is where it is set.
 *
 * Every figure in the Price column but the offer's own price is a link — the cost too since #1843,
 * except a cost of zero, which is no price: clicking it
 * writes the figure the seller **states** (`target`) — never an auction's current price, which would
 * be recording a bid nobody placed. A figure that already is that price is drawn plain, since
 * clicking it would change nothing; nothing is a link on an offer that is closed. The offer's own
 * price reads as text and turns into its field on click (`priceEditor`, the panel's `InlineText`).
 *
 * Under the rows sits the price scale (#2477, {@link PriceScaleBar}). The column and the scale both
 * read the offer's own price from `offer.price`, which a typed price is written into the moment the
 * field is left (#2413), so both follow it without a re-read.
 */
export function OfferPriceTable({
  offer,
  askingPrice,
  target,
  ownLabel,
  priceEditor,
  editable,
  disabled,
  onApply,
}: {
  offer: OfferPriceTableOffer;
  /** The stated figure the prices are compared with, or null when none is stated. */
  askingPrice: string | null;
  /** The field a click writes, as the hint names it: "price", or an auction's "starting price". */
  target: string;
  /** What the offer's own price is called on its row — *Your price*, or an auction's current one. */
  ownLabel: string;
  /** The offer's own price, as text that becomes its field when clicked. */
  priceEditor: React.ReactNode;
  editable: boolean;
  disabled: boolean;
  onApply: (amount: string) => void;
}) {
  const rows = offerTableRows(offer);
  const ownAmount = rows.find((row) => row.key === "own")?.amount ?? null;
  const scale = priceScale(rows);
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "auto auto auto auto",
        columnGap: "0.875rem",
        rowGap: "0.125rem",
        alignItems: "baseline",
        fontSize: "0.75rem",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <span />
      <Tooltip content={`Per set, in ${offer.currency}`} align="end" style={{ justifySelf: "end" }}>
        <span style={HEADING}>Price</span>
      </Tooltip>
      <span style={HEADING}>Profit over cost</span>
      <Tooltip
        content={`How far ${ownLabel.toLowerCase()} is above or below each price, and by what share of it`}
        align="end"
        style={{ justifySelf: "end" }}
      >
        <span style={HEADING}>{ownLabel} vs</span>
      </Tooltip>
      {rows.map((row) => {
        const own = row.key === "own";
        const rowNote = note(row, offer);
        const linked =
          !own && row.amount !== null && Number(row.amount) > 0 && editable && askingPrice !== row.amount;
        // The offer's own row compares with nothing; with no price of its own the column is empty.
        const vs = own ? null : priceVsOwn(ownAmount, row.amount);
        return (
          <div key={row.key} style={{ display: "contents" }}>
            {own && (
              <span
                aria-hidden
                style={{ gridColumn: "1 / -1", borderTop: "1px solid var(--color-border)", margin: "0.125rem 0" }}
              />
            )}
            <span style={{ color: "var(--color-text-secondary)", fontWeight: own ? 600 : undefined }}>
              <Tooltip content={about(row, offer, ownLabel, editable)} align="end">
                <span>{row.key === "own" ? ownLabel : NAME[row.key]}</span>
              </Tooltip>
              {row.key === "estimated" && row.amount !== null && (
                <span
                  style={{
                    marginLeft: "0.375rem",
                    padding: "0 0.3125rem",
                    borderRadius: "999px",
                    background: "var(--color-accent-soft)",
                    color: "var(--color-accent)",
                    fontSize: "0.6875rem",
                    fontWeight: 500,
                  }}
                >
                  suggested
                </span>
              )}
              {rowNote && (
                <span
                  style={{
                    marginLeft: "0.375rem",
                    fontWeight: 400,
                    color: rowNote.warn ? "var(--color-warning)" : "var(--color-text-muted)",
                  }}
                >
                  ({rowNote.text})
                </span>
              )}
              {row.key === "catalogue" && <CatalogueOlderEdition offer={offer} />}
            </span>
            <span style={{ justifySelf: "end", fontWeight: own ? 600 : undefined, fontSize: own ? "0.875rem" : undefined }}>
              {own ? (
                priceEditor
              ) : row.amount === null ? (
                <span style={MUTED}>—</span>
              ) : linked ? (
                <Tooltip content={`Use as the offer's ${target}`} align="end">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onApply(row.amount!)}
                    style={{
                      padding: 0,
                      background: "none",
                      border: "none",
                      font: "inherit",
                      color: "var(--color-accent)",
                      textDecoration: "underline",
                      textUnderlineOffset: "2px",
                      cursor: "pointer",
                    }}
                  >
                    {row.amount}
                  </button>
                </Tooltip>
              ) : (
                <span style={{ color: "var(--color-text-secondary)" }}>{row.amount}</span>
              )}
            </span>
            <span style={{ justifySelf: "end", color: marginColor(row.margin) }}>
              {row.margin ? formatPriceMargin(row.margin) : ""}
            </span>
            <span style={{ justifySelf: "end", color: vs === "unknown" ? undefined : marginColor(vs) }}>
              {vs === "unknown" ? <span style={MUTED}>—</span> : vs ? formatPriceMargin(vs) : ""}
            </span>
          </div>
        );
      })}
      {scale && (
        <PriceScaleBar
          scale={scale}
          currency={offer.currency}
          ownLabel={ownLabel}
          names={NAME}
        />
      )}
      {scale && scale.zones.length > 0 && <PriceZoneLegend zones={scale.zones} />}
    </div>
  );
}

/** Each zone of the price scale in its own token (#2497) — the Colnect market's strips tint their
 *  axes in the same ones (#2523). */
export const PRICE_ZONE_COLOR: Record<PriceScaleZoneKey, string> = {
  below: "var(--color-price-zone-below)",
  minimumCost: "var(--color-price-zone-minimum-cost)",
  costEstimated: "var(--color-price-zone-cost-estimated)",
  estimatedCatalogue: "var(--color-price-zone-estimated-catalogue)",
  aboveCatalogue: "var(--color-price-zone-above-catalogue)",
};

/** The short legend under the price scale (#2497): a swatch and a name for each zone drawn on it. */
function PriceZoneLegend({ zones }: { zones: NonNullable<ReturnType<typeof priceScale>>["zones"] }) {
  return (
    <div
      style={{
        gridColumn: "1 / -1",
        display: "flex",
        flexWrap: "wrap",
        gap: "0.25rem 0.75rem",
        marginTop: "0.25rem",
        fontSize: "0.6875rem",
        color: "var(--color-text-muted)",
      }}
    >
      {zones.map((zone) => (
        <span key={zone.key} style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
          <span
            aria-hidden
            style={{
              display: "inline-block",
              width: "0.625rem",
              height: "0.625rem",
              borderRadius: "2px",
              background: PRICE_ZONE_COLOR[zone.key],
            }}
          />
          {zone.label}
        </span>
      ))}
    </div>
  );
}

/** Row heights of the price scale: a line of labels above the axis, the axis, a line below. */
const SCALE_LABEL_LINE = 0.875;
const SCALE_AXIS_BAND = 0.875;

/**
 * **The price scale under the price table** (#2477): a linear axis from 0 to the highest price on it,
 * a labelled tick at every reference price that is known, the axis coloured in zones between them
 * (#2497, {@link PRICE_ZONE_COLOR}), and the offer's own price as an accent marker on top — so its place among the others reads at a glance. Where ticks sit
 * close together their labels alternate above and below the axis ({@link priceScale}). A label is
 * pulled in by its own position (`translateX(-position)`), so one at either end stays inside the
 * table. Each label's hover gives the figure; the marker's names the offer's own price.
 */
function PriceScaleBar({
  scale,
  currency,
  ownLabel,
  names,
}: {
  scale: NonNullable<ReturnType<typeof priceScale>>;
  currency: string;
  ownLabel: string;
  names: Record<PriceScaleKey, string>;
}) {
  const axisTop = SCALE_LABEL_LINE + SCALE_AXIS_BAND / 2;
  const pct = (position: number) => `${position * 100}%`;
  return (
    <div
      role="img"
      aria-label={[
        ...scale.ticks.map((tick) => `${names[tick.key]} ${tick.amount}`),
        ...(scale.own ? [`${ownLabel} ${scale.own.amount}`] : []),
      ].join(", ")}
      style={{
        gridColumn: "1 / -1",
        position: "relative",
        height: `${SCALE_LABEL_LINE * 2 + SCALE_AXIS_BAND}rem`,
        marginTop: "0.375rem",
        fontSize: "0.6875rem",
      }}
    >
      {scale.zones.map((zone) => (
        <span
          key={zone.key}
          aria-hidden
          style={{
            position: "absolute",
            left: pct(zone.start),
            width: pct(zone.end - zone.start),
            top: `${SCALE_LABEL_LINE + 0.1875}rem`,
            height: `${SCALE_AXIS_BAND - 0.375}rem`,
            background: PRICE_ZONE_COLOR[zone.key],
          }}
        />
      ))}
      <span
        aria-hidden
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: `${axisTop}rem`,
          height: "1px",
          background: "var(--color-border-strong)",
        }}
      />
      {scale.ticks.map((tick) => (
        <div key={tick.key} style={{ display: "contents" }}>
          <span
            aria-hidden
            style={{
              position: "absolute",
              left: pct(tick.position),
              top: `${SCALE_LABEL_LINE + 0.1875}rem`,
              height: `${SCALE_AXIS_BAND - 0.375}rem`,
              width: "1px",
              background: "var(--color-text-muted)",
              transform: "translateX(-50%)",
            }}
          />
          <div
            style={{
              position: "absolute",
              left: pct(tick.position),
              top: tick.side === "above" ? 0 : `${SCALE_LABEL_LINE + SCALE_AXIS_BAND}rem`,
              transform: `translateX(-${tick.position * 100}%)`,
              lineHeight: `${SCALE_LABEL_LINE}rem`,
              whiteSpace: "nowrap",
              color: tick.key === "cost" ? "var(--color-text-secondary)" : "var(--color-text-muted)",
            }}
          >
            <Tooltip content={`${names[tick.key]} ${tick.amount} ${currency}`} align="end">
              <span>{PRICE_SCALE_LABEL[tick.key]}</span>
            </Tooltip>
          </div>
        </div>
      ))}
      {scale.own && (
        <div
          style={{
            position: "absolute",
            left: pct(scale.own.position),
            top: `${axisTop}rem`,
            transform: "translate(-50%, -50%)",
            lineHeight: 0,
          }}
        >
          <Tooltip content={`${ownLabel} ${scale.own.amount} ${currency}`} align="end">
            <span
              style={{
                display: "inline-block",
                width: "0.625rem",
                height: "0.625rem",
                background: "var(--color-accent)",
                borderRadius: "2px",
                boxShadow: "0 0 0 1px var(--color-bg-elevated)",
                transform: "rotate(45deg)",
              }}
            />
          </Tooltip>
        </div>
      )}
    </div>
  );
}

/** The width of a column of the compact price table (#2808): one for every column, so they line up
 *  down a list. */
const PRICE_STRIP_COLUMN = "6rem";

const STRIP_ORDER: readonly OfferPriceRowKey[] = ["minimum", "catalogue", "estimated", "market", "cost", "own"];
const STRIP_ORDER_WITH_TREND: readonly OfferPriceRowKey[] = [
  "minimum",
  "catalogue",
  "estimated",
  "market",
  "marketTrend",
  "cost",
  "own",
];

/**
 * Whether a list of price strips draws the Market trend column (#2461): on every row once any row of
 * the list has a trend, `—` on the rest, so the columns still line up down the list — and on none
 * when no row has, so the list reads as it did before.
 */
export const PriceStripTrendColumn = createContext(false);

/**
 * Whether a list of price strips draws the Colnect column (#2859): on every row once any row of the
 * list is an offer on Colnect — a row with nothing of its own draws `—` there, so the columns line up
 * down the list — and on none otherwise.
 */
export const PriceStripColnectColumn = createContext(false);

/** True when any of a list's offers has a Market trend — the value {@link PriceStripTrendColumn} takes. */
export function anyMarketTrend(offers: Iterable<{ marketTrendPrice: unknown } | undefined> | null | undefined): boolean {
  for (const offer of offers ?? []) if (offer?.marketTrendPrice) return true;
  return false;
}

/**
 * The price table **in compact form** (#1894), for a row of the Prepare screen: the same figures in
 * the same order — Minimum, Catalogue, Estimated, Market, Cost — laid across rather than down, each
 * a column of its name, its price and its profit over the cost, and the offer's own price as the last
 * column, where it is typed. Built from {@link offerPriceRows} over the same fields as the table, so a
 * figure and a margin read exactly as they do on the offer's own screen — except that every column is
 * drawn on every row, `—` where the figure does not exist, so the columns line up down the list.
 *
 * What the table says in a bracketed note after a name is said in the name's hover here, beside what
 * it already said there — a row of a long list has no room for it. Estimated keeps its standing as the
 * suggestion by its colour. Every price is a link writing the figure the seller states, as on the
 * table, and the margin under the offer's own price follows `ownAmount` — the figure being typed —
 * so what a price would give is read before it is saved.
 *
 * Market trend (#2461) is a column when {@link PriceStripTrendColumn} says the list has one, or this
 * offer has a trend of its own.
 *
 * Given `onFillCatalogue`, a Catalogue drawn `—` is a link opening the window its missing values are
 * typed in (#2220) — on a Facebook post's lot whose copies have values to type.
 */
export function OfferPriceStrip({
  offer,
  ownAmount,
  target,
  ownLabel,
  priceEditor,
  disabled,
  onApply,
  onFillCatalogue,
  colnect,
}: {
  offer: OfferPriceTableOffer;
  /** The Colnect column's three cells (#2859) — name, figure, note — drawn after Market (and Market
   *  trend), before Cost. Absent, the column is drawn empty when {@link PriceStripColnectColumn} says
   *  the list has one, and not at all otherwise. */
  colnect?: React.ReactNode;
  /** The stated figure as it stands in the field — typed or saved — or null while it is empty. */
  ownAmount: string | null;
  target: string;
  ownLabel: string;
  priceEditor: React.ReactNode;
  disabled: boolean;
  onApply: (amount: string) => void;
  /** Opens *Fill catalogue values* for this offer's copies; absent where there is nothing to type. */
  onFillCatalogue?: () => void;
}) {
  const rows = offerPriceRows({
    minimum: offer.platformMinimumPrice,
    catalogue: offer.catalogPrice,
    estimated: offer.suggestedPrice,
    market: offer.marketPrice?.amount ?? null,
    marketTrend: offer.marketTrendPrice?.amount ?? null,
    cost: offer.costPrice,
    own: ownAmount,
  });
  // Every column on every row, a missing figure drawn `—`: down a list the columns are read across
  // rows, and one that came and went with its figure would put Market under Estimated on the next row.
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const trendColumn = useContext(PriceStripTrendColumn) || offer.marketTrendPrice !== null;
  const columns = (trendColumn ? STRIP_ORDER_WITH_TREND : STRIP_ORDER).map((key) => byKey.get(key) ?? { key, amount: null, margin: null });
  const listHasColnect = useContext(PriceStripColnectColumn);
  const fallbackEstimate = offer.suggestedEstimate !== null && restsOnFallback(offer.suggestedEstimate.source);
  const colnectColumn = colnect ?? (listHasColnect ? <ColnectPriceCellsEmpty /> : null);
  // The tracks in the order the cells are drawn: the Colnect column, before Cost, at its fixed width
  // (#3099) — its note once carried a chip that widened it, and every column after it slid on that row.
  const tracks = columns.flatMap((row) => [
    ...(row.key === "cost" && colnectColumn ? [COLNECT_STRIP_COLUMN] : []),
    `minmax(${PRICE_STRIP_COLUMN}, auto)`,
  ]);
  return (
    <div
      style={{
        display: "grid",
        gridTemplateRows: "auto auto auto",
        gridAutoFlow: "column",
        // A fixed width rather than the figures' own (#2808): a row of `—` was narrower than one with
        // margins under its figures, so a column did not sit under the same column on the next row.
        // Wide enough for `+12.34 (+1234%)`; a wider margin still widens its own column.
        gridTemplateColumns: tracks.join(" "),
        columnGap: "0.875rem",
        rowGap: "0.0625rem",
        alignItems: "baseline",
        fontSize: "0.75rem",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {columns.map((row) => {
        const own = row.key === "own";
        const rowNote = note(row, offer);
        const hint = [about(row, offer, ownLabel, !own), rowNote && !own ? rowNote.text : null]
          .filter(Boolean)
          .join(" — ");
        const linked = !own && row.amount !== null && Number(row.amount) > 0 && ownAmount !== row.amount;
        return (
          <Fragment key={row.key}>
            {row.key === "cost" && colnectColumn}
            <div style={{ display: "contents" }}>
              <span
                style={{
                  justifySelf: "end",
                  fontWeight: own || row.key === "estimated" ? 600 : 400,
                  color:
                    row.key === "estimated"
                      ? rowNote?.warn
                        ? "var(--color-warning)"
                        : "var(--color-accent)"
                      : "var(--color-text-muted)",
                  whiteSpace: "nowrap",
                }}
              >
                <Tooltip content={hint} align="end">
                  <span>{own ? ownLabel : NAME[row.key as Exclude<OfferPriceRowKey, "own">]}</span>
                </Tooltip>
                {row.key === "catalogue" && <CatalogueOlderEdition offer={offer} />}
              </span>
              <span style={{ justifySelf: "end", whiteSpace: "nowrap" }}>
                {own ? (
                  priceEditor
                ) : row.amount === null && row.key === "catalogue" && onFillCatalogue ? (
                  <Tooltip content="Type the missing catalogue values" align="end">
                    <button type="button" tabIndex={-1} onClick={onFillCatalogue} style={FILL_LINK}>
                      —
                    </button>
                  </Tooltip>
                ) : row.amount === null && row.key === "cost" && rowNote ? (
                  <Tooltip content={`No cost: ${rowNote.text}`} align="end">
                    <span style={{ color: "var(--color-warning)" }}>—</span>
                  </Tooltip>
                ) : row.amount === null && row.key === "estimated" && offer.estimatePartial ? (
                  // Partial (#3047): what the stamps with an estimate come to, in the warning tone and
                  // never a link — it is not the set's price.
                  <Tooltip content={hint} align="end">
                    <span style={{ color: "var(--color-warning)" }}>{offer.estimatePartial.amount}</span>
                  </Tooltip>
                ) : row.amount === null ? (
                  <span style={MUTED}>—</span>
                ) : linked ? (
                  <Tooltip
                    content={
                      fallbackEstimate && row.key === "estimated"
                        ? `Use as the offer's ${target} — ${FALLBACK_ESTIMATE_HINT}`
                        : `Use as the offer's ${target}`
                    }
                    align="end"
                  >
                    <button
                      type="button"
                      tabIndex={-1}
                      disabled={disabled}
                      onClick={() => onApply(row.amount!)}
                      style={{
                        padding: 0,
                        background: "none",
                        border: "none",
                        font: "inherit",
                        // A fallback-based Estimated in the warning tone (#3049): policy, not evidence.
                        color:
                          fallbackEstimate && row.key === "estimated" ? "var(--color-warning)" : "var(--color-accent)",
                        textDecoration: "underline",
                        textUnderlineOffset: "2px",
                        cursor: "pointer",
                      }}
                    >
                      {row.amount}
                    </button>
                  </Tooltip>
                ) : (
                  <span style={{ color: "var(--color-text-secondary)" }}>{row.amount}</span>
                )}
              </span>
              <span
                style={{
                  justifySelf: "end",
                  whiteSpace: "nowrap",
                  color: marginColor(row.margin),
                }}
              >
                {row.margin ? (
                  formatPriceMargin(row.margin)
                ) : row.amount === null && row.key === "estimated" && offer.estimatePartial ? (
                  <span style={{ color: "var(--color-warning)" }}>{describePartialEstimate(offer.estimatePartial)}</span>
                ) : (
                  " "
                )}
              </span>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
