"use client";

import { colnectMarketHeadline, priceUnder, type OfferColnectMarket } from "@/lib/colnect-market-rules";
import type { MarketReadStatus } from "@/lib/colnect-market-queue";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { Icon } from "@/app/icons";

// A Prepare row's **Colnect market** line (#2808): the offer screen's Check Colnect market card
// (#2454) brought down to what pricing a list needs — per Colnect item, the offer's own condition with
// its lowest price, its median and its number of offers. A click on a price sets the offer's price
// that price less the platform's step, exactly as on the card; nothing here prices on its own.
//
// Nothing is read until asked: the button reads this row, the selection bar the ticked rows, one
// after another. The strip, the other conditions and the collector's own listings stay on the
// offer's own screen.

const LINE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-end",
  gap: "0.125rem",
  fontSize: "0.75rem",
  color: "var(--color-text-secondary)",
  fontVariantNumeric: "tabular-nums",
};

const LINK_BTN: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  padding: 0,
  border: "none",
  background: "none",
  color: "var(--color-accent)",
  font: "inherit",
  fontWeight: 600,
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

function Figure({
  amount,
  market,
  disabled,
  onApply,
}: {
  amount: string;
  market: OfferColnectMarket;
  disabled: boolean;
  onApply: (amount: string) => void;
}) {
  const setsTo = priceUnder(amount, market.step);
  return (
    <Tooltip content={`Price this offer at ${setsTo} ${market.currency}`} align="end">
      <button type="button" tabIndex={-1} disabled={disabled} onClick={() => onApply(setsTo)} style={FIGURE_BTN}>
        {amount}
      </button>
    </Tooltip>
  );
}

export function PrepareColnectMarket({
  market,
  status,
  assistantPresent,
  disabled,
  onRead,
  onApply,
}: {
  market: OfferColnectMarket;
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
      <div style={LINE}>
        <span style={MUTED}>Colnect market: no stamp of this offer is linked to Colnect yet</span>
      </div>
    );
  }

  const busy = status.kind === "waiting" || status.kind === "reading";
  const read = market.readAt !== null;
  const unavailable = assistantPresent === null;
  const control = busy ? (
    <span style={MUTED}>{status.kind === "reading" ? "Reading Colnect…" : "Waiting to read Colnect…"}</span>
  ) : (
    <Tooltip
      content={
        unavailable
          ? "The Stamporama Assistant is not installed in this browser, or it has not been connected to this instance"
          : read
            ? `Read ${new Date(market.readAt!).toISOString().slice(0, 16).replace("T", " ")} — read Colnect's market for this offer again`
            : "Read what Colnect's market asks for this offer's stamps, in your own Colnect session"
      }
      align="end"
    >
      <button
        type="button"
        tabIndex={-1}
        onClick={onRead}
        disabled={unavailable}
        aria-label={read ? "Read Colnect's market again" : undefined}
        style={{ ...LINK_BTN, ...(unavailable ? { color: "var(--color-text-muted)", cursor: "default" } : {}) }}
      >
        <Icon name={read ? "refresh" : "assistant"} size="xs" />
        {read ? "" : "Check Colnect market"}
      </button>
    </Tooltip>
  );

  const items = read ? colnectMarketHeadline(market.view) : [];
  const several = items.length > 1;

  const failure = status.kind === "failed" && !busy ? (
    <span style={{ color: "var(--color-error)" }}>{status.message}</span>
  ) : null;

  return (
    <div style={LINE}>
      {items.map((item, i) => (
        <div key={item.colnectId} style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "baseline", gap: "0.375rem" }}>
          <span style={MUTED}>Colnect{several ? ` · ${item.label}` : ""}:</span>
          {item.unread ? (
            <span style={MUTED}>not in the last read</span>
          ) : item.rows.length === 0 ? (
            <span style={MUTED}>none in this offer&apos;s condition — the offer shows every condition</span>
          ) : (
            item.rows.map((row) => (
              <span key={row.key} style={{ display: "inline-flex", gap: "0.25rem", alignItems: "baseline" }}>
                {item.rows.length > 1 && <span style={MUTED}>{row.colnectGrade ?? row.name}</span>}
                {row.count === 0 ? (
                  <span style={MUTED}>no offers</span>
                ) : (
                  <>
                    <span style={MUTED}>lowest</span>
                    <Figure amount={row.lowest!} market={market} disabled={disabled} onApply={onApply} />
                    <span style={MUTED}>· med</span>
                    <Figure amount={row.median!} market={market} disabled={disabled} onApply={onApply} />
                    <span style={MUTED}>
                      · {row.count} {row.count === 1 ? "offer" : "offers"}
                    </span>
                  </>
                )}
                {row.ownCount > 0 && (
                  <Tooltip content="Your own Colnect offers in this condition — left out of the figures" align="end">
                    <span style={MUTED}>+{row.ownCount} yours</span>
                  </Tooltip>
                )}
              </span>
            ))
          )}
          {/* Read again from the end of the last item's line. */}
          {i === items.length - 1 && control}
        </div>
      ))}
      {items.length === 0 && control}
      {failure}
    </div>
  );
}
