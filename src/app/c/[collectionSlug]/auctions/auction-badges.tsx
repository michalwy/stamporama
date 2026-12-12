"use client";

import { ROW_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  AUCTION_LOT_OUTCOME_LABEL,
  AUCTION_SALE_FINISH_LABEL,
  AUCTION_SALE_STATUS_LABEL,
  bidFreshness,
  type AuctionLotOutcome,
  type AuctionLotStatus,
  type AuctionSaleFinish,
  type AuctionSaleStatus,
  type BidFreshness,
} from "@/lib/auction-rules";
import {
  API_REVIEW_LABEL,
  AUCTION_LOT_REVIEW_FIELD_LABEL,
  describeApiReview,
  describeSaleApiReview,
  type ApiReviewMark,
} from "@/lib/auction-review";
import { formatInstant } from "./auction-format";

// Shared chip presentation for auction tracking (#351), mirroring `offer-badges.tsx` so a status
// reads identically on the flat lot list, on a sale's detail and in the sale list.

// The row chip itself rather than a copy of it (#1705), so the status chips, the *To review · API*
// chip and the tag chips beside them (`CHIP_SIZE.row`) are one box that cannot drift apart.
const CHIP = ROW_CHIP;

function tinted(token: string | null, label: string, title?: string) {
  if (!token) {
    return (
      <Tooltip content={title}>
        <span style={CHIP}>{label}</span>
      </Tooltip>
    );
  }
  return (
    <Tooltip content={title}>
      <span
        style={{
          ...CHIP,
          color: `var(--color-${token})`,
          borderColor: `var(--color-${token}-border, var(--color-border))`,
          background: `var(--color-${token}-soft, var(--color-bg-page))`,
        }}
      >
        {label}
      </span>
    </Tooltip>
  );
}

/** The chip names the **derived** outcome (ADR-0021 §4), not the recorded lifecycle: `open |
 * closed | cancelled` is bookkeeping, and what the collector wants off a row is how it went. */
const LOT_OUTCOME: Record<AuctionLotOutcome, { token: string | null; title: string }> = {
  // Neutral on purpose. `pending` is what every live lot is — it says nothing the row does not
  // already say — while **Leading** beside it is a real, hard-won piece of news. Two tinted chips
  // side by side made the ordinary one compete with the one worth reading.
  pending: { token: null, title: "Still open — the bid is worth keeping current" },
  won: { token: "success", title: "It went for less than your maximum; payable in this sale's parcel" },
  lost: { token: null, title: "It went past your maximum — nothing to pay" },
  // Tinted like nothing else here because it is the one outcome that is not about the bidding at
  // all: no bid was ever placed, and the lot exists to record what it fetched.
  observed: { token: "accent", title: "You never bid on this one — it is here for the price it fetched" },
  cancelled: { token: null, title: "Withdrawn by the seller, or ended without a sale" },
};

export function LotOutcomeChip({ outcome }: { outcome: AuctionLotOutcome }) {
  const meta = LOT_OUTCOME[outcome];
  return tinted(meta.token, AUCTION_LOT_OUTCOME_LABEL[outcome], meta.title);
}

const SALE_STATUS: Record<AuctionSaleStatus, { token: string | null; title: string }> = {
  open: { token: "accent", title: "Lots are still being added to this parcel" },
  settled: { token: "success", title: "Transcribed into a purchase" },
  closed: { token: null, title: "Nothing was won — there is nothing to settle" },
};

/** An open sale with no lot left open (#1954) says what finishes it in place of *Open* — one chip,
 * because it is still open and the two would only repeat each other. */
const SALE_FINISH: Record<AuctionSaleFinish, string> = {
  settle: "Every lot is closed and something was won — settle the parcel into a purchase",
  close: "Every lot is closed and nothing was won — close the sale",
};

export function SaleStatusChip({
  status,
  finish = null,
}: {
  status: AuctionSaleStatus;
  /** What the sale is ready for once its lots are all closed (#1954); null while it is not. */
  finish?: AuctionSaleFinish | null;
}) {
  if (status === "open" && finish) {
    return tinted("warning", AUCTION_SALE_FINISH_LABEL[finish], SALE_FINISH[finish]);
  }
  const meta = SALE_STATUS[status];
  return tinted(meta.token, AUCTION_SALE_STATUS_LABEL[status], meta.title);
}

/**
 * **Work outstanding on the record**, quietly (#3064): the row's neutral chip with a small amber dot
 * before its label. *No bid yet*, *Not described*, *Condition to settle* and *To review · API* used
 * to be filled amber, and a lot fresh from the agent API carried three of them side by side, which
 * read as an alarm on every row. They name a chore, not news about the bidding, so they keep the
 * colour as a dot and leave filled chips to what is: *Leading*, *Outbid*, *Over ceiling*, *Stale*.
 */
const TODO_DOT: React.CSSProperties = {
  display: "inline-block",
  width: "0.375rem",
  height: "0.375rem",
  borderRadius: "50%",
  background: "var(--color-warning)",
  marginRight: "0.375rem",
  verticalAlign: "0.0625rem",
};

function todo(label: string, title: string) {
  return (
    <Tooltip content={title}>
      <span style={CHIP}>
        <span style={TODO_DOT} aria-hidden />
        {label}
      </span>
    </Tooltip>
  );
}

const FRESHNESS: Record<
  Exclude<BidFreshness, "fresh">,
  { token: string | null; label: string; title: string }
> = {
  // Neutral, like the muted row it sits on: the bidding is over, so there is nothing to react to
  // in the moment. It is a state to come back to — the *Ended* filter is how — not an alarm.
  closed: {
    token: null,
    label: "Ended",
    title: "The closing time has passed while this lot is still being watched — record what happened to it",
  },
  unchecked: {
    token: "warning",
    label: "No bid yet",
    title: "No bid has ever been recorded for this lot",
  },
  stale: {
    token: "warning",
    label: "Stale",
    title: "The bid has not been checked recently for how soon this lot closes",
  },
};

/**
 * The staleness signal (ADR-0021 §5). Refreshing a bid is manual work, so the list has to say which
 * lots are worth the click; a lot that is current shows **nothing**, the same unmarked-default rule
 * the subtype chip and the single format follow.
 */
export function BidFreshnessChip({
  status,
  endsAt,
  checkedAt,
  now,
}: {
  status: AuctionLotStatus;
  endsAt: string;
  checkedAt: string | null;
  /** The clock, passed in by the list so every row on screen ages against the same instant. */
  now: Date;
}) {
  const freshness = bidFreshness(
    { status, endsAt: new Date(endsAt), checkedAt: checkedAt ? new Date(checkedAt) : null },
    now
  );
  if (freshness === "fresh") return null;
  const meta = FRESHNESS[freshness];
  // Never checked is a chore; *Stale* — checked, but not lately for how soon it closes — stays filled.
  if (freshness === "unchecked") return todo(meta.label, meta.title);
  return tinted(meta.token, meta.label, meta.title);
}

/**
 * Where the collector stands, derived from what they placed against what the lot stands at
 * (ADR-0021 §5) — never a flag anyone sets, because it would be wrong the moment the price moved.
 * Nothing renders until they have actually bid: a lot merely being watched is neither.
 *
 * Once the moment has passed the same comparison stops being a position and becomes a **result**,
 * so it reads *Won?* / *Lost?* — with the question mark, because it is computed against the last bid
 * anyone bothered to record rather than against what the lot actually fetched. Closing the lot
 * replaces it: the outcome chip is then the same arithmetic over the confirmed figure, and prints
 * without the doubt.
 */
export function BidStandingChip({
  standing,
  closed = false,
  settled = false,
}: {
  standing: "leading" | "outbid" | null;
  /** The closing time has passed. */
  closed?: boolean;
  /** The lot has been closed, so the outcome chip states it against a confirmed price. */
  settled?: boolean;
}) {
  if (!standing || settled) return null;
  if (closed) {
    return standing === "leading"
      ? tinted(
          "success",
          "Won?",
          "Your bid was ahead of the last price recorded — close the lot to confirm what it went for"
        )
      : tinted(
          null,
          "Lost?",
          "The last price recorded was above your bid — close the lot to confirm what it went for"
        );
  }
  return standing === "leading"
    ? tinted("success", "Leading", "Your bid still covers the current price")
    : tinted("error", "Outbid", "The price has passed the bid you placed — raise it or let it go");
}

/**
 * Nothing described yet (#442) — the composition is empty, so catalogue value, headroom and every
 * figure derived from them are blank on this row and will stay blank until someone says what the
 * lot holds. `warning`, like the other two chips that name work outstanding rather than a state of
 * the bidding, and shown for every status but `cancelled` — the rule is `lotNeedsComposition` in
 * `auction-lot.ts`, shared with the filter chip so the two can never disagree.
 */
export function NotDescribedChip() {
  return todo(
    "Not described",
    "Nothing is recorded as being in this lot, so it has no catalogue value to bid against"
  );
}

/**
 * Not stamps (#1624) — a catalogue, literature, an accessory, bid on like any lot. Stands where
 * *Not described* would, since it is the answer to the same question: nothing a line could describe
 * is in this lot. Untinted, because it names what the lot is rather than work outstanding.
 */
export function NotStampsChip({ description }: { description: string | null }) {
  return tinted(
    null,
    "Not stamps",
    description
      ? `${description} — not stamps, so it has no catalogue value; won, it becomes a purchase expense`
      : "Not stamps, so it has no catalogue value; won, it becomes a purchase expense"
  );
}

/**
 * Condition to settle (#1623) — some line's condition is unknown or one of several (*MNH or MH*),
 * so the lot's catalogue value, recommendation and headroom are ranges, and a won lot cannot be
 * settled into its purchase until each line has one. `warning`, like {@link NotDescribedChip}: work
 * outstanding on the description, not news about the bidding.
 */
export function ConditionToSettleChip({ lines }: { lines: number }) {
  return todo(
    "Condition to settle",
    `${lines} line${lines === 1 ? "'s" : "s'"} condition is unknown or one of several, so its figures are ranges from the lowest condition to the highest`
  );
}

/** Over the collector's ceiling — measured against the **all-in** cost, not the hammer price
 * (ADR-0021 §6), which is the whole reason the column exists. */
export function OverCeilingChip() {
  return tinted(
    "error",
    "Over ceiling",
    "The all-in cost of the current bid has passed the ceiling you set"
  );
}

/**
 * Written through the agent API and not yet confirmed (#1626). `warning`, like the other chips that
 * name work outstanding rather than a state of the bidding, and its hint says what the API did — it
 * created the lot, or which fields it changed, and when it last wrote. Nothing renders once the
 * collector has confirmed it.
 */
export function ApiReviewChip({ mark }: { mark: ApiReviewMark | null }) {
  if (!mark) return null;
  return todo(
    API_REVIEW_LABEL,
    describeApiReview(mark, AUCTION_LOT_REVIEW_FIELD_LABEL, formatInstant)
  );
}

/**
 * The same chip on a sale (#1626): shown when the sale itself was written through the API **or**
 * any of its lots carries the marker, with the count of those lots — the collector's decision, so a
 * parcel with something waiting cannot look finished from the sales list.
 */
export function SaleApiReviewChip({
  mark,
  lotsToReview,
}: {
  mark: ApiReviewMark | null;
  lotsToReview: number;
}) {
  if (!mark && lotsToReview === 0) return null;
  return tinted(
    "warning",
    lotsToReview > 0 ? `${API_REVIEW_LABEL} (${lotsToReview})` : API_REVIEW_LABEL,
    describeSaleApiReview(mark, lotsToReview, formatInstant)
  );
}
