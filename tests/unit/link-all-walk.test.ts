import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  askLinkWalk,
  EMPTY_LINK_WALK,
  linkWalkBusy,
  linkWalkChecked,
  linkWalkCounts,
  linkWalkIgnoresPress,
  linkWalkMoveOn,
  linkWalkOffersOf,
  linkWalkPress,
  linkWalkProgress,
  linkWalkProgressLabel,
  linkWalkRead,
  linkWalkRow,
  linkWalkUnread,
  LINK_WALK_GAP_JITTER_MS,
  LINK_WALK_MIN_GAP_MS,
  linkWalkGapMs,
  linkWalkStamps,
  linkWalkSummary,
  linkWalkWaitMs,
  type LinkWalk,
  type LinkWalkItem,
  type LinkWalkPress,
  type LinkWalkSearch,
  type LinkWalkStamp,
} from "../../src/lib/link-all-walk";

function item(over: Partial<LinkWalkItem> & { stampId: string }): LinkWalkItem {
  return {
    label: `Stamp ${over.stampId}`,
    catalogNumbers: [],
    searchUrl: `https://colnect.example/search/${over.stampId}`,
    catalogItemVariant: null,
    matchStampId: over.stampId,
    ...over,
  };
}

const OFFER = { id: "o1", offerNo: 12 };

describe("linkWalkStamps (#2820)", () => {
  it("takes only the rows without an item-ID, in order", () => {
    const stamps = linkWalkStamps(
      OFFER,
      [item({ stampId: "a" }), item({ stampId: "b", searchUrl: null, matchStampId: null }), item({ stampId: "c" })],
      []
    );
    assert.deepEqual(
      stamps.map((s) => s.stampId),
      ["a", "c"]
    );
    assert.equal(stamps[0].offerId, "o1");
    assert.equal(stamps[0].offerNo, 12);
    assert.equal(stamps[0].url, "https://colnect.example/search/a");
  });

  it("hands over the variant a row stands under, named after it", () => {
    const [s] = linkWalkStamps(
      OFFER,
      [item({ stampId: "umbrella", matchStampId: "variant", catalogItemVariant: "Mi·PL 865a", catalogNumbers: ["Mi·PL 865"] })],
      []
    );
    assert.equal(s.stampId, "variant");
    assert.equal(s.label, "Mi·PL 865a");
  });

  it("names a row by its first catalogue number, then its label", () => {
    const stamps = linkWalkStamps(
      OFFER,
      [item({ stampId: "a", catalogNumbers: ["Fi 1", "Mi 2"] }), item({ stampId: "b", label: "Eagle" })],
      []
    );
    assert.deepEqual(
      stamps.map((s) => s.label),
      ["Fi 1", "Eagle"]
    );
  });

  it("skips a stamp the walk already holds, and a stamp twice in the same offer", () => {
    const stamps = linkWalkStamps(
      OFFER,
      [item({ stampId: "a" }), item({ stampId: "b" }), item({ stampId: "b" })],
      ["a"]
    );
    assert.deepEqual(
      stamps.map((s) => s.stampId),
      ["b"]
    );
  });
});

describe("linkWalkSummary", () => {
  it("leaves the zero parts out", () => {
    assert.equal(linkWalkSummary(3, 2, 1), "3 waiting · 2 linked · 1 skipped");
    assert.equal(linkWalkSummary(0, 4, 0), "4 linked");
    assert.equal(linkWalkSummary(0, 0, 0), "");
  });
});

describe("linkWalkWaitMs (#2842)", () => {
  it("counts the gap from one open to the next, the time on the page included", () => {
    assert.equal(linkWalkWaitMs(null, 1_000), 0, "the first search opens at once");
    assert.equal(linkWalkWaitMs(10_000, 13_000, 8_000), 5_000);
    assert.equal(linkWalkWaitMs(10_000, 18_000, 8_000), 0);
    assert.equal(linkWalkWaitMs(10_000, 30_000, 8_000), 0, "a page matched slowly holds nothing back");
  });
  it("draws each gap from the minimum up to the jitter on top", () => {
    assert.equal(linkWalkGapMs(() => 0), LINK_WALK_MIN_GAP_MS);
    assert.equal(linkWalkGapMs(() => 0.999999), LINK_WALK_MIN_GAP_MS + LINK_WALK_GAP_JITTER_MS);
    assert.equal(LINK_WALK_MIN_GAP_MS, 3_000);
    assert.equal(LINK_WALK_GAP_JITTER_MS, 2_000);
  });
  it("defaults to the walk's own gap", () => {
    assert.equal(linkWalkWaitMs(0, 0), LINK_WALK_MIN_GAP_MS);
  });
});

/* ── What the rows and the strip say (#3780) ─────────────────────────────────────────────────────── */

const stampsOf = (offerId: string, ...ids: string[]): LinkWalkStamp[] =>
  ids.map((id) => ({ stampId: id, offerId, offerNo: 1, url: `https://colnect.example/${id}`, label: `Mi ${id}` }));
const offers = (...ids: string[]) => ids.map((id, i) => ({ id, offerNo: i + 1 }));
const OPENING: LinkWalkSearch = { state: "opening", message: null };
const OPENED: LinkWalkSearch = { state: "opened", message: "Match it in the Assistant window." };
const HELD: LinkWalkSearch = { state: "held", message: "next search in 3 s (Colnect pace)…" };
const FAILED: LinkWalkSearch = { state: "failed", message: "No tab could be opened" };
const MATCHED = { kind: "matched", checked: false } as const;
const unlinked = (...ids: string[]) => new Set(ids);

/** Read an offer's stamps the way the page does: added, and the walk started where nothing is open. */
function read(walk: LinkWalk, offerId: string, ids: string[], press: LinkWalkPress | null = null): LinkWalk {
  const { walk: next, leaves } = linkWalkRead(walk, offerId, stampsOf(offerId, ...ids), press);
  if (leaves) return linkWalkMoveOn(next, { kind: "skipped" });
  return !next.current && next.waiting.length > 0 ? linkWalkMoveOn(next, null) : next;
}
/** A row's own press, its stamps read at once. */
function press(walk: LinkWalk, offerId: string, ids: string[], search: LinkWalkSearch): LinkWalk {
  const where = linkWalkPress(walk, offerId, search);
  return read(askLinkWalk(walk, offers(offerId), true).walk, offerId, ids, where);
}
const order = (walk: LinkWalk) => [walk.current?.stampId, ...walk.waiting.map((s) => s.stampId)];
const row = (walk: LinkWalk, id: string, search = OPENED, missing: Set<string> | null = null) =>
  linkWalkRow(walk, id, search, missing);

describe("a row in the walk (#3780)", () => {
  it("says it waits from the press on, before any stamp is read", () => {
    const { walk } = askLinkWalk(EMPTY_LINK_WALK, offers("a", "b"));
    assert.deepEqual([row(walk, "a")?.label, row(walk, "a")?.busy], ["Link all: reading its stamps…", "Linking…"]);
    assert.deepEqual([row(walk, "b")?.label, row(walk, "b")?.busy], ["Waiting to be linked", "Waiting…"]);
    assert.equal(row(walk, "c"), null, "a row not asked for says nothing");
    assert.equal(linkWalkBusy(walk), true);
  });

  it("names the stamp being linked and what it waits on", () => {
    let walk = askLinkWalk(EMPTY_LINK_WALK, offers("a", "b")).walk;
    walk = read(walk, "a", ["1", "2"]);
    walk = read(walk, "b", ["3"]);
    assert.equal(row(walk, "a", OPENING)?.label, "Linking Mi 1 (1 of 2): Opening the search…");
    assert.equal(row(walk, "a", HELD)?.label, "Linking Mi 1 (1 of 2): next search in 3 s (Colnect pace)…");
    assert.equal(row(walk, "a", OPENED)?.press, "Start over");
    assert.deepEqual([row(walk, "b")?.label, row(walk, "b")?.press], ["Waiting to be linked", "Link now"]);
    walk = linkWalkMoveOn(walk, MATCHED);
    assert.equal(row(walk, "a")?.label, "Linking Mi 2 (2 of 2): Match it in the Assistant window.");
  });

  it("is linked at once, then as its fresh row says", () => {
    let walk = read(askLinkWalk(EMPTY_LINK_WALK, offers("a")).walk, "a", ["1"]);
    walk = linkWalkMoveOn(walk, MATCHED);
    const stale = row(walk, "a", OPENED, unlinked("1"));
    assert.deepEqual([stale?.label, stale?.busy], ["Linked — updating the row…", "Updating…"]);
    walk = linkWalkChecked(walk, "1");
    assert.deepEqual([row(walk, "a", OPENED, unlinked())?.label, row(walk, "a", OPENED, unlinked())?.tone], ["Linked", "success"]);
    assert.equal(row(walk, "a", OPENED, unlinked("1"))?.label, "Not linked: the match was made on another stamp.");
  });

  it("gives the reason where it was not linked", () => {
    const asked = askLinkWalk(EMPTY_LINK_WALK, offers("a", "b", "c", "d")).walk;
    let walk = linkWalkUnread(asked, "a");
    walk = read(walk, "b", []);
    walk = read(walk, "c", ["1"]);
    assert.equal(row(walk, "a")?.label, "Not linked: its stamps could not be read.");
    assert.equal(row(walk, "a")?.press, "Try again");
    assert.match(row(walk, "b")!.label, /no stamp that can be searched for on Colnect/);
    assert.equal(row(walk, "c", FAILED)?.label, "Could not open the search for Mi 1: No tab could be opened.");
    assert.equal(row(walk, "c", FAILED)?.press, "Try again");
    walk = linkWalkMoveOn(walk, { kind: "failed", message: "No tab could be opened" });
    assert.equal(row(walk, "c", OPENED, unlinked("1"))?.label, "Not linked: No tab could be opened.");
    walk = linkWalkMoveOn(read(walk, "d", ["2"]), { kind: "skipped" });
    assert.equal(row(walk, "d", OPENED, unlinked("2"))?.label, "Skipped, not linked");
    assert.equal(row(walk, "d", OPENED, unlinked())?.label, "Linked", "matched later in the tab left open");
  });

  it("adds up an offer of several stamps", () => {
    let walk = read(askLinkWalk(EMPTY_LINK_WALK, offers("a")).walk, "a", ["1", "2", "3"]);
    walk = linkWalkMoveOn(walk, MATCHED);
    walk = linkWalkMoveOn(walk, { kind: "skipped" });
    walk = linkWalkMoveOn(walk, MATCHED);
    walk = linkWalkChecked(linkWalkChecked(walk, "1"), "3");
    assert.equal(row(walk, "a", OPENED, unlinked("2"))?.label, "2 of 3 stamps linked · 1 skipped");
    assert.equal(row(walk, "a", OPENED, unlinked())?.label, "All 3 stamps linked");
  });

  it("follows a stamp another offer brought to the walk", () => {
    let walk = askLinkWalk(EMPTY_LINK_WALK, offers("a", "b")).walk;
    walk = read(read(walk, "a", ["1"]), "b", ["1"]);
    assert.equal(walk.waiting.length, 0, "opened once");
    assert.deepEqual(linkWalkOffersOf(walk, "1"), ["a", "b"]);
    assert.match(row(walk, "b")!.label, /^Linking Mi 1/);
    walk = linkWalkMoveOn(walk, MATCHED);
    assert.equal(row(walk, "b")?.label, "Linked");
    assert.equal(linkWalkCounts(walk, () => null).linked, 1, "one stamp, counted once");
  });
});

describe("a second press (#3780)", () => {
  it("does nothing while the first is being answered", () => {
    let walk = askLinkWalk(EMPTY_LINK_WALK, offers("a"), true).walk;
    assert.equal(linkWalkIgnoresPress(walk, "a", OPENING), true, "its stamps are being read");
    walk = read(walk, "a", ["1"], { place: "line" });
    assert.equal(linkWalkIgnoresPress(walk, "a", OPENING), true);
    assert.equal(linkWalkIgnoresPress(walk, "a", HELD), true);
    assert.equal(linkWalkIgnoresPress(walk, "a", OPENED), false, "an open search can be started over (#2844)");
    assert.equal(linkWalkIgnoresPress(walk, "a", FAILED), false);
    assert.equal(linkWalkIgnoresPress(walk, "b", OPENING), false, "another row is another press");
  });

  it("from the bar leaves an offer the walk still works on as it is", () => {
    let walk = askLinkWalk(EMPTY_LINK_WALK, offers("a", "b")).walk;
    walk = read(read(walk, "a", ["1"]), "b", ["2"]);
    const again = askLinkWalk(walk, offers("a", "b", "c"));
    assert.deepEqual(again.asked.map((o) => o.id), ["c"]);
    assert.equal(again.walk.waiting.length, 1);
  });
});

describe("the order searches are handed over in is as before (#3780)", () => {
  it("appends from the bar, a row's own press first and the open stamp skipped (#2844)", () => {
    let walk = askLinkWalk(EMPTY_LINK_WALK, offers("a", "b")).walk;
    walk = read(read(walk, "a", ["1", "2"]), "b", ["3"]);
    assert.deepEqual([walk.current?.stampId, ...walk.waiting.map((s) => s.stampId)], ["1", "2", "3"]);
    walk = press(walk, "c", ["4", "3"], OPENED);
    assert.deepEqual([walk.current?.stampId, ...walk.waiting.map((s) => s.stampId)], ["4", "3", "2"]);
    assert.deepEqual(walk.outcomes["1"], { kind: "skipped" });
  });

  it("starts an open row over from its first stamp", () => {
    let walk = press(EMPTY_LINK_WALK, "a", ["1", "2"], OPENING);
    walk = press(walk, "a", ["1", "2"], OPENED);
    assert.deepEqual([walk.current?.stampId, ...walk.waiting.map((s) => s.stampId)], ["1", "2"]);
    assert.deepEqual(walk.outcomes, {}, "opened again, so not skipped");
  });
});

describe("rows pressed one after another (#3784)", () => {
  it("wait in the order pressed while the search before them has not opened", () => {
    for (const search of [OPENING, HELD]) {
      let walk = press(EMPTY_LINK_WALK, "a", ["1", "2"], search);
      walk = press(walk, "b", ["3"], search);
      walk = press(walk, "c", ["4"], search);
      assert.deepEqual(order(walk), ["1", "2", "3", "4"]);
      assert.deepEqual(walk.outcomes, {}, "nothing is skipped");
      assert.equal(row(walk, "b")?.label, "Waiting to be linked");
    }
  });

  it("go ahead of what the bar added, and take a stamp of theirs out of it", () => {
    let walk = askLinkWalk(EMPTY_LINK_WALK, offers("a", "b")).walk;
    walk = read(read(walk, "a", ["1", "2"]), "b", ["3", "4"]);
    walk = press(walk, "c", ["5"], HELD);
    walk = press(walk, "d", ["6", "4"], HELD);
    assert.deepEqual(order(walk), ["1", "5", "6", "4", "2", "3"]);
  });

  it("do not open a stamp twice that an earlier row brought", () => {
    let walk = press(EMPTY_LINK_WALK, "a", ["1", "2"], OPENING);
    walk = press(walk, "b", ["1", "2", "3"], OPENING);
    assert.deepEqual(order(walk), ["1", "2", "3"]);
  });

  it("still start at once over a search that is open or has failed (#2844)", () => {
    for (const search of [OPENED, FAILED]) {
      let walk = press(EMPTY_LINK_WALK, "a", ["1"], OPENING);
      walk = press(walk, "b", ["2"], OPENING);
      walk = press(walk, "c", ["3"], search);
      assert.deepEqual(order(walk), ["3", "2"]);
      assert.deepEqual(Object.keys(walk.outcomes), ["1"]);
    }
  });

  it("is settled at the press, not by what has opened since", () => {
    const walk = press(EMPTY_LINK_WALK, "a", ["1"], OPENING);
    const where = linkWalkPress(walk, "b", OPENING);
    assert.deepEqual(where, { place: "line" });
    // And a search that was open at the press but has been matched since is not left: the next is not open.
    const two = press(EMPTY_LINK_WALK, "a", ["1", "2"], OPENING);
    const over = linkWalkPress(two, "b", OPENED);
    const moved = linkWalkMoveOn(askLinkWalk(two, offers("b"), true).walk, MATCHED);
    assert.deepEqual(order(read(moved, "b", ["3"], over)), ["2", "3"]);
  });

  it("Link now puts a waiting row next, and drops nothing that has not opened", () => {
    let walk = press(EMPTY_LINK_WALK, "a", ["1"], OPENING);
    walk = press(press(walk, "b", ["2"], OPENING), "c", ["3"], OPENING);
    walk = press(walk, "c", ["3"], HELD);
    assert.deepEqual(order(walk), ["1", "3", "2"]);
    assert.deepEqual(walk.outcomes, {});
  });

  it("says it reads the row pressed first", () => {
    let walk = askLinkWalk(EMPTY_LINK_WALK, offers("a"), true).walk;
    walk = askLinkWalk(walk, offers("b"), true).walk;
    assert.equal(row(walk, "a")?.label, "Link all: reading its stamps…");
    assert.equal(row(walk, "b")?.label, "Waiting to be linked");
  });
});

describe("the strip's progress (#3780)", () => {
  it("is not finished while an offer is still to be read", () => {
    let walk = askLinkWalk(EMPTY_LINK_WALK, offers("a", "b", "c")).walk;
    walk = linkWalkMoveOn(read(walk, "a", ["1"]), MATCHED);
    assert.equal(walk.current, null);
    assert.equal(linkWalkBusy(walk), true, "b and c are not read yet");
    assert.equal(linkWalkProgressLabel(linkWalkProgress(walk)), "1 of 3 offers done");
    walk = linkWalkUnread(read(walk, "b", []), "c");
    assert.equal(linkWalkBusy(walk), false);
    assert.equal(linkWalkProgressLabel(linkWalkProgress(walk)), "3 of 3 offers done");
    const counts = linkWalkCounts(walk, () => null);
    assert.equal(
      linkWalkSummary(counts.waiting, counts.linked, counts.skipped, counts),
      "1 linked · 1 offer could not be read · 1 offer with nothing to search for"
    );
  });

  it("counts the stamps of a single offer, and says nothing of a single stamp", () => {
    let walk = read(askLinkWalk(EMPTY_LINK_WALK, offers("a")).walk, "a", ["1", "2"]);
    assert.equal(linkWalkProgressLabel(linkWalkProgress(walk)), "0 of 2 stamps done");
    walk = linkWalkMoveOn(walk, MATCHED);
    assert.equal(linkWalkProgressLabel(linkWalkProgress(walk)), "1 of 2 stamps done");
    const one = read(askLinkWalk(EMPTY_LINK_WALK, offers("a")).walk, "a", ["1"]);
    assert.equal(linkWalkProgressLabel(linkWalkProgress(one)), null);
  });

  it("counts a new run from nothing and keeps the last one's results on its rows", () => {
    let walk = linkWalkMoveOn(read(askLinkWalk(EMPTY_LINK_WALK, offers("a")).walk, "a", ["1"]), { kind: "skipped" });
    walk = askLinkWalk(walk, offers("b"), true).walk;
    assert.equal(linkWalkProgress(walk).total, 1);
    assert.equal(linkWalkCounts(walk, () => null).skipped, 0);
    assert.equal(row(walk, "a", OPENED, unlinked("1"))?.label, "Skipped, not linked");
  });

  it("counts a match that landed on another stamp as not linked", () => {
    let walk = linkWalkMoveOn(read(askLinkWalk(EMPTY_LINK_WALK, offers("a")).walk, "a", ["1"]), MATCHED);
    assert.equal(linkWalkCounts(walk, () => unlinked("1")).linked, 1, "until its row is read again");
    walk = linkWalkChecked(walk, "1");
    const counts = linkWalkCounts(walk, () => unlinked("1"));
    assert.deepEqual([counts.linked, counts.notLinked], [0, 1]);
  });
});
