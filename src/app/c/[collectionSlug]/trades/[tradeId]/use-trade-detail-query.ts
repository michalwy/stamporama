"use client";

import { LoadError } from "@/app/load-error";
import { appendIssueFormatParam } from "@/lib/issue-format-filter";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  keepRowsAcrossTreeChange,
  type AreaSelection,
} from "@/app/c/[collectionSlug]/shared/area-scope-placeholder";
import type { ItemListItem } from "@/lib/holdings/copy-list";
import type { TradeData } from "@/lib/trades";
import type { TradeReservationRead } from "@/lib/trade-reservations";
import type { TradeFeedbackRead } from "@/lib/trade-feedback";
import type { TradeRealisationRead } from "@/lib/trade-realisation";
import type { TradeIntakeRead } from "@/lib/trade-intake";
import type { TradeActionRead } from "@/lib/trade-line-signals";
import type { TradeCandidateRead, TradeLineCandidateRead } from "@/lib/trade-candidates";
import type { TradeProposalRead } from "@/lib/trade-proposals";
import type { TradeBalanceRead } from "@/lib/trade-valuation";
import type { TradeLineFilters, TradeLinePage } from "@/lib/trade-lines";
import type { TradeGroupLevel } from "@/lib/trade-grouping";
import type { TradeSide } from "@/lib/trade-rules";
import { appendCopyPickerSearchParams, type CopyPickerSearch } from "@/lib/copy-picker-search";

// The trade screen's reads (#637). Everything lives under the `trades` key, so the one invalidation
// the list panel already exposes refreshes this screen too — a status changed from the row menu and
// a status changed from the screen must not leave the other stale.

export interface TradeDetailData {
  trade: TradeData;
  /** The reservation (#639): promised copies live on a marketplace, and promised copies that have
   *  since left. Rides with the header rather than with the figures because it costs two light
   *  queries over the give side's ids, and because it is what the screen states so that the refusal
   *  on **Agree** is met before the button rather than by it. */
  reservation: TradeReservationRead;
  /** What the partner said back through the shared link (#641), open items first. The badge on this
   *  screen and on the list row is `open > 0` — derived, never a status (ADR-0039 §6). */
  feedback: TradeFeedbackRead;
  /** What actually happened (#642): each line's verdict, what was struck off, and why the trade
   *  cannot be closed yet. Rides here for the reservation's reason — one light read over the trade's
   *  own lines, and the row draws its mark from it without a query of its own. */
  realisation: TradeRealisationRead;
  /** What closing turned this trade into (#644): the purchase holding the incoming material, which
   *  line came as something else, and why the carried-over cost is not settled yet. Rides here for
   *  the same reason as the three above — the screen is where the collector is when they wonder. */
  intake: TradeIntakeRead;
  /** **How many other copies would answer each give line exactly** (#657), and how many the collector
   *  has held back — by line id, with a line that has neither simply absent. Rides with the header
   *  for the reservation's reason: it is one question about one trade, and asking it per page would
   *  be one query per column per scroll. Empty from `agreed` on, where the choice is settled with
   *  everything else the lock covers. */
  candidates: TradeCandidateRead;
  /** **Which copy the partner asked for instead** (#658), by line id. The other half of the pool
   *  above: #657 is the set the collector offers, this is the answer that came back. It moves
   *  nothing until it is accepted, which is why it rides here as one more signal on a row rather
   *  than as anything the figures or the packing list read. */
  proposals: TradeProposalRead;
  /** **What is waiting for the collector** (#663), by line and counted per column. Rides with the
   *  header because it is a reading of the five reads above rather than a sixth: one count for the
   *  whole trade, so every column's toggle can say how many of its lines are waiting without a
   *  query of its own. The filter itself is the server's — this is only the number on the chip. */
  actions: TradeActionRead;
}

/** What one column is showing: its own arrangement, search and filters. Two columns hold two of
 *  these, which is the whole point — the questions asked of the two sides differ. */
export interface TradeLineQuery {
  sectionId: string;
  side: TradeSide;
  levels: readonly TradeGroupLevel[];
  filters: TradeLineFilters;
}

export const tradeDetailKeys = {
  detail: (collectionId: string, tradeId: string) =>
    ["trades", collectionId, "detail", tradeId] as const,
  lines: (collectionId: string, tradeId: string, query: TradeLineQuery) =>
    ["trades", collectionId, "lines", tradeId, query] as const,
  offerable: (
    collectionId: string,
    tradeId: string,
    areaIds: string[] | null,
    forTrade: boolean,
    notOnOpenOffer = false,
    issueFormatIds: readonly string[] = [],
    search: CopyPickerSearch = {}
  ) =>
    ["trades", collectionId, "offerable", tradeId, search, areaIds, forTrade, notOnOpenOffer, issueFormatIds] as const,
  candidates: (collectionId: string, tradeId: string, lineId: string) =>
    ["trades", collectionId, "candidates", tradeId, lineId] as const,
  balance: (collectionId: string, tradeId: string) =>
    ["trades", collectionId, "balance", tradeId] as const,
};

/** The trade and its sections. The lines are **not** here — each side pages on its own. */
export function useTradeDetail(collectionId: string, tradeId: string) {
  return useQuery<TradeDetailData>({
    queryKey: tradeDetailKeys.detail(collectionId, tradeId),
    queryFn: async () => {
      const res = await fetch(`/api/collections/${collectionId}/trades/${tradeId}`);
      if (!res.ok) throw new LoadError("Failed to load trade", res.status);
      return res.json();
    },
  });
}

/**
 * What both sides are worth and whether the trade balances (#638).
 *
 * Its **own** query, not part of the header's, because it costs more: valuing every line of both
 * sides against two catalogs is a heavier question than "what are the terms and how many lines",
 * and the terms card should not wait on it. One query for the whole trade, though — the sections'
 * verdicts and the trade's are read off one set of figures at one moment, and assembling them from
 * a call per section would let a screen show every section balanced and the trade not.
 *
 * Under the same `trades` key as everything else, so adding a line refreshes the figures too. A
 * balance that still described the list as it was two edits ago is worse than no balance at all.
 */
export function useTradeBalance(collectionId: string, tradeId: string) {
  return useQuery<{ balance: TradeBalanceRead }>({
    queryKey: tradeDetailKeys.balance(collectionId, tradeId),
    queryFn: async () => {
      const res = await fetch(`/api/collections/${collectionId}/trades/${tradeId}/balance`);
      if (!res.ok) throw new Error("Failed to load balance");
      return res.json();
    },
  });
}

/**
 * One column: its lines, paged.
 *
 * The arrangement travels **to the server** with the query rather than being applied to what comes
 * back, because a group computed over one page is a group that lies about the pages not fetched
 * yet. It is part of the query key for the same reason: changing the levels makes it a different
 * list, not the same list drawn differently.
 */
export function useTradeLines(collectionId: string, tradeId: string, query: TradeLineQuery) {
  return useInfiniteQuery<TradeLinePage>({
    queryKey: tradeDetailKeys.lines(collectionId, tradeId, query),
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ sectionId: query.sectionId, side: query.side });
      if (pageParam) params.set("offset", pageParam as string);
      if (query.levels.length > 0) params.set("group", query.levels.join(","));
      if (query.filters.search) params.set("search", query.filters.search);
      for (const id of query.filters.conditionIds ?? []) params.append("conditionId", id);
      if (query.filters.noPhotos) params.set("noPhotos", "true");
      if (query.filters.missingCatalogValue) params.set("noCatalogValue", "true");
      if (query.filters.needsAction) params.set("needsAction", "true");
      const res = await fetch(
        `/api/collections/${collectionId}/trades/${tradeId}/lines?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to load lines");
      return res.json();
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

/** What `useOfferableCopies` answers: the rows, and whether the server's bound cut some off (#2963). */
export interface OfferableCopies {
  items: ItemListItem[];
  truncated: boolean;
}

/**
 * The copies the give side could still promise, area-scoped **and searched** on the server (#2963) —
 * the search as the Copies list sends it, so the two find the same copies. The read is bounded, and a
 * search run in the browser over it never reached a copy past the bound.
 *
 * Only the year is filtered client-side, for instant facets — and `forTrade` is a *parameter* rather
 * than a client-side toggle because it changes which rows the server sends: a collection with
 * thousands of copies would otherwise ship all of them to filter three away.
 */
export function useOfferableCopies(
  collectionId: string,
  tradeId: string,
  areaIds: string[] | null,
  /** What `areaIds` was resolved from, so an area added under it keeps the rows drawn (#977). */
  areaSelection: AreaSelection,
  forTradeOnly: boolean,
  /** Only the copies on no open offer (#2338). */
  notOnOpenOffer = false,
  /** The stamps' issue formats (#2440), narrowed on the server; empty is every one. */
  issueFormatIds: readonly string[] = [],
  /** The search box, already debounced and parsed (`useCopyPickerSearch`); empty is every copy. */
  search: CopyPickerSearch = {}
) {
  return useQuery<OfferableCopies>({
    queryKey: tradeDetailKeys.offerable(
      collectionId,
      tradeId,
      areaIds,
      forTradeOnly,
      notOnOpenOffer,
      issueFormatIds,
      search
    ),
    ...keepRowsAcrossTreeChange<OfferableCopies>(
      areaSelection,
      tradeDetailKeys.offerable(collectionId, tradeId, null, forTradeOnly, notOnOpenOffer, issueFormatIds, search)
    ),
    queryFn: async () => {
      const params = new URLSearchParams();
      for (const id of areaIds ?? []) params.append("areaId", id);
      if (!forTradeOnly) params.set("forTrade", "false");
      if (notOnOpenOffer) params.set("notOnOpenOffer", "true");
      appendIssueFormatParam(params, issueFormatIds);
      appendCopyPickerSearchParams(params, search);
      const res = await fetch(
        `/api/collections/${collectionId}/trades/${tradeId}/offerable-copies?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to load copies");
      const body = await res.json();
      return { items: body.items, truncated: body.truncated === true };
    },
  });
}

/**
 * One give line's alternatives (#657) — the dialog's own read.
 *
 * Its own query rather than part of the header's: the header carries the *counts*, which is all a
 * row needs, and enriching a handful of copy rows is work worth doing only when somebody actually
 * opens the list. Under the same `trades` key, so blocking a copy refreshes both this and the chip
 * that led here.
 */
export function useTradeLineCandidates(
  collectionId: string,
  tradeId: string,
  lineId: string
) {
  return useQuery<TradeLineCandidateRead>({
    queryKey: tradeDetailKeys.candidates(collectionId, tradeId, lineId),
    queryFn: async () => {
      const res = await fetch(
        `/api/collections/${collectionId}/trades/${tradeId}/candidates?lineId=${lineId}`
      );
      if (!res.ok) throw new Error("Failed to load alternatives");
      return res.json();
    },
  });
}

export function useInvalidateTradeDetail() {
  const queryClient = useQueryClient();
  return {
    /** Everything under the trades key: the header, both columns of every section, the picker's
     *  eligibility and the list behind it. A line added to one column changes the section's counts
     *  in the header and the row's counts on the list. */
    invalidateTrade: (collectionId: string) =>
      queryClient.invalidateQueries({ queryKey: ["trades", collectionId] }),
  };
}
