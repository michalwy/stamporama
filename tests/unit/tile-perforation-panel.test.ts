import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PerforationWarning,
  TilePerforationPanel,
  TilesPerforationPanel,
} from "../../src/app/c/[collectionSlug]/shared/tile-perforation-panel";
import type { TilePerforation } from "../../src/lib/tile-perforation";

// What the identify screens draw of a tile's perforation (#3806): the value with its type, one row per
// ticked tile, the warning when they differ, and the way to correct each.

const gauge = (horizontal: number, vertical: number): TilePerforation => ({
  kind: "gauge",
  horizontal: { kind: "gauge", gauge: horizontal, sure: true },
  vertical: { kind: "gauge", gauge: vertical, sure: true },
  type: "comb_or_harrow",
});
const CORRECTED: TilePerforation = {
  kind: "corrected",
  text: "11½ x 12",
  value: { kind: "gauge", horizontal: 11.5, vertical: 12 },
};

/** The words on screen, in order, tags dropped. */
const wordsOf = (markup: string) =>
  markup.replace(/<[^>]*>/g, "|").replace(/&#x27;|’/g, "'").split("|").map((s) => s.trim()).filter(Boolean);

const one = (props: Partial<ComponentProps<typeof TilePerforationPanel>> & { perforation: TilePerforation }) =>
  wordsOf(
    renderToStaticMarkup(
      createElement(TilePerforationPanel, {
        gauge: null,
        disabled: false,
        onMeasure: () => {},
        onCorrect: () => {},
        ...props,
      })
    )
  );

const several = (...perforations: (TilePerforation | null)[]) =>
  wordsOf(
    renderToStaticMarkup(
      createElement(TilesPerforationPanel, {
        tiles: perforations.map((perforation, i) => ({ id: String(i), front: null, perforation })),
        disabled: false,
        onCorrect: () => {},
        onTakeOut: () => {},
      })
    )
  );

describe("one tile's perforation", () => {
  it("is the value, its type and what was measured", () => {
    assert.deepEqual(one({ perforation: gauge(13.9, 14.1) }), [
      "Perforation", "14 × 14", "comb or harrow", "read from the scan: 13.9 × 14.1", "Correct…",
    ]);
  });

  it("offers the viewer's tool where nothing could be read, and keeps what that measured", () => {
    assert.ok(one({ perforation: { kind: "unreadable" } }).includes("Measure by hand"));
    assert.ok(!one({ perforation: { kind: "unreadable" }, onMeasure: undefined }).includes("Measure by hand"));
    const measured = one({ perforation: { kind: "unreadable" }, gauge: 13.8 });
    assert.ok(measured.includes("Keep the measured 13¾…"));
    assert.ok(!measured.includes("Measure by hand"));
  });

  it("offers the way back from a correction", () => {
    assert.deepEqual(one({ perforation: CORRECTED }), [
      "Perforation", "11½ x 12", "corrected by hand", "Back to the scan's reading", "Correct…",
    ]);
  });
});

describe("several tiles' perforations", () => {
  it("are a row each, without a warning while they agree", () => {
    const words = several(gauge(11.5, 11.25), gauge(11.25, 11));
    assert.ok(words.includes("#1") && words.includes("11½ × 11¼") && words.includes("#2") && words.includes("11¼ × 11"));
    assert.ok(!words.some((w) => /different perforations/.test(w)));
    assert.ok(!words.includes("Take out of this run"));
  });

  it("warn above the rows when they differ, and only the one standing out can be taken out", () => {
    const words = several(gauge(14, 14), gauge(11.5, 11.25), gauge(11.25, 11));
    assert.equal(words[0], "These tiles have different perforations");
    assert.equal(
      words[1],
      "#1 reads 14 × 14, #2 and #3 read about 11½ × 11¼. They may be different variants of the stamp."
    );
    assert.equal(words.filter((w) => w === "Take out of this run").length, 1);
  });

  it("keep each tile's own number where one has no front", () => {
    const words = several(null, gauge(14, 14), gauge(11, 11));
    assert.ok(!words.includes("#1"));
    assert.match(words[1], /^#2 reads 14 × 14, #3 reads 11 × 11\./);
  });

  it("are one line where the scans were never measured, and nothing where there is no front", () => {
    const unmeasured: TilePerforation = { kind: "unmeasured", reason: "no_scale" };
    assert.deepEqual(several(unmeasured, unmeasured), [
      "Perforation: not measured, the scan has no known resolution.",
    ]);
    assert.deepEqual(several(null, null), []);
  });
});

describe("the warning on its own", () => {
  it("is nothing for one group", () => {
    const groups = [{ tileIds: ["a", "b"], text: "14 × 14" }];
    assert.equal(renderToStaticMarkup(createElement(PerforationWarning, { groups, nameOf: () => "#1" })), "");
  });
});
