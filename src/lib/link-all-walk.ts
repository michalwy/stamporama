// The Listing screen's **Link all** walk (#2820): the unlinked stamps of one or more offers, handed to
// the Assistant one Colnect search at a time, without the offer's Items window open.
//
// The pure half: what a row adds to the walk, and what the strip says about it. The page half — the
// match node, the doorbell, the fetch of an offer's items — is `use-link-all-walk.ts`.

/** One stamp waiting to be matched. */
export interface LinkWalkStamp {
  /** The stamp the match is written to (#1380) — a variant for a row standing under one. What the
   *  walk deduplicates on: two offers holding the same stamp need it linked once. */
  stampId: string;
  offerId: string;
  offerNo: number;
  /** The search the Assistant opens. */
  url: string;
  /** What the strip names — the catalogue entry the search was built from. */
  label: string;
}

/** The parts of an offer's Items row the walk reads (`OfferPlatformItem`). */
export interface LinkWalkItem {
  stampId: string;
  label: string;
  catalogNumbers: string[];
  searchUrl: string | null;
  catalogItemVariant: string | null;
  matchStampId: string | null;
}

/**
 * The stamps an offer adds to the walk: its rows without an item-ID (those carry a search), named
 * and handed over exactly as the Items card's own walk hands them over, minus any stamp the walk
 * already holds or has open.
 */
export function linkWalkStamps(
  offer: { id: string; offerNo: number },
  items: LinkWalkItem[],
  already: Iterable<string>
): LinkWalkStamp[] {
  const seen = new Set(already);
  const out: LinkWalkStamp[] = [];
  for (const item of items) {
    if (!item.searchUrl) continue;
    const stampId = item.matchStampId ?? item.stampId;
    if (seen.has(stampId)) continue;
    seen.add(stampId);
    out.push({
      stampId,
      offerId: offer.id,
      offerNo: offer.offerNo,
      url: item.searchUrl,
      label: item.catalogItemVariant ?? item.catalogNumbers[0] ?? item.label,
    });
  }
  return out;
}

/* ── The walk, and what each row and the strip say about it (#3780) ─────────────────────────────── */

// The walk knew its stamps and no row knew it was in the walk: a press changed nothing on the row, and
// the strip went on saying *finished* while the next offer's stamps were being read. So the walk keeps
// the **offers** asked for, from the press on, and what became of each stamp; everything said on the
// screen is read off that.

/** What became of a stamp whose search the walk has left. */
export type LinkWalkOutcome =
  /** A match was written while it was open. `checked` once its rows were read again since: the doorbell
   *  never says **which** stamp was matched, and only the row's fresh reading does. */
  | { kind: "matched"; checked: boolean }
  | { kind: "skipped" }
  /** Its search could not be opened, in the Assistant's words. */
  | { kind: "failed"; message: string };

/** An offer *Link all* was pressed for. */
export interface LinkWalkOffer {
  offerId: string;
  offerNo: number;
  /** `asked` until its stamps are read from the server, which takes long enough to be seen. */
  phase: "asked" | "read" | "unread" | "nothing";
  /** The stamps to link, once read — those another offer already brought to the walk included. */
  stampIds: string[];
  /** Of a run that has ended: its result stays on its row, and no longer counts in the progress. */
  past: boolean;
}

export interface LinkWalk {
  offers: LinkWalkOffer[];
  outcomes: Record<string, LinkWalkOutcome>;
  current: LinkWalkStamp | null;
  waiting: LinkWalkStamp[];
}

export const EMPTY_LINK_WALK: LinkWalk = { offers: [], outcomes: {}, current: null, waiting: [] };

/** Where the open search stands: held back for the pace (#2842), being opened, open and waiting for
 *  the collector's match, or not opened at all. */
export interface LinkWalkSearch {
  state: "held" | "opening" | "opened" | "failed";
  message: string | null;
}

/** Whether anything is left to read or to link — what *finished* is the opposite of. */
export function linkWalkBusy(walk: LinkWalk): boolean {
  return walk.current !== null || walk.waiting.length > 0 || walk.offers.some((o) => o.phase === "asked");
}

const holds = (walk: LinkWalk, offer: LinkWalkOffer) => {
  const ids = new Set(offer.stampIds);
  return {
    open: walk.current !== null && ids.has(walk.current.stampId),
    waiting: walk.waiting.filter((s) => ids.has(s.stampId)).length,
  };
};

/**
 * Whether a press on the offer's row is one to ignore: its stamps are being read, or its search is on
 * its way — a second click of a double click, which would leave the search just asked for and open it
 * again. Once the search is open, or has failed, a press starts the offer over (#2844).
 */
export function linkWalkIgnoresPress(walk: LinkWalk, offerId: string, search: LinkWalkSearch): boolean {
  const offer = walk.offers.find((o) => o.offerId === offerId);
  if (!offer) return false;
  if (offer.phase === "asked") return true;
  return holds(walk, offer).open && (search.state === "held" || search.state === "opening");
}

/**
 * The offers pressed for, written down before anything of them is read, so their rows say so at once.
 * From the bar an offer the walk still has work on is left as it is; a row's own press (`first`) asks
 * it again. A press on a walk that has ended starts a new run.
 */
export function askLinkWalk(
  walk: LinkWalk,
  offers: readonly { id: string; offerNo: number }[],
  first = false
): { walk: LinkWalk; asked: { id: string; offerNo: number }[] } {
  const unfinished = new Set(
    walk.offers
      .filter((o) => {
        const held = holds(walk, o);
        return o.phase === "asked" || (!first && (held.open || held.waiting > 0));
      })
      .map((o) => o.offerId)
  );
  const asked = offers.filter((o) => !unfinished.has(o.id));
  if (asked.length === 0) return { walk, asked: [] };
  const again = new Map(walk.offers.map((o) => [o.offerId, o]));
  const added = asked.map((o) => ({
    offerId: o.id,
    offerNo: o.offerNo,
    phase: "asked" as const,
    stampIds: again.get(o.id)?.stampIds ?? [],
    past: false,
  }));
  const replaced = new Set(asked.map((o) => o.id));
  const ended = !linkWalkBusy(walk);
  const kept = walk.offers.filter((o) => !replaced.has(o.offerId)).map((o) => (ended ? { ...o, past: true } : o));
  return { walk: { ...walk, offers: first ? [...added, ...kept] : [...kept, ...added] }, asked };
}

const withOffer = (walk: LinkWalk, offerId: string, patch: Partial<LinkWalkOffer>): LinkWalk => ({
  ...walk,
  offers: walk.offers.map((o) => (o.offerId === offerId ? { ...o, ...patch } : o)),
});

/** The offer's stamps could not be read: said on its row, unless the walk still holds some of them. */
export function linkWalkUnread(walk: LinkWalk, offerId: string): LinkWalk {
  const offer = walk.offers.find((o) => o.offerId === offerId);
  if (!offer) return walk;
  const held = holds(walk, offer);
  return withOffer(walk, offerId, { phase: held.open || held.waiting > 0 ? "read" : "unread" });
}

/**
 * The offer's stamps, read: put at the end of the walk, minus those it already holds — or, for a row's
 * own press (`first`, #2844), all of them at the front. The open search is the caller's to leave.
 */
export function linkWalkRead(walk: LinkWalk, offerId: string, stamps: readonly LinkWalkStamp[], first: boolean): LinkWalk {
  if (stamps.length === 0) return withOffer(walk, offerId, { phase: "nothing", stampIds: [] });
  const ids = new Set(stamps.map((s) => s.stampId));
  const held = new Set([...(walk.current ? [walk.current] : []), ...walk.waiting].map((s) => s.stampId));
  const added = first ? [...stamps] : stamps.filter((s) => !held.has(s.stampId));
  const waiting = first ? [...added, ...walk.waiting.filter((s) => !ids.has(s.stampId))] : [...walk.waiting, ...added];
  return withOffer({ ...walk, waiting }, offerId, { phase: "read", stampIds: [...ids] });
}

/** Leave the open stamp with its outcome and take the next one waiting, if any. */
export function linkWalkMoveOn(walk: LinkWalk, outcome: LinkWalkOutcome | null): LinkWalk {
  const [next, ...rest] = walk.waiting;
  const outcomes = { ...walk.outcomes };
  if (walk.current && outcome) outcomes[walk.current.stampId] = outcome;
  // A stamp opened again is not settled any more.
  for (const stamp of walk.waiting) delete outcomes[stamp.stampId];
  return { ...walk, outcomes, current: next ?? null, waiting: rest };
}

/** The offers whose rows show this stamp's link. */
export function linkWalkOffersOf(walk: LinkWalk, stampId: string): string[] {
  return walk.offers.filter((o) => o.stampIds.includes(stampId)).map((o) => o.offerId);
}

/** The rows of a matched stamp were read again: what they say now is what the match did. */
export function linkWalkChecked(walk: LinkWalk, stampId: string): LinkWalk {
  const outcome = walk.outcomes[stampId];
  if (outcome?.kind !== "matched" || outcome.checked) return walk;
  return { ...walk, outcomes: { ...walk.outcomes, [stampId]: { kind: "matched", checked: true } } };
}

/** The stamps a row still reports unlinked, or null for an offer with no row on the screen. */
export type LinkWalkMissing = (offerId: string) => ReadonlySet<string> | null;

type StampResult = "linked" | "updating" | "elsewhere" | "skipped" | "failed";

/** What to say of a stamp the walk has left. The row has the last word where there is one: a match made
 *  later in a tab left open links a skipped stamp, and a match may have landed on another stamp. */
function stampResult(outcome: LinkWalkOutcome, stampId: string, missing: ReadonlySet<string> | null): StampResult {
  const unlinked = missing ? missing.has(stampId) : null;
  if (outcome.kind === "matched") return !unlinked ? "linked" : outcome.checked ? "elsewhere" : "updating";
  return unlinked === false ? "linked" : outcome.kind;
}

export interface LinkWalkRow {
  /** The line under the row. */
  label: string;
  tone: "normal" | "success" | "warning" | "error";
  /** What stands in the button's place while a press would do nothing; null when it can be pressed. */
  busy: string | null;
  /** The button's words where it is not plainly *Link all*. */
  press: "Link now" | "Start over" | "Try again" | null;
}

const sentence = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** What the offer's row says about the walk; null for a row it has nothing to do with. */
export function linkWalkRow(
  walk: LinkWalk,
  offerId: string,
  search: LinkWalkSearch,
  missing: ReadonlySet<string> | null
): LinkWalkRow | null {
  const offer = walk.offers.find((o) => o.offerId === offerId);
  if (!offer) return null;
  if (offer.phase === "asked") {
    const beingRead = walk.current === null && walk.offers.find((o) => o.phase === "asked") === offer;
    return beingRead
      ? { label: "Link all: reading its stamps…", tone: "normal", busy: "Linking…", press: null }
      : { label: "Waiting to be linked", tone: "normal", busy: "Waiting…", press: null };
  }
  if (offer.phase === "unread" || offer.phase === "nothing") {
    if (missing?.size === 0) return null;
    return offer.phase === "unread"
      ? { label: "Not linked: its stamps could not be read.", tone: "error", busy: null, press: "Try again" }
      : {
          label: "Not linked: it has no stamp that can be searched for on Colnect. Open Items to see why.",
          tone: "warning",
          busy: null,
          press: null,
        };
  }

  const total = offer.stampIds.length;
  const held = holds(walk, offer);
  const left = held.waiting + (held.open ? 1 : 0);
  if (held.open) {
    const name = `${walk.current!.label}${total > 1 ? ` (${total - left + 1} of ${total})` : ""}`;
    if (search.state === "failed") {
      return {
        label: `Could not open the search for ${name}: ${sentence(search.message ?? "unknown error")}`,
        tone: "error",
        busy: null,
        press: "Try again",
      };
    }
    return {
      label: `Linking ${name}: ${search.message ?? "Opening the search…"}`,
      tone: "normal",
      busy: search.state === "opened" ? null : "Linking…",
      press: search.state === "opened" ? "Start over" : null,
    };
  }
  if (left > 0) {
    return {
      label: `Waiting to be linked${total > 1 ? ` · ${left} of ${total} stamps left` : ""}`,
      tone: "normal",
      busy: null,
      press: "Link now",
    };
  }

  const results = offer.stampIds.map((id) => {
    const outcome = walk.outcomes[id];
    return outcome ? stampResult(outcome, id, missing) : "skipped";
  });
  const count = (r: StampResult) => results.filter((x) => x === r).length;
  const updating = count("updating") > 0;
  const linked = count("linked") + count("updating");
  const busy = updating ? "Updating…" : null;
  const after = updating ? " — updating the row…" : "";
  if (linked === total) {
    return { label: `${total > 1 ? `All ${total} stamps linked` : "Linked"}${after}`, tone: "success", busy, press: null };
  }
  const tone = count("failed") > 0 ? "error" : "warning";
  if (total === 1) {
    const outcome = walk.outcomes[offer.stampIds[0]];
    const why =
      outcome?.kind === "failed"
        ? `Not linked: ${sentence(outcome.message)}`
        : results[0] === "elsewhere"
          ? "Not linked: the match was made on another stamp."
          : "Skipped, not linked";
    return { label: why, tone, busy: null, press: null };
  }
  const parts = [
    `${linked} of ${total} stamps linked`,
    count("skipped") > 0 ? `${count("skipped")} skipped` : null,
    count("elsewhere") > 0 ? `${count("elsewhere")} matched on another stamp` : null,
    count("failed") > 0 ? `${count("failed")} could not be opened` : null,
  ];
  return { label: `${parts.filter(Boolean).join(" · ")}${after}`, tone, busy, press: null };
}

/** How far the run has got, in offers — or, for a run of one offer, in its stamps. */
export function linkWalkProgress(walk: LinkWalk): { done: number; total: number; unit: "offers" | "stamps" } {
  const run = walk.offers.filter((o) => !o.past);
  if (run.length === 1 && run[0].phase === "read") {
    const held = holds(walk, run[0]);
    const total = run[0].stampIds.length;
    return { done: total - held.waiting - (held.open ? 1 : 0), total, unit: "stamps" };
  }
  const done = run.filter((o) => {
    const held = holds(walk, o);
    return o.phase !== "asked" && !held.open && held.waiting === 0;
  }).length;
  return { done, total: run.length, unit: "offers" };
}

/** "2 of 5 offers done" — nothing where there is only one thing to do. */
export function linkWalkProgressLabel({ done, total, unit }: ReturnType<typeof linkWalkProgress>): string | null {
  return total > 1 ? `${done} of ${total} ${unit} done` : null;
}

/** The run's counts, for the strip. */
export function linkWalkCounts(walk: LinkWalk, missing: LinkWalkMissing) {
  const run = walk.offers.filter((o) => !o.past);
  const pending = new Set([...(walk.current ? [walk.current] : []), ...walk.waiting].map((s) => s.stampId));
  const results = new Map<string, StampResult>();
  for (const offer of run) {
    for (const id of offer.stampIds) {
      const outcome = walk.outcomes[id];
      if (!outcome || pending.has(id)) continue;
      const result = stampResult(outcome, id, missing(offer.offerId));
      // Two offers may hold the stamp, and only one of them have a row to say it is still unlinked.
      if (!results.has(id) || result === "elsewhere") results.set(id, result);
    }
  }
  const count = (...of: StampResult[]) => [...results.values()].filter((r) => of.includes(r)).length;
  return {
    waiting: walk.waiting.length,
    linked: count("linked", "updating"),
    skipped: count("skipped"),
    notLinked: count("elsewhere", "failed"),
    unreadOffers: run.filter((o) => o.phase === "unread").length,
    emptyOffers: run.filter((o) => o.phase === "nothing").length,
  };
}

/** The strip's count: "3 waiting · 2 linked · 1 skipped", the zero parts left out. */
export function linkWalkSummary(
  waiting: number,
  linked: number,
  skipped: number,
  { notLinked = 0, unreadOffers = 0, emptyOffers = 0 } = {}
): string {
  const offers = (n: number) => `${n} offer${n === 1 ? "" : "s"}`;
  return [
    waiting > 0 ? `${waiting} waiting` : null,
    linked > 0 ? `${linked} linked` : null,
    skipped > 0 ? `${skipped} skipped` : null,
    notLinked > 0 ? `${notLinked} not linked` : null,
    unreadOffers > 0 ? `${offers(unreadOffers)} could not be read` : null,
    emptyOffers > 0 ? `${offers(emptyOffers)} with nothing to search for` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The least time between two Colnect searches the walk opens (#2842, the owner on 2026-12-06: Colnect
 * must not see pages opened faster than a person would open them). Counted from one **open** to the
 * next — time spent matching on a page counts towards it, so a stamp that took longer than this to
 * match opens the next search at once.
 */
export const LINK_WALK_MIN_GAP_MS = 3_000;

/** A random extra added to the gap, drawn afresh for each opening (the owner, 2026-12-07, #2854), so the
 *  opens do not fall on a fixed rhythm. */
export const LINK_WALK_GAP_JITTER_MS = 2_000;

/** One opening's gap: the minimum plus a random 0–`LINK_WALK_GAP_JITTER_MS` (`random` is `Math.random`'s shape). */
export function linkWalkGapMs(random: () => number = Math.random): number {
  return LINK_WALK_MIN_GAP_MS + Math.floor(random() * (LINK_WALK_GAP_JITTER_MS + 1));
}

/** How long to hold the next search back: what is left of the gap since the last one opened, or 0. */
export function linkWalkWaitMs(lastOpenedAt: number | null, now: number, gap: number = LINK_WALK_MIN_GAP_MS): number {
  if (lastOpenedAt === null) return 0;
  return Math.max(0, lastOpenedAt + gap - now);
}
