"use client";

import type { PrepareOffer } from "@/lib/offers";
import { pricingFactsOf } from "@/lib/pricing-facts";
import { isFirstOnColnect, priceReviewDueWords } from "@/lib/price-review";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { Icon } from "@/app/icons";

// The Price review tab's own parts of a Listing row (#3046; mockup approved by the owner on
// 2026-12-12): under the title, why the live offer is due, which strategy set its price, whether it
// is first on Colnect and the dates it is judged by — in place of the ready gate's reasons, which a
// live listing is past; and in the actions column, the listing on Colnect instead of *List on*.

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
const STRATEGY = tone("violet");
const LIVE = tone("blue");
const WAITING = tone("pink");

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
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.25rem 0.375rem" }}>
        <span style={LIVE}>{offer.state === "paused" ? "Paused" : "Active"}</span>
        {review?.due && review.reason && review.dueSince && (
          <Tooltip
            content={
              review.reason === "strategy"
                ? "The strategy that set this price was edited after the price was set or last reviewed."
                : "The price was set or last reviewed longer ago than the platform's price review period."
            }
          >
            <span style={DUE}>{priceReviewDueWords(review.reason, new Date(review.dueSince), now)}</span>
          </Tooltip>
        )}
        {pricing.strategyName ? (
          <Tooltip content="The pricing strategy that set this price — Review prices runs it again unless another is picked.">
            <span style={STRATEGY}>{pricing.strategyName}</span>
          </Tooltip>
        ) : (
          <Tooltip content="This price was typed, or set before strategies were remembered — Review prices runs the default strategy unless another is picked.">
            <span style={CHIP}>priced by hand</span>
          </Tooltip>
        )}
        {first !== null && (
          <Tooltip content="From the last Colnect read: first means cheaper than every other seller's listing in this condition (yours left out); a tie is not first.">
            <span style={CHIP}>{first ? "1st on Colnect" : "not 1st on Colnect"}</span>
          </Tooltip>
        )}
        {pricing.listingOutOfDate && (
          <Tooltip content="The listing on Colnect no longer matches this offer — the update waits under Needs action on the Offers list.">
            <span style={WAITING}>Update waiting</span>
          </Tooltip>
        )}
      </div>
      <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
        Price set {shortDate(pricing.priceSetAt, now)} · reviewed{" "}
        {pricing.priceReviewedAt ? shortDate(pricing.priceReviewedAt, now) : "—"} · Colnect read{" "}
        {readAt ? shortDate(readAt, now) : "—"}
        {review?.due && !review.readFresh && (
          <Tooltip content="This read is older than the date the offer became due: Check Colnect market reads it again before Review prices judges it.">
            <span style={{ ...WAITING, marginLeft: "0.375rem" }}>before due date</span>
          </Tooltip>
        )}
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
