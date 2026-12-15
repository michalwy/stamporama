"use client";

import { createPortal } from "react-dom";
import {
  colnectHeadlineMarketUrl,
  colnectMarketHeadline,
  colnectMarketHeadlineTotal,
  isNoOffersHeadline,
  isPartialHeadlineTotal,
  lowestKept,
  lowestMayBeSet,
  priceUnder,
  type MarketHeadlineItem,
  type OfferColnectMarket,
  marketWholeOffer,
} from "@/lib/colnect-market-rules";
import type { MarketReadStatus } from "@/lib/colnect-market-queue";
import { DEFAULT_OUTLIER_PERCENT, isOutlyingLowest } from "@/lib/pricing-strategy";
import {
  ColnectListingWarnings,
  stampsWithWarnings,
  type ColnectVerdictHandler,
  type ColnectWarningStamp,
} from "../colnect-listing-warnings";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { FILTER_MENU_Z_INDEX, filterMenuStyle, useFilterPopover } from "@/app/c/[collectionSlug]/shared/filter-popover";
import { Icon } from "@/app/icons";

// A Listing row's **Colnect** column (#2808, #2848, #2859): the offer screen's Check Colnect market
// card (#2454) brought down to what pricing a list needs, drawn as one more column of the compact
// price strip — between Market and Cost — rather than a line under it (the owner, 2026-12-07: the
// line was unreadable). Like the strip's other columns it is three cells: the name, the figure and a
// short note under it.
//
// - The name carries **↗**, Colnect's market page of the offer's first stamp (#2848), and **⟳**,
//   read again, once read.
// - The figure is **lowest / median** in the offer's condition — a set's stamps added up (#2848) —
//   each a click pricing the offer just under it, exactly as on the card; nothing here prices on its
//   own. Unread, it is **Check**, which reads this row.
// - The note says what the figure stands on: `N of M stamps ▾` for a set, which opens the per-stamp
//   breakdown in a popup, `N offers` for one stamp, `not read`, `not linked`, or a failed read. A set
//   none of whose stamps has a Colnect offer says `no offers`, as one stamp does (#2903).
// - With no Colnect item to read, the note says why (#2905): `not linked` when a stamp still has no
//   Colnect link, `variant unknown` when the only gap is an unknown-variant umbrella whose variants
//   are not all priced — nothing is missing a link there, so the *Linked* filter keeps the offer and
//   the row must not say it is not linked.
// - A lowest far below the rest — under half of the median of that stamp's other offers (#3039) — or
//   whose seller's note looks like more than one stamp (#3085) gets an amber **!** mark before the
//   figure, and a single stamp's lowest is drawn amber (#3099, the owner's mockup of 2026-12-12; it
//   was a chip in the note, which widened the column on that row alone). The mark opens a window to
//   leave the listing out or keep it; listings left out show as a muted **−N**
//   (`ColnectListingWarnings`, compact). The per-stamp popup keeps its smaller chips.
// - The column has a fixed width (`COLNECT_STRIP_COLUMN`); a note longer than it is cut.
// - A set's figure that covers only some of its stamps (#2885) is drawn in the warning colour with a
//   ⚠ before it, and so is its note: the sum is part of the set's price, not the set's, and must not
//   read as a full set's (the owner, 2026-12-08).
//
// Market stays its own column: it is what recorded sales paid, Colnect what sellers ask now.
//
// Nothing is read until asked: Check and ⟳ read this row, the selection bar the ticked rows, one
// after another. The strip, the other conditions and the collector's own listings stay on the
// offer's own screen.

const LINK_BTN: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  padding: 0,
  border: "none",
  background: "none",
  color: "var(--color-accent)",
  font: "inherit",
  cursor: "pointer",
};

const FIGURE_BTN: React.CSSProperties = {
  padding: 0,
  border: "none",
  background: "none",
  font: "inherit",
  color: "var(--color-accent)",
  textDecoration: "underline",
  textUnderlineOffset: "2px",
  cursor: "pointer",
};

const MUTED: React.CSSProperties = { color: "var(--color-text-muted)" };

const WARNING: React.CSSProperties = { color: "var(--color-warning)" };

/** The hover of a partial set figure (#2885). */
function partialHint(priced: number, of: number) {
  return `Only ${priced} of ${of} stamps have a Colnect price in this offer's condition — the figure is not the whole set's price`;
}

const CELL: React.CSSProperties = { justifySelf: "end", whiteSpace: "nowrap" };

/** The Colnect column's fixed width (#3099): the same on every row so the strip does not shift, and
 *  wide enough for `22 offers +1 yours`; a longer note is cut with an ellipsis, its words in the hover. */
export const COLNECT_STRIP_COLUMN = "8rem";

/** A note cell held to the column's width (#3099). */
const NOTE_CELL: React.CSSProperties = {
  ...CELL,
  maxWidth: COLNECT_STRIP_COLUMN,
  overflow: "hidden",
  textOverflow: "ellipsis",
};

/** The yellow chip of an outlying lowest (#3039) — the Listing row's chip shape. */
const OUTLIER_CHIP: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "0 0.4375rem",
  borderRadius: "999px",
  border: "1px solid var(--color-warning-border, var(--color-border))",
  background: "var(--color-warning-soft)",
  color: "var(--color-warning)",
  fontSize: "0.6875rem",
  fontWeight: 600,
  lineHeight: 1.4,
  whiteSpace: "nowrap",
};

function OutlierChip({ hint, short = false }: { hint: string; short?: boolean }) {
  return (
    <Tooltip content={hint} align="end">
      <span aria-label={hint} style={OUTLIER_CHIP}>
        {short ? "outlier" : "lowest is an outlier"}
      </span>
    </Tooltip>
  );
}

/** The hover of an outlying lowest: what it is measured against, and the next offer up. */
function outlierHint(lowest: string, othersMedian: string | null, secondLowest: string | null): string {
  const next = secondLowest ? ` The 2nd lowest is ${secondLowest}.` : "";
  return `Colnect's lowest offer, ${lowest}, is below ${DEFAULT_OUTLIER_PERCENT}% of the median of the other offers, ${othersMedian ?? "—"} — undercutting it would price this offer far too low.${next}`;
}

function Figure({
  amount,
  what,
  market,
  disabled,
  partial = null,
  warn = false,
  onApply,
}: {
  amount: string;
  what: string;
  market: OfferColnectMarket;
  disabled: boolean;
  /** Set when the figure is a set's sum over only some of its stamps (#2885). */
  partial?: { priced: number; of: number } | null;
  /** The lowest carries a mark to look at (#3099): drawn in the warning colour, still a link. */
  warn?: boolean;
  onApply: (amount: string) => void;
}) {
  const setsTo = priceUnder(amount, market.step);
  const of = partial ? ` of only ${partial.priced} of ${partial.of} stamps` : "";
  return (
    <Tooltip content={`Colnect ${what}${of} — price this offer at ${setsTo} ${market.currency}`} align="end">
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        onClick={() => onApply(setsTo)}
        style={partial || warn ? { ...FIGURE_BTN, ...WARNING } : FIGURE_BTN}
      >
        {amount}
      </button>
    </Tooltip>
  );
}

/** The column's three cells for a row with no Colnect figures to show — a list where some other row
 *  is on Colnect draws it on every row, so the columns line up (#2859). */
export function ColnectPriceCellsEmpty() {
  return (
    <div style={{ display: "contents" }}>
      <span style={{ ...CELL, ...MUTED }}>Colnect</span>
      <span style={{ ...CELL, ...MUTED }}>—</span>
      <span style={CELL}>&nbsp;</span>
    </div>
  );
}

/** A ↗ beside a line's name that opens a Colnect page in a new tab (#3253). */
function MarketLink({ href, hint }: { href: string; hint: string }) {
  return (
    <Tooltip content={hint} align="start">
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={hint.replace(/ in a new tab$/, "")}
        style={{ ...LINK_BTN, textDecoration: "none", marginLeft: "0.3125rem" }}
      >
        ↗
      </a>
    </Tooltip>
  );
}

/** The per-stamp breakdown (#2859): each stamp's lowest, median and offers in the offer's condition,
 *  and the whole offer's sum under them. A popover, not a layer, as the toolbar menus are. */
function BreakdownPopup({
  items,
  total,
  market,
  disabled,
  label,
  onApply,
}: {
  items: MarketHeadlineItem[];
  total: ReturnType<typeof colnectMarketHeadlineTotal>;
  market: OfferColnectMarket;
  disabled: boolean;
  label: string;
  onApply: (amount: string) => void;
}) {
  const partial = isPartialHeadlineTotal(total) ? total : null;
  const { open, setOpen, pos, triggerRef, menuRef } = useFilterPopover<HTMLButtonElement>();
  const th: React.CSSProperties = {
    ...MUTED,
    fontWeight: 400,
    textAlign: "right",
    padding: "0.1875rem 0.375rem",
  };
  const td: React.CSSProperties = {
    textAlign: "right",
    padding: "0.25rem 0.375rem",
    borderTop: "1px solid var(--color-border)",
    color: "var(--color-text-secondary)",
    whiteSpace: "nowrap",
  };
  const apply = (amount: string) => {
    onApply(amount);
    setOpen(false);
  };
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        tabIndex={-1}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={partial ? { ...LINK_BTN, ...WARNING } : LINK_BTN}
      >
        {label} {open ? "▴" : "▾"}
      </button>
      {open &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="dialog"
            aria-label="Colnect market per stamp"
            style={{
              ...filterMenuStyle(pos, FILTER_MENU_Z_INDEX),
              minWidth: 360,
              padding: "0.5rem 0.625rem",
              fontSize: "0.75rem",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: "1rem",
                marginBottom: "0.25rem",
              }}
            >
              <span style={{ fontWeight: 600, color: "var(--color-text-primary)" }}>Colnect market per stamp</span>
              {market.readAt && (
                <span style={MUTED}>read {new Date(market.readAt).toISOString().slice(0, 16).replace("T", " ")}</span>
              )}
            </div>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <thead>
                <tr>
                  <th style={{ ...th, textAlign: "left" }}>Stamp</th>
                  <th style={th}>Lowest</th>
                  <th style={th}>Median</th>
                  <th style={th}>Offers</th>
                </tr>
              </thead>
              <tbody>
                {items.flatMap((item) => {
                  const name = (suffix: string | null, rowKey: string | null = null) => {
                    const href = colnectHeadlineMarketUrl(items, item, rowKey);
                    return (
                      <td
                        style={{
                          ...td,
                          textAlign: "left",
                          color: "var(--color-text-primary)",
                        }}
                      >
                        {item.label}
                        {suffix && <span style={MUTED}> · {suffix}</span>}
                        {href && (
                          <MarketLink href={href} hint={`Open Colnect's market for ${item.label} in a new tab`} />
                        )}
                      </td>
                    );
                  };
                  if (item.unread || item.rows.length === 0) {
                    return [
                      <tr key={item.colnectId}>
                        {name(null)}
                        <td style={{ ...td, ...MUTED }} colSpan={3}>
                          {item.unread ? "not in the last read" : "none in this offer's condition"}
                        </td>
                      </tr>,
                    ];
                  }
                  return item.rows.map((row) => (
                    <tr key={`${item.colnectId}:${row.key}`}>
                      {name(item.rows.length > 1 ? (row.colnectGrade ?? row.name) : null, row.key)}
                      {row.count === 0 ? (
                        <>
                          <td style={{ ...td, ...MUTED }}>no offers</td>
                          <td style={{ ...td, ...MUTED }}>—</td>
                          <td style={td}>0</td>
                        </>
                      ) : (
                        <>
                          <td style={td}>
                            {lowestMayBeSet(row) && (
                              <span style={{ marginRight: "0.25rem" }}>
                                <Tooltip
                                  content={`The seller's note on this lowest offer says it may be more than one stamp${row.lowestListing?.note ? `: “${row.lowestListing.note}”` : ""} — settle it from the row's chip`}
                                  align="end"
                                >
                                  <span style={OUTLIER_CHIP}>set?</span>
                                </Tooltip>
                              </span>
                            )}
                            {row.lowest !== null &&
                              isOutlyingLowest({ lowest: row.lowest, othersMedian: row.othersMedian, kept: lowestKept(row) }) && (
                              <span style={{ marginRight: "0.25rem" }}>
                                <OutlierChip short hint={outlierHint(row.lowest, row.othersMedian, row.secondLowest)} />
                              </span>
                            )}
                            <Figure
                              amount={row.lowest!}
                              what="lowest"
                              market={market}
                              disabled={disabled}
                              onApply={apply}
                            />
                          </td>
                          <td style={td}>
                            <Figure
                              amount={row.median!}
                              what="median"
                              market={market}
                              disabled={disabled}
                              onApply={apply}
                            />
                          </td>
                          <td style={td}>
                            {row.count}
                            {row.ownCount > 0 && (
                              <Tooltip
                                content="Your own Colnect offers in this condition — left out of the figures"
                                align="end"
                              >
                                <span style={MUTED}> +{row.ownCount} yours</span>
                              </Tooltip>
                            )}
                          </td>
                        </>
                      )}
                    </tr>
                  ));
                })}
                {/* Listings of the whole offer (#3087): a lot that is the offer, or a listing named the
                    whole set — each one more price of the offer, in the line below. */}
                {market.view.wholeOffer.map((w, i) => (
                  <tr key={`whole:${w.saleCode ?? i}`}>
                    <td style={{ ...td, textAlign: "left", color: "var(--color-text-primary)" }}>
                      Whole set on Colnect
                      <span style={MUTED}> · {w.kind === "lot" ? "lot" : "listed as one stamp"}</span>
                      {w.saleCode && (
                        <MarketLink
                          href={`https://colnect.com/en/market/sale/${encodeURIComponent(w.saleCode)}`}
                          hint="Open this listing on Colnect in a new tab"
                        />
                      )}
                    </td>
                    <td style={td}>
                      <Figure amount={w.amount} what="whole set" market={market} disabled={disabled} onApply={apply} />
                    </td>
                    <td style={{ ...td, ...MUTED }}>—</td>
                    <td style={td} />
                  </tr>
                ))}
                {total && (
                  <tr>
                    <td
                      style={{
                        ...td,
                        textAlign: "left",
                        fontWeight: 600,
                        color: partial ? "var(--color-warning)" : "var(--color-text-primary)",
                      }}
                    >
                      {partial ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
                          <Icon name="warning" size="xs" />
                          Only {partial.priced} of {partial.of} stamps
                        </span>
                      ) : (
                        "Whole offer"
                      )}
                    </td>
                    <td style={{ ...td, fontWeight: 600 }}>
                      <Figure
                        amount={total.lowest}
                        what={partial ? "lowest, summed" : "lowest, whole offer"}
                        market={market}
                        disabled={disabled}
                        partial={partial}
                        onApply={apply}
                      />
                    </td>
                    <td style={{ ...td, fontWeight: 600 }}>
                      <Figure
                        amount={total.median}
                        what={partial ? "median, summed" : "median, whole offer"}
                        market={market}
                        disabled={disabled}
                        partial={partial}
                        onApply={apply}
                      />
                    </td>
                    <td style={td} />
                  </tr>
                )}
              </tbody>
            </table>
            {partial && (
              <div style={{ ...WARNING, marginTop: "0.375rem" }}>
                The sum leaves out {partial.of - partial.priced} of the set&apos;s {partial.of} stamps — it is not the
                whole set&apos;s price.
              </div>
            )}
            <div style={{ ...MUTED, marginTop: "0.375rem" }}>A click on a figure prices the offer just under it.</div>
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * The Colnect column's three cells — name, figure, note — for {@link OfferPriceStrip}'s grid. Each
 * cell is a direct child of the grid through `display: contents`, as the strip's own columns are.
 */
export function ColnectPriceCells({
  market,
  marketUrl,
  status,
  assistantPresent,
  disabled,
  onRead,
  onApply,
  onVerdict = null,
}: {
  market: OfferColnectMarket;
  /** The collector's word on one Colnect listing (#3085) — null where it cannot be given. */
  onVerdict?: ColnectVerdictHandler | null;
  /** Colnect's market page for the offer's first stamp (#2848), or null. */
  marketUrl?: string | null;
  status: MarketReadStatus;
  /** The Assistant's version on this page, or null without it. */
  assistantPresent: string | null;
  disabled: boolean;
  onRead: () => void;
  /** Set the offer's price — the write a typed price makes. */
  onApply: (amount: string) => void;
}) {
  if (market.targets.length === 0) {
    return (
      <div style={{ display: "contents" }}>
        <span style={{ ...CELL, ...MUTED }}>Colnect</span>
        <span style={{ ...CELL, ...MUTED }}>—</span>
        <span style={{ ...CELL, ...MUTED }}>
          {market.gap === "variant-unknown" ? (
            <Tooltip
              content="Which variant this offer lists under is not known until all its variants are priced, so there is no Colnect item to read yet — price the variants first"
              align="end"
            >
              <span>variant unknown</span>
            </Tooltip>
          ) : (
            <Tooltip content="No stamp of this offer is linked to Colnect yet" align="end">
              <span>not linked</span>
            </Tooltip>
          )}
        </span>
      </div>
    );
  }

  const busy = status.kind === "waiting" || status.kind === "reading";
  const read = market.readAt !== null;
  const unavailable = assistantPresent === null;
  const readHint = unavailable
    ? "The Stamporama Assistant is not installed in this browser, or it has not been connected to this instance"
    : read
      ? `Read ${new Date(market.readAt!).toISOString().slice(0, 16).replace("T", " ")} — read Colnect's market for this offer again`
      : "Read what Colnect's market asks for this offer's stamps, in your own Colnect session";

  const items = read ? colnectMarketHeadline(market.view) : [];
  // A lot that is the whole offer, or a listing named the whole set (#3087), is one more price of it.
  const wholeOffer = read ? market.view.wholeOffer : [];
  const total = colnectMarketHeadlineTotal(items, wholeOffer);
  const singlesPriced = colnectMarketHeadlineTotal(items)?.priced ?? 0;
  const partial = isPartialHeadlineTotal(total) ? total : null;
  const several = items.length > 1;
  const single = items.length === 1 ? items[0] : null;
  const singleRow = single && !single.unread && single.rows.length === 1 ? single.rows[0] : null;
  // The lowest's marks (#3039, #3085): an outlier, a note that looks like a set, listings left out —
  // each stamp in the offer's one condition. Marks before the figure rather than chips in the note
  // since #3099: a chip widened the column, and every column after it slid on that row alone.
  const warningStamps: ColnectWarningStamp[] = busy
    ? []
    : items.flatMap((item) =>
        !item.unread && item.rows.length === 1 ? [{ key: item.colnectId, label: item.label, row: item.rows[0] }] : []
      );
  // One stamp's lowest flagged: the lowest itself is drawn in the warning colour beside its mark.
  const warnLowest = single !== null && stampsWithWarnings(warningStamps).length > 0;
  const marks =
    warningStamps.length === 0 ? null : (
      <ColnectListingWarnings
        compact
        stamps={warningStamps}
        currency={market.currency}
        onVerdict={onVerdict}
        onRead={unavailable ? null : onRead}
        wholeSet={marketWholeOffer(market.targets) !== null}
      />
    );

  // The name: "Colnect", its market page and — once read — Read again.
  const header = (
    <span
      style={{
        ...CELL,
        display: "inline-flex",
        alignItems: "baseline",
        gap: "0.3125rem",
        color: "var(--color-text-muted)",
      }}
    >
      <Tooltip content="What sellers ask on Colnect now, in this offer's condition — lowest / median" align="end">
        <span>Colnect</span>
      </Tooltip>
      {marketUrl && (
        <Tooltip
          content={`Open Colnect's market for ${market.targets[0]?.label ?? "the first stamp"} in a new tab`}
          align="end"
        >
          <a
            href={marketUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open Colnect's market"
            style={{ ...LINK_BTN, textDecoration: "none" }}
          >
            ↗
          </a>
        </Tooltip>
      )}
      {read && !busy && (
        <Tooltip content={readHint} align="end">
          <button
            type="button"
            tabIndex={-1}
            onClick={onRead}
            disabled={unavailable}
            aria-label="Read Colnect's market again"
            style={{
              ...LINK_BTN,
              ...(unavailable ? { color: "var(--color-text-muted)", cursor: "default" } : {}),
            }}
          >
            <Icon name="refresh" size="xs" />
          </button>
        </Tooltip>
      )}
    </span>
  );

  // The figure: lowest / median, Check while unread, the read under way while busy.
  let figure: React.ReactNode;
  const pair = (lowest: string, median: string, of: typeof partial = null) => (
    <>
      {of && (
        <Tooltip content={partialHint(of.priced, of.of)} align="end">
          <span
            aria-label={partialHint(of.priced, of.of)}
            style={{ ...WARNING, display: "inline-flex", verticalAlign: "-0.125em", marginRight: "0.25rem" }}
          >
            <Icon name="warning" size="xs" />
          </span>
        </Tooltip>
      )}
      <Figure amount={lowest} what="lowest" market={market} disabled={disabled} partial={of} warn={warnLowest} onApply={onApply} />
      <span style={of ? WARNING : MUTED}> / </span>
      <Figure amount={median} what="median" market={market} disabled={disabled} partial={of} onApply={onApply} />
    </>
  );
  if (busy) {
    figure = <span style={MUTED}>{status.kind === "reading" ? "Reading…" : "Waiting…"}</span>;
  } else if (!read) {
    figure = (
      <Tooltip content={readHint} align="end">
        <button
          type="button"
          tabIndex={-1}
          onClick={onRead}
          disabled={unavailable}
          style={{
            ...LINK_BTN,
            fontWeight: 600,
            ...(unavailable ? { color: "var(--color-text-muted)", cursor: "default" } : {}),
          }}
        >
          <Icon name="assistant" size="xs" />
          Check
        </button>
      </Tooltip>
    );
  } else if (total) {
    figure = pair(total.lowest, total.median, partial);
  } else if (singleRow && singleRow.count > 0) {
    figure = pair(singleRow.lowest!, singleRow.median!);
  } else {
    figure = <span style={MUTED}>—</span>;
  }

  // The note: what the figure stands on.
  let note: React.ReactNode;
  if (status.kind === "failed" && !busy) {
    note = (
      <Tooltip content={status.message} align="end">
        <span style={{ color: "var(--color-error)" }}>read failed</span>
      </Tooltip>
    );
  } else if (busy) {
    note = <span>&nbsp;</span>;
  } else if (!read) {
    note = <span style={MUTED}>not read</span>;
  } else if (isNoOffersHeadline(items, wholeOffer)) {
    const own = items.reduce((sum, item) => sum + item.rows[0].ownCount, 0);
    note = (
      <span style={MUTED}>
        no offers
        {own > 0 && (
          <Tooltip content="Your own Colnect offers in this condition — left out of the figures" align="end">
            <span> +{own} yours</span>
          </Tooltip>
        )}
      </span>
    );
  } else if (several || (single && single.rows.length > 1)) {
    const label = several ? `${singlesPriced} of ${items.length} stamps` : `${single!.rows.length} grades`;
    note = (
      <>
        <BreakdownPopup items={items} total={total} market={market} disabled={disabled} label={label} onApply={onApply} />
        {wholeOffer.length > 0 && (
          <Tooltip
            content={`Colnect has this whole offer on sale as one listing: ${wholeOffer
              .map((w) => `${w.amount} ${market.currency} (${w.kind === "lot" ? "lot" : "listed as one stamp"})`)
              .join(", ")} — counted in the lowest and median beside the stamps' sum`}
            align="end"
          >
            <span style={MUTED}>
              {" "}
              · {wholeOffer.length} whole-set {wholeOffer.length === 1 ? "offer" : "offers"}
            </span>
          </Tooltip>
        )}
      </>
    );
  } else if (!single || single.unread) {
    note = <span style={MUTED}>not in the last read</span>;
  } else if (single.rows.length === 0) {
    note = (
      <Tooltip
        content="This offer's condition maps to no Colnect grade — the offer's own screen shows every condition"
        align="end"
      >
        <span style={MUTED}>no grade</span>
      </Tooltip>
    );
  } else {
    const row = single.rows[0];
    note = (
      <span style={MUTED}>
        {row.count === 0 ? "no offers" : `${row.count} ${row.count === 1 ? "offer" : "offers"}`}
        {row.ownCount > 0 && (
          <Tooltip content="Your own Colnect offers in this condition — left out of the figures" align="end">
            <span> +{row.ownCount} yours</span>
          </Tooltip>
        )}
      </span>
    );
  }

  return (
    <div style={{ display: "contents" }}>
      {header}
      <span style={CELL}>
        {marks ? (
          <span style={{ display: "inline-flex", alignItems: "baseline", gap: "0.25rem" }}>
            {marks}
            <span>{figure}</span>
          </span>
        ) : (
          figure
        )}
      </span>
      <span style={NOTE_CELL}>{note}</span>
    </div>
  );
}
