// The auction review view (#3238): `review_auction_listings`' answer as cards.
//
// Inline, a short row of the listings worth a look and *Open full review*; full screen, every
// listing under its tab with its photo, its lines as the collector's own stamps and what each does
// for the goals, the three figures on one scale with today's price, and **Watch** — which calls
// `add_auction_lot` with the arguments the review prepared (ceiling Fair, all-in) and nothing else.
// Skip only hides a listing here. Nothing bids; nothing is written but by a press of Watch.
//
// Every text from the answer reaches the page as text (`textContent`), never as markup. A lot photo
// is drawn only from the marketplaces' image hosts the review passed on, which are the hosts the
// sandbox was opened to.

import "../shared/base.css";
import "./style.css";
import { applyHostContext, connectView, type ToolAnswer, type ViewHost } from "../shared/host";
import { loadPictures, viewPictureKey, type ViewPictureRef } from "../shared/pictures";
import {
  PRICE_POSITION_LABELS,
  REVIEW_TABS,
  REVIEW_TAB_LABELS,
  isAuctionPhoto,
  type AuctionReview,
  type ReviewExposure,
  type ReviewListing,
  type ReviewTab,
} from "../../src/lib/agent-api/auction-review-shape";
import {
  certificateVerdicts,
  closesIn,
  countTabs,
  goalChips,
  headlineChip,
  inlineListings,
  listingsIn,
  reviewOf,
  scalePositions,
  watched,
} from "./model";

const root = document.querySelector<HTMLElement>("#review")!;

type Child = Node | string | null | undefined | false;

/** An element with a class, its attributes and its children; strings become text, never markup. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  children: readonly Child[] = [],
  attributes: Readonly<Record<string, string>> = {}
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function money(amount: string | undefined, currency: string): string {
  if (amount === undefined) return "–";
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(amount));
  } catch {
    return `${amount} ${currency}`;
  }
}

function chip(label: string, kind: string, title = ""): HTMLElement {
  return el("span", `chip ${kind}`, [label], title ? { title } : {});
}

interface State {
  review: AuctionReview;
  listings: ReviewListing[];
  tab: ReviewTab | "all";
  /** Expanded in place, for a host that offers no full screen. */
  expanded: boolean;
  skipped: Set<number>;
  busy: Set<number>;
  errors: Map<number, string>;
}

let host: ViewHost | null = null;
let state: State | null = null;
const pictures = new Map<string, string>();

function fullScreen(): boolean {
  return host?.app.getHostContext()?.displayMode === "fullscreen" || state?.expanded === true;
}

function openLink(url: string): void {
  void host?.app.openLink({ url }).catch(() => undefined);
}

function photo(listing: ReviewListing): HTMLElement {
  const box = el("div", "photo");
  const fallback = () => box.replaceChildren(el("span", "", [listing.imageOffList ? "Photo on the listing" : "No photo"]));
  if (listing.image && isAuctionPhoto(listing.image)) {
    const image = el("img", "", [], { alt: listing.title, loading: "lazy", referrerpolicy: "no-referrer" });
    image.addEventListener("error", fallback, { once: true });
    image.src = listing.image;
    box.append(image);
  } else {
    fallback();
  }
  return box;
}

function linkButton(listing: ReviewListing): HTMLElement {
  const button = el("button", "link small", ["↗ Listing"], { type: "button", title: listing.url });
  button.addEventListener("click", () => openLink(listing.url));
  return button;
}

// ── Inline card ─────────────────────────────────────────────────────────────

function exposureText(exposure: ReviewExposure): string {
  return `Open bids: ${money(exposure.committedTotal, exposure.currency)} on ${exposure.countedLots} lot${exposure.countedLots === 1 ? "" : "s"}`;
}

function drawInline(current: State): HTMLElement[] {
  const counts = countTabs(current.listings);
  const minis = inlineListings(current.listings).map((listing) => {
    const headline = headlineChip(listing);
    const fair = listing.bid?.fair;
    const closes = closesIn(listing.endsAt, Date.now());
    return el("div", "mini", [
      photo(listing),
      el("div", "body", [
        el("div", "title", [listing.title], { title: listing.title }),
        headline ? el("div", "", [chip(headline.label, headline.outcome)]) : null,
        el("div", "small", [
          el("strong", "", [money(listing.price, listing.currency)]),
          fair ? el("span", "muted", [` · fair ${money(fair.bid ?? fair.allIn, listing.currency)}`]) : null,
        ]),
        el("div", "small muted", [[listing.platform, closes].filter(Boolean).join(" · ")]),
      ]),
    ]);
  });
  const open = el("button", "primary", ["Open full review"], { type: "button" });
  open.addEventListener("click", () => void openFull());
  return [
    el("div", "head", [
      el("h1", "", ["Auction review"]),
      el("span", "small muted", [
        `${counts.all} listing${counts.all === 1 ? "" : "s"} · ${counts.worth_a_look} worth a look`,
      ]),
    ]),
    minis.length > 0
      ? el("div", "strip", minis)
      : el("p", "note", ["Nothing worth a look this time: every listing is watched already, past its walk-away, or does nothing for the goals."]),
    el("div", "actions", [open, el("span", "small muted", [exposureText(current.review.exposure)])]),
  ];
}

async function openFull(): Promise<void> {
  if (!state || !host) return;
  const modes = host.app.getHostContext()?.availableDisplayModes ?? [];
  if (modes.includes("fullscreen")) {
    try {
      await host.app.requestDisplayMode({ mode: "fullscreen" });
      draw();
      return;
    } catch {
      // Fall through to expanding in place.
    }
  }
  state.expanded = true;
  draw();
}

// ── Full review ─────────────────────────────────────────────────────────────

function scale(listing: ReviewListing): HTMLElement | null {
  const at = scalePositions(listing.price, listing.bid);
  if (!at) return null;
  const floor = at.floor ?? at.fair;
  const walk = at.walkAway ?? 100;
  const track = el("div", "track");
  track.style.background = `linear-gradient(90deg, color-mix(in srgb, var(--view-success) 35%, transparent) 0 ${floor}%, var(--view-surface) ${floor}% ${walk}%, color-mix(in srgb, var(--view-danger) 30%, transparent) ${walk}% 100%)`;
  const tick = (left: number | undefined) => {
    if (left === undefined) return null;
    const node = el("div", "tick");
    node.style.left = `${left}%`;
    return node;
  };
  const marker = el("div", "marker", [], { title: `Now ${money(listing.price, listing.currency)}` });
  marker.style.left = `${at.now}%`;
  return el("div", "scale", [track, tick(at.floor), tick(at.fair), tick(at.walkAway), marker], {
    role: "img",
    "aria-label": `Price ${PRICE_POSITION_LABELS[listing.pricePosition].toLowerCase()}`,
  });
}

function figures(listing: ReviewListing): HTMLElement | null {
  const bid = listing.bid;
  if (!bid?.fair) return null;
  const figure = (label: string, level: { allIn: string; bid?: string } | undefined, high?: { allIn: string; bid?: string }) =>
    el("div", "small muted", [
      label,
      el("strong", "", [
        level === undefined
          ? "–"
          : level.bid === undefined
            ? "none"
            : `${money(level.bid, bid.currency)}${high?.bid ? `–${money(high.bid, bid.currency)}` : ""}`,
      ]),
    ]);
  return el("div", "figures", [
    figure("Bargain floor", bid.floor, bid.high?.floor),
    figure("Fair", bid.fair, bid.high?.fair),
    figure("Walk-away", bid.walkAway, bid.high?.walkAway),
  ]);
}

function lines(listing: ReviewListing): HTMLElement {
  if (listing.lines.length === 0) return el("p", "note", ["The listing's contents were not described."]);
  return el(
    "div",
    "lines",
    listing.lines.map((line) => {
      const thumb = el("span", "thumb");
      if (line.stampId) {
        const key = viewPictureKey({ kind: "stamp", id: line.stampId });
        thumb.dataset.picture = key;
        const known = pictures.get(key);
        if (known) thumb.append(el("img", "", [], { src: known, alt: "" }));
      }
      const what = [line.condition, line.certificate, line.format, line.quantity > 1 ? `×${line.quantity}` : null]
        .filter(Boolean)
        .join(" ");
      const chips =
        line.resolution === "resolved"
          ? goalChips(line).map((entry) => chip(entry.label, entry.outcome, entry.says))
          : [chip("Not one stamp here", "warn", line.reason ?? "")];
      return el("div", "line", [
        thumb,
        el("span", "number", [line.catalogNumber ?? line.written], line.stamp ? { title: line.stamp } : {}),
        el("span", "small muted", [what]),
        ...chips,
      ]);
    })
  );
}

function actions(current: State, listing: ReviewListing): HTMLElement {
  const error = current.errors.get(listing.index);
  if (listing.tracked) {
    const lot = listing.tracked;
    const label = [
      "Watching",
      lot.outcome !== "pending" ? lot.outcome : null,
      lot.standing ?? null,
      lot.ceiling ? `ceiling ${money(lot.ceiling, lot.currency ?? listing.currency)}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return el("div", "side-actions", [
      chip(label, "watching"),
      el("div", "note", ["Already a lot in Stamporama: no second one is made."]),
    ]);
  }
  if (current.skipped.has(listing.index)) {
    const undo = el("button", "", ["Undo skip"], { type: "button" });
    undo.addEventListener("click", () => {
      current.skipped.delete(listing.index);
      draw();
    });
    return el("div", "actions", [el("span", "note", ["Skipped."]), undo]);
  }
  const buttons: HTMLElement[] = [];
  if (listing.watch) {
    const ceiling = listing.watch.ceiling;
    const watch = el(
      "button",
      "primary",
      [current.busy.has(listing.index) ? "Adding…" : ceiling ? `Watch · ceiling ${money(ceiling, listing.currency)}` : "Watch"],
      { type: "button", title: "Adds the lot to the Auctions screen with this ceiling. Nothing bids." }
    );
    watch.disabled = current.busy.has(listing.index);
    watch.addEventListener("click", () => void addLot(listing));
    buttons.push(watch);
  }
  const skip = el("button", "", ["Skip"], { type: "button" });
  skip.addEventListener("click", () => {
    current.skipped.add(listing.index);
    draw();
  });
  buttons.push(skip);
  return el("div", "", [
    el("div", "actions", buttons),
    listing.watchBlocked ? el("div", "note", [listing.watchBlocked]) : null,
    error ? el("div", "note error", [error], { role: "alert" }) : null,
  ]);
}

function row(current: State, listing: ReviewListing): HTMLElement {
  const closes = closesIn(listing.endsAt, Date.now());
  const premium =
    listing.bid?.premiumPercent !== undefined || listing.bid?.premiumFixed !== undefined
      ? `+ ${listing.bid?.premiumPercent ?? 0}% premium${listing.bid?.premiumFixed ? ` + ${money(listing.bid.premiumFixed, listing.currency)}` : ""}`
      : null;
  const verdictClass =
    listing.pricePosition === "below_floor" || listing.pricePosition === "below_fair"
      ? "good"
      : listing.pricePosition === "over_walk_away"
        ? "bad"
        : "";
  const dim =
    listing.tab === "watching" || listing.tab === "over_walk_away" || listing.tab === "nothing_for_goals" || current.skipped.has(listing.index);
  const partial =
    (listing.bid?.unanchoredLines ?? 0) +
    (listing.bid?.unconvertibleLines ?? 0) +
    (listing.bid ? listing.lines.filter((line) => line.resolution === "unresolved").length : 0);
  return el("article", `listing${dim ? " dim" : ""}`, [
    photo(listing),
    el("div", "", [
      el("h2", "", [listing.title]),
      el("div", "meta small muted", [
        el("span", "", [[listing.platform, listing.saleName ? `sale “${listing.saleName}”` : null, listing.lotNumber ? `lot ${listing.lotNumber}` : null].filter(Boolean).join(" · ")]),
        closes ? el("span", "", [closes]) : null,
        premium ? el("span", "", [premium]) : null,
        linkButton(listing),
      ]),
      lines(listing),
      ...certificateVerdicts(listing).map((verdict) =>
        el("div", "small", [chip(verdict.state === "met" ? `✓ ${verdict.text}` : verdict.text, verdict.state === "met" ? "met" : "unmet")])
      ),
    ]),
    el("div", "side", [
      el("div", "now", [el("span", "small muted", ["Now"]), el("strong", "", [money(listing.price, listing.currency)])]),
      scale(listing),
      figures(listing),
      el("div", `verdict ${verdictClass}`, [PRICE_POSITION_LABELS[listing.pricePosition]]),
      partial > 0 ? el("div", "note", [`${partial} line${partial === 1 ? "" : "s"} could not be priced: the figures cover the rest.`]) : null,
      actions(current, listing),
    ]),
  ]);
}

function drawFull(current: State): HTMLElement[] {
  const counts = countTabs(current.listings);
  const tabs = el(
    "div",
    "tabs",
    [...REVIEW_TABS, "all" as const].map((tab) => {
      const button = el("button", "", [`${REVIEW_TAB_LABELS[tab]} ${counts[tab]}`], {
        type: "button",
        role: "tab",
        "aria-selected": String(current.tab === tab),
      });
      button.addEventListener("click", () => {
        current.tab = tab;
        draw();
      });
      return button;
    }),
    { role: "tablist" }
  );
  const shown = listingsIn(current.listings, current.tab);
  const exposure = current.review.exposure;
  return [
    el("div", "summary", [
      el("div", "", [
        el("strong", "", [`${counts.all} listing${counts.all === 1 ? "" : "s"} checked`]),
        el("span", "muted", [` · ${[...new Set(current.listings.map((listing) => listing.platform))].join(", ")}`]),
      ]),
      el("div", "exposure", [
        el("div", "", [el("span", "small muted", ["Open bids"]), el("strong", "", [money(exposure.committedTotal, exposure.currency)])]),
        el("div", "", [el("span", "small muted", ["At ceiling"]), el("strong", "", [money(exposure.ceilingTotal, exposure.currency)])]),
        el("div", "", [el("span", "small muted", ["Lots"]), el("strong", "", [String(exposure.countedLots)])]),
      ]),
    ]),
    tabs,
    ...(shown.length > 0 ? shown.map((listing) => row(current, listing)) : [el("p", "note", ["No listing here."])]),
    el("p", "foot note", [
      "Nothing bids. Watch adds the lot with that ceiling; it shows as To review on the Auctions screen. Photos load from the listing sites.",
    ]),
  ];
}

// ── Watch ───────────────────────────────────────────────────────────────────

async function addLot(listing: ReviewListing): Promise<void> {
  if (!state || !host || !listing.watch || state.busy.has(listing.index)) return;
  const current = state;
  current.busy.add(listing.index);
  current.errors.delete(listing.index);
  draw();
  try {
    const answer = await host.call("add_auction_lot", { ...listing.watch });
    const lot = answer.data.lot as { lotId?: unknown; lotNumber?: unknown; ceiling?: unknown } | undefined;
    current.listings = current.listings.map((entry) =>
      entry.index === listing.index
        ? watched(entry, {
            lotId: typeof lot?.lotId === "string" ? lot.lotId : "",
            ...(typeof lot?.lotNumber === "number" ? { lotNumber: lot.lotNumber } : {}),
            ...(typeof lot?.ceiling === "string" ? { ceiling: lot.ceiling } : {}),
          })
        : entry
    );
  } catch (error) {
    current.errors.set(listing.index, error instanceof Error ? error.message : String(error));
  } finally {
    current.busy.delete(listing.index);
    draw();
  }
}

// ── Drawing ─────────────────────────────────────────────────────────────────

function draw(): void {
  if (!state) return;
  root.replaceChildren(...(fullScreen() ? drawFull(state) : drawInline(state)));
}

function pictureRefs(review: AuctionReview): ViewPictureRef[] {
  return review.listings.flatMap((listing) =>
    listing.lines.flatMap((line) => (line.stampId ? [{ kind: "stamp" as const, id: line.stampId }] : []))
  );
}

function show(answer: ToolAnswer): void {
  const review = reviewOf(answer.data);
  if (!review) {
    root.replaceChildren(el("p", "status", ["The review did not come back in a shape this view reads."], { role: "status" }));
    return;
  }
  state = {
    review,
    listings: [...review.listings],
    tab: review.counts.worth_a_look > 0 ? "worth_a_look" : "all",
    expanded: false,
    skipped: new Set(),
    busy: new Set(),
    errors: new Map(),
  };
  draw();
  if (!host) return;
  void loadPictures(host.call, pictureRefs(review), {
    maxEdge: 96,
    onBatch: (batch) => {
      for (const [key, picture] of batch) {
        pictures.set(key, picture.src);
        for (const thumb of root.querySelectorAll<HTMLElement>(`[data-picture="${CSS.escape(key)}"]`)) {
          if (thumb.firstChild) continue;
          thumb.append(el("img", "", [], { src: picture.src, alt: "" }));
        }
      }
    },
  }).catch(() => undefined);
}

async function main(): Promise<void> {
  host = await connectView("auction-review", {
    onInput: (input) => {
      const listings = Array.isArray(input.listings) ? input.listings.length : 0;
      if (!state) {
        root.replaceChildren(
          el("p", "status", [`Reviewing ${listings} listing${listings === 1 ? "" : "s"}…`], { role: "status" })
        );
      }
    },
    onResult: show,
    onCancelled: () => {
      if (!state) root.replaceChildren(el("p", "status", ["The review was stopped."], { role: "status" }));
    },
  });
  // `connectView` themes the page on a change; this also redraws, for a change of display mode.
  host.app.onhostcontextchanged = (context) => {
    applyHostContext(context);
    draw();
  };
}

void main();
