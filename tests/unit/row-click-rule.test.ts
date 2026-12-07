import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  clickIsTheRowsRule,
  type RowClickNode,
} from "../../src/lib/row-click-rule";

/** A tiny element tree: a tag, an optional overlay flag, a parent. `matches` understands the tags
 *  `ROW_CONTROL` lists, which is all the rule asks of it. */
class FakeNode implements RowClickNode {
  constructor(
    readonly tag: string,
    readonly parentElement: FakeNode | null,
    readonly overlay = false,
  ) {}
  matches(selector: string): boolean {
    return selector.split(",").some((part) => part.trim() === this.tag);
  }
}

function tree() {
  const page = new FakeNode("main", null);
  const row = new FakeNode("div", page);
  const cell = new FakeNode("span", row);
  const priceCell = new FakeNode("div", row);
  const input = new FakeNode("input", priceCell);
  const popover = new FakeNode("div", row, true);
  const popoverText = new FakeNode("span", popover);
  const outside = new FakeNode("div", page);
  const contains = (node: RowClickNode) => {
    for (let el: RowClickNode | null = node; el; el = el.parentElement)
      if (el === row) return true;
    return false;
  };
  const isOverlay = (node: RowClickNode) => (node as FakeNode).overlay;
  return {
    row,
    cell,
    input,
    priceCell,
    popoverText,
    outside,
    contains,
    isOverlay,
  };
}

describe("clickIsTheRowsRule (#1591, #2865)", () => {
  it("opens on a plain click on the row", () => {
    const t = tree();
    assert.equal(
      clickIsTheRowsRule({
        ...t,
        releaseTarget: t.cell,
        pressTarget: t.cell,
        textSelected: false,
      }),
      true,
    );
  });

  it("does not open when the press began in an input and the release ended on the row (#2865)", () => {
    const t = tree();
    // The browser fires `click` on the common ancestor — the row — and an input's selection is not
    // in `window.getSelection()`, so nothing but the press tells it apart.
    assert.equal(
      clickIsTheRowsRule({
        ...t,
        releaseTarget: t.row,
        pressTarget: t.input,
        textSelected: false,
      }),
      false,
    );
    assert.equal(
      clickIsTheRowsRule({
        ...t,
        releaseTarget: t.priceCell,
        pressTarget: t.input,
        textSelected: false,
      }),
      false,
    );
  });

  it("does not open when the press began in an overlay the row drew", () => {
    const t = tree();
    assert.equal(
      clickIsTheRowsRule({
        ...t,
        releaseTarget: t.cell,
        pressTarget: t.popoverText,
        textSelected: false,
      }),
      false,
    );
  });

  it("does not open when the press began outside the row", () => {
    const t = tree();
    assert.equal(
      clickIsTheRowsRule({
        ...t,
        releaseTarget: t.cell,
        pressTarget: t.outside,
        textSelected: false,
      }),
      false,
    );
  });

  it("does not open on a click on a control, in an overlay, or ending a text selection", () => {
    const t = tree();
    assert.equal(
      clickIsTheRowsRule({
        ...t,
        releaseTarget: t.input,
        pressTarget: t.input,
        textSelected: false,
      }),
      false,
    );
    assert.equal(
      clickIsTheRowsRule({
        ...t,
        releaseTarget: t.popoverText,
        pressTarget: t.popoverText,
        textSelected: false,
      }),
      false,
    );
    assert.equal(
      clickIsTheRowsRule({
        ...t,
        releaseTarget: t.cell,
        pressTarget: t.cell,
        textSelected: true,
      }),
      false,
    );
    assert.equal(
      clickIsTheRowsRule({
        ...t,
        releaseTarget: t.outside,
        pressTarget: t.outside,
        textSelected: false,
      }),
      false,
    );
  });

  it("judges only the release when the click had no press of its own", () => {
    const t = tree();
    assert.equal(
      clickIsTheRowsRule({
        ...t,
        releaseTarget: t.cell,
        pressTarget: null,
        textSelected: false,
      }),
      true,
    );
  });
});
