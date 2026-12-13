import { test } from "node:test";
import assert from "node:assert/strict";
import {
  copyDispositions,
  holdingLabel,
  isEmptyAnswer,
  goalRows,
  goalStatusLabel,
  plainStamps,
  wantAxisChips,
  wantedRows,
  wantProgressLabel,
  type SearchAnswer,
  type SearchCopy,
  type SearchGoal,
  type SearchStamp,
  type SearchWant,
  type SearchWants,
} from "./search";

const stamp = (copies: number, variantCopies: number): SearchStamp => ({
  stampId: "s1",
  name: "Eagle",
  issuedYear: 1960,
  areaName: "Poland",
  issueName: null,
  issueYear: null,
  catalogNumbers: [{ label: "Mi·PL 200", isPrimary: true }],
  photoId: null,
  subtype: null,
  hasVariants: false,
  isVariant: false,
  copies,
  variantCopies,
  wants: null,
  url: "https://stamps.example/c/main/stamps/s1",
});

test("a stamp with no copies anywhere says so rather than going quiet", () => {
  assert.equal(holdingLabel(stamp(0, 0)), "Not held");
});

test("copies of the stamp itself are counted in the collector's own words", () => {
  assert.equal(holdingLabel(stamp(1, 0)), "1 copy");
  assert.equal(holdingLabel(stamp(3, 0)), "3 copies");
});

test("variant copies are named separately, never summed into the stamp's own", () => {
  // #528's rule: two figures, because a copy of a specific variant is not a copy of the umbrella.
  assert.equal(holdingLabel(stamp(2, 3)), "2 copies · 3 under variants");
});

test("an umbrella held only through its variants does not read as not held", () => {
  assert.equal(holdingLabel(stamp(0, 4)), "4 under variants");
});

const axis = (...abbrs: string[]) => abbrs.map((abbr) => ({ abbr, name: abbr }));

const want = (e: Partial<SearchWant> = {}): SearchWant => ({
  conditions: axis("MNH"),
  certificates: [],
  formats: axis("Single"),
  priority: "high",
  here: 0,
  coming: 0,
  ...e,
});

const wants = (...entries: Partial<SearchWant>[]): SearchWants => ({
  openCount: entries.length,
  topPriority: "high",
  wants: entries.map(want),
});

test("a want states what is actually wanted, not that there is one", () => {
  assert.deepEqual(
    wantAxisChips(want()).map((c) => c.abbr),
    ["MNH", "Any cert.", "Single"]
  );
});

test("an axis accepting several values is several chips, never one string", () => {
  assert.deepEqual(
    wantAxisChips(want({ conditions: axis("MNH", "MH", "MNG") })).map((c) => c.abbr),
    ["MNH", "MH", "MNG", "Any cert.", "Single"]
  );
});

test("an empty axis says *any* out loud, and says which axis it is about", () => {
  // A blank axis and an unanswered one look identical and mean opposite things (ADR-0032 §1).
  const chips = wantAxisChips(want({ conditions: [], certificates: [], formats: [] }));
  assert.deepEqual(
    chips.map((c) => [c.axis, c.abbr]),
    [
      ["condition", "Any cond."],
      ["certificate", "Any cert."],
      ["format", "Any format"],
    ]
  );
});

test("every open want is a row of its own — two conditions are two decisions", () => {
  const s = stamp(0, 0);
  s.wants = wants({}, { conditions: axis("U") });
  assert.deepEqual(
    wantedRows([s]).map((r) => r.want.conditions[0].abbr),
    ["MNH", "U"]
  );
});

test("want rows come out most urgent first, across stamps", () => {
  const low = stamp(0, 0);
  low.wants = wants({ priority: "low", conditions: axis("U") });
  const high = stamp(0, 0);
  high.wants = wants({ priority: "high", conditions: axis("MNH") });
  assert.deepEqual(
    wantedRows([low, high]).map((r) => r.want.priority),
    ["high", "low"]
  );
});

test("a stamp with no wants contributes no rows", () => {
  assert.deepEqual(wantedRows([stamp(3, 0)]), []);
});

test("a want nothing is answering yet stays quiet", () => {
  assert.equal(wantProgressLabel(want()), "");
});

test("copies already answering a want, and ones on the way, are said apart", () => {
  assert.equal(wantProgressLabel(want({ here: 1 })), "1 already answers it");
  assert.equal(wantProgressLabel(want({ here: 2, coming: 1 })), "2 already answer it · 1 on the way");
  assert.equal(wantProgressLabel(want({ coming: 2 })), "2 on the way");
});

test("an answer is empty only when every group is", () => {
  const empty: SearchAnswer = { query: "200", stamps: [], issues: [], copies: [] };
  assert.equal(isEmptyAnswer(empty), true);
  assert.equal(isEmptyAnswer({ ...empty, stamps: [stamp(0, 0)] }), false);
  assert.equal(
    isEmptyAnswer({
      ...empty,
      issues: [{ issueId: "i1", name: "Birds", year: 1960, url: "https://x/i1" }],
    }),
    false
  );
});

const copy = (dispositions: Partial<SearchCopy> = {}): SearchCopy => ({
  itemId: "c1",
  itemNo: 12,
  stampName: "Eagle",
  areaName: "Poland",
  issueName: null,
  issueYear: null,
  catalogNumbers: [{ label: "Mi·PL 200", isPrimary: true }],
  photoId: null,
  condition: { abbr: "U", name: "Used" },
  certificate: null,
  format: null,
  locationRef: null,
  inCollection: false,
  forSale: false,
  forTrade: false,
  url: "https://stamps.example/c/main/inventory/c1",
  ...dispositions,
});

test("a copy wears every disposition it carries, in the app's own order", () => {
  assert.deepEqual(
    copyDispositions(copy({ inCollection: true, forSale: true, forTrade: true })).map((d) => d.label),
    ["In collection", "For sale", "For trade"]
  );
});

test("a duplicate kept until it sells is both kept and for sale", () => {
  assert.deepEqual(
    copyDispositions(copy({ inCollection: true, forSale: true })).map((d) => d.token),
    ["collection", "sale"]
  );
});

test("a copy with no disposition decided says nothing, as the app's row does", () => {
  assert.deepEqual(copyDispositions(copy()), []);
});

// ── What the collecting goals are looking for (#3131) ────────────────────────

const goal = (status: string, e: Partial<SearchGoal> = {}): SearchGoal => ({
  goalName: "Poland 1918–1939",
  status,
  headline: status,
  lines: [],
  certificate: [],
  ...e,
});

const found = (stampId: string, goals?: SearchGoal[] | null, wants: SearchWants | null = null): SearchStamp => ({
  ...stamp(0, 0),
  stampId,
  wants,
  ...(goals === undefined ? {} : { goals }),
});

test("a stamp missing from a goal is a goal row, with the instance's own words", () => {
  const missing = goal("missing", {
    headline: "Missing",
    lines: ["Looking for: MNH, MH."],
    certificate: ["MNH, 1,400 PLN — from 1,000 PLN: Photo certificate"],
  });
  const rows = goalRows([found("s1", [missing])]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].stamp.stampId, "s1");
  assert.deepEqual(rows[0].goal, missing);
  assert.equal(goalStatusLabel(rows[0].goal.status), "Missing");
});

test("a stamp held below the line, or without its certificate, is a goal row too", () => {
  const below = found("s1", [goal("below_line", { lines: ["You hold U, #123.", "Better would be: MNH, MH."] })]);
  const lacking = found("s2", [goal("without_certificate")]);
  const rows = goalRows([below, lacking]);
  assert.deepEqual(
    rows.map((r) => [r.stamp.stampId, goalStatusLabel(r.goal.status)]),
    // The copy lacking its certificate comes before the one merely below the line.
    [
      ["s2", "No certificate"],
      ["s1", "Looking for better"],
    ]
  );
  assert.deepEqual(rows[1].goal.lines, ["You hold U, #123.", "Better would be: MNH, MH."]);
});

test("a stamp its goal is content with is no goal row, and neither is a stamp in no goal", () => {
  assert.deepEqual(goalRows([found("s1", [goal("fine")])]), []);
  assert.deepEqual(goalRows([found("s2", [])]), []);
});

test("an instance that sends no goal status gives no goal rows and changes nothing else", () => {
  // An instance older than the goals: the field is absent — or null, or something unreadable.
  const older = [found("s1"), found("s2", null), { ...found("s3"), goals: "?" as unknown as SearchGoal[] }];
  assert.deepEqual(goalRows(older), []);
  assert.deepEqual(
    plainStamps(older).map((s) => s.stampId),
    ["s1", "s2", "s3"]
  );
});

test("missing stamps lead the goal rows, and a stamp in two goals is two rows", () => {
  const rows = goalRows([
    found("s1", [goal("below_line", { goalName: "Classics" }), goal("fine", { goalName: "Everything" })]),
    found("s2", [goal("missing", { goalName: "Classics" }), goal("missing", { goalName: "Everything" })]),
  ]);
  assert.deepEqual(
    rows.map((r) => [r.stamp.stampId, r.goal.goalName, r.goal.status]),
    [
      ["s2", "Classics", "missing"],
      ["s2", "Everything", "missing"],
      ["s1", "Classics", "below_line"],
    ]
  );
});

test("a status this build does not know is not listed", () => {
  assert.deepEqual(goalRows([found("s1", [goal("something_newer")])]), []);
  // …and if it ever had to be said, it is printed as sent.
  assert.equal(goalStatusLabel("something_newer"), "something_newer");
});

test("goal rows stand beside want rows: neither hides the other, and Stamps keeps the rest", () => {
  const wanted = found("s1", [goal("missing")], wants(want()));
  const looked = found("s2", [goal("below_line")]);
  const content = found("s3", [goal("fine")]);
  const plain = found("s4");
  const all = [wanted, looked, content, plain];
  // The wanted stamp a goal also looks for is a want row **and** a goal row.
  assert.deepEqual(wantedRows(all).map((r) => r.stamp.stampId), ["s1"]);
  assert.deepEqual(goalRows(all).map((r) => r.stamp.stampId), ["s1", "s2"]);
  // A stamp a section above leads with is not repeated under Stamps.
  assert.deepEqual(plainStamps(all).map((s) => s.stampId), ["s3", "s4"]);
});
