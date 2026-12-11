import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  compareLocation,
  differingCompareLines,
  entriesAsSummaries,
  heldConditionsText,
  heldCopyDetails,
  heldCopyPlace,
  orderHeldCopyPictures,
  summarizeHeldCopies,
  type CompareCopyDetails,
  type HeldCopyPicture,
  type HeldCopyRow,
} from "../../src/lib/held-copies";

// The collection's condition dictionary, in display order — what the intake dialog fills its
// Condition select from, and therefore the order the line lists conditions in.
const ORDER = ["mnh", "mh", "u"];
const NAMES: Record<string, string> = { mnh: "MNH", mh: "MH", u: "U" };
const nameFor = (id: string) => NAMES[id] ?? "?";

/** Delivered unless the case says otherwise — the ordinary copy, already filed. */
function row(partial: Partial<HeldCopyRow> & { conditionId: string; count: number }): HeldCopyRow {
  return {
    deliveryState: "delivered",
    inCollection: false,
    forSale: false,
    forTrade: false,
    ...partial,
  };
}

/** The whole line as the component reads it, so the assertions state what the collector sees. */
function line(rows: HeldCopyRow[]): string {
  const summary = summarizeHeldCopies(rows, ORDER);
  if (summary.total === 0 && summary.inFlight.length === 0) return "You hold none of this yet.";
  const head =
    summary.total === 0
      ? "You hold none"
      : `You hold ${summary.total}${summary.markers.length > 0 ? ":" : ""}`;
  const markers = summary.markers
    .map((m) => `${m.count} ${m.label} (${heldConditionsText(m, nameFor)})`)
    .join(" · ");
  // Each in-flight clause carries its own leading separator, as the component draws it: it may
  // follow the headline directly when nothing is held.
  const inFlight = summary.inFlight
    .map((b) =>
      b.dispositions
        ? ` · ${b.count} ${b.label}: ${b.dispositions
            .map((m) => `${m.count} ${m.label} (${heldConditionsText(m, nameFor)})`)
            .join(" · ")}`
        : ` · ${b.count} ${b.label} (${heldConditionsText(b, nameFor)})`
    )
    .join("");
  return `${head}${markers ? ` ${markers}` : ""}${inFlight}`;
}

describe("summarizeHeldCopies", () => {
  it("reports nothing held for no rows", () => {
    const summary = summarizeHeldCopies([], ORDER);
    assert.equal(summary.total, 0);
    assert.deepEqual(summary.markers, []);
  });

  it("states the issue's own example", () => {
    assert.equal(
      line([
        row({ conditionId: "mnh", count: 1, inCollection: true }),
        row({ conditionId: "u", count: 1, forSale: true }),
      ]),
      "You hold 2: 1 in collection (MNH) · 1 for sale (U)"
    );
  });

  it("says nothing at all when there is neither a held nor an in-flight copy", () => {
    assert.equal(line([]), "You hold none of this yet.");
  });

  it("keeps a copy still in the post out of the headline", () => {
    // The auction-settlement case: the only identified copy is `ordered`, every disposition flag
    // false. Counted as bought — it is — but never as one you hold, and with no marker, since an
    // unset flag is not a decision.
    assert.equal(
      line([row({ conditionId: "mnh", count: 1, deliveryState: "ordered" })]),
      "You hold none · 1 on its way (MNH)"
    );
  });

  it("gives an unsorted copy a clause of its own, beside what is held", () => {
    // The second copy from the stockbook being worked through right now: physically on the desk,
    // not filed. Neither "you hold it" nor "it is coming".
    assert.equal(
      line([
        row({ conditionId: "mnh", count: 1, inCollection: true }),
        row({ conditionId: "u", count: 1, deliveryState: "to_sort", forSale: true }),
      ]),
      "You hold 1: 1 in collection (MNH) · 1 being sorted: 1 to sale (U)"
    );
  });

  it("breaks the copies being sorted down by the disposition each was given (#2685)", () => {
    // The issue's own example: the copy marked *In collection* earlier in the run is named as such,
    // so the next piece of the stamp is decided against it.
    assert.equal(
      line([
        row({ conditionId: "u", count: 1, forSale: true }),
        row({ conditionId: "mh", count: 1, deliveryState: "to_sort", inCollection: true }),
        row({ conditionId: "mnh", count: 1, deliveryState: "to_sort", forSale: true }),
        row({ conditionId: "u", count: 6, deliveryState: "to_sort", forSale: true }),
        row({ conditionId: "u", count: 1, deliveryState: "to_sort" }),
      ]),
      "You hold 1: 1 for sale (U) · 9 being sorted: 1 to collection (MH) · 7 to sale (1 MNH, 6 U) · 1 not decided (U)"
    );
  });

  it("never counts a copy being sorted as held, whatever it is going to", () => {
    const summary = summarizeHeldCopies(
      [row({ conditionId: "mh", count: 1, deliveryState: "to_sort", inCollection: true })],
      ORDER
    );
    assert.equal(summary.total, 0);
    assert.deepEqual(summary.markers, []);
    assert.equal(
      line([row({ conditionId: "mh", count: 1, deliveryState: "to_sort", inCollection: true })]),
      "You hold none · 1 being sorted: 1 to collection (MH)"
    );
  });

  it("counts a copy being sorted with two dispositions under each", () => {
    const [sorting] = summarizeHeldCopies(
      [
        row({
          conditionId: "mnh",
          count: 1,
          deliveryState: "to_sort",
          inCollection: true,
          forTrade: true,
        }),
      ],
      ORDER
    ).inFlight;
    assert.equal(sorting.count, 1);
    assert.deepEqual(
      sorting.dispositions?.map((m) => [m.label, m.count]),
      [
        ["to collection", 1],
        ["to trade", 1],
      ]
    );
  });

  it("gives copies in the post or on their way no disposition, whatever their flags say", () => {
    const summary = summarizeHeldCopies(
      [
        row({ conditionId: "mnh", count: 1, deliveryState: "in_transit", inCollection: true }),
        row({ conditionId: "u", count: 1, deliveryState: "ordered", forSale: true }),
      ],
      ORDER
    );
    assert.deepEqual(
      summary.inFlight.map((b) => [b.key, b.dispositions]),
      [
        ["inTransit", null],
        ["ordered", null],
      ]
    );
    assert.equal(
      line([row({ conditionId: "mnh", count: 1, deliveryState: "in_transit", inCollection: true })]),
      "You hold none · 1 in the post (MNH)"
    );
  });

  it("orders the in-flight clauses furthest-away-last, whatever order the rows arrive in", () => {
    assert.equal(
      line([
        row({ conditionId: "u", count: 1, deliveryState: "ordered" }),
        row({ conditionId: "mnh", count: 2, deliveryState: "to_sort" }),
        row({ conditionId: "mh", count: 1, deliveryState: "in_transit" }),
        row({ conditionId: "mnh", count: 1, inCollection: true }),
      ]),
      "You hold 1: 1 in collection (MNH) · 2 being sorted: 2 not decided (MNH) · 1 in the post (MH) · 1 on its way (U)"
    );
  });

  it("counts an unrecognised delivery state as held rather than dropping the copy", () => {
    const summary = summarizeHeldCopies(
      [row({ conditionId: "mnh", count: 1, deliveryState: "whatever", inCollection: true })],
      ORDER
    );
    assert.equal(summary.total, 1);
    assert.deepEqual(summary.inFlight, []);
  });

  it("counts an overlapping copy once in the total and under both markers", () => {
    // A copy can be in the collection *and* for sale, so the markers are not a partition — which is
    // precisely why the total is counted from the rows rather than summed from the markers.
    const summary = summarizeHeldCopies(
      [row({ conditionId: "mnh", count: 1, inCollection: true, forSale: true })],
      ORDER
    );
    assert.equal(summary.total, 1);
    assert.deepEqual(
      summary.markers.map((m) => [m.key, m.count]),
      [
        ["inCollection", 1],
        ["forSale", 1],
      ]
    );
  });

  it("counts copies carrying no disposition rather than subtracting them", () => {
    const summary = summarizeHeldCopies(
      [
        row({ conditionId: "mnh", count: 2, inCollection: true, forSale: true }),
        row({ conditionId: "u", count: 1 }),
      ],
      ORDER
    );
    assert.equal(summary.total, 3);
    // Two overlapping markers over the same 2 copies leave the unmarked figure underivable from the
    // total: 2 + 2 against a total of 3 says nothing about how the copies pair up.
    assert.deepEqual(
      summary.markers.map((m) => [m.key, m.count]),
      [
        ["inCollection", 2],
        ["forSale", 2],
        ["unmarked", 1],
      ]
    );
  });

  it("lists a marker's conditions in the dictionary's own order, never by how many are held", () => {
    // `sortOrder` is display order and not a quality scale (ADR-0032), so nothing here ranks: `U`
    // trails `MNH` because the dictionary puts it there, not because three of them were found.
    const summary = summarizeHeldCopies(
      [
        row({ conditionId: "u", count: 3, inCollection: true }),
        row({ conditionId: "mnh", count: 1, inCollection: true }),
      ],
      ORDER
    );
    assert.deepEqual(summary.markers[0].conditions, [
      { conditionId: "mnh", count: 1 },
      { conditionId: "u", count: 3 },
    ]);
  });

  it("adds up two rows of one condition that differ only in disposition", () => {
    const summary = summarizeHeldCopies(
      [
        row({ conditionId: "mnh", count: 1, inCollection: true }),
        row({ conditionId: "mnh", count: 2, inCollection: true, forTrade: true }),
      ],
      ORDER
    );
    assert.deepEqual(summary.markers[0], {
      key: "inCollection",
      token: "collection",
      label: "in collection",
      count: 3,
      conditions: [{ conditionId: "mnh", count: 3 }],
    });
  });

  it("keeps a condition the dictionary no longer lists, sorted last", () => {
    // The copy is held whatever became of the dictionary row; dropping it would understate the
    // holding, which is the one thing this line must never do.
    const summary = summarizeHeldCopies(
      [
        row({ conditionId: "gone", count: 1, forSale: true }),
        row({ conditionId: "mnh", count: 1, forSale: true }),
      ],
      ORDER
    );
    assert.deepEqual(
      summary.markers[0].conditions.map((c) => c.conditionId),
      ["mnh", "gone"]
    );
  });
});

describe("heldConditionsText", () => {
  it("names the condition alone while there is only one, however many copies are in it", () => {
    // The clause's own count has already said how many; `2 in collection (2 MNH)` says it twice.
    const one = summarizeHeldCopies(
      [row({ conditionId: "mnh", count: 2, inCollection: true })],
      ORDER
    );
    assert.equal(heldConditionsText(one.markers[0], nameFor), "MNH");

    const several = summarizeHeldCopies(
      [
        row({ conditionId: "mnh", count: 3, inCollection: true }),
        row({ conditionId: "u", count: 1, inCollection: true }),
      ],
      ORDER
    );
    assert.equal(heldConditionsText(several.markers[0], nameFor), "3 MNH, 1 U");
  });
});

/** A held copy to compare against (#1207) — delivered, no disposition, no photo, unless the case
 *  says otherwise. */
function copy(
  partial: Partial<HeldCopyPicture> & { id: string; itemNo: number; conditionId: string }
): HeldCopyPicture {
  return {
    certificateStatusId: null,
    deliveryState: "delivered",
    inCollection: false,
    forSale: false,
    forTrade: false,
    format: null,
    faults: [],
    tags: [],
    location: null,
    photos: [],
    ...partial,
  };
}

describe("orderHeldCopyPictures", () => {
  it("puts the copies in the collection first, whatever their number or condition", () => {
    const ordered = orderHeldCopyPictures(
      [
        copy({ id: "sale", itemNo: 1, conditionId: "mnh", forSale: true }),
        copy({ id: "none", itemNo: 2, conditionId: "mnh" }),
        copy({ id: "trade", itemNo: 3, conditionId: "mnh", forTrade: true }),
        copy({ id: "coll", itemNo: 9, conditionId: "u", inCollection: true }),
      ],
      ORDER
    );
    assert.deepEqual(
      ordered.map((c) => c.id),
      ["coll", "sale", "trade", "none"]
    );
  });

  it("files a copy both in the collection and for sale with the collection", () => {
    const ordered = orderHeldCopyPictures(
      [
        copy({ id: "sale", itemNo: 1, conditionId: "mnh", forSale: true }),
        copy({ id: "both", itemNo: 2, conditionId: "mnh", inCollection: true, forSale: true }),
      ],
      ORDER
    );
    assert.deepEqual(
      ordered.map((c) => c.id),
      ["both", "sale"]
    );
  });

  it("lists the copies not yet filed after every filed one, in lifecycle order", () => {
    // An in-flight copy's flags are unset or provisional, so an `inCollection` on one must not lift
    // it among the copies actually in the collection.
    const ordered = orderHeldCopyPictures(
      [
        copy({ id: "ordered", itemNo: 1, conditionId: "mnh", deliveryState: "ordered" }),
        copy({ id: "post", itemNo: 2, conditionId: "mnh", deliveryState: "in_transit" }),
        copy({
          id: "desk",
          itemNo: 3,
          conditionId: "mnh",
          deliveryState: "to_sort",
          inCollection: true,
        }),
        copy({ id: "held", itemNo: 4, conditionId: "mnh" }),
      ],
      ORDER
    );
    assert.deepEqual(
      ordered.map((c) => c.id),
      ["held", "desk", "post", "ordered"]
    );
  });

  it("orders inside a group by the collection's condition order, then by copy number", () => {
    const ordered = orderHeldCopyPictures(
      [
        copy({ id: "u-1", itemNo: 1, conditionId: "u", inCollection: true }),
        copy({ id: "mnh-7", itemNo: 7, conditionId: "mnh", inCollection: true }),
        copy({ id: "gone", itemNo: 2, conditionId: "deleted", inCollection: true }),
        copy({ id: "mnh-3", itemNo: 3, conditionId: "mnh", inCollection: true }),
      ],
      ORDER
    );
    assert.deepEqual(
      ordered.map((c) => c.id),
      ["mnh-3", "mnh-7", "u-1", "gone"]
    );
  });

  it("does not reorder what it was given", () => {
    const given = [
      copy({ id: "b", itemNo: 2, conditionId: "mnh" }),
      copy({ id: "a", itemNo: 1, conditionId: "mnh", inCollection: true }),
    ];
    orderHeldCopyPictures(given, ORDER);
    assert.deepEqual(
      given.map((c) => c.id),
      ["b", "a"]
    );
  });
});

describe("heldCopyPlace", () => {
  it("words a filed copy by every disposition it carries, in the line's order", () => {
    const place = heldCopyPlace(
      copy({ id: "x", itemNo: 1, conditionId: "mnh", forTrade: true, inCollection: true })
    );
    assert.equal(place.kind, "held");
    assert.deepEqual(
      place.kind === "held" ? place.markers.map((m) => m.label) : [],
      ["in collection", "for trade"]
    );
  });

  it("says a filed copy with no flag has no disposition", () => {
    const place = heldCopyPlace(copy({ id: "x", itemNo: 1, conditionId: "mnh" }));
    assert.deepEqual(
      place.kind === "held" ? place.markers.map((m) => m.label) : [],
      ["with no disposition"]
    );
  });

  it("gives a copy in the post or on its way its clause and no disposition, whatever its flags", () => {
    assert.deepEqual(
      heldCopyPlace(
        copy({ id: "x", itemNo: 1, conditionId: "mnh", deliveryState: "ordered", forSale: true })
      ),
      { kind: "inFlight", label: "on its way", state: "ordered", markers: null }
    );
  });

  it("gives a copy being sorted the disposition it was given at identification (#2685)", () => {
    const sorted = (flags: Partial<HeldCopyPicture>) => {
      const place = heldCopyPlace(
        copy({ id: "x", itemNo: 1, conditionId: "mnh", deliveryState: "to_sort", ...flags })
      );
      return place.kind === "inFlight" ? place.markers?.map((m) => m.short) : undefined;
    };
    assert.deepEqual(sorted({ inCollection: true }), ["collection"]);
    assert.deepEqual(sorted({ forSale: true, forTrade: true }), ["sale", "trade"]);
    assert.deepEqual(sorted({}), ["not decided"]);
  });
});

describe("the comparison's details, line by line (#3012)", () => {
  const base: CompareCopyDetails = {
    conditionId: "mh",
    certificateStatusId: null,
    format: null,
    faults: [],
    tags: [],
    location: "Stockbook 1",
  };

  it("finds nothing differing between the same answers, whatever the location", () => {
    assert.deepEqual(
      [...differingCompareLines(base, { ...base, location: "Stockbook 3 · A-12-4" })],
      []
    );
  });

  it("names each line that differs", () => {
    const other: CompareCopyDetails = {
      ...base,
      conditionId: "u",
      certificateStatusId: "att",
      format: "Pair",
      faults: [{ id: "f1", name: "Thin" }],
      tags: [{ id: "t1", name: "Good centring", color: null }],
    };
    assert.deepEqual(
      [...differingCompareLines(base, other)].sort(),
      ["certificate", "condition", "faults", "format", "tags"]
    );
  });

  it("compares faults and tags by name, in any order and case — a typed one has no id yet", () => {
    const a = { ...base, faults: [{ id: "f1", name: "Thin" }, { id: "f2", name: "Short perf" }] };
    const b = { ...base, faults: [{ id: "new:short perf", name: "short perf" }, { id: "f1", name: "Thin" }] };
    assert.equal(differingCompareLines(a, b).has("faults"), false);
  });

  it("says the location as path and ref, and nothing for a ref with no location", () => {
    assert.equal(compareLocation("Box › Stockbook 3", " A-12-4 "), "Box › Stockbook 3 · A-12-4");
    assert.equal(compareLocation("Box", ""), "Box");
    assert.equal(compareLocation(null, "A1"), null);
  });

  it("keys an unsaved entry by its name", () => {
    assert.deepEqual(entriesAsSummaries([{ id: null, name: "Crease" }, { id: "f1", name: "Thin" }]), [
      { id: "new:Crease", name: "Crease" },
      { id: "f1", name: "Thin" },
    ]);
  });

  it("reads a held copy's lines off the copy", () => {
    const held = copy({
      id: "c",
      itemNo: 1,
      conditionId: "mh",
      format: "Pair",
      faults: [{ id: "f1", name: "Thin" }],
      location: "Stockbook 1 · A-04-2",
    });
    assert.deepEqual(heldCopyDetails(held), {
      conditionId: "mh",
      certificateStatusId: null,
      format: "Pair",
      faults: [{ id: "f1", name: "Thin" }],
      tags: [],
      location: "Stockbook 1 · A-04-2",
    });
  });
});
