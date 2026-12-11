import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MAX_REFS_LISTED, locationRefsAnswer, refWarning } from "../../src/lib/agent-api/copy-edit-reads";
import type { LocationRefUsage } from "../../src/lib/location-ref";

// Filing copies through the agent API (#2985): what an assistant is told about a location's refs
// before it files a run of copies, and the warning a ref outside a stockbook's numbering carries.

const location = { id: "loc1", path: "Cabinet › Stockbook K3" };

describe("a location's refs, as the agent is told them (#2985)", () => {
  it("names a stockbook's first free strips, refilling a gap, and the strip being packed", () => {
    const usage: LocationRefUsage = {
      refs: [
        { ref: "K3-1-1", count: 4 },
        { ref: "K3-1-3", count: 2 },
      ],
      highest: "K3-1-3",
      suggestion: "K3-1-2",
      scheme: { name: "Lighthouse L4", prefix: "K3", stripsPerPage: 4, cardCount: 1 },
    };
    assert.deepEqual(locationRefsAnswer(location, usage, 5), {
      locationId: "loc1",
      location: "Cabinet › Stockbook K3",
      numbering: "stockbook",
      stockbook: { scheme: "Lighthouse L4", prefix: "K3", shape: "K3-page-strip", stripsPerPage: 4, cards: 1 },
      current: "K3-1-3",
      // A card has two pages of four strips: eight strips, two in use, so five of six free fit.
      free: ["K3-1-2", "K3-1-4", "K3-2-1", "K3-2-2", "K3-2-3"],
      refsInUse: 2,
      refs: [
        { ref: "K3-1-1", copies: 4 },
        { ref: "K3-1-3", copies: 2 },
      ],
    });
  });

  it("answers fewer free strips than asked when the stockbook is full", () => {
    const usage: LocationRefUsage = {
      refs: [{ ref: "S-1-1", count: 1 }],
      highest: "S-1-1",
      suggestion: "S-2-1",
      scheme: { name: null, prefix: "S", stripsPerPage: 1, cardCount: 1 },
    };
    const answer = locationRefsAnswer(location, usage, 10);
    assert.deepEqual(answer.free, ["S-2-1"]);
    assert.equal(answer.stockbook?.scheme, undefined, "a location's own numbers have no scheme name");
  });

  it("counts on from a running counter's next card", () => {
    const usage: LocationRefUsage = {
      refs: [{ ref: "A146", count: 3 }],
      highest: "A146",
      suggestion: "A147",
      scheme: null,
    };
    const answer = locationRefsAnswer(location, usage, 3);
    assert.equal(answer.numbering, "counter");
    assert.equal(answer.stockbook, undefined);
    assert.deepEqual(answer.free, ["A147", "A148", "A149"]);
    assert.equal(answer.current, "A146");
  });

  it("lists at most the cap of refs in use, and states the full count", () => {
    const refs = Array.from({ length: MAX_REFS_LISTED + 5 }, (_, i) => ({ ref: `A${i + 1}`, count: 1 }));
    const answer = locationRefsAnswer(location, { refs, highest: null, suggestion: null, scheme: null }, 1);
    assert.equal(answer.refs.length, MAX_REFS_LISTED);
    assert.equal(answer.refsInUse, MAX_REFS_LISTED + 5);
    assert.deepEqual(answer.free, [], "a location with no counter to count from names none");
    assert.equal(answer.current, undefined);
  });
});

describe("a ref outside a stockbook's numbering (#2985)", () => {
  const scheme = { name: "Lighthouse L4", prefix: "K3", stripsPerPage: 4, cardCount: null };

  it("is warned about, never refused", () => {
    assert.equal(refWarning("K3-2-4", scheme), null);
    assert.match(refWarning("K3-2-9", scheme)!, /does not fit Lighthouse L4: a page has 4 strips/);
    assert.match(refWarning("A147", scheme)!, /does not read as/);
  });

  it("is not a question without a ref or a stockbook", () => {
    assert.equal(refWarning(null, scheme), null);
    assert.equal(refWarning("A147", null), null);
  });
});
