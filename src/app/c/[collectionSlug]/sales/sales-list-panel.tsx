"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { ListPresetsControl } from "@/app/c/[collectionSlug]/shared/list-presets-control";
import { SALES_VIEW } from "@/app/c/[collectionSlug]/shared/list-view-specs";
import { useCallback, useMemo, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ConfirmDialog } from "@/app/dialog-shell";
import { InfiniteScrollSentinel } from "@/app/c/[collectionSlug]/shared/infinite-scroll-sentinel";
import {
  ListSearchBox,
  useDebouncedSearch,
} from "@/app/c/[collectionSlug]/shared/list-search-box";
import type { SaleListItem } from "@/lib/sales/sale-list";
import {
  useSalesInfinite,
  useSalePlatforms,
  useInvalidateSales,
  type SaleFilters,
} from "./use-sales-query";
import { FilterChip, FILTER_CONTROL_STYLE } from "@/app/c/[collectionSlug]/shared/filter-chip";
import { usePersistedCollectionValue } from "@/app/c/[collectionSlug]/shared/use-persisted-collection-value";
import { usePersistedSearchFields } from "@/app/c/[collectionSlug]/shared/use-persisted-search-fields";
import { useCatalogSearchScope } from "@/app/c/[collectionSlug]/shared/catalog-search-scope";
import { SearchFieldsControl } from "@/app/c/[collectionSlug]/shared/search-fields-control";
import { SALE_SEARCH_FIELDS, SALE_SEARCH_FIELD_KEYS } from "@/lib/sale-search-fields";
import { saleStatusMeta } from "./sale-status";
import { isSaleCancelled, isSaleRecordStatus, SALE_RECORD_STATUSES } from "@/lib/sale-status";
import { ReturnStampsBox } from "./return-stamps-box";
import { SaleRow } from "./sale-row";
import { SaleFormDialog } from "./sale-form-dialog";
import { useToast } from "@/app/toast-provider";
import { useContacts } from "@/app/c/[collectionSlug]/contacts/use-contacts-query";

type DialogState =
  | { kind: "none" }
  | { kind: "record" }
  | { kind: "delete"; sale: SaleListItem; returnStamps: boolean };

interface SalesListPanelProps {
  collectionId: string;
  collectionSlug: string;
  baseCurrency: string;
  today: string;
}

export function SalesListPanel({ collectionId, collectionSlug, baseCurrency, today }: SalesListPanelProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [dialog, setDialog] = useState<DialogState>({ kind: "none" });
  const [isPending, startTransition] = useTransition();
  const [actionError, setActionError] = useState<string | undefined>();
  const { invalidateAll } = useInvalidateSales();
  const { toast } = useToast();
  const { data: platforms = [] } = useSalePlatforms(collectionId);

  const platformId = searchParams.get("platform") || undefined;

  // One buyer (#1708) — how a contact page's sales figures open this list. URL-only and never
  // remembered, as the platform is not: it is where a link from one contact lands, and a remembered
  // buyer would narrow every later visit to one person with nothing on the toolbar asking for it.
  // Drawn as a lit chip naming the buyer, and pressing it is the way back to every buyer.
  const buyerId = searchParams.get("buyer") || undefined;
  const { data: contacts } = useContacts(collectionId);
  const buyerName = buyerId ? contacts?.find((c) => c.id === buyerId)?.name : undefined;

  // Fulfillment-status filter (#392), remembered per collection (#325): the URL stays authoritative
  // when it names one, so a link is still shareable, and a fresh navigation falls back to the last
  // chip picked here. Every change writes both, so clearing the filter clears the memory of it too.
  //
  // **One status at a time** (#972) — see the chips below for why, and for what was given up.
  //
  // `statuses` stays a **list** all the same, here and on `SaleFilters` and in the `status` param,
  // because a link somebody kept and a value `rememberStatusFilter` wrote while #475's multi-select
  // was in force must go on meaning what it said. This is the offers list's answer to the identical
  // question (#735, `offers.md`) rather than a second one: a stored `paid,sent` **reads back whole**
  // — both chips lit, the list narrowed to both — and collapses to one status on the next click. The
  // alternatives were to take the first token or to clear the filter, and both answer a narrowing
  // question with something the collector never asked for. Unrecognised tokens are dropped rather
  // than refused, exactly as the route drops them: a stale link narrows to nothing otherwise.
  const [storedStatus, rememberStatusFilter] = usePersistedCollectionValue(
    "sales-status",
    collectionId
  );
  const statusParam = searchParams.has("status")
    ? (searchParams.get("status") ?? "")
    : (storedStatus ?? "");
  const statuses = useMemo(() => statusParam.split(",").filter(isSaleRecordStatus), [statusParam]);

  // The search is remembered too (#1055), by the same rule and in the same spelling as the auction
  // sales list' (`auction-sale-search`, #496): the URL wins where it names one, the stored value
  // fills in otherwise, and every change writes both.
  //
  // **This list is a worklist, which is the whole of why.** #1028's rule tracks a search where the
  // list is one and leaves it alone where the list is a catalogue, and #496's argument for the
  // auction settlement list transfers here without amendment: *what do I still owe for* — or here,
  // *what have I still to pack and send* — is the question one comes back to, not one asked once.
  // The Copies list is the contrast and keeps its search untracked (#693): there a phrase is a
  // lookup one finishes. Decided by the user on 2026-09-10; it classifies this list under the rule
  // and does not touch the rule.
  //
  // What makes remembering it honest is a property of the control rather than a promise: the box
  // draws the restored phrase, with its clear ✕ beside it, before the collector has done anything —
  // see `useDebouncedSearch`, which follows the value in force rather than only seeding from it.
  const [storedSearch, rememberSearch] = usePersistedCollectionValue("sales-search", collectionId);
  const search = (searchParams.has("search") ? searchParams.get("search") : storedSearch) || "";

  // "Only the sales still waiting on which set went" (#697). A filter of its own rather than a chip
  // among the statuses: it is not a place in the fulfilment lifecycle but a decision outstanding
  // *inside* a sale, and a sale can be waiting on it in any status. It therefore **combines** with
  // whichever status is chosen, and the status chips going exclusive (#972) does not touch it: they
  // select on different axes, which is what the separator between them says. URL-only and **not**
  // remembered per collection the way the status is — it answers a question one comes to the list
  // with today, and a remembered one would silently hide every settled sale on the next visit.
  const setChoicePending = searchParams.get("setChoice") === "1";

  // "Only the sales the agent API recorded and nobody has confirmed" (#1948) — the same kind of
  // filter as `setChoicePending` and for the same reasons: a sale waits on it in any status, so it
  // combines with the status chips, and it is URL-only, where the bell's group links to it.
  const toReview = searchParams.get("toReview") === "1";

  // The fields that box matches (#2243, on #2238's control), ticked beside it and remembered per
  // collection — apart from the search itself and outside the URL: it is how the box reads what is
  // typed, not a narrowing of the sales. Sent only with a search, so an empty box asks the request
  // it always did.
  const searchFields = usePersistedSearchFields(
    "sales-search-fields",
    collectionId,
    SALE_SEARCH_FIELD_KEYS
  );
  const narrowedSearchFields = search ? searchFields.narrowed : undefined;
  // The catalogues a number is searched in (#2529) — the one remembered choice every list and
  // picker shares, sent only with a search.
  const { scope: catalogScope } = useCatalogSearchScope();
  const sentCatalogScope = search ? catalogScope : undefined;

  const filters: SaleFilters = useMemo(
    () => ({
      platformId,
      buyerId,
      statuses,
      search: search || undefined,
      searchFields: narrowedSearchFields,
      catalogScope: sentCatalogScope,
      setChoicePending,
      toReview,
    }),
    [platformId, buyerId, statuses, search, narrowedSearchFields, sentCatalogScope, setChoicePending, toReview]
  );

  // Seed the Record a Sale dialog's platform from the list's own filter (#464): a sale being
  // recorded while looking at one marketplace is a sale on it. Left editable — it is a pre-fill,
  // not the quick-sell flow's locked platform (#225). Its currency travels with it, or the dialog's
  // locked-currency field (#196) would fall back to the base currency.
  const filterPlatform = useMemo(
    () => platforms.find((p) => p.id === platformId),
    [platforms, platformId]
  );

  const updateParams = useCallback(
    (updates: Record<string, string>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value) params.set(key, value);
        else params.delete(key);
      }
      const qs = params.toString();
      router.push(`/c/${collectionSlug}/sales${qs ? `?${qs}` : ""}`);
    },
    [router, collectionSlug, searchParams]
  );

  // Debounced search box (#193), now the shared one (#1055): settle the local input, then write it
  // to the URL and to the remembered value together. This screen carried its own copy of the box
  // and of the debounce — the copy `list-search-box.tsx` was extracted *from* (#484) and the one
  // caller never migrated onto it — and a fourth spelling of "remember a search" is exactly what
  // the extraction exists to prevent.
  const [localSearch, setLocalSearch] = useDebouncedSearch(search, (value) => {
    rememberSearch(value);
    updateParams({ search: value });
  });

  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, isLoading, isError, refetch } = useSalesInfinite(
    collectionId,
    filters
  );
  const rows = useMemo(() => data?.pages.flatMap((p) => p.items) ?? [], [data]);

  /** *Confirm* from a row's ⋮ menu (#1948): the collector has reviewed what the agent API recorded.
   *  No dialog — it only removes a marker, and pressing it again on an unmarked sale does nothing. */
  function confirmReview(sale: SaleListItem) {
    startTransition(async () => {
      const { confirmSaleReviewAction } = await import("@/app/actions/sales");
      const result = await confirmSaleReviewAction(collectionId, sale.id);
      if (result.status === "success") {
        invalidateAll(collectionId);
        toast({ message: `Sale s${sale.saleNo} confirmed` });
      } else {
        toast({ message: result.message, tone: "error" });
      }
    });
  }

  function closeDialog() {
    if (!isPending) {
      setDialog({ kind: "none" });
      setActionError(undefined);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, gap: "1rem" }}>
      {/* Toolbar */}
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        {/* Find one sale by who bought it, where, or what was in it (#193), in the fields ticked
            beside the box (#2243). The box keeps its own 20rem basis, which is what it had before it
            became the shared control. */}
        <ListSearchBox
          value={localSearch}
          onChange={setLocalSearch}
          placeholder="Search buyer, platform, item…"
          label="Search sales"
          width="20rem"
          searchFields={
            <SearchFieldsControl
              fields={SALE_SEARCH_FIELDS}
              ticked={searchFields.ticked}
              onChange={searchFields.setTicked}
            />
          }
          /* The catalogues a number is searched in (#2529), while that is one of the fields. */
          catalogScope={searchFields.ticked.includes("catalogNumber")}
        />
        <ListPresetsControl collectionId={collectionId} spec={SALES_VIEW} />
        <select
          aria-label="Filter by platform"
          value={platformId ?? ""}
          onChange={(e) => updateParams({ platform: e.target.value })}
          style={{ ...FILTER_CONTROL_STYLE, cursor: "pointer" }}
        >
          <option value="">All platforms</option>
          {platforms.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        {buyerId && (
          <FilterChip
            label={`Buyer: ${buyerName ?? "…"} ✕`}
            active
            onClick={() => updateParams({ buyer: "" })}
          />
        )}

        {/* Fulfillment status (#191/#392) — chips rather than a second select, so where a sale has
            got to is readable without opening anything. **Mutually exclusive** (#972): a sale is in
            exactly one status, and the list now asks about exactly one at a time. Picking a chip
            replaces whatever was chosen; clicking the *sole* lit chip clears back to every status.

            This reverses #475, which made them multi-select so that a question spanning statuses —
            *"what is paid but not yet sent"* — could be asked of the list at all. **That argument
            was put to the user on 2026-09-08 with the cost named, and he chose exclusive anyway**,
            so the multi-status question is one this screen no longer answers: it is asked by reading
            two lists, not one. Recorded here rather than deleted, because a reversal that erases its
            predecessor is how the same argument gets had again in three months. The offers list made
            the same reversal first (#735) and the two controls now agree again. */}
        <div style={{ display: "flex", gap: "0.375rem", alignItems: "center", flexWrap: "wrap" }}>
          {/* *Cancelled* (#2500) closes the row: not a place in the lifecycle, but a status a sale
              is in all the same, and the one way to list only the sales a buyer never paid for. */}
          {SALE_RECORD_STATUSES.map((value) => {
            // Lit for any status in force, so a link or a remembered value carrying two of them is
            // described honestly rather than showing a narrowed list with no chip on.
            const active = statuses.includes(value);
            const onlyThis = active && statuses.length === 1;
            return (
              <FilterChip
                key={value}
                label={saleStatusMeta(value).label}
                active={active}
                onClick={() => {
                  // Clicking one of two lit chips *replaces* the pair rather than subtracting from
                  // it — subtracting is the multi-select behaviour this reverts. Only the sole
                  // active chip clears, back to every status.
                  const next = onlyThis ? "" : value;
                  rememberStatusFilter(next);
                  updateParams({ status: next });
                }}
              />
            );
          })}
        </div>

        {/* Drawn apart from the status chips, after a separator, because it selects on a different
            axis — see the note above `setChoicePending`. */}
        <FilterChip
          label="Set not chosen"
          active={setChoicePending}
          onClick={() => updateParams({ setChoice: setChoicePending ? "" : "1" })}
        />
        <FilterChip
          label="To review"
          active={toReview}
          onClick={() => updateParams({ toReview: toReview ? "" : "1" })}
        />

        <button
          type="button"
          onClick={() => setDialog({ kind: "record" })}
          style={{
            ...FILTER_CONTROL_STYLE,
            marginLeft: "auto",
            cursor: "pointer",
            fontWeight: 600,
            color: "#fff",
            background: "var(--color-action-primary)",
            border: "none",
            padding: "0.375rem 0.875rem",
          }}
        >
          Record sale
        </button>
      </div>

      {/* List */}
      <div
        style={{
          border: "1px solid var(--color-border)",
          borderRadius: "0.75rem",
          overflow: "clip",
          flex: 1,
          minHeight: "20rem",
          background: "var(--color-bg-elevated)",
        }}
      >
        {isLoading && (
          <div style={{ padding: "2rem", color: "var(--color-text-muted)", fontSize: "0.9375rem" }}>
            Loading sales…
          </div>
        )}

        {isError && rows.length === 0 && (
          <LoadFailed onRetry={() => void refetch()} style={{ padding: "2rem", fontSize: "0.9375rem" }}>
            The sales could not be loaded.
          </LoadFailed>
        )}

        {!isLoading && !isError && rows.length === 0 && (
          <div style={{ padding: "2rem", color: "var(--color-text-muted)", fontSize: "0.9375rem" }}>
            {search
              ? "No sales match your search."
              : buyerId
              ? "No sales to this buyer match these filters."
              : setChoicePending
              ? "Every sale has had its sets chosen — nothing is waiting on that decision."
              : toReview
              ? "Nothing the agent API recorded is waiting for you to confirm it."
              : statuses.length > 0
                ? `No ${statuses
                    .map((s) => saleStatusMeta(s).label.toLowerCase())
                    .join(" or ")} sales${platformId ? " on this platform" : ""}.`
                : platformId
                  ? "No sales on this platform yet."
                  : "No sales yet. Record a sale when a listed lot sells on a marketplace."}
          </div>
        )}

        {rows.length > 0 && (
          <>
            {rows.map((sale, idx) => (
              <SaleRow
                key={sale.id}
                sale={sale}
                collectionSlug={collectionSlug}
                isLast={idx === rows.length - 1 && !hasNextPage}
                onDelete={(row) => setDialog({ kind: "delete", sale: row, returnStamps: true })}
                onConfirmReview={confirmReview}
              />
            ))}
            <InfiniteScrollSentinel
              onLoadMore={fetchNextPage}
              hasMore={!!hasNextPage}
              isLoading={isFetchingNextPage}
            />
          </>
        )}
      </div>

      {/* Record sale — create the header, then open its detail to add sold units. */}
      {dialog.kind === "record" && (
        <SaleFormDialog
          mode="add"
          collectionId={collectionId}
          baseCurrency={baseCurrency}
          today={today}
          initialPlatform={filterPlatform}
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onSubmit={(raw) => {
            setActionError(undefined);
            startTransition(async () => {
              const { createSaleAction } = await import("@/app/actions/sales");
              const result = await createSaleAction(collectionId, raw);
              if (result.status === "success") {
                invalidateAll(collectionId);
                router.push(`/c/${collectionSlug}/sales/${result.id}`);
              } else {
                setActionError(result.message);
              }
            });
          }}
        />
      )}

      {/* Delete sale */}
      {dialog.kind === "delete" && (
        <ConfirmDialog
          title="Delete sale"
          message={
            <>
              {isSaleCancelled(dialog.sale.status)
                ? "This removes the cancelled sale's record, and the buyer's count of cancelled sales with it. This cannot be undone."
                : "This removes the sale record and leaves no trace of it. The copies it retired become available again and any offers it marked sold return to active. A buyer who never paid is better recorded by cancelling the sale on its own screen. This cannot be undone."}
              {dialog.sale.stampsStuckOn > 0 && (
                <span style={{ display: "block", marginTop: "1rem" }}>
                  <ReturnStampsBox
                    count={dialog.sale.stampsStuckOn}
                    checked={dialog.returnStamps}
                    onChange={(returnStamps) => setDialog({ ...dialog, returnStamps })}
                    disabled={isPending}
                  />
                </span>
              )}
            </>
          }
          actionLabel="Delete sale"
          pendingLabel="Deleting…"
          variant="destructive"
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onConfirm={() => {
            startTransition(async () => {
              const { deleteSaleAction } = await import("@/app/actions/sales");
              const result = await deleteSaleAction(collectionId, dialog.sale.id, {
                returnStamps: dialog.returnStamps,
              });
              if (result.status === "success") {
                setDialog({ kind: "none" });
                invalidateAll(collectionId);
                // Confirmation toast (#541). Worth saying because deleting a sale does more than
                // remove a row — it puts stock and listings back — and none of that is visible from
                // the sales list. Creation gets none: it navigates to the new sale.
                toast({
                  message: isSaleCancelled(dialog.sale.status)
                    ? "Cancelled sale deleted"
                    : "Sale deleted — its copies are available again and its offers are active",
                });
              } else {
                setActionError(result.message);
              }
            });
          }}
        />
      )}
    </div>
  );
}
