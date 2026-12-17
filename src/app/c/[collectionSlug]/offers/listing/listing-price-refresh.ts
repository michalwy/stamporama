import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { PrepareOffer } from "@/lib/offers/prepare";

type ListingPage = { items: PrepareOffer[]; nextCursor: string | null };

/**
 * A price typed on a Listing row (#1894, #2857): what the cache does with it.
 *
 * - **The Listing read on screen** gets the figure written into the row in place and is not read
 *   again — refetching it would rebuild every loaded page (a valuation and a photo plan per row) for
 *   each of a run of prices typed one after another, and nothing else on its row follows from the
 *   price but what the row works out itself.
 * - **Every Listing read not on screen** — another tab or another set of filters, cached from an
 *   earlier look — is dropped. A price moves an offer between them (an unpriced Preparing offer turns
 *   up under *Ready for listing*, leaves *No price yet*), so the cached answer is wrong, and showing it
 *   while a fresh one is asked for would show a list that is wrong for a moment, often an empty one.
 *   Dropped, the tab opens on its loading state and reads afresh.
 * - **Every other offer read** is marked stale, as `invalidateAll` would.
 */
export function settleListingPrice(
  queryClient: QueryClient,
  collectionId: string,
  offerId: string,
  field: "price" | "startingPrice",
  value: string | null
) {
  const listingKey = ["offers", collectionId, "prepare"] as const;
  queryClient.setQueriesData<InfiniteData<ListingPage>>({ queryKey: listingKey, type: "active" }, (data) =>
    data && {
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        items: page.items.map((o) =>
          o.id !== offerId
            ? o
            : field === "price"
              ? { ...o, price: value ?? "0.00" }
              : { ...o, startingPrice: value }
        ),
      })),
    }
  );
  queryClient.removeQueries({ queryKey: listingKey, type: "inactive" });
  return queryClient.invalidateQueries({
    queryKey: ["offers", collectionId],
    predicate: (query) => query.queryKey[2] !== "prepare",
  });
}
