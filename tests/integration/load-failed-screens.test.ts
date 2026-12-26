import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { QueryClient, QueryClientProvider, type QueryKey } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AuctionSaleDetailPanel } from "../../src/app/c/[collectionSlug]/auctions/sales/[saleId]/auction-sale-detail-panel";
import { auctionKeys } from "../../src/app/c/[collectionSlug]/auctions/use-auctions-query";
import { ContactsListPanel } from "../../src/app/c/[collectionSlug]/contacts/contacts-list-panel";
import { contactKeys } from "../../src/app/c/[collectionSlug]/contacts/use-contacts-query";
import { FacebookPostPanel } from "../../src/app/c/[collectionSlug]/offers/posts/[postNo]/facebook-post-panel";
import { OfferDetailPanel } from "../../src/app/c/[collectionSlug]/offers/[offerId]/offer-detail-panel";
import { offerKeys } from "../../src/app/c/[collectionSlug]/offers/use-offers-query";
import { TradeDetailPanel } from "../../src/app/c/[collectionSlug]/trades/[tradeId]/trade-detail-panel";
import { tradeDetailKeys } from "../../src/app/c/[collectionSlug]/trades/[tradeId]/use-trade-detail-query";
import { LoadError } from "../../src/app/load-error";
import { ToastProvider } from "../../src/app/toast-provider";

// A failed load is not shown as missing or empty (#3691): the screens themselves, over a read that
// ended in 404, in a fault, or without an answer. No database: it is here because the screens import
// server actions, which carry `server-only` (its rules are in `tests/unit/load-error.test.ts`).

const GONE = new LoadError("Failed to load", 404);
const FAULT = new LoadError("Failed to load", 500);
const NO_ANSWER = new TypeError("Failed to fetch");

/** The screen's text once the read under `key` has failed with `error`, or answered with `data`. */
async function shown(panel: unknown, props: Record<string, unknown>, key: QueryKey, answer: { error: Error } | { data: unknown }) {
  // `retryOnMount` off: a browser would draw *Loading…* first, and this looks at what comes after it.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, gcTime: Infinity } } });
  const queryFn = async () => {
    if ("error" in answer) throw answer.error;
    return answer.data;
  };
  await client.fetchQuery({ queryKey: key, queryFn }).catch(() => {});
  const router = { push: mock.fn(), replace: mock.fn(), refresh: mock.fn(), prefetch: mock.fn(), back: mock.fn(), forward: mock.fn() };
  const screen = createElement(panel as ComponentType<Record<string, unknown>>, {
    collectionId: "c",
    collectionSlug: "main",
    areas: [],
    locations: [],
    conditions: [],
    certificateStatuses: [],
    issueHeaderById: {},
    baseCurrency: "EUR",
    today: "2026-12-26",
    ...props,
  });
  const html = renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: router as never },
      createElement(
        SearchParamsContext.Provider,
        { value: new URLSearchParams() as never },
        createElement(QueryClientProvider, { client }, createElement(ToastProvider, null, screen)),
      ),
    ),
  );
  client.clear();
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

describe("a detail screen whose record could not be read (#3691)", () => {
  const screens = [
    { panel: OfferDetailPanel, props: { offerId: "x" }, key: offerKeys.detail("c", "x"), gone: /This offer no longer exists/, failed: /The offer could not be loaded\./ },
    { panel: TradeDetailPanel, props: { tradeId: "x" }, key: tradeDetailKeys.detail("c", "x"), gone: /This trade no longer exists/, failed: /The trade could not be loaded\./ },
    { panel: AuctionSaleDetailPanel, props: { saleId: "x" }, key: auctionKeys.sale("c", "x"), gone: /This auction sale no longer exists/, failed: /The auction sale could not be loaded\./ },
    { panel: FacebookPostPanel, props: { postId: "x" }, key: offerKeys.facebookPost("c", "x"), gone: /This post no longer exists/, failed: /The post could not be loaded\./ },
  ];
  for (const { panel, props, key, gone, failed } of screens) {
    it(`${panel.name} says that it is gone only when the answer was 404`, async () => {
      const missing = await shown(panel, props, key, { error: GONE });
      assert.match(missing, gone);
      assert.doesNotMatch(missing, /could not be loaded|Try again/);
      for (const error of [FAULT, NO_ANSWER]) {
        const broken = await shown(panel, props, key, { error });
        assert.match(broken, failed);
        assert.match(broken, /Try again/);
        assert.doesNotMatch(broken, /no longer exists/);
      }
    });
  }
});

describe("a list that could not be read (#3691)", () => {
  const EMPTY = /No contacts/;

  it("is not called empty, and can be asked for again", async () => {
    const broken = await shown(ContactsListPanel, {}, contactKeys.list("c"), { error: FAULT });
    assert.match(broken, /The contacts could not be loaded\. Try again/);
    assert.doesNotMatch(broken, EMPTY);
  });

  it("is still called empty when it is", async () => {
    const empty = await shown(ContactsListPanel, {}, contactKeys.list("c"), { data: [] });
    assert.match(empty, EMPTY);
    assert.doesNotMatch(empty, /could not be loaded/);
  });
});
