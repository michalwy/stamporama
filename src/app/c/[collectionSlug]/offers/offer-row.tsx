"use client";

import { useState } from "react";
import type { OfferListItem } from "@/lib/offers/list";
import {
  isAuctionListing,
  isTerminalState,
  isFacebookPublish,
  menuTransitions,
  priceLabel,
  pricingReadyFor,
  quickAdvanceTarget,
  requiresSets,
  type ManualOfferTarget,
  type OfferState,
} from "@/lib/offer-rules";
import { isEmptiedListing } from "@/lib/offer-listing-drift";
import {
  assistantRunLabel,
  type AssistantRun,
  type AssistantRunAct,
} from "@/lib/offer-assistant-runs";
import { SELECT_STRIP } from "@/app/c/[collectionSlug]/inventory/inventory-copy-list";
import { EntityNoChip } from "@/app/c/[collectionSlug]/shared/entity-no-chip";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { ROW_LINK_ABOVE, RowLink } from "@/app/c/[collectionSlug]/shared/row-link";
import { useRowOpen } from "@/app/c/[collectionSlug]/shared/row-open";
import {
  RowQuickActions,
  pickRowActions,
} from "@/app/c/[collectionSlug]/shared/row-quick-actions";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  OfferStateChip,
  AuctionEndedChip,
  EmptiedListingChip,
  NeedsActionChip,
  PlatformSaleChip,
  InActiveBiddingChip,
  ListingOutOfDateChip,
  ListingToCloseChip,
  RefreshDueChip,
  ListingTypeChip,
  FacebookPostChip,
  ProposalChip,
  ReadyWhenPhotosDoneChip,
  NotMarkedReadyChip,
} from "./offer-badges";
import { Icon, type IconName } from "@/app/icons";
import { formatInstant, formatRelative } from "@/app/c/[collectionSlug]/auctions/auction-format";
import { CheckCell } from "@/app/c/[collectionSlug]/shared/cell-target";

const CHIP: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 500,
  padding: "0.125rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-page)",
  whiteSpace: "nowrap",
};

const TRANSITION_LABEL: Record<string, { label: string; icon: IconName }> = {
  ready: { label: "Mark ready", icon: "check" },
  pending: { label: "Submit for approval…", icon: "publish" },
  preparing: { label: "Back to preparing", icon: "revert" },
  active: { label: "Resume", icon: "resume" },
  paused: { label: "Pause", icon: "pause" },
  withdrawn: { label: "Withdraw", icon: "withdraw" },
};

const QUICK_ADVANCE_BTN: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  fontSize: "0.75rem",
  fontWeight: 600,
  padding: "0.125rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-accent)",
  color: "var(--color-accent)",
  background: "var(--color-accent-soft)",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

/** Facebook's one door to publishing a Ready offer (#1847): the dialog it opens chooses between live
 *  and waiting for the group's approval, so there is no separate *Submit for approval…*. */
const FACEBOOK_PUBLISH: { label: string; icon: IconName } = { label: "Publish…", icon: "publish" };

/** Label + icon for the one-click advance to `to` — publishing a `ready` offer reads "Activate" (on
 * Facebook "Publish…", #1847), and approving a `pending` one "Approve" (#1778); marking a `preparing`
 * one ready keeps the plain transition label. */
function advanceLabel(
  from: OfferState,
  to: ManualOfferTarget,
  onFacebook: boolean
): { label: string; icon: IconName } {
  if (isFacebookPublish(from, to, onFacebook)) return FACEBOOK_PUBLISH;
  if (to === "active") return from === "pending" ? { label: "Approve", icon: "activate" } : { label: "Activate", icon: "activate" };
  return TRANSITION_LABEL[to];
}

/** The ⋮ entry for moving `from` → `to`. Publishing a ready offer reads "Activate" (on Facebook
 *  "Publish…"), resuming a paused one keeps "Resume", and the two ways out of Pending say what
 *  happened to the post (#1778). */
function transitionEntryLabel(
  from: OfferState,
  to: ManualOfferTarget,
  onFacebook: boolean
): { label: string; icon: IconName } {
  if (isFacebookPublish(from, to, onFacebook)) return FACEBOOK_PUBLISH;
  if (from === "ready" && to === "active") return { label: "Activate", icon: "activate" };
  if (from === "pending" && to === "active") return { label: "Approved…", icon: "activate" };
  if (from === "pending" && to === "ready") return { label: "Rejected — back to Ready", icon: "reject" };
  return TRANSITION_LABEL[to];
}

interface OfferRowProps {
  offer: OfferListItem;
  collectionSlug: string;
  /** The list's active filters as a query string (#429), carried into the offer this row opens so
   * the detail screen can step to the next one without a trip back here. */
  listContextQuery: string;
  isLast: boolean;
  onEdit: (offer: OfferListItem) => void;
  onSetState: (offer: OfferListItem, state: ManualOfferTarget) => void;
  onDuplicate: (offer: OfferListItem) => void;
  onSell: (offer: OfferListItem) => void;
  onSetInActiveBidding: (offer: OfferListItem, value: boolean) => void;
  onDelete: (offer: OfferListItem) => void;
  /** Narrows the list to the lots of this row's Facebook post (#1842); absent while it already is. */
  onNarrowToPost?: (postNo: number) => void;
  /** Update or close this listing via the Assistant (#1969) — opens the confirmation. */
  onAssistantRun: (offer: OfferListItem, act: AssistantRunAct) => void;
  /** This offer's place in the list's Assistant queue, while it has one (#1969). */
  assistantRun: AssistantRun | null;
  /** Why the Assistant cannot be asked right now — not installed, not connected — or null. */
  assistantUnavailable: string | null;
  /** Why the selection bar's last *Remove sets sold elsewhere* or *Fix everything* left this ticked
   *  offer alone (#2581), or null. */
  leftAloneNote?: string | null;
  /** Bulk selection: when present the row gains a checkbox in the gutter the list's select-all
   * shares. **Every** row gets one, terminal offers included — unlike the copies list (#373), where
   * one eligibility rule covers every bulk action, the two actions here disagree (a withdrawn offer
   * has nothing to withdraw but can still be deleted; one with a sold set can be withdrawn but never
   * deleted), so a gutter following either of them would misdescribe the other. What an action
   * cannot do it refuses per offer and says so. */
  selection?: OfferSelection;
}

export interface OfferSelection {
  selected: boolean;
  onToggle: (offer: OfferListItem) => void;
}

/** A single offer as a stacked card row: its derived label + actions on top, then platform /
 * state / quantity / price chips. The whole row opens the offer's detail (compose) screen. */
export function OfferRow({
  offer,
  collectionSlug,
  listContextQuery,
  isLast,
  onEdit,
  onSetState,
  onDuplicate,
  onSell,
  onSetInActiveBidding,
  onDelete,
  onNarrowToPost,
  onAssistantRun,
  assistantRun,
  assistantUnavailable,
  leftAloneNote = null,
  selection,
}: OfferRowProps) {
    const [hovered, setHovered] = useState(false);
  // The detail screen walks the same filtered list this row is in (#429), so the row hands the
  // filter context on with the offer it opens.
  const detailHref = `/c/${collectionSlug}/offers/${offer.id}${listContextQuery}`;
  const rowOpen = useRowOpen(detailHref);
  const terminal = isTerminalState(offer.state);
  // When a running auction's standing bid was recorded (#1545) — shown beside it as an age, and in
  // full on hover. A closed listing's figure is final, so its age says nothing.
  const bidCheckedAt =
    isAuctionListing(offer.listingType) && offer.priceCheckedAt && !terminal && offer.price !== "0.00"
      ? new Date(offer.priceCheckedAt).toISOString()
      : null;

  // One-click advance through the linear part of the lifecycle (#255). Only shown where the next
  // move is unambiguous and permitted — a target that would list something needs ≥1 set, else the
  // server would reject it; ambiguous/terminal states fall back to the ⋮ menu.
  const advanceTo = terminal ? null : quickAdvanceTarget(offer.state);
  const canAdvance =
    advanceTo !== null &&
    (!requiresSets(advanceTo) || offer.setCount > 0) &&
    // Ready / Active need an asking price too (#336) — and, on an auction, the starting price it was
    // listed at (#449). The step is offered from the detail screen, where both are editable, rather
    // than as a button here that would only fail.
    pricingReadyFor(offer.listingType, advanceTo, offer.price, offer.startingPrice);

  const stateActions: RowAction[] = menuTransitions(offer.state, offer.facebookGroupId !== null)
    .filter((s): s is ManualOfferTarget => s !== "sold")
    .map((s) => {
      const { label, icon } = transitionEntryLabel(offer.state, s, offer.facebookGroupId !== null);
      return {
        key: s,
        label,
        icon,
        danger: s === "withdrawn",
        onSelect: () => onSetState(offer, s),
      };
    });

  // The way off *Needs action* (#1804/#1969): the action the offer calls for is the row's button, the
  // other one its ⋮ entry — a highlight, never a restriction. Neither while the offer is in the queue
  // or once its run is done (the row is re-read when the queue drains); after a failure, both again.
  const remedy = offer.assistant?.remedy ?? null;
  const queued = assistantRun !== null && assistantRun.status !== "failed";
  const otherAct: AssistantRunAct | null =
    remedy && !queued ? (remedy.action === "close" ? "update" : "close") : null;

  const menuActions: RowAction[] = [
    ...(offer.url
      ? [{ key: "listing", label: offer.state === "pending" ? "Open pending post" : "Open listing", icon: "externalLink", onSelect: () => window.open(offer.url!, "_blank", "noopener,noreferrer") } as RowAction]
      : []),
    ...(terminal
      ? []
      : [{ key: "edit", label: "Edit", icon: "edit", onSelect: () => onEdit(offer) } as RowAction]),
    ...stateActions,
    ...(!terminal && offer.setCount > 0
      ? [{ key: "sell", label: "Sell", icon: "sell", onSelect: () => onSell(offer) } as RowAction]
      : []),
    ...(otherAct
      ? [
          {
            key: `assistant-${otherAct}`,
            label: otherAct === "close" ? "Close via Assistant…" : "Update via Assistant…",
            icon: otherAct === "close" ? "withdraw" : "refresh",
            disabled: assistantUnavailable !== null,
            hint: assistantUnavailable ?? undefined,
            onSelect: () => onAssistantRun(offer, otherAct),
          } as RowAction,
        ]
      : []),
    ...(offer.inActiveBidding
      ? [
          {
            key: "clear-bidding",
            label: "Clear active bidding",
            icon: "bidding",
            onSelect: () => onSetInActiveBidding(offer, false),
          } as RowAction,
        ]
      : offer.state === "active"
        ? [
            {
              key: "mark-bidding",
              label: "Mark in active bidding",
              icon: "bidding",
              onSelect: () => onSetInActiveBidding(offer, true),
            } as RowAction,
          ]
        : []),
    {
      key: "duplicate",
      label: "List on another platform",
      icon: "duplicate",
      onSelect: () => onDuplicate(offer),
    },
    {
      key: "delete",
      label: "Delete",
      icon: "delete",
      danger: true,
      separatorBefore: true,
      onSelect: () => onDelete(offer),
    },
  ];

  const checked = !!selection?.selected;

  return (
    <div
      style={{
        borderBottom: isLast ? undefined : "1px solid var(--color-border)",
        // The gutter is a sibling of the card, not part of it: the card is one big click target that
        // opens the offer, and a checkbox inside it would be a hole in that target.
        ...(selection ? { display: "flex", alignItems: "stretch" } : {}),
        // A ticked row leads — what is selected is what the bar above is about to act on.
        ...(checked ? { background: "var(--color-accent-soft)" } : {}),
      }}
    >
      {selection && (
        // The whole strip is the hit area rather than the 13px box in it, and its click never
        // reaches the row's navigation handler (#1589).
        <CheckCell style={SELECT_STRIP}>
          <input
            type="checkbox"
            checked={checked}
            onChange={() => selection.onToggle(offer)}
            aria-label={`Select offer ${offer.name ?? offer.label}`}
            style={{ cursor: "pointer" }}
          />
        </CheckCell>
      )}
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        {...rowOpen}
        style={{
          position: "relative",
          flex: selection ? 1 : undefined,
          minWidth: 0,
          padding: "0.75rem 1.25rem",
          // Transparent while ticked, so the wrapper's tint shows through the card rather than the
          // card's own surface hiding it; hover still wins, being the more immediate signal.
          background: hovered
            ? "var(--color-bg-row-hover)"
            : checked
              ? "transparent"
              : "var(--color-bg-elevated)",
          transition: "background 0.1s ease",
          cursor: "pointer",
          opacity: terminal ? 0.7 : 1,
        }}
      >
        <RowLink
          href={detailHref}
          label={offer.name ?? offer.label}
          title={offer.name ?? offer.label}
        />

        {/* Line 1: offer label + actions */}
        <div style={{ display: "flex", alignItems: "baseline", gap: "0.5rem" }}>
          <span
            style={{
              fontSize: "0.9375rem",
              fontWeight: 600,
              color: "var(--color-text-primary)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              maxWidth: "70%",
            }}
          >
            {offer.name ?? offer.label}
          </span>
          <span style={{ flex: 1 }} />
          {/* The two things done to an offer *from the list*: correcting its terms, and recording
              that it sold. Nothing for opening it — the row itself is the offer's door (#1591), so an
              icon for it would aim at what the whole row already does — and deliberately not
              **Open listing**, which line 2 already carries as a labelled `Listing` chip: a
              promotion is a shortcut past the menu, not a second copy of a control on the row. */}
          <span
            onClick={(e) => e.stopPropagation()}
            style={{ ...ROW_LINK_ABOVE, display: "inline-flex", alignItems: "center", gap: "0.25rem" }}
          >
            <RowQuickActions actions={pickRowActions(menuActions, ["edit", "sell"])} visible={hovered} />
            <RowActionsMenu actions={menuActions} ariaLabel="Offer actions" />
          </span>
        </div>

        {/* Line 2: number / platform / state / quantity / price. Lifted above the row's link
            overlay (#557): nearly every chip on it carries a tooltip and one carries a button, and
            an anchor drawn over them swallows both. A plain click here still opens the offer,
            through the row's own handler. */}
        <div style={{ ...ROW_LINK_ABOVE, display: "flex", alignItems: "center", gap: "0.375rem", marginTop: "0.5rem", flexWrap: "wrap" }}>
          {/* The offer's own short number (#416/#470), leading the line as it does on a purchase or
              a sale row: it identifies the row rather than describing it, and it is what the
              quick-jump box (#431) and the `/o/<slug>/<no>` address are typed from. */}
          <EntityNoChip entity="offer" no={offer.offerNo} prefix="o" />
          <Tooltip content="Platform">
            <span style={CHIP}>{offer.platformName}</span>
          </Tooltip>
          {/* A lot of a multi-lot Facebook post names its post (#1842). */}
          {offer.facebookPost && (
            <FacebookPostChip
              collectionSlug={collectionSlug}
              postNo={offer.facebookPost.postNo}
              title={offer.facebookPost.title}
              lotNo={offer.facebookPost.lotNo}
              onNarrow={onNarrowToPost ? () => onNarrowToPost(offer.facebookPost!.postNo) : undefined}
            />
          )}
          {/* A lot of a proposal names it (#2287). */}
          {offer.proposal && (
            <ProposalChip
              collectionSlug={collectionSlug}
              proposalNo={offer.proposal.proposalNo}
              contactName={offer.proposal.contactName}
            />
          )}
          <OfferStateChip state={offer.state} />
          {/* Mark ready waiting for the photos, or why the last wait did not end in Ready (#1893) —
              the same two chips the offer's own screen shows. The button gives way to the first:
              pressing it again would only join the wait. */}
          {offer.readyAfterPhotos && <ReadyWhenPhotosDoneChip />}
          {!offer.readyAfterPhotos && offer.readyAfterPhotosRefusal && (
            <NotMarkedReadyChip reason={offer.readyAfterPhotosRefusal} />
          )}
          {canAdvance && advanceTo && !offer.readyAfterPhotos && (() => {
            const { label, icon } = advanceLabel(offer.state, advanceTo, offer.facebookGroupId !== null);
            return (
              <Tooltip content={label}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetState(offer, advanceTo);
                  }}
                  aria-label={label}
                  style={QUICK_ADVANCE_BTN}
                >
                  <Icon name={icon} size="sm" />
                  {label}
                </button>
              </Tooltip>
            );
          })()}
          {offer.needsAction && <NeedsActionChip soldCopyCount={offer.soldCopyCount} />}
          {remedy && !queued && (
            <Tooltip content={assistantUnavailable ?? remedy.hint}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAssistantRun(offer, remedy.action);
                }}
                disabled={assistantUnavailable !== null}
                style={{
                  ...QUICK_ADVANCE_BTN,
                  ...(assistantUnavailable !== null ? { opacity: 0.55, cursor: "default" } : {}),
                }}
              >
                <Icon name={remedy.action === "close" ? "withdraw" : "refresh"} size="sm" />
                {remedy.action === "close" ? "Close via Assistant" : "Update via Assistant"}
              </button>
            </Tooltip>
          )}
          {assistantRun && <AssistantRunChip run={assistantRun} />}
          {leftAloneNote && <LeftAloneChip reason={leftAloneNote} />}
          {/* An auction (#449) — shown because the figure at the end of this line is then a standing
              bid rather than a price the seller set. "In bidding" beside it is the other question:
              whether anyone has actually bid (#215). */}
          <ListingTypeChip listingType={offer.listingType} />
          {offer.inActiveBidding && <InActiveBiddingChip />}
          {/* …and whether that bidding is over with nobody having settled it (#490): the auction's
              moment has passed, somebody bid, and only the collector can say what became of it. */}
          {offer.needsResolution && <AuctionEndedChip facebook={offer.facebookGroupId !== null} />}
          {/* …and the end of that road: the marketplace has taken an order for this listing and no
              sale is recorded here yet (#499). It sits after the auction chips because it is what
              they turn into, and because it is the one that is no longer a question. */}
          {offer.platformSale && (
            <PlatformSaleChip
              paymentStatus={offer.platformSale.paymentStatus}
              orderId={offer.platformSale.orderId}
              platformName={offer.platformName}
            />
          )}
          {/* The live listing does not match this record any more (#542). After the committed-stock
              chips and before the plain descriptive ones: it is a problem, but the mildest of them —
              a listing that is wrong rather than stock promised twice. */}
          {offer.listingOutOfDate && <ListingOutOfDateChip since={offer.listingOutOfDate} />}
          {/* Sold through a sale on another platform, its own listing still up (#2343). */}
          {offer.listingToClose && <ListingToCloseChip platformName={offer.platformName} />}
          {/* …and one that is right but has sunk out of sight on its platform (#1718). */}
          {offer.refreshDueDays !== null && <RefreshDueChip days={offer.refreshDueDays} />}
          {/* …and why that listing cannot simply be updated: nothing is left in it (#1277). Also on a
              withdrawn offer, which is how one emptied before the fix is found under Withdrawn. */}
          {isEmptiedListing(offer.state, offer.setCount) && <EmptiedListingChip state={offer.state} />}
          {offer.setCount > 1 && (
            <Tooltip content="Sets in this offer">
              <span style={CHIP}>{offer.setCount}×</span>
            </Tooltip>
          )}
          {/* A pending offer's link leads to the post waiting for approval, and says so (#1778). */}
          {offer.url && (
            <Tooltip content={offer.state === "pending" ? "Open the post waiting for approval" : "Open the platform listing"}>
              <a
                href={offer.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                style={{ ...CHIP, color: "var(--color-accent)", textDecoration: "none" }}
              >
                <Icon name="externalLink" size="sm" /> {offer.state === "pending" ? "Pending post" : "Listing"}
              </a>
            </Tooltip>
          )}
          <Tooltip
            content={bidCheckedAt ? `${priceLabel(offer.listingType)}, recorded ${formatInstant(bidCheckedAt)}` : priceLabel(offer.listingType)}
            align="end"
            style={{ marginLeft: "auto" }}
          >
            <span
              style={{
                fontSize: "0.875rem",
                fontWeight: 600,
                fontVariantNumeric: "tabular-nums",
                color: "var(--color-text-primary)",
                whiteSpace: "nowrap",
              }}
            >
              {offer.price === "0.00" ? (
                // An unbid auction is not unpriced — it is up with nobody having bid (#449).
                <span style={{ color: "var(--color-text-muted)", fontWeight: 500 }}>
                  {isAuctionListing(offer.listingType) ? "No bids yet" : "No price yet"}
                </span>
              ) : (
                <>
                  {offer.price} {offer.currency}
                  {offer.priceBase && (
                    <span style={{ marginLeft: "0.375rem", fontWeight: 500, fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                      ≈ {offer.priceBase} {offer.baseCurrency}
                    </span>
                  )}
                  {/* A standing bid with its age (#1545): on a platform whose bids are typed by
                      hand, a figure recorded days ago has to look it. */}
                  {bidCheckedAt && (
                    <span style={{ marginLeft: "0.375rem", fontWeight: 500, fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                      · {formatRelative(bidCheckedAt, new Date())}
                    </span>
                  )}
                </>
              )}
            </span>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}

/** Why a bulk fix left this ticked offer alone (#2581) — on its row, so it is read where the offer is. */
function LeftAloneChip({ reason }: { reason: string }) {
  return (
    <span
      role="status"
      style={{
        ...CHIP,
        display: "inline-flex",
        alignItems: "center",
        gap: "0.25rem",
        color: "var(--color-warning)",
        border: "1px solid var(--color-warning)",
        whiteSpace: "normal",
      }}
    >
      <Icon name="warning" size="sm" />
      Left alone: {reason}
    </span>
  );
}

/** Where this offer is in the list's Assistant queue (#1969): *Queued*, what the running one is doing,
 *  *Closed* / *Updated*, or *Failed:* with the reason — on the row, so it is read where the offer is. */
function AssistantRunChip({ run }: { run: AssistantRun }) {
  const tone =
    run.status === "failed"
      ? "var(--color-error)"
      : run.status === "done"
        ? "var(--color-accent)"
        : "var(--color-text-secondary)";
  return (
    <span
      role="status"
      style={{
        ...CHIP,
        display: "inline-flex",
        alignItems: "center",
        gap: "0.25rem",
        color: tone,
        border: `1px solid ${run.status === "failed" ? "var(--color-error)" : "var(--color-border)"}`,
        whiteSpace: run.status === "failed" ? "normal" : "nowrap",
      }}
    >
      <Icon
        name={run.status === "failed" ? "warning" : run.status === "done" ? "check" : "assistant"}
        size="sm"
      />
      {assistantRunLabel(run)}
    </span>
  );
}
