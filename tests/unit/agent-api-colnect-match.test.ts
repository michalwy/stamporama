import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MATCH_CANDIDATES,
  classifyColnectMatches,
  parseColnectCodes,
  summarizeColnectMatches,
  type AgentColnectMatchStamp,
  type ColnectMatchInput,
} from "../../src/lib/agent-api/colnect-ids";

// The pure half of `match_colnect_ids` (#3042): how an entry's codes are read and how the Colnect
// matcher's decision becomes the answer. Driven end to end in
// `tests/integration/agent-api-colnect-match.test.ts`.

const describeStamp = (stampId: string): AgentColnectMatchStamp => ({ stampId, stampNo: 1, catalogNumbers: [] });

function input(index: number, colnectId: string, decision: ColnectMatchInput["decision"], extra: Partial<ColnectMatchInput> = {}): ColnectMatchInput {
  return { index, colnectId, decision, refs: [], unread: [], ...extra };
}

describe("parseColnectCodes", () => {
  it("reads Colnect's codes at their first colon, as the list import does, and a space without one", () => {
    assert.deepEqual(parseColnectCodes("Mi:PL 301, Sn:PL 250, Gz :PL 12"), {
      codes: [
        { catalog: "Mi", number: "PL 301" },
        { catalog: "Sn", number: "PL 250" },
        { catalog: "Gz", number: "PL 12" },
      ],
      unread: [],
    });
    assert.deepEqual(parseColnectCodes("Mi PL 301"), { codes: [{ catalog: "Mi", number: "PL 301" }], unread: [] });
    assert.deepEqual(parseColnectCodes("Col:NR 1954.02.06-01"), { codes: [{ catalog: "Col", number: "NR 1954.02.06-01" }], unread: [] });
  });

  it("hands back a code it cannot read rather than guessing", () => {
    assert.deepEqual(parseColnectCodes("301, Mi:, , Mi:PL 5"), { codes: [{ catalog: "Mi", number: "PL 5" }], unread: ["301", "Mi:"] });
  });
});

describe("classifyColnectMatches", () => {
  it("answers each decision of the matcher", () => {
    const rows = classifyColnectMatches(
      [
        input(0, "1", { status: "auto", stampId: "a", alreadySet: false }),
        input(1, "2", { status: "auto", stampId: "b", alreadySet: true }),
        input(2, "3", { status: "needs-confirm", reason: "existing-different", candidateStampIds: ["c"] }),
        input(3, "4", { status: "needs-confirm", reason: "multiple-candidates", candidateStampIds: ["d1", "d2"] }),
        input(4, "5", { status: "needs-confirm", reason: "partial-conflict", candidateStampIds: ["e"] }, {
          refs: [
            { catalog: "Mi", number: "PL 5", status: "matched" },
            { catalog: "Fi", number: "501", status: "conflict" },
            { catalog: "Sn", number: "PL 9", status: "unmapped" },
          ],
        }),
        input(5, "6", { status: "skipped", reason: "no-candidates" }, { unread: ["301"] }),
        input(6, "7", { status: "skipped", reason: "unresolved-refs" }),
      ],
      new Map(),
      describeStamp
    );
    assert.deepEqual(
      rows.map((row) => [row.status, "reason" in row ? row.reason : undefined]),
      [
        ["match", undefined],
        ["already_linked", undefined],
        ["conflict", "stamp_has_other_id"],
        ["conflict", "several_stamps"],
        ["conflict", "numbers_disagree"],
        ["miss", "no_stamp"],
        ["miss", "no_known_catalogue"],
      ]
    );
    const disagree = rows[4] as { disagreeing?: string[]; unmapped?: string[] };
    assert.deepEqual(disagree.disagreeing, ["Fi:501"]);
    assert.deepEqual(disagree.unmapped, ["Sn:PL 9"]);
    assert.deepEqual((rows[5] as { unread?: string[] }).unread, ["301"]);
  });

  it("makes a match on an ID another stamp carries a conflict, naming the holder", () => {
    const [row] = classifyColnectMatches(
      [input(0, "9", { status: "auto", stampId: "a", alreadySet: false })],
      new Map([["9", ["g"]]]),
      describeStamp
    );
    assert.equal(row.status, "conflict");
    assert.equal((row as { reason?: string }).reason, "id_used_elsewhere");
    assert.deepEqual((row as { heldBy?: AgentColnectMatchStamp[] }).heldBy?.map((s) => s.stampId), ["g"]);
  });

  it("answers the second of two entries with one ID, or reaching one stamp, as a conflict naming the first", () => {
    const rows = classifyColnectMatches(
      [
        input(0, "1", { status: "auto", stampId: "a", alreadySet: false }),
        input(1, "1", { status: "auto", stampId: "b", alreadySet: false }),
        input(2, "2", { status: "auto", stampId: "a", alreadySet: false }),
      ],
      new Map(),
      describeStamp
    );
    assert.deepEqual(
      rows.map((row) => [row.status, (row as { reason?: string }).reason, (row as { earlierIndex?: number }).earlierIndex]),
      [
        ["match", undefined, undefined],
        ["conflict", "repeated_id", 0],
        ["conflict", "stamp_matched_twice", 0],
      ]
    );
  });

  it("lists at most a handful of candidates, and counts them all", () => {
    const ids = Array.from({ length: MAX_MATCH_CANDIDATES + 3 }, (_, i) => `s${i}`);
    const [row] = classifyColnectMatches(
      [input(0, "1", { status: "needs-confirm", reason: "multiple-candidates", candidateStampIds: ids })],
      new Map(),
      describeStamp
    );
    const several = row as { candidates?: unknown[]; candidateCount?: number };
    assert.equal(several.candidates?.length, MAX_MATCH_CANDIDATES);
    assert.equal(several.candidateCount, ids.length);
  });
});

describe("summarizeColnectMatches", () => {
  it("counts every status, a zero stated", () => {
    const summary = summarizeColnectMatches(true, [
      { index: 0, colnectId: "1", status: "written" },
      { index: 1, colnectId: "2", status: "miss", reason: "no_stamp" },
      { index: 2, status: "refused", reason: "x", entry: "y" },
    ]);
    assert.deepEqual(
      { ...summary, entries: undefined },
      { applied: true, matches: 1, written: 1, alreadyLinked: 0, conflicts: 0, misses: 1, refused: 1, entries: undefined }
    );
  });
});
