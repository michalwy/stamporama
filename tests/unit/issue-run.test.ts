import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assignInTurn,
  branchFolded,
  changedRunPrices,
  clearedAssignments,
  emptyRunValues,
  firstMissingValueKey,
  mergeRunValues,
  refreshRunValues,
  runSubjectsToRead,
  runUmbrellaVariants,
  isUnsettledSlot,
  withUmbrellaVariants,
  hasOwnTags,
  nextWithoutStamp,
  overriddenFields,
  ownTagsFrom,
  repeatedStamps,
  resolveRunCopyDetails,
  runBlockers,
  runChoices,
  runPriceSubjects,
  runStampPhotoAnswers,
  runStampPhotoTiles,
  runStampPhotosFrom,
  runStart,
  runTileTags,
  runValueEnter,
  runWords,
  runCandidateStampIdsFrom,
  runCorrectionFormFields,
  runCorrectionOf,
  runSharedFromRepeat,
  canTakeOutOfRun,
  tileIdentifiesThroughRun,
  runBackTarget,
  runValueKeys,
  runValueSlots,
  runValueTabTarget,
  tilesOnUmbrella,
  treeOrder,
  unfoldedRows,
  withoutAssigned,
  type IssueRunIdentification,
  type RunCopyDetails,
  type RunMember,
  type RunRow,
} from "../../src/lib/issue-run";
import { unsettledRowId } from "../../src/lib/variant-price-cells";

// Identifying ticked tiles as the stamps of a checklist, in turn (#1220, #1225): which stamp each tile
// takes, which stamps it can be corrected to, and which answer each copy is created with.

const MI = "vendor-mi";

const member = (
  stampId: string,
  number: string | null,
  extra: Partial<RunMember> = {}
): RunMember => ({
  stampId,
  parentId: null,
  actsAsVariant: false,
  catalogNumbers: number ? [{ catalogVendorId: MI, number }] : [],
  ...extra,
});

const rowIds = (rows: readonly RunRow<RunMember>[]) => rows.map((r) => r.node.stampId);
/** A part of the list as `[stampId, depth]` pairs, with `off` on a row marked not on the checklist. */
const drawn = (rows: readonly RunRow<RunMember>[]) =>
  rows.map((r) => (r.offChecklist ? [r.node.stampId, r.depth, "off"] : [r.node.stampId, r.depth]));

describe("a checklist's stamps, in turn (#1220, #1225)", () => {
  describe("the choices a tile is corrected among", () => {
    const members = [
      member("s1", "201"),
      member("s1a", "201a", { parentId: "s1", actsAsVariant: true }),
      member("s2", "202"),
      member("s3", "203"),
    ];

    it("offers the checklist's stamps first, in its own order and variants nested, not catalogue order", () => {
      // The checklist's hand-set order (#764): 203 before 201. 201a is on the checklist too, and is
      // drawn under 201 rather than on its own (#1584).
      const choices = runChoices(["s3", "s1a", "s1"], [{ issueId: "i1", members }]);
      assert.deepEqual(drawn(choices.onChecklist), [
        ["s3", 0],
        ["s1", 0],
        ["s1a", 1],
      ]);
      // …then every other stamp of the issue, so a tile off the checklist still has somewhere to go.
      assert.deepEqual(
        choices.others.map((g) => [g.issueId, g.nodes.map((n) => [n.node.stampId, n.depth])]),
        [["i1", [["s2", 0]]]]
      );
    });

    it("nests a checklist stamp's whole branch under it, marking what the checklist does not hold (#1584)", () => {
      const tree = [
        member("b", null),
        member("b1", null, { parentId: "b" }),
        member("c", null),
        member("c1", null, { parentId: "c", actsAsVariant: true }),
        member("c1x", null, { parentId: "c1", actsAsVariant: true }),
        member("c2", null, { parentId: "c", actsAsVariant: true }),
      ];
      const choices = runChoices(["c", "c2"], [{ issueId: "i1", members: tree }]);
      assert.deepEqual(drawn(choices.onChecklist), [
        ["c", 0],
        ["c1", 1, "off"],
        ["c1x", 2, "off"],
        ["c2", 1],
      ]);
      assert.deepEqual(drawn(choices.others[0].nodes), [
        ["b", 0],
        ["b1", 1],
      ]);
    });

    it("keeps a checklist variant whose base is not on the checklist at the top of its part", () => {
      const tree = [
        member("d", null),
        member("d1", null, { parentId: "d", actsAsVariant: true }),
        member("d2", null, { parentId: "d", actsAsVariant: true }),
      ];
      // The base and its other variants stay in *Other stamps*, indented against what is drawn there.
      const choices = runChoices(["d1"], [{ issueId: "i1", members: tree }]);
      assert.deepEqual(drawn(choices.onChecklist), [["d1", 0]]);
      assert.deepEqual(drawn(choices.others[0].nodes), [
        ["d", 0],
        ["d2", 1],
      ]);
    });

    it("groups a checklist spanning issues by issue, offers a shared stamp once, and skips what is not read yet", () => {
      const choices = runChoices(
        ["not-loaded", "a1", "b1"],
        [
          { issueId: "ia", members: [member("a1", "1"), member("shared", "2")] },
          { issueId: "ib", members: [member("shared", "2"), member("b1", "3"), member("b2", "4")] },
        ]
      );
      assert.deepEqual(rowIds(choices.onChecklist), ["a1", "b1"]);
      assert.deepEqual(
        choices.others.map((g) => [g.issueId, g.nodes.map((n) => n.node.stampId)]),
        [
          ["ia", ["shared"]],
          ["ib", ["b2"]],
        ]
      );
    });

    it("walks the tree depth first in the order the members arrived", () => {
      const members = [
        member("b", null),
        member("a1", null, { parentId: "a" }),
        member("a", null),
        member("b1", null, { parentId: "b" }),
      ];
      assert.deepEqual(treeOrder(members).map((m) => m.stampId), ["b", "b1", "a", "a1"]);
    });
  });

  describe("assigning in the order the tiles were ticked", () => {
    const sequence = ["s1", "s2", "s3", "s4"];

    it("gives the first ticked tile the first stamp, the second the second", () => {
      const run = assignInTurn(["t7", "t2", "t5"], sequence);
      assert.deepEqual(
        run.map((a) => [a.tileId, a.stampId, a.corrected]),
        [
          ["t7", "s1", false],
          ["t2", "s2", false],
          ["t5", "s3", false],
        ]
      );
      assert.deepEqual(runBlockers(run), []);
    });

    it("leaves the tiles past the last stamp without one, and blocks until they are dealt with", () => {
      const run = assignInTurn(["t1", "t2", "t3", "t4", "t5", "t6"], sequence);
      assert.deepEqual(
        run.map((a) => a.stampId),
        ["s1", "s2", "s3", "s4", null, null]
      );
      assert.deepEqual(runBlockers(run), ["t5", "t6"]);
      // Given a stamp, one is no longer in the way; taken out of the run, the other is gone.
      const fixed = assignInTurn(["t1", "t2", "t3", "t4", "t5"], sequence, new Map([["t5", "s2"]]));
      assert.deepEqual(runBlockers(fixed), []);
    });

    it("keeps a correction and lets every other tile keep its own turn", () => {
      const run = assignInTurn(["t1", "t2", "t3"], sequence, new Map([["t2", "s3"]]));
      assert.deepEqual(
        run.map((a) => [a.stampId, a.corrected]),
        [
          ["s1", false],
          ["s3", true],
          ["s3", false],
        ]
      );
      // Two tiles on one stamp is allowed, and said.
      assert.deepEqual([...repeatedStamps(run)], ["s3"]);
    });

    it("moves the tiles after one taken out of the run up a turn", () => {
      assert.deepEqual(
        assignInTurn(["t1", "t3"], sequence).map((a) => a.stampId),
        ["s1", "s2"]
      );
    });

    it("hands a stamp added to the checklist mid-pass to the tile still waiting for one", () => {
      const before = assignInTurn(["t1", "t2"], ["s1"]);
      assert.deepEqual(runBlockers(before), ["t2"]);
      const after = assignInTurn(["t1", "t2"], ["s1", "s2"]);
      assert.deepEqual(after.map((a) => a.stampId), ["s1", "s2"]);
    });

    it("says nothing is repeated when nothing is, and ignores the tiles with no stamp", () => {
      assert.equal(repeatedStamps(assignInTurn(["t1", "t2", "t3"], ["s1"])).size, 0);
    });
  });

  describe("clearing the run and assigning by hand (#1523)", () => {
    const sequence = ["s1", "s2", "s3", "s4"];
    const tiles = ["t1", "t2", "t3"];

    it("leaves every tile without a stamp, and nothing can be confirmed", () => {
      const run = assignInTurn(tiles, sequence, clearedAssignments(tiles));
      assert.deepEqual(
        run.map((a) => [a.stampId, a.corrected]),
        [
          [null, true],
          [null, true],
          [null, true],
        ]
      );
      assert.deepEqual(runBlockers(run), tiles);
    });

    it("keeps a stamp added to the checklist meanwhile away from a cleared tile", () => {
      const run = assignInTurn(["t1"], ["s1", "s9"], clearedAssignments(["t1"]));
      assert.equal(run[0].stampId, null);
    });

    it("puts a tile back on its turn once its correction is dropped, and the whole run with none", () => {
      const cleared = clearedAssignments(tiles);
      cleared.delete("t2");
      assert.deepEqual(
        assignInTurn(tiles, sequence, cleared).map((a) => a.stampId),
        [null, "s2", null]
      );
      assert.deepEqual(
        assignInTurn(tiles, sequence, new Map()).map((a) => a.stampId),
        ["s1", "s2", "s3"]
      );
    });

    it("moves to the next tile without a stamp after a pick, from the start once past the end", () => {
      const picked = new Map<string, string | null>([...clearedAssignments(["t1", "t2", "t3", "t4"])]);
      picked.set("t1", "s3");
      picked.set("t3", "s1");
      const run = assignInTurn(["t1", "t2", "t3", "t4"], sequence, picked);
      assert.equal(nextWithoutStamp(run, "t1"), "t2");
      // Past a tile that already has one, and round to the start after the last.
      assert.equal(nextWithoutStamp(run, "t2"), "t4");
      assert.equal(nextWithoutStamp(run, "t4"), "t2");
    });

    it("stays on the tile in hand when every other tile has a stamp", () => {
      const run = assignInTurn(tiles, sequence, new Map([["t2", "s4"]]));
      assert.equal(nextWithoutStamp(run, "t2"), null);
      // The tile in hand is never its own next, even while it has no stamp.
      const alone = assignInTurn(["t1"], [], new Map());
      assert.equal(nextWithoutStamp(alone, "t1"), null);
    });

    it("moves on after correcting a tile that had a stamp while another still waits", () => {
      const run = assignInTurn(["t1", "t2", "t3", "t4", "t5"], sequence, new Map([["t2", "s1"]]));
      assert.equal(nextWithoutStamp(run, "t2"), "t5");
    });
  });

  describe("hiding the stamps other tiles have taken (#1579)", () => {
    const members = [
      member("s1", "201"),
      member("s2", "202"),
      member("o1", "301"),
      member("o1a", "301a", { parentId: "o1", actsAsVariant: true }),
      member("o2", "302"),
    ];
    const choices = runChoices(["s1", "s2"], [{ issueId: "i1", members }]);
    const rows = (c: ReturnType<typeof runChoices<RunMember>>) => [
      rowIds(c.onChecklist),
      c.others.map((g) => g.nodes.map((n) => [n.node.stampId, n.depth])),
    ];

    it("hides what other tiles hold, in both parts of the list, and counts it", () => {
      const run = assignInTurn(["t1", "t2", "t3"], [], new Map([["t1", null], ["t2", "s1"], ["t3", "o2"]]));
      const { choices: left, hidden } = withoutAssigned(choices, run, "t1");
      assert.equal(hidden, 2);
      assert.deepEqual(rows(left), [["s2"], [[["o1", 0], ["o1a", 1]]]]);
    });

    it("keeps the tile in hand's own stamp, even when another tile has it too", () => {
      const run = assignInTurn(["t1", "t2"], [], new Map([["t1", "s1"], ["t2", "s1"]]));
      const { choices: left, hidden } = withoutAssigned(choices, run, "t1");
      assert.equal(hidden, 0);
      assert.deepEqual(rowIds(left.onChecklist), ["s1", "s2"]);
    });

    it("leaves an emptied part in place, and keeps a taken stamp while a variant of it is shown (#1584)", () => {
      const run = assignInTurn(
        ["t1", "t2", "t3", "t4"],
        [],
        new Map([["t1", null], ["t2", "s1"], ["t3", "s2"], ["t4", "o1"]])
      );
      const { choices: left, hidden } = withoutAssigned(choices, run, "t1");
      // `o1` is taken but stays, as the parent `o1a` is drawn under; it is not counted as hidden.
      assert.equal(hidden, 2);
      assert.deepEqual(rows(left), [[], [[["o1", 0], ["o1a", 1], ["o2", 0]]]]);
    });

    it("hides a taken stamp once its variants are hidden too", () => {
      const run = assignInTurn(
        ["t1", "t2", "t3"],
        [],
        new Map([["t1", null], ["t2", "o1"], ["t3", "o1a"]])
      );
      const { choices: left, hidden } = withoutAssigned(choices, run, "t1");
      assert.equal(hidden, 2);
      assert.deepEqual(rows(left), [["s1", "s2"], [[["o2", 0]]]]);
    });

    it("brings a stamp back once the tile holding it is cleared", () => {
      const before = assignInTurn(["t1", "t2"], [], new Map([["t1", null], ["t2", "s2"]]));
      assert.deepEqual(rowIds(withoutAssigned(choices, before, "t1").choices.onChecklist), ["s1"]);
      const after = assignInTurn(["t1", "t2"], [], clearedAssignments(["t1", "t2"]));
      assert.deepEqual(rowIds(withoutAssigned(choices, after, "t1").choices.onChecklist), ["s1", "s2"]);
    });
  });

  describe("folding the stamp list's branches (#1584)", () => {
    const tree = [
      member("a", null),
      member("a1", null, { parentId: "a", actsAsVariant: true }),
      member("a1x", null, { parentId: "a1", actsAsVariant: true }),
      member("b", null),
    ];
    const rows = runChoices(["a", "b"], [{ issueId: "i1", members: tree }]).onChecklist;

    it("draws a folded row and skips everything under it, offering the caret only where there is a branch", () => {
      const drawnRows = unfoldedRows(rows, (id) => id === "a1");
      assert.deepEqual(
        drawnRows.map((r) => [r.row.node.stampId, r.hasBranch, r.folded]),
        [
          ["a", true, false],
          ["a1", true, true],
          ["b", false, false],
        ]
      );
      assert.deepEqual(
        unfoldedRows(rows, (id) => id === "a").map((r) => r.row.node.stampId),
        ["a", "b"]
      );
    });

    it("starts open, and opens the branch holding the tile's current stamp unless it was folded over it", () => {
      const branch = ["a1", "a1x"];
      assert.equal(branchFolded(new Map(), "a", branch, null), false);
      assert.equal(branchFolded(new Map([["a", "b"]]), "a", branch, "b"), true);
      // Another tile, on a stamp inside the branch, comes into hand: the branch opens for it.
      assert.equal(branchFolded(new Map([["a", "b"]]), "a", branch, "a1x"), false);
      // Folded while that very stamp was the tile's: the collector's fold stands.
      assert.equal(branchFolded(new Map([["a", "a1x"]]), "a", branch, "a1x"), true);
    });
  });

  describe("how a run starts (#1526)", () => {
    it("starts in turn when the ticked tiles are as many as the checklist's stamps", () => {
      assert.equal(runStart(4, 4), "in-turn");
      assert.equal(runStart(1, 1), "in-turn");
    });

    it("starts with nothing assigned when there are fewer tiles or more", () => {
      assert.equal(runStart(5, 12), "unassigned");
      assert.equal(runStart(6, 4), "unassigned");
    });

    it("starts in turn on a checklist with no stamps yet, so the ones added reach the tiles", () => {
      assert.equal(runStart(3, 0), "in-turn");
    });
  });

  describe("tiles on an umbrella rather than a final variant (#1247)", () => {
    // "u" has variants of its own; "u-a" is one of them and has sub-variants, so it is an umbrella
    // too; "u-a-1" and "plain" have none.
    const umbrellas = new Set(["u", "u-a"]);
    const isUmbrella = (id: string) => umbrellas.has(id);

    it("marks a tile on a stamp with variants, including a variant with sub-variants, and no other", () => {
      const run = assignInTurn(["t1", "t2", "t3", "t4"], ["u", "plain", "u-a", "u-a-1"]);
      assert.deepEqual([...tilesOnUmbrella(run, isUmbrella)], ["t1", "t3"]);
    });

    it("follows corrections: onto a final variant clears the mark, onto an umbrella sets it", () => {
      const run = assignInTurn(
        ["t1", "t2"],
        ["u", "plain"],
        new Map([
          ["t1", "u-a-1"],
          ["t2", "u"],
        ])
      );
      assert.deepEqual([...tilesOnUmbrella(run, isUmbrella)], ["t2"]);
    });

    it("ignores a tile with no stamp", () => {
      const run = assignInTurn(["t1", "t2"], ["u"]);
      assert.deepEqual([...tilesOnUmbrella(run, isUmbrella)], ["t1"]);
    });
  });

  describe("copy details: once for all, overridden per tile", () => {
    const shared: RunCopyDetails = {
      conditionId: "used",
      certificateStatusId: "cert",
      formatId: "",
      lotId: "lot-1",
      location: { locationId: "box", locationRef: "A1" },
      disposition: { inCollection: true, forSale: false, forTrade: false },
    };

    it("gives a tile with no overrides the shared answers", () => {
      assert.deepEqual(resolveRunCopyDetails(shared, undefined), shared);
      assert.deepEqual(resolveRunCopyDetails(shared, {}), shared);
    });

    it("lets a tile's own value win, field by field", () => {
      const own = resolveRunCopyDetails(shared, {
        conditionId: "mint",
        location: { locationId: "album", locationRef: "" },
      });
      assert.equal(own.conditionId, "mint");
      assert.deepEqual(own.location, { locationId: "album", locationRef: "" });
      assert.equal(own.certificateStatusId, "cert");
      assert.equal(own.lotId, "lot-1");
    });

    it("reads an emptied field as the tile's own answer, not as no override", () => {
      // *This one has no certificate* while the rest of the run carries one.
      const own = resolveRunCopyDetails(shared, { certificateStatusId: "" });
      assert.equal(own.certificateStatusId, "");
    });

    it("keeps an override when the shared value changes afterwards", () => {
      const overrides = { conditionId: "mint" };
      const changed = { ...shared, conditionId: "damaged", certificateStatusId: "" };
      const own = resolveRunCopyDetails(changed, overrides);
      assert.equal(own.conditionId, "mint");
      // …while the fields it does not override follow the change.
      assert.equal(own.certificateStatusId, "");
    });

    it("names the fields a tile holds of its own, in the order the step draws them", () => {
      assert.deepEqual(
        overriddenFields({ disposition: shared.disposition, conditionId: "mint" }),
        ["conditionId", "disposition"]
      );
      assert.deepEqual(overriddenFields(undefined), []);
    });
  });

  describe("catalogue values (#1220, following #593)", () => {
    const details = (conditionId: string, certificateStatusId = ""): RunCopyDetails => ({
      conditionId,
      certificateStatusId,
      formatId: "",
      lotId: "",
      location: { locationId: "", locationRef: "" },
      disposition: { inCollection: false, forSale: false, forTrade: false },
    });

    it("prices a stamp in a condition once, however many tiles share it, and skips what cannot be priced", () => {
      const run = assignInTurn(["t1", "t2", "t3", "t4", "t5"], ["s1", "s1", "s2", "s1"]);
      const resolved = [details("used"), details("used"), details("mint"), details("used", "cert"), details("used")];
      const subjects = runPriceSubjects(run, resolved);
      assert.deepEqual(
        subjects.map((s) => [s.stampId, s.conditionId, s.certificateStatusId]),
        [
          ["s1", "used", null],
          ["s2", "mint", null],
          ["s1", "used", "cert"],
        ]
      );
      // A tile with no condition has nothing to record against.
      assert.deepEqual(runPriceSubjects(run.slice(0, 1), [details("")]), []);
    });

    it("writes only what says something new", () => {
      const run = assignInTurn(["t1", "t2", "t3"], ["s1", "s2", "s3"]);
      const subjects = runPriceSubjects(run, [details("used"), details("used"), details("used")]);
      const fields = new Map([
        // Typed over nothing.
        [subjects[0].key, { catalogNameId: "mi", amount: "4,50", recorded: null, loading: false }],
        // The prefill, retyped as a different spelling of the same number.
        [subjects[1].key, { catalogNameId: "mi", amount: "12", recorded: "12.00", loading: false }],
        // Left blank.
        [subjects[2].key, { catalogNameId: "mi", amount: "", recorded: null, loading: false }],
      ]);
      assert.deepEqual(changedRunPrices(subjects, (key) => fields.get(key) ?? null), [
        {
          stampId: "s1",
          conditionId: "used",
          certificateStatusId: null,
          entries: [{ catalogNameId: "mi", amount: "4,50" }],
        },
      ]);
      // No primary catalogue is no field and nothing to write.
      assert.deepEqual(changedRunPrices(subjects, () => null), []);
    });
  });

  describe("values on the run's rows (#1229)", () => {
    const shared: RunCopyDetails = {
      conditionId: "used",
      certificateStatusId: "",
      formatId: "",
      lotId: "",
      location: { locationId: "", locationRef: "" },
      disposition: { inCollection: false, forSale: false, forTrade: false },
    };
    const entries = (
      run: ReturnType<typeof assignInTurn>,
      overrides: ReadonlyArray<Partial<RunCopyDetails> | undefined>
    ) =>
      runValueSlots(
        run,
        run.map((_, i) => resolveRunCopyDetails(shared, overrides[i]))
      ).map((slot) => slot.entryIndex);

    it("gives the first tile of a stamp × condition × certificate the field, and points the rest at it", () => {
      const run = assignInTurn(["t1", "t2", "t3", "t4", "t5"], ["s1", "s2", "s1", "s1", "s1"]);
      const overrides = [undefined, undefined, undefined, { certificateStatusId: "cert" }, { conditionId: "mint" }];
      assert.deepEqual(entries(run, overrides), [0, 1, 0, 3, 4]);
      // The keys are the subjects the values are read and written under, once each.
      const resolved = run.map((_, i) => resolveRunCopyDetails(shared, overrides[i]));
      const slots = runValueSlots(run, resolved);
      assert.equal(slots[2].key, slots[0].key);
      assert.deepEqual(
        [...new Set(slots.map((s) => s.key))],
        runPriceSubjects(run, resolved).map((s) => s.key)
      );
    });

    it("follows the run's order, not the order the stamps are listed in", () => {
      // The second tile ticked is the first of its stamp, so it carries the field.
      const run = assignInTurn(["t1", "t2", "t3"], ["s2", "s1", "s2"], new Map([["t3", "s1"]]));
      assert.deepEqual(entries(run, []), [0, 1, 1]);
    });

    it("has no field for a tile without a stamp or a condition", () => {
      const run = assignInTurn(["t1", "t2", "t3", "t4"], ["s1", "s1", "s1"]);
      assert.deepEqual(entries(run, [{ conditionId: "" }]), [null, 1, 1, null]);
    });

    it("moves the field when a tile's condition or certificate changes", () => {
      const run = assignInTurn(["t1", "t2", "t3"], ["s1", "s1", "s1"]);
      assert.deepEqual(entries(run, []), [0, 0, 0]);
      // A certificate of its own: no longer sharing with the tile above, so a field of its own.
      assert.deepEqual(entries(run, [undefined, { certificateStatusId: "cert" }]), [0, 1, 0]);
      // …and the tile after it, changed onto the same certificate, shares that one.
      assert.deepEqual(
        entries(run, [undefined, { certificateStatusId: "cert" }, { certificateStatusId: "cert" }]),
        [0, 1, 1]
      );
      // The first tile changed away hands the field to the next tile still on the old condition.
      assert.deepEqual(entries(run, [{ conditionId: "mint" }]), [0, 1, 1]);
      // Changing it back makes the second tile's field the shared kind again.
      assert.deepEqual(entries(run, [{ conditionId: "used" }]), [0, 0, 0]);
    });

    describe("a row on an umbrella prices its variants (#2161)", () => {
      // u ── u1, u2 (an umbrella of its own) ── u2a, u2b
      const tree = new Map([
        [
          "u",
          [
            { stampId: "u1", identified: true },
            { stampId: "u2", identified: false },
            { stampId: "u2a", identified: true },
            { stampId: "u2b", identified: true },
          ],
        ],
        [
          "u2",
          [
            { stampId: "u2a", identified: true },
            { stampId: "u2b", identified: true },
          ],
        ],
      ]);
      const variantsOf = (id: string) => tree.get(id) ?? null;
      const resolvedFor = (run: ReturnType<typeof assignInTurn>, overrides: ReadonlyArray<Partial<RunCopyDetails> | undefined> = []) =>
        run.map((_, i) => resolveRunCopyDetails(shared, overrides[i]));
      const stampsOf = (keys: readonly string[], subjects: ReturnType<typeof runPriceSubjects>) =>
        keys.map((k) => subjects.find((s) => s.key === k)?.stampId);

      it("asks for every variant down the tree on the umbrella's row, and never for the umbrella", () => {
        const run = assignInTurn(["t1", "t2"], ["s1", "u"]);
        const resolved = resolvedFor(run);
        const slots = runValueSlots(run, resolved, variantsOf);
        assert.equal(slots[0].variants, null);
        assert.deepEqual(
          slots[1].variants?.map((v) => [v.stampId, v.entryIndex]),
          // An umbrella further down rolls up, so it is never typed into.
          [["u1", 1], ["u2", null], ["u2a", 1], ["u2b", 1]]
        );
        const subjects = runPriceSubjects(run, resolved, variantsOf);
        // The umbrella's own subject is read, for a figure recorded on it; its variants follow it.
        assert.deepEqual(
          subjects.map((s) => s.stampId),
          ["s1", "u", "u1", "u2", "u2a", "u2b"]
        );
        // Tab: the plain row's value, then the variants' fields in tree order, nothing else.
        assert.deepEqual(
          stampsOf(runValueKeys(slots, () => true), subjects),
          ["s1", "u1", "u2a", "u2b"]
        );
      });

      it("asks for the variants in the row's own condition and certificate", () => {
        const run = assignInTurn(["t1"], ["u"]);
        const [slot] = runValueSlots(run, resolvedFor(run, [{ certificateStatusId: "cert" }]), variantsOf);
        const [subject] = runPriceSubjects(
          assignInTurn(["t1"], ["u1"]),
          resolvedFor(run, [{ certificateStatusId: "cert" }])
        );
        assert.equal(slot.variants?.[0].key, subject.key);
      });

      it("asks a second row of the same umbrella nothing, and one in another condition again", () => {
        const run = assignInTurn(["t1", "t2", "t3"], ["u", "u", "u"]);
        const slots = runValueSlots(run, resolvedFor(run, [undefined, undefined, { conditionId: "mint" }]), variantsOf);
        assert.deepEqual(slots.map((s) => s.entryIndex), [0, 0, 2]);
        assert.equal(slots[1].variants, null);
        assert.deepEqual(slots[2].variants?.map((v) => v.entryIndex), [2, null, 2, 2]);
        assert.equal(runValueKeys(slots, () => true).length, 6);
      });

      it("asks for a variant once, wherever it comes up first", () => {
        // A tile on a variant directly, then one on the umbrella, then one on the umbrella below it.
        const run = assignInTurn(["t1", "t2", "t3"], ["u2a", "u", "u2"]);
        const slots = runValueSlots(run, resolvedFor(run), variantsOf);
        assert.deepEqual(slots[1].variants?.map((v) => [v.stampId, v.entryIndex]), [
          ["u1", 1],
          ["u2", null],
          ["u2a", 0],
          ["u2b", 1],
        ]);
        assert.deepEqual(slots[2].variants?.map((v) => v.entryIndex), [0, 1]);
        const subjects = runPriceSubjects(run, resolvedFor(run), variantsOf);
        assert.deepEqual(
          stampsOf(runValueKeys(slots, () => true), subjects),
          ["u2a", "u1", "u2b"]
        );
      });

      it("asks for nothing on the row while the umbrella's tree is being read", () => {
        const run = assignInTurn(["t1"], ["u"]);
        const slots = runValueSlots(run, resolvedFor(run), () => []);
        assert.deepEqual(slots[0].variants, []);
        assert.deepEqual(runValueKeys(slots, () => true), []);
      });

      it("sends Go back to the umbrella row's first empty variant (#2540)", () => {
        const run = assignInTurn(["t1", "t2"], ["s1", "u"]);
        const resolved = resolvedFor(run);
        const slots = runValueSlots(run, resolved, variantsOf);
        const subjects = runPriceSubjects(run, resolved, variantsOf);
        const keyOf = (stampId: string) => subjects.find((s) => s.stampId === stampId)!.key;
        const filled = new Set([keyOf("s1"), keyOf("u1")]);
        const key = firstMissingValueKey(slots, [1], () => true, (k) => (filled.has(k) ? "3" : ""));
        assert.equal(key, keyOf("u2a"));
      });

      it("leaves out a variant with nothing to record on", () => {
        const run = assignInTurn(["t1"], ["u2"]);
        const slots = runValueSlots(run, resolvedFor(run), variantsOf);
        const [, a] = runPriceSubjects(run, resolvedFor(run), variantsOf);
        assert.deepEqual(runValueKeys(slots, (key) => key !== a.key).length, 1);
      });

      describe("an umbrella that can also be the main type (#3202, #3214)", () => {
        // The tree as the run's read answers it: m is the main type on its own row, its unsettled
        // row under it, then its variants.
        const unsettled = unsettledRowId("m");
        const withFlag = [
          { stampId: "m", identified: true, mainType: true },
          { stampId: unsettled, identified: true },
          { stampId: "ma", identified: true },
          { stampId: "mb", identified: true },
        ];
        const withoutFlag = [
          { stampId: "m", identified: false },
          { stampId: "ma", identified: true },
          { stampId: "mb", identified: true },
        ];
        const mainTypeVariants = (id: string) => (id === "m" ? runUmbrellaVariants(withFlag, "m") : null);

        it("asks for the main type, the unsettled price and the variants with the flag on", () => {
          assert.deepEqual(
            runUmbrellaVariants(withFlag, "m").map((v) => v.stampId),
            ["m", unsettled, "ma", "mb"]
          );
        });

        it("asks for the variants alone with the flag off, as before", () => {
          assert.deepEqual(
            runUmbrellaVariants(withoutFlag, "m").map((v) => v.stampId),
            ["ma", "mb"]
          );
        });

        it("gives the unsettled price a field of its own, walked by Tab after the main type's", () => {
          const run = assignInTurn(["t1"], ["m"]);
          const resolved = resolvedFor(run);
          const slots = runValueSlots(run, resolved, mainTypeVariants);
          assert.deepEqual(
            slots[0].variants?.map((v) => [v.stampId, v.entryIndex, isUnsettledSlot(v)]),
            [["m", 0, false], [unsettled, 0, true], ["ma", 0, false], ["mb", 0, false]]
          );
          const subjects = runPriceSubjects(run, resolved, mainTypeVariants);
          assert.deepEqual(
            stampsOf(runValueKeys(slots, () => true), subjects),
            ["m", unsettled, "ma", "mb"]
          );
        });

        it("writes a typed unsettled price under the unsettled row, and nothing for an empty one", () => {
          const run = assignInTurn(["t1"], ["m"]);
          const resolved = resolvedFor(run);
          const subjects = runPriceSubjects(run, resolved, mainTypeVariants);
          const keyOf = (stampId: string) => subjects.find((s) => s.stampId === stampId)!.key;
          const field = (amount: string, recorded: string | null = null) => ({
            catalogNameId: "mi",
            amount,
            recorded,
            loading: false,
          });
          const typed = new Map([
            [keyOf("m"), field("5")],
            [keyOf(unsettled), field("3,20")],
            [keyOf("ma"), field("")],
          ]);
          assert.deepEqual(
            changedRunPrices(subjects, (key) => typed.get(key) ?? null).map((w) => [w.stampId, w.entries[0].amount]),
            [["m", "5"], [unsettled, "3,20"]]
          );
          // Left empty, or left as it is on file: nothing is written for it.
          const untouched = new Map([
            [keyOf("m"), field("5")],
            [keyOf(unsettled), field("")],
          ]);
          assert.deepEqual(
            changedRunPrices(subjects, (key) => untouched.get(key) ?? null).map((w) => w.stampId),
            ["m"]
          );
          const onFile = new Map([[keyOf(unsettled), field("3.20", "3.20")]]);
          assert.deepEqual(changedRunPrices(subjects, (key) => onFile.get(key) ?? null), []);
        });

        it("never sends Go back to an empty unsettled price", () => {
          const run = assignInTurn(["t1"], ["m"]);
          const resolved = resolvedFor(run);
          const slots = runValueSlots(run, resolved, mainTypeVariants);
          const subjects = runPriceSubjects(run, resolved, mainTypeVariants);
          const keyOf = (stampId: string) => subjects.find((s) => s.stampId === stampId)!.key;
          // The main type is priced; the unsettled price and both variants are empty.
          const filled = new Set([keyOf("m")]);
          assert.equal(
            firstMissingValueKey(slots, [0], () => true, (k) => (filled.has(k) ? "5" : "")),
            keyOf("ma")
          );
          // With nothing else empty there is no field to go back to.
          const allButUnsettled = new Set([keyOf("m"), keyOf("ma"), keyOf("mb")]);
          assert.equal(
            firstMissingValueKey(slots, [0], () => true, (k) => (allButUnsettled.has(k) ? "5" : "")),
            null
          );
        });
      });
    });

    describe("Tab", () => {
      const keys = ["a", "b", "c"];

      it("moves to the next value and Shift+Tab to the previous, with nothing between", () => {
        assert.deepEqual(runValueTabTarget(keys, "a", false, true), { key: "b" });
        assert.deepEqual(runValueTabTarget(keys, "c", true, true), { key: "b" });
      });

      it("goes from the last value to confirming the run, never to Back", () => {
        assert.equal(runValueTabTarget(keys, "c", false, true), "confirm");
        // A disabled confirm cannot hold focus, so the browser's own order stands.
        assert.equal(runValueTabTarget(keys, "c", false, false), null);
      });

      it("leaves Shift+Tab off the first value, and a key it does not know, to the browser", () => {
        assert.equal(runValueTabTarget(keys, "a", true, true), null);
        assert.equal(runValueTabTarget(keys, "zz", false, true), null);
      });
    });

    describe("Enter (#2540)", () => {
      it("identifies with every value filled, and asks first while rows have none", () => {
        assert.equal(runValueEnter(true, 0, 4), "identify");
        assert.equal(runValueEnter(true, 2, 4), "ask");
      });

      it("does nothing while the run cannot be identified, values or not", () => {
        assert.equal(runValueEnter(false, 0, 4), "nothing");
        assert.equal(runValueEnter(false, 2, 4), "nothing");
      });

      it("never asks in a run of one row: Enter in its empty field identifies at once (#3216)", () => {
        // One tile, or a longer run with every other tile taken out: the rule is the row count's.
        assert.equal(runValueEnter(true, 1, 1), "identify");
        assert.equal(runValueEnter(true, 0, 1), "identify");
        // Two rows are a run a row can be overlooked in, so the question stays (#2540).
        assert.equal(runValueEnter(true, 1, 2), "ask");
        // And a run that cannot be identified does nothing at any count.
        assert.equal(runValueEnter(false, 1, 1), "nothing");
      });

      it("sends Go back to the first empty field of the first row missing a value", () => {
        const run = assignInTurn(["t1", "t2", "t3", "t4"], ["s1", "s2", "s1", "s3"]);
        const slots = runValueSlots(
          run,
          run.map(() => resolveRunCopyDetails(shared, undefined))
        );
        const [k1, k2, , k4] = slots.map((s) => s.key!);
        const amounts = new Map([[k1, "2"], [k2, " "], [k4, ""]]);
        const amountOf = (k: string) => amounts.get(k) ?? "";
        // Rows 2 and 4 are missing, handed in any order; the third row shares the first's field.
        assert.equal(firstMissingValueKey(slots, [3, 1], () => true, amountOf), k2);
        assert.equal(firstMissingValueKey(slots, [3], () => true, amountOf), k4);
        // A row with no field to type in sends it nowhere.
        assert.equal(firstMissingValueKey(slots, [1], (k) => k !== k2, amountOf), null);
        assert.equal(firstMissingValueKey(slots, [], () => true, amountOf), null);
      });
    });
  });
});

describe("a run tile's tags (#1599)", () => {
  const t = (id: string) => ({ id, name: id, color: null });
  const fresh = { id: null, name: "Check", color: null };

  it("are the run's tags while the tile has none of its own", () => {
    assert.deepEqual(runTileTags([t("a"), t("b")], undefined), [t("a"), t("b")]);
    assert.equal(hasOwnTags([t("a")], undefined), false);
  });
  it("add the tile's own and drop the run's it dropped", () => {
    const own = { add: [t("c"), fresh], drop: ["a"] };
    assert.deepEqual(runTileTags([t("a"), t("b")], own), [t("b"), t("c"), fresh]);
    assert.equal(hasOwnTags([t("a"), t("b")], own), true);
  });
  it("are read back from the tile's field as a difference against the run's", () => {
    const own = ownTagsFrom([t("a"), t("b")], [t("b"), t("c"), fresh]);
    assert.deepEqual(own, { add: [t("c"), fresh], drop: ["a"] });
  });
  it("keep reaching a run tag set after the tile was edited", () => {
    const own = ownTagsFrom([t("a")], [t("a"), t("c")]);
    assert.deepEqual(runTileTags([t("a"), t("z")], own), [t("a"), t("z"), t("c")]);
  });
  it("are not the tile's own once the run carries the same", () => {
    const own = { add: [t("c")], drop: ["x"] };
    assert.equal(hasOwnTags([t("c")], own), false);
    assert.deepEqual(runTileTags([t("c")], own), [t("c")]);
  });
  it("match a new tag by its name, whatever its case", () => {
    const own = ownTagsFrom([{ id: null, name: "check", color: null }], [fresh]);
    assert.deepEqual(own, { add: [], drop: [] });
  });
});

describe("reading a run's values (#2260)", () => {
  const subject = (stampId: string, conditionId = "mnh", certificateStatusId: string | null = null) => ({
    stampId,
    conditionId,
    certificateStatusId,
  });
  const keyOf = (s: ReturnType<typeof subject>) => `${s.stampId}|${s.conditionId}|${s.certificateStatusId ?? ""}`;
  const keyed = (s: ReturnType<typeof subject>) => ({ ...s, key: keyOf(s) });
  type Row = ReturnType<typeof subject> & { amount: string };
  type Tree = { stampId: string }[];
  const trees = { U: [{ stampId: "U" }, { stampId: "Ua" }, { stampId: "Ub" }] };

  it("adds an umbrella's variants in its condition, after it, each once", () => {
    const out = withUmbrellaVariants(
      [subject("A"), subject("U"), subject("Ua"), subject("U", "used", "cert")],
      trees
    );
    assert.deepEqual(out.map(keyOf), [
      "A|mnh|",
      "U|mnh|",
      "Ua|mnh|",
      "Ub|mnh|",
      "U|used|cert",
      "Ua|used|cert",
      "Ub|used|cert",
    ]);
  });

  it("asks for every subject while nothing is read, then for none", () => {
    const asked = [subject("A"), subject("U")];
    let cache = emptyRunValues<Tree, Row, { id: string }>();
    assert.equal(runSubjectsToRead(asked.map(keyed), cache).length, 2);
    cache = mergeRunValues(
      cache,
      cache.generation,
      asked,
      { trees, rows: [{ ...subject("A"), amount: "1" }], catalogs: [{ id: "mi" }] },
      (c) => c.id
    );
    assert.deepEqual(runSubjectsToRead(asked.map(keyed), cache), []);
    // The umbrella's variants came with it — fresh though no row came back for them.
    assert.ok(cache.fresh.has("Ua|mnh|") && cache.fresh.has("Ub|mnh|"));
    assert.deepEqual(cache.trees.get("U"), trees.U);
    assert.equal(cache.rows.get("A|mnh|")?.amount, "1");
    assert.ok(cache.catalogs.has("mi"));
  });

  it("asks only for what a change brings, keeping what was read", () => {
    let cache = emptyRunValues<Tree, Row, { id: string }>();
    cache = mergeRunValues(
      cache,
      0,
      [subject("A"), subject("B")],
      { trees: {}, rows: [{ ...subject("A"), amount: "1" }, { ...subject("B"), amount: "2" }], catalogs: [] },
      (c) => c.id
    );
    const changed = [subject("A"), subject("C")].map(keyed);
    assert.deepEqual(runSubjectsToRead(changed, cache).map((s) => s.key), ["C|mnh|"]);
    assert.equal(cache.rows.get("A|mnh|")?.amount, "1");
  });

  it("reads everything again after a write, keeping the figures meanwhile", () => {
    let cache = emptyRunValues<Tree, Row, { id: string }>();
    cache = mergeRunValues(cache, 0, [subject("A")], { trees: {}, rows: [{ ...subject("A"), amount: "1" }], catalogs: [] }, (c) => c.id);
    cache = refreshRunValues(cache);
    assert.equal(cache.generation, 1);
    assert.deepEqual(runSubjectsToRead([keyed(subject("A"))], cache).map((s) => s.key), ["A|mnh|"]);
    assert.equal(cache.rows.get("A|mnh|")?.amount, "1");
  });

  it("lands a read started before a refresh without calling it fresh", () => {
    let cache = refreshRunValues(emptyRunValues<Tree, Row, { id: string }>());
    cache = mergeRunValues(cache, 0, [subject("A")], { trees: {}, rows: [{ ...subject("A"), amount: "1" }], catalogs: [] }, (c) => c.id);
    assert.equal(cache.rows.get("A|mnh|")?.amount, "1");
    assert.equal(cache.fresh.size, 0);
  });
});

// A stamp's photo answered in a run (#3212): #1340's choice, per stamp.
describe("the stamp's photo in a run (#3212)", () => {
  const details = (formatId = ""): RunCopyDetails => ({
    conditionId: "used",
    certificateStatusId: "",
    formatId,
    lotId: "",
    location: { locationId: "", locationRef: "" },
    disposition: { inCollection: false, forSale: false, forTrade: false },
  });
  const assigned = (tileId: string, stampId: string | null) => ({ tileId, stampId, corrected: false });
  const run = [assigned("t1", "A"), assigned("t2", "A"), assigned("t3", "B"), assigned("t4", null)];
  const resolved = [details(), details("pair"), details(), details()];
  const allFronts = () => true;

  it("offers a stamp the fronts of its own tiles that are singles, in the run's order", () => {
    assert.deepEqual(runStampPhotoTiles("A", run, resolved, allFronts), ["t1"]);
    assert.deepEqual(
      runStampPhotoTiles("A", run, [details(), details(), details(), details()], allFronts),
      ["t1", "t2"]
    );
    assert.deepEqual(runStampPhotoTiles("B", run, resolved, allFronts), ["t3"]);
    // A tile cut from the back alone has no front to give.
    assert.deepEqual(runStampPhotoTiles("B", run, resolved, (t) => t !== "t3"), []);
    assert.deepEqual(runStampPhotoTiles("C", run, resolved, allFronts), []);
  });

  it("sends only the answers the collector gave, each while it stands", () => {
    const offered = (stampId: string) => runStampPhotoTiles(stampId, run, resolved, allFronts);
    // Nobody touched anything: every stamp is left to the auto-seed.
    assert.deepEqual(runStampPhotoAnswers(new Map(), run, offered), []);
    assert.deepEqual(
      runStampPhotoAnswers(
        new Map([
          ["A", { on: true, tileId: "t1" }],
          ["B", { on: false, tileId: "t3" }],
        ]),
        run,
        offered
      ),
      [
        { stampId: "A", tileId: "t1" },
        { stampId: "B", tileId: null },
      ]
    );
  });

  it("drops an answer whose tile left the stamp, and one for a stamp no longer in the run", () => {
    const offered = (stampId: string) => runStampPhotoTiles(stampId, run, resolved, allFronts);
    assert.deepEqual(
      runStampPhotoAnswers(
        new Map([
          // t2 has a format now: the stamp is back to its default, not sent to be refused.
          ["A", { on: true, tileId: "t2" }],
          // The stamp was given to no tile in the end.
          ["C", { on: false, tileId: "t9" }],
        ]),
        run,
        offered
      ),
      []
    );
    // *Off* stands whatever became of the tile it was last pointing at.
    assert.deepEqual(
      runStampPhotoAnswers(new Map([["A", { on: false, tileId: "t2" }]]), run, offered),
      [{ stampId: "A", tileId: null }]
    );
  });

  it("reads the answers off a JSON argument, keeping only the well-formed ones", () => {
    assert.deepEqual(runStampPhotosFrom(undefined), []);
    assert.deepEqual(runStampPhotosFrom("A"), []);
    assert.deepEqual(
      runStampPhotosFrom([
        { stampId: "A", tileId: "t1" },
        { stampId: "B", tileId: null },
        { stampId: "C" },
        { stampId: 7, tileId: "t1" },
        { stampId: "D", tileId: 3 },
        null,
        "x",
      ]),
      [
        { stampId: "A", tileId: "t1" },
        { stampId: "B", tileId: null },
      ]
    );
  });
});

describe("a run of one row: one tile is the special case of several (#3216)", () => {
  it("opens the run for a picked stamp at any tile count, and keeps the condition step for a piece", () => {
    assert.equal(tileIdentifiesThroughRun({ carriedStamps: 0 }), true);
    // A piece carrying more than its stamp is no loose stamp. Since #3218 the rule no longer asks
    // whether the tile is being corrected: *Identify again* is routed as an identification is.
    assert.equal(tileIdentifiesThroughRun({ carriedStamps: 2 }), false);
    assert.equal(tileIdentifiesThroughRun({ carriedStamps: 1 }), false);
  });

  it("gives the last row left no ×, at any number of tiles ticked", () => {
    assert.equal(canTakeOutOfRun(1), false);
    assert.equal(canTakeOutOfRun(2), true);
    assert.equal(canTakeOutOfRun(12), true);
    // An emptied run draws no row at all; the rule still answers.
    assert.equal(canTakeOutOfRun(0), false);
  });

  it("words one row as one tile, and several as before", () => {
    const one = runWords(1, "Fi·PL 1384");
    assert.equal(one.sharedHeading, "For all tiles");
    assert.equal(
      one.oneStampIntro,
      "The tile is Fi·PL 1384. Give it its own details on the right where it differs."
    );
    assert.equal(one.conditionMissing, "Choose a condition.");
    assert.equal(one.oneStampOutcome, "1 copy of Fi·PL 1384 will be created, keeping the tile's pictures.");
    assert.equal(one.checklistOutcome, "1 copy will be created, keeping the tile's pictures.");

    const four = runWords(4, "Fi·PL 1290");
    assert.equal(four.sharedHeading, "For all 4 tiles");
    assert.equal(
      four.oneStampIntro,
      "Every tile is Fi·PL 1290. Give a tile its own details on the right where it differs; a tile that is another stamp is taken out of the run (×) and identified on its own."
    );
    assert.equal(
      four.conditionMissing,
      "Choose a condition — for all tiles, or on each tile still without one."
    );
    assert.equal(
      four.oneStampOutcome,
      "4 copies of Fi·PL 1290 will be created — one per tile, each keeping its own pictures."
    );
    assert.equal(
      four.checklistOutcome,
      "4 copies will be created — one per tile, each of its own stamp and keeping its own pictures."
    );
  });

  it("names a stamp it has no label for without breaking the sentence", () => {
    assert.equal(
      runWords(1, null).oneStampIntro,
      "The tile is this stamp. Give it its own details on the right where it differs."
    );
    assert.equal(runWords(1, null).oneStampOutcome, "1 copy of the stamp will be created, keeping the tile's pictures.");
    assert.match(runWords(3, null).oneStampIntro, /^Every tile is this stamp\./);
  });
});

describe("a repeat and a set of possible stamps through the run (#3217)", () => {
  const repeat = {
    conditionId: "mnh",
    certificateStatusId: "cert",
    formatId: "pair",
    locationId: "box",
    locationRef: "A12",
    disposition: { inCollection: false, forSale: true, forTrade: true },
    lotId: "lot-2",
  };
  const offered = {
    conditionIds: ["mnh", "used"],
    certificateStatusIds: ["cert"],
    formatIds: ["pair", "block"],
    locationIds: ["box"],
    lotIds: ["lot-1", "lot-2"],
  };

  it("opens For all tiles on the repeated identification's own answers", () => {
    assert.deepEqual(runSharedFromRepeat(repeat, offered), {
      conditionId: "mnh",
      certificateStatusId: "cert",
      formatId: "pair",
      lotId: "lot-2",
      location: { locationId: "box", locationRef: "A12" },
      disposition: { inCollection: false, forSale: true, forTrade: true },
    });
  });

  it("repeats an empty answer as an answer: no certificate, no format, no location", () => {
    const bare = runSharedFromRepeat(
      { ...repeat, certificateStatusId: "", formatId: "", locationId: "", locationRef: "" },
      offered
    );
    assert.equal(bare.certificateStatusId, "");
    assert.equal(bare.formatId, "");
    assert.deepEqual(bare.location, { locationId: "", locationRef: "" });
  });

  it("drops an answer the collection no longer holds, and takes the first lot offered for one that is gone", () => {
    const stale = runSharedFromRepeat(repeat, {
      conditionIds: ["used"],
      certificateStatusIds: [],
      formatIds: ["block"],
      locationIds: [],
      lotIds: ["lot-1"],
    });
    assert.equal(stale.conditionId, "");
    assert.equal(stale.certificateStatusId, "");
    assert.equal(stale.formatId, "");
    // A ref is a place within its location: it goes with it.
    assert.deepEqual(stale.location, { locationId: "", locationRef: "" });
    assert.equal(stale.lotId, "lot-1");
    // The disposition is the copy's own and is never checked against a dictionary.
    assert.deepEqual(stale.disposition, repeat.disposition);
  });

  it("asks no lot where the card asks none, and keeps a format until the dictionary can check it", () => {
    assert.equal(runSharedFromRepeat(repeat, { ...offered, lotIds: [] }).lotId, "");
    // The formats are read after the dialog opens: the repeated one stands meanwhile…
    assert.equal(runSharedFromRepeat(repeat, { ...offered, formatIds: null }).formatId, "pair");
    // …and one of a piece kind is never among the loose formats the run offers (#2401).
    assert.equal(
      runSharedFromRepeat({ ...repeat, formatId: "on-cover" }, offered).formatId,
      ""
    );
  });

  it("does not hand the repeat's own disposition object on", () => {
    const shared = runSharedFromRepeat(repeat, offered);
    assert.notEqual(shared.disposition, repeat.disposition);
  });

  it("reads a set of possible stamps off a JSON argument as a list of ids or nothing", () => {
    assert.deepEqual(runCandidateStampIdsFrom(["a", "b"]), ["a", "b"]);
    assert.deepEqual(runCandidateStampIdsFrom([]), []);
    assert.equal(runCandidateStampIdsFrom(null), null);
    assert.equal(runCandidateStampIdsFrom(undefined), null);
    assert.equal(runCandidateStampIdsFrom("a,b"), null);
    assert.equal(runCandidateStampIdsFrom(["a", 7]), null);
    assert.equal(runCandidateStampIdsFrom(["a", ""]), null);
    assert.equal(runCandidateStampIdsFrom({ 0: "a" }), null);
  });

  it("names a set in place of the stamp: one of them, settled later on the copy", () => {
    const one = runWords(1, "Mi 123aI", "Mi 123aI or 123bI");
    assert.equal(one.oneStampTitle, "Identify 1 tile as one of Mi 123aI or 123bI");
    assert.equal(
      one.oneStampIntro,
      "The tile is one of Mi 123aI or 123bI. Which one is settled later, on the copy. Give it its own details on the right where it differs."
    );
    assert.equal(
      one.oneStampOutcome,
      "1 copy will be created as one of Mi 123aI or 123bI, keeping the tile's pictures."
    );

    const three = runWords(3, "Mi 85", "Mi 85 or 101");
    assert.equal(three.oneStampTitle, "Identify 3 tiles as one of Mi 85 or 101");
    assert.equal(
      three.oneStampIntro,
      "Every tile is one of Mi 85 or 101. Which one is settled later, on each copy. Give a tile its own details on the right where it differs; a tile that is another stamp is taken out of the run (×) and identified on its own."
    );
    assert.equal(
      three.oneStampOutcome,
      "3 copies will be created, each as one of Mi 85 or 101 — one per tile, each keeping its own pictures."
    );
    // The rest of the run's words do not depend on the set.
    assert.equal(three.sharedHeading, "For all 3 tiles");
    assert.equal(three.conditionMissing, runWords(3, "Mi 85").conditionMissing);
  });

  it("titles a run of one stamp as before", () => {
    assert.equal(runWords(1, "Fi·PL 1384").oneStampTitle, "Identify 1 tile as Fi·PL 1384");
    assert.equal(runWords(4, "Fi·PL 1290").oneStampTitle, "Identify 4 tiles as Fi·PL 1290");
    assert.equal(runWords(2, null).oneStampTitle, "Identify 2 tiles as one stamp");
  });
});

describe("Identify again through the run: a correction is its one row (#3218)", () => {
  const shared: RunCopyDetails = {
    conditionId: "mnh",
    certificateStatusId: "cert",
    formatId: "",
    lotId: "",
    location: { locationId: "box", locationRef: " A12 " },
    disposition: { inCollection: true, forSale: false, forTrade: false },
  };
  const run = (over: Partial<IssueRunIdentification> = {}): IssueRunIdentification => ({
    checklistId: null,
    stampId: "s1",
    shared,
    tiles: [{ tileId: "t1", stampId: "s1" }],
    ...over,
  });
  const formOf = (fields: [string, string][]) => Object.fromEntries(fields);

  it("re-answers the copy with the row's answers: For all tiles, and its own where it has one", () => {
    assert.deepEqual(runCorrectionOf(run()), {
      stampId: "s1",
      candidateStampIds: null,
      conditionId: "mnh",
      certificateStatusId: "cert",
      locationId: "box",
      locationRef: "A12",
      formatId: null,
      inCollection: true,
      forSale: false,
      forTrade: false,
    });
    const own = runCorrectionOf(
      run({
        tiles: [
          {
            tileId: "t1",
            stampId: "s1",
            overrides: {
              conditionId: "used",
              certificateStatusId: "",
              formatId: "pair",
              location: { locationId: "", locationRef: "" },
              disposition: { inCollection: false, forSale: true, forTrade: true },
            },
          },
        ],
      })
    );
    assert.deepEqual(own, {
      stampId: "s1",
      candidateStampIds: null,
      conditionId: "used",
      // An answer emptied on the row is the collector clearing it on the copy.
      certificateStatusId: null,
      locationId: null,
      locationRef: null,
      formatId: "pair",
      inCollection: false,
      forSale: true,
      forTrade: true,
    });
  });

  it("carries a set of possible stamps, and none where the run has none", () => {
    assert.deepEqual(runCorrectionOf(run({ candidateStampIds: ["s1", "s2"] }))?.candidateStampIds, ["s1", "s2"]);
    // A set of one is no set, and a correction without one drops the copy's.
    assert.equal(runCorrectionOf(run({ candidateStampIds: ["s1"] }))?.candidateStampIds, null);
    assert.equal(runCorrectionOf(run({ candidateStampIds: null }))?.candidateStampIds, null);
  });

  it("answers the stamp's picture in the correction's three states", () => {
    // Nobody touched it: the field is left out, which the write reads as its auto-seed.
    assert.equal("stampPhotoTileId" in runCorrectionOf(run())!, false);
    assert.equal(runCorrectionOf(run({ stampPhotos: [{ stampId: "s1", tileId: "t1" }] }))?.stampPhotoTileId, "t1");
    assert.equal(runCorrectionOf(run({ stampPhotos: [{ stampId: "s1", tileId: null }] }))?.stampPhotoTileId, null);
    // Another stamp's answer is not this copy's.
    assert.equal("stampPhotoTileId" in runCorrectionOf(run({ stampPhotos: [{ stampId: "s9", tileId: "t1" }] }))!, false);
  });

  it("reads nothing a correction does not change: lot, faults, tags, value modifier, Replaces", () => {
    const answers = runCorrectionOf(
      run({
        shared: { ...shared, lotId: "lot-2" },
        tiles: [
          {
            tileId: "t1",
            stampId: "s1",
            faults: [{ id: "f1", name: "thin" }],
            tags: [{ id: "g1", name: "show", color: null }],
            replacesItemId: "copy-7",
            valueModifier: { percent: 50, amount: null, note: null },
          },
        ],
      })
    );
    assert.deepEqual(Object.keys(answers!).sort(), [
      "candidateStampIds",
      "certificateStatusId",
      "conditionId",
      "forSale",
      "forTrade",
      "formatId",
      "inCollection",
      "locationId",
      "locationRef",
      "stampId",
    ]);
  });

  it("is no correction for anything but one stamp over one tile", () => {
    assert.equal(runCorrectionOf(run({ checklistId: "c1", stampId: null })), null);
    assert.equal(runCorrectionOf(run({ stampId: null })), null);
    assert.equal(runCorrectionOf(run({ tiles: [] })), null);
    assert.equal(
      runCorrectionOf(run({ tiles: [{ tileId: "t1", stampId: "s1" }, { tileId: "t2", stampId: "s1" }] })),
      null
    );
    // The one row left without a stamp, or given another, is not the run's stamp corrected.
    assert.equal(runCorrectionOf(run({ tiles: [{ tileId: "t1", stampId: null }] })), null);
    assert.equal(runCorrectionOf(run({ tiles: [{ tileId: "t1", stampId: "s2" }] })), null);
  });

  it("writes the condition step's own form: a field left out is one the action reads as empty", () => {
    assert.deepEqual(formOf(runCorrectionFormFields(runCorrectionOf(run())!)), {
      stampId: "s1",
      conditionId: "mnh",
      certificateStatusId: "cert",
      locationId: "box",
      locationRef: "A12",
      inCollection: "true",
      forSale: "false",
      forTrade: "false",
    });
    assert.deepEqual(
      formOf(
        runCorrectionFormFields(
          runCorrectionOf(
            run({
              candidateStampIds: ["s1", "s2"],
              stampPhotos: [{ stampId: "s1", tileId: null }],
              tiles: [{ tileId: "t1", stampId: "s1", overrides: { formatId: "pair", certificateStatusId: "" } }],
            })
          )!
        )
      ),
      {
        stampId: "s1",
        candidateStampIds: '["s1","s2"]',
        conditionId: "mnh",
        locationId: "box",
        locationRef: "A12",
        formatId: "pair",
        inCollection: "true",
        forSale: "false",
        forTrade: "false",
        // Empty is *no*; a tile id is *yes, this tile's*; left out is the auto-seed.
        stampPhotoTileId: "",
      }
    );
    assert.equal(
      formOf(runCorrectionFormFields(runCorrectionOf(run({ stampPhotos: [{ stampId: "s1", tileId: "t1" }] }))!))
        .stampPhotoTileId,
      "t1"
    );
  });

  it("says the copy is changed, never created", () => {
    const words = runWords(1, "Fi·PL 1384", null, true);
    assert.equal(words.oneStampTitle, "Identify the tile again as Fi·PL 1384");
    assert.equal(
      words.oneStampIntro,
      "The tile is already a copy. Saving changes what that copy is — Fi·PL 1384 — and creates no new one."
    );
    assert.equal(words.oneStampOutcome, "The copy is changed to Fi·PL 1384. No new copy is created.");
    assert.equal(words.confirmLabel, "Save the identification");
    assert.equal(words.sharedHeading, "For all tiles");
    assert.equal(words.conditionMissing, "Choose a condition.");
    for (const sentence of Object.values(words)) assert.doesNotMatch(sentence, /will be created|Identify 1 tile/);

    const set = runWords(1, "Mi 123aI", "Mi 123aI or 123bI", true);
    assert.equal(set.oneStampTitle, "Identify the tile again as one of Mi 123aI or 123bI");
    assert.equal(
      set.oneStampIntro,
      "The tile is already a copy. Saving changes what that copy is — one of Mi 123aI or 123bI — and creates no new one. Which one is settled later, on the copy."
    );
    assert.equal(set.oneStampOutcome, "The copy is changed to one of Mi 123aI or 123bI. No new copy is created.");
  });

  it("keeps the identification's button for every other run", () => {
    assert.equal(runWords(1, "Fi·PL 1384").confirmLabel, "Identify 1 tile");
    assert.equal(runWords(4, null).confirmLabel, "Identify 4 tiles");
    assert.equal(runWords(2, "Mi 85", "Mi 85 or 101").confirmLabel, "Identify 2 tiles");
  });

  it("routes a correction as an identification: the run, unless the copy carries more than its stamp", () => {
    assert.equal(tileIdentifiesThroughRun({ carriedStamps: 0 }), true);
    assert.equal(tileIdentifiesThroughRun({ carriedStamps: 3 }), false);
  });
});

describe("Back on the run leads where it was entered from (#3236)", () => {
  it("returns to the tile dialog after a stamp pressed on its shortlist, an AI suggestion included", () => {
    assert.equal(runBackTarget({ oneStampId: "s1", fromTileDialog: true }), "tile-dialog");
  });

  it("returns to the stamp picker for a stamp picked there, or a repeat off the history", () => {
    assert.equal(runBackTarget({ oneStampId: "s1", fromTileDialog: false }), "picker");
  });

  it("returns to the checklist picker for a checklist's run", () => {
    assert.equal(runBackTarget({ oneStampId: undefined, fromTileDialog: false }), "issue-picker");
  });
});
