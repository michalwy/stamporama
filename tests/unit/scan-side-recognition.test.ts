import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  measurePieces,
  pieceSide,
  recogniseScanSide,
  sideOfPieces,
  type PieceMeasure,
  type RecognisedSide,
} from "../../src/lib/scan-side-recognition";

// **Every picture here is drawn by the test.** The limits were fitted on a collector's own scans, which
// are not in the repository; these drawings hold the cases those scans settled, so a change to a limit
// that loses one of them is seen here. They prove the rules, not the accuracy.

type Rgb = readonly [number, number, number];

const BLACK_CARD: Rgb = [16, 15, 20];
const GUM: Rgb = [236, 224, 200];
const GREEN_INK: Rgb = [40, 110, 70];
const RED_INK: Rgb = [200, 40, 50];

class Sheet {
  readonly data: Uint8ClampedArray;
  constructor(
    readonly width: number,
    readonly height: number,
    card: Rgb = BLACK_CARD
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
    this.rect(0, 0, width, height, card);
  }

  rect(x: number, y: number, w: number, h: number, [r, g, b]: Rgb): this {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        this.data.set([r, g, b, 255], (yy * this.width + xx) * 4);
      }
    }
    return this;
  }

  /** A stamp's front: paper, and a design of fine lines inside its margin. */
  front(x: number, y: number, w: number, h: number, ink: Rgb, paper: Rgb = GUM): this {
    this.rect(x, y, w, h, paper);
    for (let yy = y + 6; yy < y + h - 6; yy++) {
      for (let xx = x + 6; xx < x + w - 6; xx++) {
        if ((xx + yy) % 4 < 2) this.rect(xx, yy, 1, 1, ink);
      }
    }
    return this;
  }
}

/** A card of twelve pieces, each drawn by `draw`. */
function cardOf(draw: (sheet: Sheet, x: number, y: number, i: number) => void, card?: Rgb): Sheet {
  const sheet = new Sheet(260, 260, card);
  for (let i = 0; i < 12; i++) draw(sheet, 15 + (i % 4) * 60, 15 + Math.floor(i / 4) * 80, i);
  return sheet;
}

const backs = (card?: Rgb, paper: Rgb = GUM) =>
  cardOf((s, x, y) => s.rect(x, y, 45, 60, paper), card);

describe("recogniseScanSide (#3778)", () => {
  it("knows a card of fronts, in one colour or several", () => {
    assert.equal(
      recogniseScanSide(cardOf((s, x, y) => s.front(x, y, 45, 60, GREEN_INK))),
      "front"
    );
    assert.equal(
      recogniseScanSide(cardOf((s, x, y, i) => s.front(x, y, 45, 60, i % 2 ? RED_INK : GREEN_INK))),
      "front"
    );
  });

  it("knows a card of backs, whatever their paper", () => {
    assert.equal(recogniseScanSide(backs()), "back");
    assert.equal(recogniseScanSide(backs(BLACK_CARD, [250, 250, 248])), "back");
    assert.equal(recogniseScanSide(backs(BLACK_CARD, [240, 210, 40])), "back");
    assert.equal(recogniseScanSide(backs(BLACK_CARD, [150, 140, 120])), "back");
  });

  it("knows hinged backs: a patch of slightly other paper is not print", () => {
    const hinged = cardOf((s, x, y) =>
      s.rect(x, y, 45, 60, GUM).rect(x + 14, y + 8, 16, 14, [222, 206, 176])
    );
    assert.equal(recogniseScanSide(hinged), "back");
  });

  it("knows both on a light card", () => {
    const light: Rgb = [250, 250, 250];
    const dark: Rgb = [180, 160, 120];
    assert.equal(recogniseScanSide(backs(light, dark)), "back");
    assert.equal(
      recogniseScanSide(cardOf((s, x, y) => s.front(x, y, 45, 60, GREEN_INK, dark), light)),
      "front"
    );
  });

  it("looks inside a dark card with the light scanner lid around it", () => {
    const withLid = (draw: (s: Sheet, x: number, y: number) => void) => {
      const sheet = new Sheet(300, 300, [240, 240, 240]).rect(12, 12, 276, 276, BLACK_CARD);
      for (let i = 0; i < 12; i++) draw(sheet, 35 + (i % 4) * 60, 30 + Math.floor(i / 4) * 80);
      return sheet;
    };
    assert.equal(recogniseScanSide(withLid((s, x, y) => s.rect(x, y, 45, 60, GUM))), "back");
    assert.equal(recogniseScanSide(withLid((s, x, y) => s.front(x, y, 45, 60, GREEN_INK))), "front");
  });

  it("knows the address side of a cover by the stamp on it, and its back by the calm paper", () => {
    const envelope: Rgb = [200, 160, 110];
    const cover = new Sheet(400, 300).rect(20, 20, 360, 260, envelope);
    assert.equal(recogniseScanSide(cover, 0.5), "back");
    assert.equal(recogniseScanSide(cover.front(310, 30, 55, 65, RED_INK, [215, 70, 80]), 0.5), "front");
  });

  it("is not sure of a card with nothing on it, of one it cannot see, or of a mixed one", () => {
    assert.equal(recogniseScanSide(new Sheet(200, 200)), "unsure");
    assert.equal(recogniseScanSide(new Sheet(4, 4)), "unsure");
    // Cream backs on a cream page: there is nothing to tell them from it.
    assert.equal(recogniseScanSide(backs([238, 228, 206])), "unsure");
    const mixed = cardOf((s, x, y, i) =>
      i % 2 ? s.rect(x, y, 45, 60, GUM) : s.front(x, y, 45, 60, GREEN_INK)
    );
    assert.equal(recogniseScanSide(mixed), "unsure");
  });

  it("measures every piece once", () => {
    assert.equal(measurePieces(backs()).length, 12);
  });
});

describe("pieceSide (#3778)", () => {
  const piece = (over: Partial<PieceMeasure>): PieceMeasure => ({
    printed: 0,
    coloured: 0,
    detail: 3,
    lightness: 88,
    longEdge: 60,
    ...over,
  });

  it("is not sure of a postcard's single-colour picture side, but is of a stamp printed the same", () => {
    const picture = { printed: 0.55, coloured: 0, detail: 20 };
    assert.equal(pieceSide(piece({ ...picture, longEdge: 600 }), 0.25), "unsure");
    assert.equal(pieceSide(piece(picture), 0.4), "front");
    assert.equal(pieceSide(piece({ ...picture, longEdge: 600 }), null), "front");
  });

  it("is not sure of one stamp-sized piece with a coloured patch on calm paper: it may be a hinge", () => {
    const patch = { printed: 0.08, coloured: 0.05, detail: 3 };
    assert.equal(pieceSide(piece(patch), 0.4), "unsure");
    assert.equal(pieceSide(piece({ ...patch, longEdge: 600 }), 0.25), "front");
  });

  it("is not sure of a stamp printed in the shade of its own paper", () => {
    assert.equal(pieceSide(piece({ printed: 0.03, detail: 11, lightness: 60 }), null), "unsure");
    assert.equal(pieceSide(piece({ printed: 0.03, detail: 8, lightness: 60 }), null), "back");
  });

  it("is not sure of writing on light paper, and takes an overprint on dark paper for a front", () => {
    const lines = { printed: 0.16, coloured: 0.001, detail: 14 };
    assert.equal(pieceSide(piece({ ...lines, lightness: 86 }), null), "unsure");
    assert.equal(pieceSide(piece({ ...lines, lightness: 50 }), null), "front");
  });
});

describe("sideOfPieces (#3778)", () => {
  const votes = (front: number, back: number, unsure: number): RecognisedSide[] => [
    ...Array<RecognisedSide>(front).fill("front"),
    ...Array<RecognisedSide>(back).fill("back"),
    ...Array<RecognisedSide>(unsure).fill("unsure"),
  ];

  it("follows the pieces that agree, past a few that do not", () => {
    assert.equal(sideOfPieces(votes(20, 1, 3)), "front");
    assert.equal(sideOfPieces(votes(1, 20, 3)), "back");
  });

  it("is not sure when they split, or when most of them say nothing", () => {
    assert.equal(sideOfPieces(votes(5, 5, 0)), "unsure");
    assert.equal(sideOfPieces(votes(1, 0, 4)), "unsure");
    assert.equal(sideOfPieces([]), "unsure");
  });
});
