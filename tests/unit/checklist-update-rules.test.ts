import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkChecklistUpdateShape,
  checklistRefusalSentence,
  checklistUpdateWarnings,
  planChecklistStamps,
  sameChecklistState,
  translationsChange,
  type ChecklistMembership,
  type ChecklistState,
} from "../../src/lib/checklist-update-rules";

// The pure rules of `update_checklists` (#3106): what an entry may ask, how a checklist's stamps move,
// and which stamps are worth a warning afterwards. The writes and the savepoints are held by
// `tests/integration/agent-api-checklist-updates.test.ts`.

describe("an entry's shape (#3106)", () => {
  it("takes a new checklist with a name, and a change that changes something", () => {
    assert.equal(checkChecklistUpdateShape({ kind: "create", issueId: "i", name: "Basic" }), null);
    assert.equal(checkChecklistUpdateShape({ kind: "change", checklistId: "c", add: ["s1"] }), null);
    assert.equal(checkChecklistUpdateShape({ kind: "change", checklistId: "c", type: "specialised" }), null);
  });

  it("refuses a blank name, a change of nothing, `set` beside `add` or `remove`, and a stamp both added and removed", () => {
    assert.deepEqual(checkChecklistUpdateShape({ kind: "create", issueId: null, name: "  " }), { code: "no_name" });
    assert.deepEqual(checkChecklistUpdateShape({ kind: "change", checklistId: "c" }), { code: "nothing_to_change" });
    assert.deepEqual(checkChecklistUpdateShape({ kind: "change", checklistId: "c", set: ["s1"], remove: ["s2"] }), {
      code: "set_with_add_or_remove",
    });
    assert.deepEqual(checkChecklistUpdateShape({ kind: "change", checklistId: "c", add: ["s1", "s2"], remove: ["s2", "s2"] }), {
      code: "added_and_removed",
      stampIds: ["s2"],
    });
  });

  it("says every refusal in a sentence that names its stamps the surface's way", () => {
    const label = (id: string) => `st ${id}`;
    assert.match(
      checklistRefusalSentence({ code: "not_on_issue", checklistName: "Basic", issueName: "Grosik", stampIds: ["1", "2"] }, label),
      /"Basic" belongs to the issue "Grosik".*st 1, st 2 are filed under another/
    );
    assert.match(checklistRefusalSentence({ code: "added_and_removed", stampIds: ["9"] }, label), /adds and removes st 9/);
    assert.match(checklistRefusalSentence({ code: "unknown_checklist", checklistId: "x" }, label), /No checklist with id "x"/);
  });
});

describe("how a checklist's stamps move (#3106)", () => {
  it("adds only what it does not hold, removes only what it holds, and reports the rest", () => {
    assert.deepEqual(planChecklistStamps(["a", "b", "c"], { add: ["d", "a", "d"], remove: ["b", "z"] }), {
      remove: ["b"],
      add: ["d"],
      notOnChecklist: ["z"],
    });
  });

  it("reads `set` as the whole content, and writes nothing when it is already the content", () => {
    assert.deepEqual(planChecklistStamps(["a", "b", "c"], { set: ["c", "d", "a"] }), {
      remove: ["b"],
      add: ["d"],
      set: ["c", "d", "a"],
      notOnChecklist: [],
    });
    assert.deepEqual(planChecklistStamps(["a", "b"], { set: ["b", "a"] }), { remove: [], add: [], notOnChecklist: [] });
  });
});

describe("translated names (#3106)", () => {
  it("changes only when a language would read differently", () => {
    assert.equal(translationsChange({ de: "Freimarken" }, undefined), false);
    assert.equal(translationsChange({ de: "Freimarken" }, { de: { name: "Freimarken" } }), false);
    assert.equal(translationsChange({ de: "Freimarken" }, { de: { name: "Dauerserie" } }), true);
    assert.equal(translationsChange({ de: "Freimarken" }, { de: { name: null } }), true);
    assert.equal(translationsChange({}, { de: { name: null } }), false);
  });
});

describe("the warnings (#3106)", () => {
  const on = (checklistId: string, type: "standard" | "specialised", issueId: string | null): ChecklistMembership => ({
    checklistId,
    name: checklistId,
    type,
    issueId,
  });

  it("warns of a stamp put on a second checklist of one type of the same issue, or a second spanning one", () => {
    const membership = new Map([
      ["s1", [on("basic", "standard", "i1"), on("perf", "standard", "i1"), on("shades", "specialised", "i1")]],
      ["s2", [on("t1", "standard", null), on("t2", "standard", null)]],
    ]);
    const warnings = checklistUpdateWarnings(["s1", "s2"], [], membership);
    assert.deepEqual(
      warnings.map((w) => (w.warning === "on_two_checklists" ? [w.stampId, w.type, w.issueId ?? null, w.checklists.map((c) => c.checklistId)] : w)),
      [
        ["s1", "standard", "i1", ["basic", "perf"]],
        ["s2", "standard", null, ["t1", "t2"]],
      ]
    );
  });

  it("does not warn of an issue's checklist beside a spanning one, nor of two types, nor of a stamp the call did not put anywhere", () => {
    const membership = new Map([
      ["s1", [on("basic", "standard", "i1"), on("thematic", "standard", null), on("shades", "specialised", "i1")]],
      ["s3", [on("basic", "standard", "i1"), on("perf", "standard", "i1")]],
    ]);
    assert.deepEqual(checklistUpdateWarnings(["s1"], [], membership), []);
  });

  it("warns of a stamp the call took off that is now on no checklist at all", () => {
    const membership = new Map([["s1", [on("thematic", "standard", null)]]]);
    assert.deepEqual(checklistUpdateWarnings([], ["s1", "s2"], membership), [{ warning: "on_no_checklist", stampId: "s2" }]);
  });
});

describe("a checklist as an entry found it (#3109)", () => {
  const state: ChecklistState = { name: "Basic", type: "standard", names: { de: "Grund", pl: "Podstawowy" }, stampIds: ["s1", "s2", "s3"] };

  it("is the same checklist when its name, type, translated names and stamps in their order are", () => {
    assert.equal(sameChecklistState(state, { ...state, names: { pl: "Podstawowy", de: "Grund" }, stampIds: [...state.stampIds] }), true);
  });

  it("is a changed one when any of them differs — a reordered checklist included", () => {
    assert.equal(sameChecklistState(state, { ...state, name: "Basic set" }), false);
    assert.equal(sameChecklistState(state, { ...state, type: "specialised" }), false);
    assert.equal(sameChecklistState(state, { ...state, names: { de: "Grund" } }), false);
    assert.equal(sameChecklistState(state, { ...state, names: { ...state.names, en: "Basic" } }), false);
    assert.equal(sameChecklistState(state, { ...state, names: { ...state.names, de: "Grundsatz" } }), false);
    assert.equal(sameChecklistState(state, { ...state, stampIds: ["s1", "s2"] }), false);
    assert.equal(sameChecklistState(state, { ...state, stampIds: ["s1", "s2", "s3", "s4"] }), false);
    assert.equal(sameChecklistState(state, { ...state, stampIds: ["s2", "s1", "s3"] }), false);
  });

  it("is not a change in itself: an entry that only carries one names nothing to change", () => {
    assert.deepEqual(checkChecklistUpdateShape({ kind: "change", checklistId: "c", expect: state }), { code: "nothing_to_change" });
    assert.equal(checkChecklistUpdateShape({ kind: "change", checklistId: "c", add: ["s4"], expect: state }), null);
  });

  it("refuses an entry whose checklist is no longer that, by its name", () => {
    assert.equal(
      checklistRefusalSentence({ code: "changed", checklistId: "c", checklistName: "Basic" }, (id) => id),
      '"Basic" is not as it was when this entry was worked out: its name, type, translated names or stamps have changed since. Nothing of this entry was written; read the checklist again and decide anew.'
    );
  });
});
