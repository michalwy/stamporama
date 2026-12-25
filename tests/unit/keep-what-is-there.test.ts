import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import * as routerHeaders from "next/dist/client/components/app-router-headers";
import { NEXT_NAV_DEPLOYMENT_ID_HEADER } from "next/dist/lib/constants";
import { fetchUnlessLost, NEXT_HEADERS, TypedTexts } from "@/app/keep-what-is-there";
import { isPageStale } from "@/app/stale-page";

// On a page left open across an update no button takes away what another part of the page holds
// (#3666). The page is one module state: the last group makes it stale.

function field(value = "") {
  return Object.assign(new EventTarget(), { value, isConnected: true });
}
type Field = ReturnType<typeof field>;

function typeIn(texts: TypedTexts, one: Field, value: string) {
  texts.entered(one);
  one.value = value;
  texts.changed(one);
}
const only = (...fields: Field[]) => (one: unknown) => fields.includes(one as Field);
const nothing = () => false;

describe("the texts that would be lost (#3666)", () => {
  let texts: TypedTexts;
  let one: Field;
  let other: Field;
  beforeEach(() => {
    texts = new TypedTexts();
    one = field("as it was");
    other = field();
  });

  it("are the ones typed and still there", () => {
    texts.entered(one);
    assert.equal(texts.areThere(), false);
    typeIn(texts, one, "typed");
    assert.equal(texts.areThere(), true);
    one.isConnected = false;
    assert.equal(texts.areThere(), false);
  });

  it("are not one that was emptied, or that says again what it said", () => {
    typeIn(texts, one, "typed");
    one.value = "as it was";
    assert.equal(texts.areThere(), false);
    one.value = "";
    assert.equal(texts.areThere(), false);
  });

  it("are not the ones that were saved", () => {
    typeIn(texts, one, "typed");
    texts.actionSent(only(one));
    texts.refreshed();
    assert.equal(texts.areThere(), false);
    // Typed in again after the save, without leaving the field.
    one.value = "typed again";
    texts.changed(one);
    assert.equal(texts.areThere(), true);
  });

  it("are the ones in another form than the one that was saved", () => {
    typeIn(texts, one, "typed");
    typeIn(texts, other, "typed");
    texts.actionSent(only(other));
    texts.refreshed();
    assert.equal(texts.areThere(), true);
  });

  it("are also the ones whose own save was refused, once another button is pressed", () => {
    typeIn(texts, one, "typed");
    texts.actionSent(only(one));
    texts.actionSent(nothing);
    texts.refreshed();
    assert.equal(texts.areThere(), true);
  });

  it("are also the ones typed while the save was on its way", () => {
    typeIn(texts, one, "typed");
    texts.actionSent(only(one));
    one.value = "typed on";
    texts.changed(one);
    texts.refreshed();
    assert.equal(texts.areThere(), true);
  });
});

describe("the answer to a page that asks for itself (#3666)", () => {
  const { action, page: rsc, prefetch, segmentPrefetch, from, by } = NEXT_HEADERS;
  let holds: boolean;
  let seen: string[];
  const answers = (build: string | null) => async () =>
    new Response("page", { headers: build === null ? {} : { [by]: build } });
  const ask = (build: string | null, url: string, headers: Record<string, string>) =>
    fetchUnlessLost(answers(build), {
      pathname: () => "/c/stamps/settings",
      actionSent: () => void seen.push("action"),
      refreshed: () => void seen.push("refresh"),
      holdsSomething: () => holds,
    })(url, { headers });
  const own = "/c/stamps/settings?tab=tags&_rsc=1ab";
  const refresh = { [rsc]: "1", [from]: "1_0_0" };

  /** Whether the answer came. */
  const comes = (answer: Promise<Response>) =>
    Promise.race([
      answer.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 20)),
    ]);

  beforeEach(() => {
    holds = true;
    seen = [];
  });

  it("is told by the names Next.js uses", () => {
    assert.deepEqual(NEXT_HEADERS, {
      action: routerHeaders.ACTION_HEADER,
      page: routerHeaders.RSC_HEADER,
      prefetch: routerHeaders.NEXT_ROUTER_PREFETCH_HEADER,
      segmentPrefetch: routerHeaders.NEXT_ROUTER_SEGMENT_PREFETCH_HEADER,
      from: "x-deployment-id",
      by: NEXT_NAV_DEPLOYMENT_ID_HEADER,
    });
  });

  it("is passed on when the same build answers, or one that does not say which it is", async () => {
    assert.equal(await comes(ask("1_0_0", own, refresh)), true);
    assert.equal(await comes(ask(null, own, refresh)), true);
    assert.equal(await comes(ask("2_0_0", own, { [rsc]: "1" })), true);
    assert.deepEqual(seen, ["refresh", "refresh", "refresh"]);
    assert.equal(isPageStale(), false);
  });

  it("is passed on from another build when nothing would be lost", async () => {
    holds = false;
    assert.equal(await comes(ask("2_0_0", own, refresh)), true);
    assert.equal(isPageStale(), false);
  });

  it("is passed on when it is another page, one fetched ahead, or the answer of an action", async () => {
    assert.equal(await comes(ask("2_0_0", "/c/stamps/albums?_rsc=1ab", refresh)), true);
    assert.equal(await comes(ask("2_0_0", own, { ...refresh, [prefetch]: "1" })), true);
    assert.equal(await comes(ask("2_0_0", own, { ...refresh, [segmentPrefetch]: "/_tree" })), true);
    assert.deepEqual(seen, []);
    assert.equal(await comes(ask("2_0_0", own, { [action]: "40ab", [from]: "1_0_0" })), true);
    assert.deepEqual(seen, ["action"]);
    assert.equal(isPageStale(), false);
  });

  it("does not come from another build while something would be lost, and the page says so", async () => {
    assert.equal(await comes(ask("2_0_0", own, refresh)), false);
    assert.equal(isPageStale(), true);
  });
});
