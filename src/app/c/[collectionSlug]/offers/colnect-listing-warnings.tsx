"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { lowestKept, lowestMayBeSet, type MarketListing, type MarketVerdict } from "@/lib/colnect-market-rules";
import type { SetLikeMatch } from "@/lib/colnect-set-words";
import { DEFAULT_OUTLIER_PERCENT, isOutlyingLowest } from "@/lib/pricing-strategy";
import { DETAIL_BUTTON } from "@/app/c/[collectionSlug]/shared/detail-page";
import { FILTER_MENU_Z_INDEX, filterMenuStyle, useFilterPopover } from "@/app/c/[collectionSlug]/shared/filter-popover";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";

// **Settling a Colnect listing** (#3085, the owner on 2026-12-12): the yellow chips a stamp's Colnect
// lowest can carry — *may be a set* (its seller's note says more than one stamp) and *lowest is an
// outlier* (#3039) — open one small window naming the listing, its price and its note with the words
// that tripped it marked, and two buttons: **Leave this offer out** (it is in no figure from then on)
// and **It is one stamp, keep it** (the chips go away). A grey *N left out* mark opens the same window
// with **Put it back**. The word is kept per Colnect sale code on the offer's read
// (`setColnectMarketVerdict`); a read stored before sale codes were kept offers *Read again* instead.
// The Listing row and the offer's own screen both draw it.

/** One stamp of an offer as the window speaks of it: its label, and its row's lowest figures. */
export interface ColnectWarningStamp {
  key: string;
  label: string;
  row: {
    lowest: string | null;
    othersMedian: string | null;
    secondLowest: string | null;
    lowestListing: MarketListing | null;
    leftOut: readonly MarketListing[];
  };
}

/** Whether a stamp's lowest is an outlier the collector has not settled (#3039, #3085). */
function isOutlier(stamp: ColnectWarningStamp): boolean {
  const { row } = stamp;
  return row.lowest !== null && isOutlyingLowest({ lowest: row.lowest, othersMedian: row.othersMedian, kept: lowestKept(row) });
}

/** The stamps of an offer whose lowest carries a chip still to settle. */
export function stampsWithWarnings(stamps: readonly ColnectWarningStamp[]): ColnectWarningStamp[] {
  return stamps.filter((s) => lowestMayBeSet(s.row) || isOutlier(s));
}

/** Colnect's public page of one sale. */
function saleUrl(saleCode: string): string {
  return `https://colnect.com/en/market/sale/${encodeURIComponent(saleCode)}`;
}

const CHIP: React.CSSProperties = {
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
  cursor: "pointer",
  fontFamily: "inherit",
};

const GREY_CHIP: React.CSSProperties = {
  ...CHIP,
  border: "1px solid var(--color-border-strong)",
  background: "none",
  color: "var(--color-text-muted)",
  fontWeight: 500,
};

const MUTED: React.CSSProperties = { color: "var(--color-text-muted)" };

/** The compact form's mark of a lowest to look at (#3099): a small amber square with `!`, standing
 *  before the Colnect figure on a Listing row where a chip widened the column. */
const MARK: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "0.875rem",
  height: "0.875rem",
  padding: 0,
  border: "none",
  borderRadius: "3px",
  background: "var(--color-warning)",
  color: "var(--color-bg-page)",
  fontSize: "0.625rem",
  fontWeight: 800,
  lineHeight: 1,
  verticalAlign: "-0.125em",
  cursor: "pointer",
  fontFamily: "inherit",
};

/** The compact form's mark of listings left out (#3099): `−N`, muted. */
const LEFT_OUT_MARK: React.CSSProperties = {
  padding: 0,
  border: "none",
  background: "none",
  color: "var(--color-text-muted)",
  font: "inherit",
  cursor: "pointer",
};

const PRIMARY_BUTTON: React.CSSProperties = {
  ...DETAIL_BUTTON,
  color: "var(--color-accent)",
  borderColor: "var(--color-accent)",
};

/** The seller's note, the words that tripped *may be a set* marked. */
function MarkedNote({ note, matches }: { note: string; matches: readonly SetLikeMatch[] }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const m of matches) {
    if (m.start > at) parts.push(note.slice(at, m.start));
    parts.push(
      <mark
        key={m.start}
        style={{ background: "var(--color-warning-soft)", color: "var(--color-warning)", borderRadius: "0.1875rem", padding: "0 0.125rem" }}
      >
        {note.slice(m.start, m.end)}
      </mark>
    );
    at = m.end;
  }
  if (at < note.length) parts.push(note.slice(at));
  return <span style={{ fontStyle: "italic", color: "var(--color-text-primary)" }}>“{parts}”</span>;
}

export type ColnectVerdictHandler = (saleCode: string, verdict: MarketVerdict | null) => Promise<string | null>;

function useVerdict(onVerdict: ColnectVerdictHandler | null, close: () => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const give = (saleCode: string, verdict: MarketVerdict | null) => {
    if (!onVerdict) return;
    setBusy(saleCode);
    setError(null);
    void onVerdict(saleCode, verdict).then(
      (message) => {
        setBusy(null);
        if (message) setError(message);
        else close();
      },
      () => {
        setBusy(null);
        setError("That could not be saved. Try again.");
      }
    );
  };
  return { busy, error, give };
}

/** One stamp's lowest listing in the window: price, note, why it is flagged, and the two buttons. */
function WarningEntry({
  stamp,
  several,
  currency,
  busy,
  onVerdict,
  onRead,
  give,
  wholeSet,
}: {
  stamp: ColnectWarningStamp;
  several: boolean;
  currency: string;
  busy: string | null;
  onVerdict: ColnectVerdictHandler | null;
  onRead: (() => void) | null;
  give: (saleCode: string, verdict: MarketVerdict | null) => void;
  wholeSet: boolean;
}) {
  const listing = stamp.row.lowestListing!;
  const setLike = lowestMayBeSet(stamp.row);
  const outlier = isOutlier(stamp);
  const reasons: string[] = [];
  if (setLike) reasons.push("Its note looks like more than one stamp — a whole set listed as one.");
  if (outlier) {
    reasons.push(
      `It is below ${DEFAULT_OUTLIER_PERCENT}% of the median of the other offers, ${stamp.row.othersMedian ?? "—"}.` +
        (stamp.row.secondLowest ? ` The 2nd lowest is ${stamp.row.secondLowest}.` : "")
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", padding: "0.375rem 0", borderTop: several ? "1px solid var(--color-border)" : undefined }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", alignItems: "baseline" }}>
        <span style={{ color: "var(--color-text-primary)" }}>
          {several && <span style={{ fontWeight: 600 }}>{stamp.label} · </span>}
          lowest <b style={{ fontVariantNumeric: "tabular-nums" }}>{listing.amount}</b> {currency}
          {listing.converted && listing.original && <span style={MUTED}> ({listing.original})</span>}
        </span>
        {listing.saleCode && (
          <a href={saleUrl(listing.saleCode)} target="_blank" rel="noopener noreferrer" style={{ color: "var(--color-accent)", textDecoration: "none", whiteSpace: "nowrap" }}>
            Open on Colnect ↗
          </a>
        )}
      </div>
      {listing.note ? (
        <span>
          <span style={MUTED}>Seller&apos;s note: </span>
          <MarkedNote note={listing.note} matches={listing.setLike} />
        </span>
      ) : (
        <span style={MUTED}>No note from the seller.</span>
      )}
      {reasons.map((r) => (
        <span key={r} style={MUTED}>
          {r}
        </span>
      ))}
      {onVerdict &&
        (listing.saleCode ? (
          <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.25rem", flexWrap: "wrap" }}>
            <button type="button" disabled={busy !== null} style={PRIMARY_BUTTON} onClick={() => give(listing.saleCode!, "out")}>
              Leave this offer out
            </button>
            <button type="button" disabled={busy !== null} style={DETAIL_BUTTON} onClick={() => give(listing.saleCode!, "keep")}>
              It is one stamp, keep it
            </button>
            {wholeSet && setLike && (
              <button type="button" disabled={busy !== null} style={DETAIL_BUTTON} onClick={() => give(listing.saleCode!, "set")}>
                It is this whole set
              </button>
            )}
          </div>
        ) : (
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", marginTop: "0.25rem" }}>
            <span style={MUTED}>This read is older than the sale codes your word is kept by.</span>
            {onRead && (
              <button type="button" style={DETAIL_BUTTON} onClick={onRead}>
                Read again
              </button>
            )}
          </div>
        ))}
    </div>
  );
}

/** A chip that opens the window over its own content. */
function ChipWindow({
  chip,
  chipStyle,
  hint,
  title,
  children,
}: {
  chip: React.ReactNode;
  chipStyle: React.CSSProperties;
  hint: string;
  title: string;
  children: (close: () => void) => React.ReactNode;
}) {
  const { open, setOpen, pos, triggerRef, menuRef } = useFilterPopover<HTMLButtonElement>();
  return (
    <>
      <Tooltip content={hint} align="end">
        <button
          ref={triggerRef}
          type="button"
          tabIndex={-1}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={hint}
          onClick={() => setOpen((v) => !v)}
          style={chipStyle}
        >
          {chip}
        </button>
      </Tooltip>
      {open &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="dialog"
            aria-label={title}
            style={{
              ...filterMenuStyle(pos, FILTER_MENU_Z_INDEX),
              width: 420,
              padding: "0.5rem 0.75rem",
              fontSize: "0.75rem",
              whiteSpace: "normal",
              textAlign: "left",
              color: "var(--color-text-secondary)",
            }}
          >
            <div style={{ fontWeight: 600, color: "var(--color-text-primary)", marginBottom: "0.25rem" }}>{title}</div>
            {children(() => setOpen(false))}
          </div>,
          document.body
        )}
    </>
  );
}

function WarningsBody({
  flagged,
  currency,
  onVerdict,
  onRead,
  close,
  wholeSet,
}: {
  flagged: readonly ColnectWarningStamp[];
  currency: string;
  onVerdict: ColnectVerdictHandler | null;
  onRead: (() => void) | null;
  close: () => void;
  wholeSet: boolean;
}) {
  const { busy, error, give } = useVerdict(onVerdict, close);
  const anyCode = flagged.some((s) => s.row.lowestListing?.saleCode);
  return (
    <>
      {flagged.map((stamp) => (
        <WarningEntry
          key={stamp.key}
          stamp={stamp}
          several={flagged.length > 1}
          currency={currency}
          busy={busy}
          onVerdict={onVerdict}
          onRead={onRead}
          give={give}
          wholeSet={wholeSet}
        />
      ))}
      {error && <div style={{ color: "var(--color-error)", marginTop: "0.25rem" }}>{error}</div>}
      {onVerdict && anyCode && (
        <div style={{ ...MUTED, marginTop: "0.375rem" }}>
          Left out, it is in no Colnect figure of this offer — lowest, 2nd lowest and median are worked out without it.
          {wholeSet &&
            " Named the whole set, it leaves the stamp's figures and counts as one more price of the whole offer, like a lot of exactly these stamps."}{" "}
          Your word lasts as long as the listing does.
        </div>
      )}
    </>
  );
}

function LeftOutBody({
  stamps,
  currency,
  onVerdict,
  close,
}: {
  stamps: readonly ColnectWarningStamp[];
  currency: string;
  onVerdict: ColnectVerdictHandler | null;
  close: () => void;
}) {
  const { busy, error, give } = useVerdict(onVerdict, close);
  const several = stamps.length > 1;
  return (
    <>
      {stamps.flatMap((stamp) =>
        stamp.row.leftOut.map((listing) => (
          <div key={`${stamp.key}:${listing.saleCode}`} style={{ display: "flex", flexDirection: "column", gap: "0.25rem", padding: "0.375rem 0", borderTop: "1px solid var(--color-border)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", alignItems: "baseline" }}>
              <span style={{ color: "var(--color-text-primary)" }}>
                {several && <span style={{ fontWeight: 600 }}>{stamp.label} · </span>}
                <b style={{ fontVariantNumeric: "tabular-nums" }}>{listing.amount}</b> {currency}
              </span>
              {listing.saleCode && (
                <a href={saleUrl(listing.saleCode)} target="_blank" rel="noopener noreferrer" style={{ color: "var(--color-accent)", textDecoration: "none", whiteSpace: "nowrap" }}>
                  Open on Colnect ↗
                </a>
              )}
            </div>
            {listing.note && (
              <span>
                <span style={MUTED}>Seller&apos;s note: </span>
                <MarkedNote note={listing.note} matches={listing.setLike} />
              </span>
            )}
            {listing.verdict === "set" && (
              <span style={MUTED}>You named it the whole set: it counts as a price of the whole offer, not of this stamp.</span>
            )}
            {onVerdict && listing.saleCode && (
              <div>
                <button type="button" disabled={busy !== null} style={DETAIL_BUTTON} onClick={() => give(listing.saleCode!, null)}>
                  Put it back
                </button>
              </div>
            )}
          </div>
        ))
      )}
      {error && <div style={{ color: "var(--color-error)", marginTop: "0.25rem" }}>{error}</div>}
    </>
  );
}

/**
 * The chips of an offer's Colnect lowest (#3039, #3085) and the window each opens: *may be a set*,
 * *lowest is an outlier* — `short` draws the outlier one as *outlier* — and *N left out*. Nothing
 * when there is nothing to say. Without `onVerdict` the window names the listing but offers no buttons.
 * `wholeSet` — the offer is one a lot can be (#3087) — adds **It is this whole set** for a listing
 * that may be a set.
 *
 * `compact` (#3099) draws marks instead of chips, for the Listing row's fixed-width Colnect column:
 * one amber `!` for whatever the lowest carries (both chips opened the same window), and `−N` for
 * listings left out — the chips' words move into the hover.
 */
export function ColnectListingWarnings({
  stamps,
  currency,
  onVerdict,
  onRead = null,
  short = false,
  compact = false,
  wholeSet = false,
}: {
  stamps: readonly ColnectWarningStamp[];
  currency: string;
  onVerdict: ColnectVerdictHandler | null;
  onRead?: (() => void) | null;
  short?: boolean;
  compact?: boolean;
  wholeSet?: boolean;
}) {
  const flagged = stampsWithWarnings(stamps);
  const setLike = flagged.filter((s) => lowestMayBeSet(s.row));
  const outliers = flagged.filter(isOutlier);
  const leftOutStamps = stamps.filter((s) => s.row.leftOut.length > 0);
  const leftOut = leftOutStamps.reduce((n, s) => n + s.row.leftOut.length, 0);
  if (flagged.length === 0 && leftOut === 0) return null;
  const of = (n: number) => (stamps.length > 1 ? ` on ${n} of ${stamps.length} stamps` : "");
  const title = flagged.length > 1 ? "Colnect's lowest offers to look at" : "Colnect's lowest offer";
  const setHint = `The seller's note on Colnect's lowest offer${of(setLike.length)} says it may be more than one stamp — click to look at it and leave it out or keep it`;
  const outlierHint = `Colnect's lowest offer${of(outliers.length)} is below ${DEFAULT_OUTLIER_PERCENT}% of the median of the other offers — undercutting it would price this offer far too low. Click to leave it out or keep it`;
  const leftOutHint = "Colnect offers you left out of this offer's figures — click to see them or put one back";
  if (compact) {
    const markHint = [
      outliers.length > 0 ? `Lowest is an outlier: ${outlierHint}` : null,
      setLike.length > 0 ? `May be a set: ${setHint}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
        {flagged.length > 0 && (
          <ChipWindow chip="!" chipStyle={MARK} title={title} hint={markHint}>
            {(close) => <WarningsBody flagged={flagged} currency={currency} onVerdict={onVerdict} onRead={onRead} close={close} wholeSet={wholeSet} />}
          </ChipWindow>
        )}
        {leftOut > 0 && (
          <ChipWindow chip={`−${leftOut}`} chipStyle={LEFT_OUT_MARK} title="Colnect offers you left out" hint={`${leftOut} left out: ${leftOutHint}`}>
            {(close) => <LeftOutBody stamps={leftOutStamps} currency={currency} onVerdict={onVerdict} close={close} />}
          </ChipWindow>
        )}
      </span>
    );
  }
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3125rem" }}>
      {setLike.length > 0 && (
        <ChipWindow
          chip={short ? "set?" : "may be a set"}
          chipStyle={CHIP}
          title={title}
          hint={setHint}
        >
          {(close) => <WarningsBody flagged={flagged} currency={currency} onVerdict={onVerdict} onRead={onRead} close={close} wholeSet={wholeSet} />}
        </ChipWindow>
      )}
      {outliers.length > 0 && (
        <ChipWindow
          chip={short ? "outlier" : "lowest is an outlier"}
          chipStyle={CHIP}
          title={title}
          hint={outlierHint}
        >
          {(close) => <WarningsBody flagged={flagged} currency={currency} onVerdict={onVerdict} onRead={onRead} close={close} wholeSet={wholeSet} />}
        </ChipWindow>
      )}
      {leftOut > 0 && (
        <ChipWindow
          chip={`${leftOut} left out`}
          chipStyle={GREY_CHIP}
          title="Colnect offers you left out"
          hint={leftOutHint}
        >
          {(close) => <LeftOutBody stamps={leftOutStamps} currency={currency} onVerdict={onVerdict} close={close} />}
        </ChipWindow>
      )}
    </span>
  );
}
