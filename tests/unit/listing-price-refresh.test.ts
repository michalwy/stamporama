import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InfiniteQueryObserver, QueryClient, type InfiniteData } from "@tanstack/react-query";
import { settleListingPrice } from "../../src/app/c/[collectionSlug]/offers/listing/listing-price-refresh";
import type { PrepareOffer } from "../../src/lib/offers/prepare";

/**
 * A price typed on a Listing row reaches the Listing's other tabs (#2857).
 *
 * The owner's report: *Ready for listing* looked at (empty), prices typed on *Preparing* rows, back
 * to *Ready for listing* — still empty until a reload. The Listing's one observer moves between
 * keys as the tab changes, exactly as `usePrepareOffersInfinite` does, so the test drives a real
 * `InfiniteQueryObserver` through that walk against a fake server.
 */

type Page = { items: PrepareOffer[]; nextCursor: string | null };

const COLLECTION = "c1";
const offer = (id: string, price: string) => ({ id, price, startingPrice: null }) as unknown as PrepareOffer;

function listing() {
  // The server's state: one Preparing offer, unpriced.
  let priced = false;
  let reads = 0;
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
  const options = (tab: "preparing" | "listable") => ({
    queryKey: ["offers", COLLECTION, "prepare", { tab }] as const,
    queryFn: async (): Promise<Page> => {
      reads++;
      if (tab === "listable") return { items: priced ? [offer("o1", "5.00")] : [], nextCursor: null };
      return { items: [offer("o1", priced ? "5.00" : "0.00")], nextCursor: null };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: Page) => last.nextCursor ?? undefined,
  });
  const observer = new InfiniteQueryObserver<Page, Error, InfiniteData<Page>, readonly unknown[], string | undefined>(
    client,
    options("listable")
  );
  const unsubscribe = observer.subscribe(() => {});
  return {
    client,
    observer,
    unsubscribe,
    show: (tab: "preparing" | "listable") => observer.setOptions(options(tab)),
    price: () => {
      priced = true;
      return settleListingPrice(client, COLLECTION, "o1", "price", "5.00");
    },
    reads: () => reads,
  };
}

const ids = (data: InfiniteData<Page> | undefined) => data?.pages.flatMap((p) => p.items.map((o) => o.id));

async function waitFor(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(check());
}

describe("settleListingPrice", () => {
  it("shows the newly priced offer on Ready for listing without a reload", async () => {
    const l = listing();
    await waitFor(() => l.observer.getCurrentResult().isSuccess);
    assert.deepEqual(ids(l.observer.getCurrentResult().data), []);

    l.show("preparing");
    await waitFor(() => ids(l.observer.getCurrentResult().data)?.length === 1);
    await l.price();

    l.show("listable");
    // Not the cached empty answer, not even for a moment: the tab opens on its loading state …
    assert.equal(l.observer.getCurrentResult().data, undefined);
    // … and reads afresh.
    await waitFor(() => l.observer.getCurrentResult().isSuccess);
    assert.deepEqual(ids(l.observer.getCurrentResult().data), ["o1"]);
    l.unsubscribe();
  });

  it("writes the price into the rows on screen without reading them again", async () => {
    const l = listing();
    l.show("preparing");
    await waitFor(() => ids(l.observer.getCurrentResult().data)?.length === 1);
    const before = l.reads();

    await l.price();

    const row = l.observer.getCurrentResult().data?.pages[0].items[0];
    assert.equal(row?.price, "5.00");
    assert.equal(l.reads(), before);
    l.unsubscribe();
  });

  it("marks the collection's other offer reads stale", async () => {
    const l = listing();
    await l.client.fetchQuery({ queryKey: ["offers", COLLECTION, "list", {}], queryFn: async () => [] });
    await l.price();
    assert.equal(l.client.getQueryState(["offers", COLLECTION, "list", {}])?.isInvalidated, true);
    l.unsubscribe();
  });
});
