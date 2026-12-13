import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatRowLabel,
  goalFigures,
  namedFirst,
  parseLadderStep,
  parseScopeLine,
  resolveLineRow,
  splitFormatRow,
  splitTier,
} from "../../src/lib/agent-api/goal-writes";
import { isApiError } from "../../src/lib/agent-api/errors";

// The spellings of the collecting goal writes (#3177): one string per scope line, format row,
// certificate step and condition tier. What a goal may be is the domain's, tested beside it.

function refusal(run: () => unknown): { message: string; accepted?: readonly string[] } {
  try {
    run();
  } catch (error) {
    assert.ok(isApiError(error), `expected an API refusal, got ${String(error)}`);
    return { message: error.message, accepted: error.accepted };
  }
  assert.fail("expected a refusal");
}

describe("a scope line as one string (#3177)", () => {
  it("reads every field", () => {
    assert.deepEqual(
      parseScopeLine("area=Poland; from=1944; to=1960; checklist_kinds=standard, specialised; formats=Horizontal pair or Vertical pair, (single)", 0),
      {
        area: "Poland",
        yearFrom: 1944,
        yearTo: 1960,
        except: false,
        checklistKinds: ["standard", "specialised"],
        formats: ["Horizontal pair or Vertical pair", "(single)"],
      }
    );
  });

  it("leaves out what is not sent: no years, as the goal", () => {
    assert.deepEqual(parseScopeLine("area=Europe; except=true", 1), {
      area: "Europe",
      yearFrom: null,
      yearTo: null,
      except: true,
      checklistKinds: null,
      formats: null,
    });
  });

  it("refuses a line with no area, a year that is not one, or an unknown field, naming the line", () => {
    assert.match(refusal(() => parseScopeLine("from=1944", 2)).message, /^Scope line 3: .*no area/);
    assert.match(refusal(() => parseScopeLine("area=Poland; from=1944s", 0)).message, /"from" is a year/);
    assert.match(refusal(() => parseScopeLine("area=Poland; colour=red", 0)).message, /"colour" is not a field/);
    assert.deepEqual(refusal(() => parseScopeLine("area=Poland; except=maybe", 0)).accepted, ["true", "false"]);
  });
});

describe("a format row as one string (#3177)", () => {
  const known = new Set(["horizontal pair", "vertical pair", "pair or strip"]);
  const isFormat = (name: string) => known.has(name.toLocaleLowerCase());

  it("splits the vocabulary's own spelling on `or`", () => {
    assert.deepEqual(splitFormatRow("Horizontal pair or Vertical pair", isFormat), ["Horizontal pair", "Vertical pair"]);
    assert.deepEqual(splitFormatRow("(single) OR Horizontal pair", isFormat), ["(single)", "Horizontal pair"]);
  });

  it("never splits a name that is one format", () => {
    assert.deepEqual(splitFormatRow("Pair or strip", isFormat), ["Pair or strip"]);
    assert.deepEqual(splitFormatRow("(single)", isFormat), ["(single)"]);
  });

  it("names a row as the vocabulary does", () => {
    const names = new Map([["h", "Horizontal pair"], ["v", "Vertical pair"]]);
    assert.equal(formatRowLabel(["h", "v"], (id) => names.get(id)!), "Horizontal pair or Vertical pair");
    assert.equal(formatRowLabel([null], (id) => id), "(single)");
  });
});

describe("a line naming the goal's format rows (#3177)", () => {
  const names = new Map([["h", "Horizontal pair"], ["v", "Vertical pair"], ["m", "Margin copy"]]);
  const nameOf = (id: string) => names.get(id)!;
  const rows = [{ id: "row-1", formatIds: [null, "m"] }, { formatIds: ["h", "v"] }];

  it("finds a row by its id, its name or any format in it", () => {
    assert.equal(resolveLineRow("row-1", rows, nameOf, 0), 0);
    assert.equal(resolveLineRow("horizontal pair or vertical pair", rows, nameOf, 0), 1);
    assert.equal(resolveLineRow("Vertical pair", rows, nameOf, 0), 1);
    assert.equal(resolveLineRow("(single)", rows, nameOf, 0), 0);
    assert.equal(resolveLineRow("single", rows, nameOf, 0), 0);
  });

  it("refuses a row the goal does not have, listing the rows", () => {
    const { message, accepted } = refusal(() => resolveLineRow("Block of four", rows, nameOf, 1));
    assert.match(message, /^Scope line 2: the goal has no format row “Block of four”/);
    assert.deepEqual(accepted, ["(single) or Margin copy", "Horizontal pair or Vertical pair"]);
  });

  it("refuses a line's formats on a goal of any format", () => {
    assert.match(refusal(() => resolveLineRow("(single)", [], nameOf, 0)).message, /collects any format/);
  });
});

describe("a certificate step and a condition tier (#3177)", () => {
  it("reads a step on its first colon", () => {
    assert.deepEqual(parseLadderStep("1000: Photo certificate, Guarantee"), {
      minValue: 1000,
      statuses: ["Photo certificate", "Guarantee"],
    });
    assert.deepEqual(parseLadderStep(" 1 500.50 :Expertized"), { minValue: 1500.5, statuses: ["Expertized"] });
  });

  it("refuses a step with no colon, no amount or no status", () => {
    assert.match(refusal(() => parseLadderStep("Photo certificate")).message, /not a certificate step/);
    assert.match(refusal(() => parseLadderStep("much: Photo")).message, /"much" is not an amount/);
    assert.match(refusal(() => parseLadderStep("500:")).message, /names no certificate status/);
  });

  it("splits a tier on commas and refuses an empty one", () => {
    assert.deepEqual(splitTier("MNH, MH ,", 0), ["MNH", "MH"]);
    assert.match(refusal(() => splitTier(" , ", 2)).message, /^Tier 3 names no condition/);
  });
});

describe("an order and the figures (#3177)", () => {
  it("puts those named first and keeps the rest in their order", () => {
    assert.deepEqual(namedFirst(["a", "b", "c", "d"], ["c", "a"]), ["c", "a", "b", "d"]);
    assert.deepEqual(namedFirst(["a", "b"], []), ["a", "b"]);
    assert.match(refusal(() => namedFirst(["a", "b"], ["a", "a"])).message, /twice/);
  });

  it("restates the board's counts in the completeness report's statuses", () => {
    assert.deepEqual(
      goalFigures({ positions: 5, stamps: 4, counts: { fine: 1, below_line: 2, without_certificate: 0, missing: 2 } }),
      { positions: 5, stamps: 4, statuses: { fine: 1, below_line: 2, without_certificate: 0, missing: 2 } }
    );
  });
});
