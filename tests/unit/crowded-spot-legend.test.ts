import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CrowdedSpotLegend } from "../../src/app/c/[collectionSlug]/shared/crowded-spot-legend";
import type { PackingListGroup } from "../../src/lib/packing-list";

// The one-line legend of the ⚠ on a packing list's lines (#3683).

function legend(...lookAlikes: number[][]): string {
  const groups = lookAlikes.map((own) => ({ rows: [{ lookAlikes: [] }, { lookAlikes: own }] }));
  return renderToStaticMarkup(createElement(CrowdedSpotLegend, { groups: groups as unknown as PackingListGroup[] }));
}

describe("the legend of the packing list's warning sign (#3683)", () => {
  it("says what the sign means while any line is marked", () => {
    assert.match(legend([], [456]), /Another copy of the same stamp, not in this sale, is on this ref/);
  });

  it("is absent when no line is marked", () => {
    assert.equal(legend([], []), "");
  });
});
