"use client";

import { RecordNotShown } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ConfirmDialog } from "@/app/dialog-shell";
import type { CollectionAreaData } from "@/lib/areas";
import type { IssueHeader } from "@/lib/issues";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { useToast } from "@/app/toast-provider";
import { RecordRecentVisit } from "@/app/c/[collectionSlug]/shared/record-recent-visit";
import {
  useAuctionSaleDetail,
  useInvalidateAuctions,
  type AuctionLotDetailView,
} from "../../use-auctions-query";
import { AuctionLotFormDialog } from "../../auction-lot-form-dialog";
import { AuctionLotCardsView } from "./auction-lot-cards-view";
import { AuctionSaleFormDialog } from "../../auction-sale-form-dialog";
import { AuctionSettleDialog } from "./auction-settle-dialog";
import { SaleFinishQuestion } from "../../sale-finish-question";
import type { AuctionSaleFinishAsk } from "@/lib/auctions";
import {
  AUCTION_LOT_OUTCOMES,
  AUCTION_LOT_OUTCOME_LABEL,
  type AuctionLotOutcome,
} from "@/lib/auction-rules";
import { lotHasSignal, LOT_SIGNALS, type LotSignal } from "@/lib/auction-lot";
import { SaleApiReviewChip, SaleStatusChip } from "../../auction-badges";
import { SIGNALS } from "../../auction-controls";
import { FilterChip, FILTER_CONTROL_STYLE } from "@/app/c/[collectionSlug]/shared/filter-chip";
import { TagFilterControl } from "@/app/c/[collectionSlug]/shared/tag-filter-control";
import { tagsMatchFilter } from "@/lib/tag-filter";
import { useAuctionSaleView } from "./use-auction-sale-view";
import {
  auctionSaleViewOnArrival,
  auctionSaleViewPatchOnArrival,
  type AuctionSaleView,
} from "./sale-view-params";
import { arrivalLotId } from "@/app/c/[collectionSlug]/shared/lot-arrival";
import { formatBase, formatDay } from "../../auction-format";
import { Icon } from "@/app/icons";

/** When to release the arrival mark on a deep-linked lot card. This is a **floor** under the 2s
 * `.arrival-flash` animation in `globals.css`, not a duration of its own: the animation starts a
 * commit or two after this timer does (the card waits for the view preferences to be read), and
 * dropping the class early would cut the fade off part-way. Nothing is on screen once the
 * animation has ended, so overshooting costs nothing. */
const ARRIVAL_FLASH_MS = 2400;

type DialogState =
  | { kind: "none" }
  | { kind: "addLot" }
  | { kind: "editSale" }
  | { kind: "editLot"; lot: AuctionLotDetailView }
  | { kind: "deleteLot"; lot: AuctionLotDetailView }
  | { kind: "settle" }
  | { kind: "close" }
  // Every lot is closed: settle, close or not now? (#1954)
  | { kind: "finish"; ask: AuctionSaleFinishAsk };

const CARD: React.CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.75rem",
  background: "var(--color-bg-elevated)",
  padding: "1.25rem",
};

/** The clock the lots age against — one instant for the whole screen, refreshed each minute. */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

interface AuctionSaleDetailPanelProps {
  collectionId: string;
  collectionSlug: string;
  saleId: string;
  /** For the composition editor's stamp picker and catalog-number formatting (#353). */
  areas: CollectionAreaData[];
  /** Issue headers for the lines' issue groups, so they carry the same catalog chips and stamp
   * count the purchase-order and offer views show (#353). */
  issueHeaderById: Record<string, IssueHeader>;
}

/**
 * A sale's own screen: the terms that price the parcel (currency, premium, shipping), what it adds
 * up to, and the lots in it.
 *
 * The flat list is where lots are *watched*; this is where a parcel is *paid for*. Hence the
 * emphasis: the totals lead, and shipping appears once here rather than on every lot row, because
 * a parcel ships once however many lots are in it.
 */
export function AuctionSaleDetailPanel({
  collectionId,
  collectionSlug,
  saleId,
  areas,
  issueHeaderById,
}: AuctionSaleDetailPanelProps) {
  const now = useMinuteClock();
  // Which lot the collector arrived to see (#374). A click on the flat watchlist lands here with
  // `?lot=<id>`, and the card for it scrolls into view and flashes once.
  //
  // That is **all** it does (#850). The param carries one fact — how you got here — which is true
  // for a second and irrelevant afterwards, so it is *consumed on arrival*: latched here, dropped
  // from the address bar, and released again once the flash has run. What it replaced was a
  // persistent ring and a labelled strip with a ✕ to dismiss it, which asked the collector to
  // acknowledge their own click.
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  // Read once, on the render the screen opens on: the param is about to be taken out of the URL,
  // and both the flash and the exception below must outlive that.
  const [requestedLotId] = useState<string | null>(() => searchParams.get("lot"));
  const [dialog, setDialog] = useState<DialogState>({ kind: "none" });
  const { data: sale, isLoading, isFetching, error: loadError, refetch } = useAuctionSaleDetail(collectionId, saleId);
  // A sale whose lots were all closed without the question being asked — through the agent API, or
  // before #1954 — asks it on opening, once (#1954). Read off the first fetch to settle rather than
  // a copy cached from an earlier visit, and only then: a lot closed on this screen asks through
  // its own close, so this cannot ask a second time.
  const [finishLooked, setFinishLooked] = useState(false);
  if (sale && !isFetching && !finishLooked) {
    setFinishLooked(true);
    if (sale.finish && !sale.finishAsked && dialog.kind === "none") {
      setDialog({
        kind: "finish",
        ask: {
          saleId: sale.id,
          saleName: sale.name,
          finish: sale.finish,
          wonCount: sale.lots.filter((lot) => lot.outcome === "won" && !lot.settled).length,
        },
      });
    }
  }
  const lotIds = useMemo(() => sale?.lots.map((l) => l.id) ?? [], [sale]);
  // Only a lot **this sale holds** is an arrival (#1015) — the purchase order's rule (#911),
  // through the same helper. A param naming anything else has nothing to point at, so it resolves
  // to null and everything below, the consumption included, is conditional on that. The parcel is
  // fetched in the browser, so until it has loaded nothing resolves at all.
  const askedForLotId = arrivalLotId(requestedLotId, lotIds);
  // The flash is over after a couple of seconds; the lot having been asked for is not (#1356).
  const [flashDone, setFlashDone] = useState(false);
  const arrivedLotId = flashDone ? null : askedForLotId;
  // **An arrival shows its lot as a card** (#911's rule, taken here 2026-09-24): with *Group by →
  // Lot* remembered off there is no card to scroll to or flash, so the lot view is borrowed for
  // the visit. Never written to the remembered view, and ended by the collector's own press on
  // *Group by* — see `auctionSaleViewPatchOnArrival`.
  const [arrivalHolds, setArrivalHolds] = useState(true);
  const arrivalHoldsView = arrivalHolds && askedForLotId !== null;
  // Whether the address mirror should wait for the param to be consumed: while the parcel is still
  // loading nobody knows yet, and once it has loaded only a param it answers is going anywhere.
  const lotParam = searchParams.get("lot");
  const arrivalPending = Boolean(lotParam) && (!sale || arrivalLotId(lotParam, lotIds) !== null);
  // **The whole toolbar over the lots, in the address and remembered across sales** (#1353) — the
  // status chips here, and grouping / *Only* / sort down in the cards view, all off one value.
  //
  // The two chip groups used to be plain `useState`, on the argument that *"this is one parcel
  // being worked through — 'what is still running', then 'what did I win' while settling — not a
  // view anyone links to."* **Superseded 2026-09-19 (#1353), and the argument is kept rather than
  // deleted**: the collector reported the opposite, that setting the view up again after every
  // reload is the cost, and this was the one auction screen that forgot — the lots list (#1018)
  // and the sales list (#496) both remember. The narrowing is answered by being **said out loud**
  // instead, in the band below the toolbar, exactly as #1018 answered it.
  //
  // The derived states are computed here rather than fetched: the sale's lots are already in hand,
  // and the rules are pure.
  const {
    view: rememberedView,
    setView: setRememberedView,
    clearFilters,
  } = useAuctionSaleView(collectionId, `/c/${collectionSlug}/auctions/sales/${saleId}`, arrivalPending);
  const view = auctionSaleViewOnArrival(rememberedView, arrivalHoldsView);
  const setView = useCallback(
    (patch: Partial<AuctionSaleView>) => {
      const next = auctionSaleViewPatchOnArrival(patch, rememberedView, arrivalHoldsView);
      if (next.endsHold) setArrivalHolds(false);
      setRememberedView(next.patch);
    },
    [rememberedView, arrivalHoldsView, setRememberedView]
  );
  const { signal, outcome } = view;
  const [isPending, startTransition] = useTransition();
  const [actionError, setActionError] = useState<string | undefined>();
  const { invalidateAll } = useInvalidateAuctions();
  const { toast } = useToast();

  // Take the param out of the address bar once it has been answered. A reload is then an ordinary
  // sale screen — the provenance is spent, and re-flashing it minutes later would be telling the
  // collector something that stopped being true the moment they arrived. That one param only, so
  // anything else in the URL survives; `replace`, since undoing an arrival is not a step anyone
  // walks back through; and `scroll: false`, or the navigation would jump the window to the top
  // against the card scrolling itself into view.
  useEffect(() => {
    // Read back through the same rule the latch resolves with (#1015): the param is consumed
    // **because** it was answered, and a `?lot=` naming no lot of this sale is answered by nothing
    // — it stays in the address rather than being tidied away over a screen that did not react.
    if (!arrivalLotId(searchParams.get("lot"), lotIds)) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("lot");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [searchParams, lotIds, pathname, router]);

  // And release the mark once the flash is over, so a card that remounts later — the grouping
  // toggled, a filter changed — does not replay an arrival from ten minutes ago. Only resolved
  // once the parcel has loaded, because the cards mount with it and a timer started against the
  // "Loading sale…" line would expire before anything was on screen.
  useEffect(() => {
    if (!arrivedLotId) return;
    const timer = setTimeout(() => setFlashDone(true), ARRIVAL_FLASH_MS);
    return () => clearTimeout(timer);
  }, [arrivedLotId]);

  function runLotAction(
    action: () => Promise<{ status: "success" } | { status: "error"; message: string }>
  ) {
    setActionError(undefined);
    startTransition(async () => {
      const result = await action();
      if (result.status === "success") invalidateAll(collectionId);
      else setActionError(result.message);
    });
  }

  if (isLoading) {
    return <p style={{ color: "var(--color-text-muted)", fontSize: "0.9375rem" }}>Loading sale…</p>;
  }
  if (!sale) {
    return (
      <RecordNotShown
        error={loadError}
        gone="This auction sale no longer exists."
        failed="The auction sale could not be loaded."
        onRetry={() => void refetch()}
      />
    );
  }

  const { summary } = sale;
  /** Every money field on this card in the collection's base currency too (#498) — one rate for the
   * parcel, since a sale carries one currency for all of it. */
  const inBase = (amount: string | null) => formatBase(amount, sale.baseRate, sale.baseCurrency);
  // The whole parcel is already loaded, so narrowing it is a client-side question — no second
  // request, and the counts come off the same rows the chips filter.
  const outcomeCounts = sale.lots.reduce<Partial<Record<AuctionLotOutcome, number>>>((acc, lot) => {
    acc[lot.outcome] = (acc[lot.outcome] ?? 0) + 1;
    return acc;
  }, {});

  // The parcel's own fees price every signal here, exactly as they do server-side — shipping left
  // out, because a signal is about one lot.
  const fees = { premiumPercent: sale.premiumPercent, premiumFixed: sale.premiumFixed };
  const carries = (lot: AuctionLotDetailView, s: LotSignal) =>
    lotHasSignal(
      s,
      {
        status: lot.status,
        endsAt: new Date(lot.endsAt),
        currentBid: lot.currentBid,
        myBid: lot.myBid,
        maxBid: lot.maxBid,
        fees,
      },
      now
    );
  const signalCounts = Object.fromEntries(
    LOT_SIGNALS.map((s) => [s, sale.lots.filter((lot) => carries(lot, s)).length])
  ) as Record<LotSignal, number>;

  // The tag filter (#1625) is `tag-filter.ts`' own reading, asked in memory — the same answer the
  // flat watchlist's server filter gives for the same lot.
  const tagFilter = { tagIds: view.tagIds, tagMode: view.tagMode };
  const visibleLots = sale.lots.filter(
    (lot) =>
      (!outcome || lot.outcome === outcome) &&
      (!signal || carries(lot, signal)) &&
      tagsMatchFilter(
        lot.tags.map((t) => t.id),
        tagFilter
      )
  );

  // Settlement (#28). A parcel is paid for as a whole, so the action only appears once every lot's
  // outcome is recorded: while something is still being watched the parcel's contents — and its
  // total — are not yet known. With nothing won there is no purchase to make and the parcel is
  // simply closed, which is the same end of the same road.
  const wonCount = sale.lots.filter((lot) => lot.outcome === "won" && !lot.settled).length;
  const openCount = outcomeCounts.pending ?? 0;
  const settleBlocked =
    openCount > 0
      ? `Close ${openCount} lot${openCount === 1 ? "" : "s"} still open first — confirming what ${openCount === 1 ? "it went" : "they went"} for is what says whether ${openCount === 1 ? "it is" : "they are"} in this parcel.`
      : undefined;
  const canSettle = sale.status === "open" && wonCount > 0;
  const canClose = sale.status === "open" && wonCount === 0 && sale.lots.length > 0;
  // The finishing action takes the emphasis once it is the thing to do; until then adding lots is.
  const settlementIsPrimary = (canSettle || canClose) && !settleBlocked;
  const PRIMARY_BUTTON: React.CSSProperties = {
    ...FILTER_CONTROL_STYLE,
    fontWeight: 600,
    color: "#fff",
    background: "var(--color-action-primary)",
    border: "none",
    padding: "0.375rem 0.875rem",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {/* Recorded from the panel rather than from the page (#599), because this is the one detail
          screen whose record is fetched in the browser: the page knows only the id, and an entry
          carrying an id and no name is a row nobody can read. */}
      <RecordRecentVisit
        collectionId={collectionId}
        kind="auctionSale"
        id={saleId}
        href={`/c/${collectionSlug}/auctions/sales/${saleId}`}
        label={sale.name}
        sublabel={sale.sellerName || sale.platformName}
      />
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        <h2
          style={{
            margin: 0,
            fontSize: "1.25rem",
            fontWeight: 600,
            color: "var(--color-text-primary)",
          }}
        >
          {sale.name}
        </h2>
        <SaleStatusChip status={sale.status} finish={sale.finish} />
        <SaleApiReviewChip mark={sale.apiReview} lotsToReview={sale.lotsToReview} />
        {sale.url && (
          <a
            href={sale.url}
            target="_blank"
            rel="noopener noreferrer"
            style={{ fontSize: "0.8125rem", color: "var(--color-accent)" }}
          >
            <Icon name="externalLink" size="sm" /> Catalogue
          </a>
        )}
        <span style={{ flex: 1 }} />
        {actionError && (
          <span style={{ fontSize: "0.8125rem", color: "var(--color-error)" }}>{actionError}</span>
        )}
        {/* *Confirm* for the whole parcel (#1626): the sale's own marker and every lot's, in one
            press. Only while something waits — one lot at a time is its ⋮ menu. Allowed on a
            settled sale too: the marker is about what the API wrote, not about whether it can still
            be edited. */}
        {(sale.apiReview || sale.lotsToReview > 0) && (
          <Tooltip
            align="end"
            content={
              sale.lotsToReview > 0
                ? `You have reviewed what the agent API wrote — remove the To review mark from this sale and its ${sale.lotsToReview} lot${sale.lotsToReview === 1 ? "" : "s"}.`
                : "You have reviewed what the agent API wrote — remove the To review mark from this sale."
            }
          >
            <button
              type="button"
              disabled={isPending}
              onClick={() => {
                setActionError(undefined);
                startTransition(async () => {
                  const { confirmAuctionSaleReviewAction } = await import("@/app/actions/auctions");
                  const result = await confirmAuctionSaleReviewAction(collectionId, saleId);
                  if (result.status === "success") {
                    invalidateAll(collectionId);
                    toast({ message: `${sale.name} confirmed` });
                  } else setActionError(result.message);
                });
              }}
              style={{ ...FILTER_CONTROL_STYLE, cursor: isPending ? "not-allowed" : "pointer", fontWeight: 600 }}
            >
              Confirm all
            </button>
          </Tooltip>
        )}
        <button
          type="button"
          onClick={() => setDialog({ kind: "editSale" })}
          disabled={sale.purchaseId !== null}
          style={{ ...FILTER_CONTROL_STYLE, cursor: sale.purchaseId ? "not-allowed" : "pointer", fontWeight: 600 }}
        >
          Edit sale
        </button>
        {/* Adding from here needs no seller, platform or matching: the parcel is the screen. */}
        <button
          type="button"
          onClick={() => setDialog({ kind: "addLot" })}
          disabled={sale.purchaseId !== null}
          style={{
            ...(settlementIsPrimary ? FILTER_CONTROL_STYLE : PRIMARY_BUTTON),
            cursor: sale.purchaseId ? "not-allowed" : "pointer",
            fontWeight: 600,
          }}
        >
          Add lot
        </button>
        {sale.purchaseId ? (
          <Link
            href={`/c/${collectionSlug}/purchases/${sale.purchaseId}`}
            style={{ ...PRIMARY_BUTTON, textDecoration: "none", display: "inline-block" }}
          >
            View purchase →
          </Link>
        ) : canSettle ? (
          <Tooltip
            // Anchored to its right edge: these buttons sit at the end of the header row, so a
            // centred bubble runs off the window and gets cut.
            align="end"
            content={
              settleBlocked ??
              `Turn the ${wonCount} won lot${wonCount === 1 ? "" : "s"} into a purchase, with their contents as copies to sort.`
            }
          >
            <button
              type="button"
              onClick={() => setDialog({ kind: "settle" })}
              disabled={!!settleBlocked}
              style={{
                ...(settlementIsPrimary ? PRIMARY_BUTTON : FILTER_CONTROL_STYLE),
                cursor: settleBlocked ? "not-allowed" : "pointer",
                fontWeight: 600,
              }}
            >
              Settle…
            </button>
          </Tooltip>
        ) : canClose ? (
          <Tooltip
            align="end"
            content={
              settleBlocked ??
              "Nothing was won from this parcel, so there is nothing to buy. Closing files it — the lots stay as the price record they are."
            }
          >
            <button
              type="button"
              onClick={() => setDialog({ kind: "close" })}
              disabled={!!settleBlocked}
              style={{
                ...(settlementIsPrimary ? PRIMARY_BUTTON : FILTER_CONTROL_STYLE),
                cursor: settleBlocked ? "not-allowed" : "pointer",
                fontWeight: 600,
              }}
            >
              Close sale
            </button>
          </Tooltip>
        ) : null}
      </div>

      {/* Terms + totals. The two halves are one question — what this parcel costs — so they share
          a card rather than sitting in two. */}
      <div style={{ ...CARD, display: "flex", gap: "2rem", flexWrap: "wrap" }}>
        <Field label="Seller" value={sale.sellerName} />
        <Field label="Platform" value={sale.platformName} />
        <Field label="Currency" value={sale.currency} />
        <Field label="Closes" value={sale.endsAt ? formatDay(sale.endsAt) : "per lot"} />
        <Field
          label="Buyer's premium"
          value={
            sale.premiumPercent || sale.premiumFixed
              ? [
                  sale.premiumPercent ? `${sale.premiumPercent}%` : null,
                  sale.premiumFixed ? `+ ${sale.premiumFixed} ${sale.currency}/lot` : null,
                ]
                  .filter(Boolean)
                  .join(" ")
              : "none"
          }
        />
        <Field
          label="Shipping"
          value={sale.shippingCost ? `${sale.shippingCost} ${sale.currency}` : "not quoted"}
          hint="For the whole parcel — counted once, however many lots are won."
          base={inBase(sale.shippingCost)}
        />
        <span style={{ flex: 1 }} />
        <Field
          label="Bids"
          value={`${summary.bidTotal} ${sale.currency}`}
          hint={`Over the ${summary.payableCount} lot${summary.payableCount === 1 ? "" : "s"} you would pay for — open and won.`}
          base={inBase(summary.bidTotal)}
        />
        <Field
          label="All-in"
          value={`${summary.allInTotal} ${sale.currency}`}
          hint="Bids plus premium on every payable lot, plus shipping once."
          strong
          base={inBase(summary.allInTotal)}
        />
        {/* What the parcel can still cost (#523). The two are one question asked twice: what is
            already on the hook, and what carrying the bidding through to the ceilings would come
            to. Both sit beside All-in rather than replacing it — that one says what the parcel
            costs at today's prices, and these say what it can cost. */}
        <Field
          label="Committed"
          value={`${summary.committedTotal} ${sale.currency}`}
          hint="What you owe if every bid you have placed wins at your own maximum — the settled price on the lots already won, plus shipping once. A lot you have not bid on, or one whose price has already passed your ceiling, costs nothing here."
          strong
          base={inBase(summary.committedTotal)}
        />
        <Field
          label="At ceiling"
          value={`${summary.ceilingTotal} ${sale.currency}`}
          hint="The same, if every open lot is bid up to its ceiling. A ceiling is already an all-in figure, so it is counted as it stands; where your placed bid is higher, that is what counts. A lot the price has already carried past your ceiling is left out — it needs a new ceiling before it can cost you anything."
          base={inBase(summary.ceilingTotal)}
        />
        {/* What the parcel is worth against what it costs (#353). Unlike a lot row's headroom this
            one has shipping in it — that is what the parcel actually costs, and shipping is added
            here exactly once. */}
        <Field
          label="Catalogue"
          value={`${summary.catalogTotal} ${sale.currency}`}
          hint={
            summary.unvaluedCount > 0
              ? `Over the payable lots whose contents are described. ${summary.unvaluedCount} of them ${summary.unvaluedCount === 1 ? "is" : "are"} not, so this is lower than the parcel is worth.`
              : "Catalogue value of everything this parcel is described as holding."
          }
          base={inBase(summary.catalogTotal)}
        />
        <Field
          label="Headroom"
          value={summary.headroom === null ? "—" : `${summary.headroom} ${sale.currency}`}
          hint="Catalogue value less the all-in cost of the parcel, shipping included."
          base={inBase(summary.headroom)}
          tone={
            summary.headroom === null ? undefined : Number(summary.headroom) < 0 ? "bad" : "good"
          }
          strong
        />
      </div>

      {/* A lot whose condition is still to settle (#1623) is valued as a range, and the parcel's
          figures above take each at its low end — the cautious one — which is said rather than
          left for the collector to infer. */}
      {summary.rangeLotCount > 0 && summary.catalogTotalHigh !== null && (
        <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-warning)" }}>
          {summary.rangeLotCount} lot{summary.rangeLotCount === 1 ? " has its" : "s have their"}{" "}
          condition to settle, so <strong>Catalogue</strong> and <strong>Headroom</strong> are at the
          low end — up to {summary.catalogTotalHigh} {sale.currency} at the high end.
        </p>
      )}

      {summary.unbidCount > 0 && (
        <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-warning)" }}>
          {summary.unbidCount} payable lot{summary.unbidCount === 1 ? " has" : "s have"} no bid
          recorded, so the totals above are lower than what this parcel will actually cost.
        </p>
      )}

      {/* The exposure figures' own gap (#523), stated for the same reason: a lot with neither a bid
          nor a ceiling is not costed at all, and a total that quietly omits it looks complete. */}
      {summary.uncappedCount > 0 && (
        <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-warning)" }}>
          {summary.uncappedCount} lot{summary.uncappedCount === 1 ? " has" : "s have"} neither a bid
          nor a ceiling, so neither <strong>Committed</strong> nor <strong>At ceiling</strong> counts
          {summary.uncappedCount === 1 ? " it" : " them"}.
        </p>
      )}

      {/* The other way out of those two totals (#600), and unlike the one above it is not a gap:
          the lot is correctly costed at nothing, since the price has passed the ceiling. Stated in
          the muted tone for exactly that reason — there is nothing here to fix. */}
      {summary.outpricedCount > 0 && (
        <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
          {summary.outpricedCount} lot{summary.outpricedCount === 1 ? " has" : "s have"} gone past
          {summary.outpricedCount === 1 ? " its" : " their"} ceiling, so neither{" "}
          <strong>Committed</strong> nor <strong>At ceiling</strong> counts
          {summary.outpricedCount === 1 ? " it" : " them"} — raise the ceiling to bid again.
        </p>
      )}

      {/* Outcome filter over the parcel's lots: "what is still running" while bidding, "what did I
          win" while settling. Only statuses this parcel actually holds are offered — a chip that
          can only ever show nothing is noise on a screen about one seller. */}
      {sale.lots.length > 0 && (
        <div style={{ display: "flex", gap: "0.375rem", flexWrap: "wrap", alignItems: "center" }}>
          {/* What to do about a lot, then what became of it — the flat list's two groups, asked of
              one parcel. Only what this parcel actually holds is offered: a chip that can only ever
              show nothing is noise on a screen about one seller.

              **Two axes, and neither takes `toggle`** (#1075). `signal` and `outcome` are separate
              questions, but each is one-of within itself — one value apiece, at most one chip lit
              in each group — so `aria-pressed` would describe either group wrongly. Nothing on this
              screen is an independent boolean, which is why the whole of it is left as it is. */}
          {SIGNALS.filter(({ value }) => signalCounts[value] > 0).map(({ value, label, hint }) => {
            const active = signal === value;
            return (
              <Tooltip key={value} content={hint}>
                <FilterChip
                  label={label}
                  count={signalCounts[value]}
                  active={active}
                  onClick={() => setView({ signal: active ? undefined : value })}
                />
              </Tooltip>
            );
          })}
          {SIGNALS.some(({ value }) => signalCounts[value] > 0) && (
            <span
              style={{
                width: "1px",
                height: "1.25rem",
                background: "var(--color-border)",
                margin: "0 0.25rem",
              }}
            />
          )}
          {AUCTION_LOT_OUTCOMES.filter((value) => (outcomeCounts[value] ?? 0) > 0).map((value) => {
            const active = outcome === value;
            return (
              <FilterChip
                key={value}
                label={AUCTION_LOT_OUTCOME_LABEL[value]}
                count={outcomeCounts[value] ?? 0}
                active={active}
                onClick={() => setView({ outcome: active ? undefined : value })}
              />
            );
          })}
          {/* The collector's own labels (#1625) — the flat watchlist's control, asked of this parcel.
              Absent in a collection with no tags at all. */}
          <span style={{ marginLeft: "auto" }}>
            <TagFilterControl
              collectionId={collectionId}
              tagIds={view.tagIds}
              mode={view.tagMode}
              width="10rem"
              onChange={({ tagIds, mode }) => setView({ tagIds, tagMode: mode })}
            />
          </span>
        </div>
      )}

      {sale.lots.length === 0 ? (
        <div
          style={{
            border: "1px solid var(--color-border)",
            borderRadius: "0.75rem",
            background: "var(--color-bg-elevated)",
            padding: "2rem",
            color: "var(--color-text-muted)",
            fontSize: "0.9375rem",
          }}
        >
          No lots in this sale yet. <strong>Add lot</strong> puts one straight into this parcel;
          adding from the lots screen and naming this seller and platform lands in it too.
        </div>
      ) : (
        /* Each lot a collapsible card over what it holds (#353) — the purchase-order intake and
           offer detail layout, applied to a parcel. The flat watchlist keeps its plain rows: there
           the question is what to bid on next, across every seller.

           Drawn whenever the parcel holds anything, **including when the chips above have narrowed
           it to nothing** (#1353): the toolbar and the band that says what is narrowing it live in
           there, and a screen that swapped them for a bare "nothing matches" would take away the
           controls at the one moment the collector needs them. */
        <AuctionLotCardsView
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          saleId={sale.id}
          lots={visibleLots}
          parcelLots={sale.lots}
          askedForLotId={askedForLotId}
          view={view}
          onSetView={setView}
          onClearFilters={clearFilters}
          areas={areas}
          issueHeaderById={issueHeaderById}
          now={now}
          isPending={isPending}
          arrivedLotId={arrivedLotId}
          onChanged={(askToFinish) => {
            invalidateAll(collectionId);
            if (askToFinish) setDialog({ kind: "finish", ask: askToFinish });
          }}
          onEditLot={(row) => setDialog({ kind: "editLot", lot: row })}
          onDeleteLot={(row) => setDialog({ kind: "deleteLot", lot: row })}
          onSetBid={(row, value) =>
            runLotAction(async () => {
              const { setAuctionLotBidAction } = await import("@/app/actions/auctions");
              return setAuctionLotBidAction(collectionId, row.id, value);
            })
          }
          onSetMyBid={(row, value) =>
            runLotAction(async () => {
              const { setAuctionLotMyBidAction } = await import("@/app/actions/auctions");
              return setAuctionLotMyBidAction(collectionId, row.id, value);
            })
          }
          onSetMaxBid={(row, value) =>
            runLotAction(async () => {
              const { setAuctionLotMaxBidAction } = await import("@/app/actions/auctions");
              return setAuctionLotMaxBidAction(collectionId, row.id, value);
            })
          }
          onSetBidAndCeiling={(row, myBid, maxBid) =>
            runLotAction(async () => {
              const { setAuctionLotMyBidAndCeilingAction } = await import("@/app/actions/auctions");
              return setAuctionLotMyBidAndCeilingAction(collectionId, row.id, myBid, maxBid);
            })
          }
          onMarkChecked={(row) =>
            runLotAction(async () => {
              const { touchAuctionLotCheckedAction } = await import("@/app/actions/auctions");
              return touchAuctionLotCheckedAction(collectionId, row.id);
            })
          }
        />
      )}


      {dialog.kind === "editSale" && (
        <AuctionSaleFormDialog
          mode="edit"
          collectionId={collectionId}
          sale={sale}
          onClose={() => setDialog({ kind: "none" })}
          onSaved={() => {
            setDialog({ kind: "none" });
            invalidateAll(collectionId);
          }}
        />
      )}

      {dialog.kind === "addLot" && (
        <AuctionLotFormDialog
          mode="add"
          collectionId={collectionId}
          fixedSale={{
            id: sale.id,
            name: sale.name,
            currency: sale.currency,
            endsAt: sale.endsAt,
          }}
          areas={areas}
          onClose={() => setDialog({ kind: "none" })}
          onSaved={() => {
            setDialog({ kind: "none" });
            invalidateAll(collectionId);
            // A new lot's lines can name an issue the page's headers do not have yet (#2426).
            router.refresh();
          }}
        />
      )}

      {dialog.kind === "editLot" && (
        <AuctionLotFormDialog
          mode="edit"
          collectionId={collectionId}
          lot={dialog.lot}
          onClose={() => setDialog({ kind: "none" })}
          onSaved={() => {
            setDialog({ kind: "none" });
            invalidateAll(collectionId);
          }}
        />
      )}

      {dialog.kind === "settle" && (
        <AuctionSettleDialog
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          sale={sale}
          onClose={() => setDialog({ kind: "none" })}
          onSettled={() => {
            setDialog({ kind: "none" });
            invalidateAll(collectionId);
          }}
        />
      )}

      {dialog.kind === "finish" && (
        <SaleFinishQuestion
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          ask={dialog.ask}
          onDone={() => setDialog({ kind: "none" })}
        />
      )}

      {dialog.kind === "close" && (
        <ConfirmDialog
          title="Close sale"
          message="Nothing was won here, so no purchase is created. The lots stay exactly as they are — a lost lot is a dated price observation, which is what this parcel produced."
          actionLabel="Close sale"
          pendingLabel="Closing…"
          variant="primary"
          isPending={isPending}
          error={actionError}
          onClose={() => !isPending && setDialog({ kind: "none" })}
          onConfirm={() =>
            runLotAction(async () => {
              const { setAuctionSaleStatusAction } = await import("@/app/actions/auctions");
              const result = await setAuctionSaleStatusAction(collectionId, sale.id, "closed");
              if (result.status === "success") setDialog({ kind: "none" });
              return result;
            })
          }
        />
      )}

      {dialog.kind === "deleteLot" && (
        <ConfirmDialog
          title="Delete lot"
          message="This removes the lot and anything recorded about what it contains. This cannot be undone."
          actionLabel="Delete lot"
          pendingLabel="Deleting…"
          variant="destructive"
          isPending={isPending}
          error={actionError}
          onClose={() => !isPending && setDialog({ kind: "none" })}
          onConfirm={() => {
            setActionError(undefined);
            startTransition(async () => {
              const { deleteAuctionLotAction } = await import("@/app/actions/auctions");
              const result = await deleteAuctionLotAction(collectionId, dialog.lot.id);
              if (result.status === "success") {
                setDialog({ kind: "none" });
                invalidateAll(collectionId);
              } else setActionError(result.message);
            });
          }}
        />
      )}
    </div>
  );
}

function Field({
  label,
  value,
  hint,
  strong,
  tone,
  base,
}: {
  label: string;
  value: string;
  hint?: string;
  strong?: boolean;
  /** Colours the figure where it carries a verdict rather than a measurement. */
  tone?: "good" | "bad";
  /** The same figure in the collection's base currency (#498), already formatted — null on a
   * field that is not money, on a sale already in the base currency, and where no rate was had. */
  base?: string | null;
}) {
  return (
    <Tooltip content={hint}>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.125rem" }}>
        <span
          style={{
            fontSize: "0.6875rem",
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: "0.04em",
            color: "var(--color-text-muted)",
          }}
        >
          {label}
        </span>
        <span
          style={{
            fontSize: strong ? "1rem" : "0.875rem",
            fontWeight: strong ? 700 : 500,
            fontVariantNumeric: "tabular-nums",
            color:
              tone === "bad"
                ? "var(--color-error)"
                : tone === "good"
                  ? "var(--color-success)"
                  : "var(--color-text-primary)",
          }}
        >
          {value}
        </span>
        {base && (
          <span
            style={{
              fontSize: "0.6875rem",
              color: "var(--color-text-muted)",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {base}
          </span>
        )}
      </div>
    </Tooltip>
  );
}
