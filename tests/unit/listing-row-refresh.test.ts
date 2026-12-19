import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InfiniteQueryObserver, QueryClient, type InfiniteData } from "@tanstack/react-query";
import { settleListingRows } from "../../src/app/c/[collectionSlug]/offers/listing/listing-row-refresh";
import type { PrepareOffer } from "../../src/lib/offers/prepare";

/**
 * A step of a listing run settles its own row, and the list is not read again for it (#3398).
 *
 * The owner's report: during *List on Colnect* the rows of offers already listed kept saying
 * Preparing, and the server stayed busy for as long as the queue ran. Every step re-read the whole
 * list, and the re-reads piled up faster than they finished. The test drives a real
 * `InfiniteQueryObserver` — the Listing's own, as `usePrepareOffersInfinite` makes it — against a
 * fake server that counts what it is asked.
 */

type Tab = "preparing" | "ready" | "both";
type Page = { items: PrepareOffer[]; nextCursor: string | null; counts?: { preparing: number; ready: number; review: number } };
type State = "preparing" | "ready" | "active";

const COLLECTION = "c1";
const PAGE = 2;

function listing(tab: Tab = "both") {
  // The server's offers, in the list's order, and what each is asked.
  const state = new Map<string, State>([["a", "preparing"], ["b", "preparing"], ["c", "preparing"], ["d", "ready"]]);
  const waiting = new Set<string>();
  let listReads = 0;
  const rowReads: string[][] = [];
  let hold: Promise<void> | null = null;
  let failRows = false;

  const rowOf = (id: string) =>
    ({
      id,
      state: state.get(id),
      readyAfterPhotos: false,
      photosRendering: waiting.has(id),
      readyBlockers: [],
    }) as unknown as PrepareOffer;
  const onTab = (of: Tab, s: State) => (of === "both" ? s !== "active" : s === of);

  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
  const options = (of: Tab) => ({
    queryKey: ["offers", COLLECTION, "prepare", { tab: of }] as const,
    queryFn: async ({ pageParam }: { pageParam: string | undefined }): Promise<Page> => {
      listReads++;
      // What the server knew when the read left — an answer held back is an old one by the time it lands.
      const ids = [...state].filter(([, s]) => onTab(of, s)).map(([id]) => id);
      const offset = Number(pageParam ?? 0);
      const page: Page = {
        items: ids.slice(offset, offset + PAGE).map(rowOf),
        nextCursor: ids.length > offset + PAGE ? String(offset + PAGE) : null,
        ...(offset === 0
          ? {
              counts: {
                preparing: [...state.values()].filter((s) => s === "preparing").length,
                ready: [...state.values()].filter((s) => s === "ready").length,
                review: 0,
              },
            }
          : {}),
      };
      if (hold) await hold;
      return page;
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: Page) => last.nextCursor ?? undefined,
  });
  const observer = new InfiniteQueryObserver<Page, Error, InfiniteData<Page>, readonly unknown[], string | undefined>(
    client,
    options(tab)
  );
  const unsubscribe = observer.subscribe(() => {});
  const read = async (_collectionId: string, offerIds: readonly string[]) => {
    rowReads.push([...offerIds]);
    if (failRows) throw new Error("no answer");
    return offerIds.filter((id) => state.get(id) === "preparing" || state.get(id) === "ready").map(rowOf);
  };
  return {
    client,
    observer,
    unsubscribe,
    state,
    waiting,
    read,
    show: (of: Tab) => observer.setOptions(options(of)),
    settle: (offerIds: string[], more: { gone?: boolean; quiet?: boolean; always?: boolean } = {}) =>
      settleListingRows(client, COLLECTION, offerIds, { ...more, read }),
    /** Hold back every answer of the list from now on; the returned call lets them go. */
    holdList: () => {
      let release = () => {};
      hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        hold = null;
        release();
      };
    },
    failRows: () => {
      failRows = true;
    },
    listReads: () => listReads,
    rowReads: () => rowReads,
    data: () => observer.getCurrentResult().data,
  };
}

const ids = (data: InfiniteData<Page> | undefined) => data?.pages.map((p) => p.items.map((o) => o.id));
const stateOf = (data: InfiniteData<Page> | undefined, id: string) =>
  data?.pages.flatMap((p) => p.items).find((o) => o.id === id)?.state;

async function waitFor(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(check());
}

/** Both pages of the tab loaded, as after a scroll. */
async function loaded(tab: Tab = "both") {
  const l = listing(tab);
  await waitFor(() => l.observer.getCurrentResult().isSuccess);
  if (l.observer.getCurrentResult().hasNextPage) await l.observer.fetchNextPage();
  return l;
}

describe("settleListingRows", () => {
  it("writes the step's row in place with one read of that row, and never reads the list", async () => {
    const l = await loaded();
    assert.deepEqual(ids(l.data()), [["a", "b"], ["c", "d"]]);
    const before = l.listReads();

    l.state.set("b", "ready");
    await l.settle(["b"]);

    assert.equal(stateOf(l.data(), "b"), "ready");
    assert.deepEqual(l.data()?.pages[0].counts, { preparing: 2, ready: 2, review: 0 });
    assert.deepEqual(l.rowReads(), [["b"]]);
    assert.equal(l.listReads(), before);
    l.unsubscribe();
  });

  it("takes a listed offer's row out with no request at all, and the next page follows", async () => {
    const l = listing();
    await waitFor(() => l.observer.getCurrentResult().isSuccess);
    const before = l.listReads();

    l.state.set("a", "active");
    await l.settle(["a"], { gone: true });

    assert.deepEqual(ids(l.data()), [["b"]]);
    assert.deepEqual(l.rowReads(), []);
    assert.equal(l.listReads(), before);
    // Paged by offset: the page after starts one offer earlier now, and skips none.
    await l.observer.fetchNextPage();
    assert.deepEqual(ids(l.data()), [["b"], ["c", "d"]]);
    l.unsubscribe();
  });

  it("takes out a row that left the tab on screen", async () => {
    const l = await loaded("preparing");
    assert.deepEqual(ids(l.data()), [["a", "b"], ["c"]]);
    l.state.set("a", "ready");
    await l.settle(["a"]);
    assert.deepEqual(ids(l.data()), [["b"], ["c"]]);
    l.unsubscribe();
  });

  it("drops the Listing's other cached tabs, so they read afresh", async () => {
    const l = listing("ready");
    await waitFor(() => l.observer.getCurrentResult().isSuccess);
    assert.deepEqual(ids(l.data()), [["d"]]);
    l.show("both");
    await waitFor(() => ids(l.data())?.[0]?.length === 2);

    l.state.set("a", "ready");
    await l.settle(["a"]);

    l.show("ready");
    // Not the cached answer without the offer just marked ready, not even for a moment.
    assert.equal(l.data(), undefined);
    await waitFor(() => l.observer.getCurrentResult().isSuccess);
    assert.deepEqual(ids(l.data()), [["a", "d"]]);
    l.unsubscribe();
  });

  it("marks the collection's other offer reads stale", async () => {
    const l = await loaded();
    const other = ["offers", COLLECTION, "list", {}];
    await l.client.fetchQuery({ queryKey: other, queryFn: async () => [] });
    l.state.set("b", "ready");
    await l.settle(["b"]);
    assert.equal(l.client.getQueryState(other)?.isInvalidated, true);
    l.unsubscribe();
  });

  it("asks nothing where the screen holds none of the rows, unless the answer itself is wanted", async () => {
    const l = listing();
    await waitFor(() => l.observer.getCurrentResult().isSuccess);
    assert.equal(await l.settle(["d"]), null);
    assert.deepEqual(l.rowReads(), []);
    const rows = await l.settle(["d"], { quiet: true, always: true });
    assert.deepEqual(rows?.map((o) => o.id), ["d"]);
    assert.deepEqual(l.rowReads(), [["d"]]);
    // Still not put on a page it was not on.
    assert.deepEqual(ids(l.data()), [["a", "b"]]);
    l.unsubscribe();
  });

  it("leaves everything else alone while a row still waits on its photos, and marks it stale once it does not", async () => {
    const l = await loaded();
    const other = ["offers", COLLECTION, "list", {}];
    await l.client.fetchQuery({ queryKey: other, queryFn: async () => [] });
    l.waiting.add("a");

    await l.settle(["a"], { quiet: true });
    assert.equal(l.data()?.pages[0].items[0].photosRendering, true);
    assert.equal(l.client.getQueryState(other)?.isInvalidated, false);

    l.waiting.delete("a");
    await l.settle(["a"], { quiet: true });
    assert.equal(l.data()?.pages[0].items[0].photosRendering, false);
    assert.equal(l.client.getQueryState(other)?.isInvalidated, true);
    l.unsubscribe();
  });

  it("reads the list again when the rows cannot be read — but not for a wait asked after", async () => {
    const l = await loaded();
    l.failRows();
    const before = l.listReads();

    await l.settle(["a"], { quiet: true });
    assert.equal(l.listReads(), before);

    l.state.set("a", "ready");
    await l.settle(["a"]);
    assert.ok(l.listReads() > before);
    assert.equal(stateOf(l.data(), "a"), "ready");
    l.unsubscribe();
  });

  it("settles the row once more after a read of the list that left before the step", async () => {
    const l = await loaded();
    // A read of the whole list leaves, and is held back on its way.
    const release = l.holdList();
    const whole = l.observer.refetch();
    await waitFor(() => l.observer.getCurrentResult().isFetching);

    // The step happens, and its row is settled while that read is still out.
    l.state.set("b", "ready");
    await l.settle(["b"]);
    assert.equal(stateOf(l.data(), "b"), "ready");

    // The old answer lands and would put Preparing back — the row is read once more after it.
    release();
    await whole;
    await waitFor(() => l.rowReads().length === 2 && stateOf(l.data(), "b") === "ready");
    l.unsubscribe();
  });
});
