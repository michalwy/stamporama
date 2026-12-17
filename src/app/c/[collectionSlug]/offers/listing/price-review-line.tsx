"use client";

import type { PrepareOffer } from "@/lib/offers/prepare";
import { pricingFactsOf } from "@/lib/pricing-facts";
import { isFirstOnColnect, priceReviewDueWords } from "@/lib/price-review";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { Icon } from "@/app/icons";

// The Price review tab's own parts of a Listing row (#3046; mockup approved by the owner on
// 2026-12-12): under the title, why the live offer is due, which strategy set its price, whether it
// is first on Colnect and the dates it is judged by — in place of the ready gate's reasons, which a
// live listing is past; and in the actions column, the listing on Colnect instead of *List on*.
//
// Calmer since #3099 (the owner, 2026-12-12: the row had become chaotic; the text under icons at his
// word on the mockup): one line that never wraps. Only what asks for attention is a chip — the reason
// the row is due, *Paused*, *Update waiting*; *Active* is not said (the tab holds live offers). The
// rest is three icons, each saying its words in the hover: first place on Colnect, the strategy that
// priced the offer (or the pencil of a price typed by hand), and the dates — a calendar, or an amber
// ⚠ when the Colnect read is older than the due date or missing.

const CHIP: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  padding: "0.0625rem 0.5rem",
  borderRadius: "999px",
  border: "1px solid var(--color-border)",
  background: "var(--color-bg-page)",
  color: "var(--color-text-secondary)",
  fontSize: "0.75rem",
  fontWeight: 500,
  whiteSpace: "nowrap",
};

function tone(name: string): React.CSSProperties {
  return {
    ...CHIP,
    borderColor: `var(--color-tag-${name}-border)`,
    background: `var(--color-tag-${name}-soft)`,
    color: `var(--color-tag-${name})`,
  };
}

const DUE = { ...tone("amber"), fontWeight: 600 };
const WAITING = { ...tone("pink"), fontWeight: 600 };

/** A chip's or an icon's trigger on the line: never squeezed. */
const KEEP: React.CSSProperties = { flexShrink: 0 };
/** An icon's hover target, a little larger than the drawing. */
const MARK: React.CSSProperties = { ...KEEP, display: "inline-flex", alignItems: "center", padding: "0.125rem", cursor: "default" };

/** A date as the row says it: "15 Sep", with the year when it is not this one. */
function shortDate(iso: string | Date, now: Date): string {
  const date = new Date(iso);
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

/** The row's price review line, on the Price review tab. */
export function PriceReviewLine({ offer }: { offer: PrepareOffer }) {
  const now = new Date();
  const { pricing } = offer;
  const review = pricing.review;
  const facts = pricingFactsOf(offer);
  const first = isFirstOnColnect(
    facts.figures.current,
    facts.figures.colnectLowest,
    facts.colnect === "every-stamp" || facts.colnect === "no-offers"
  );
  const readAt = offer.colnectMarket?.readAt ?? null;
  const staleRead = !!review?.due && !review.readFresh;
  const dates = `Price set ${shortDate(pricing.priceSetAt, now)} · reviewed ${
    pricing.priceReviewedAt ? shortDate(pricing.priceReviewedAt, now) : "—"
  } · Colnect read ${readAt ? shortDate(readAt, now) : "—"}`;
  const firstWords = first ? "1st on Colnect" : "Not 1st on Colnect";
  const strategyWords = pricing.strategyName
    ? `Priced by the strategy ${pricing.strategyName}`
    : "Priced by hand";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", minWidth: 0, overflow: "hidden", whiteSpace: "nowrap" }}>
      {offer.state === "paused" && <span style={{ ...CHIP, ...KEEP }}>Paused</span>}
      {review?.due && review.reason && review.dueSince && (
        <Tooltip
          style={KEEP}
          content={
            review.reason === "strategy"
              ? "The strategy that set this price was edited after the price was set or last reviewed."
              : "The price was set or last reviewed longer ago than the platform's price review period."
          }
        >
          <span style={DUE}>{priceReviewDueWords(review.reason, new Date(review.dueSince), now)}</span>
        </Tooltip>
      )}
      {pricing.listingOutOfDate && (
        <Tooltip style={KEEP} content="The listing on Colnect no longer matches this offer — the update waits under Needs action on the Offers list.">
          <span style={WAITING}>Update waiting</span>
        </Tooltip>
      )}
      <span style={{ ...KEEP, display: "inline-flex", alignItems: "center", gap: "0.375rem", marginLeft: "0.125rem" }}>
        {first !== null && (
          <Tooltip
            style={KEEP}
            content={`${firstWords} — from the last Colnect read: first means cheaper than every other seller's listing in this condition (yours left out); a tie is not first.`}
          >
            <span style={MARK} aria-label={firstWords}>
              <Icon name="firstPlace" size="sm" color={first ? "var(--color-success)" : "var(--color-text-muted)"} />
            </span>
          </Tooltip>
        )}
        <Tooltip
          style={KEEP}
          content={
            pricing.strategyName
              ? `${strategyWords} — Review prices runs it again unless another is picked.`
              : `${strategyWords}: typed, or set before strategies were remembered — Review prices runs the default strategy unless another is picked.`
          }
        >
          <span style={MARK} aria-label={strategyWords}>
            {pricing.strategyName ? (
              <Icon name="pricingStrategy" size="sm" color="var(--color-tag-violet)" />
            ) : (
              <Icon name="edit" size="sm" color="var(--color-text-muted)" />
            )}
          </span>
        </Tooltip>
        <Tooltip
          style={KEEP}
          content={
            staleRead
              ? `${
                  readAt
                    ? "The Colnect read is older than the date the offer became due"
                    : "Colnect has not been read for this offer"
                }: Check Colnect market reads it before Review prices judges it. ${dates}`
              : dates
          }
        >
          <span style={MARK} aria-label={staleRead ? `Colnect read before the due date. ${dates}` : dates}>
            {staleRead ? (
              <Icon name="warning" size="sm" color="var(--color-warning)" />
            ) : (
              <Icon name="date" size="sm" color="var(--color-text-muted)" />
            )}
          </span>
        </Tooltip>
      </span>
    </div>
  );
}

/** A live row's actions on the Price review tab: its listing on Colnect, and the offer. */
export function PriceReviewRowActions({ offer, collectionSlug }: { offer: PrepareOffer; collectionSlug: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
      {offer.url && (
        <a
          href={offer.url}
          target="_blank"
          rel="noreferrer"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.25rem",
            fontSize: "0.75rem",
            fontWeight: 600,
            color: "var(--color-accent)",
            textDecoration: "none",
            whiteSpace: "nowrap",
          }}
        >
          Open on {offer.platformName} <Icon name="externalLink" size="sm" />
        </a>
      )}
      <RowActionsMenu
        actions={[{ key: "open", label: "Open offer", icon: "open", href: `/c/${collectionSlug}/offers/${offer.id}` }]}
        ariaLabel="Offer actions"
      />
    </div>
  );
}
