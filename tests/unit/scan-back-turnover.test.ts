import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { BackTurnover } from "../../src/lib/back-turnover";
import { fitTurnovers, recogniseBackTurnover, type ScannedCard } from "../../src/lib/scan-back-turnover";
import type { Box } from "../../src/lib/scan-boxes";
import { findPieceBoxes } from "../../src/lib/scan-piece-boxes";
import { readScan } from "../../src/lib/scan-side-recognition";

// **Every card here is made up by the test.** The limits were measured on a collector's own scans, which
// are not in the repository; these cards hold the cases those scans settled.

const WAYS: readonly BackTurnover[] = ["in_place", "card_left_right", "card_top_bottom"];
const WIDTH = 8000;
const HEIGHT = 9000;

const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });

/** A stockbook card as one is filled by hand: rows of unlike stamps, the last one short. */
const UNEVEN: readonly Box[] = [
  box(150, 200, 1200, 1400),
  box(1500, 230, 1180, 1400),
  box(2850, 560, 1900, 1050),
  box(4950, 210, 1200, 1420),
  box(180, 2300, 1900, 1050),
  box(2300, 2290, 1900, 1060),
  box(4480, 1950, 1210, 1400),
  box(160, 4100, 1200, 1400),
  box(1560, 4120, 1190, 1400),
];

/** Rows of one stamp, as even as a printed grid. */
const EVEN: readonly Box[] = Array.from({ length: 20 }, (_, i) =>
  box(200 + (i % 5) * 1500, 200 + Math.floor(i / 5) * 2200, 1200, 1400)
);

/** Two covers of unlike width, one above the other. */
const COVERS: readonly Box[] = [box(200, 150, 6000, 4000), box(150, 4600, 7600, 4100)];

/** The card turned over and scanned again. `nudge` is how far each piece is then off its place. */
function turned(front: readonly Box[], way: BackTurnover, nudge = 0): Box[] {
  return front.map((b, i) => ({
    ...b,
    x: (way === "card_left_right" ? WIDTH - b.x - b.w : b.x) + nudge * ((i * 7) % 5 - 2),
    y: (way === "card_top_bottom" ? HEIGHT - b.y - b.h : b.y) + nudge * ((i * 3) % 5 - 2) * 0.3,
  }));
}

const card = (front: readonly Box[], back: readonly Box[]): ScannedCard => ({
  front: { width: WIDTH, height: HEIGHT, boxes: front },
  back: { width: WIDTH, height: HEIGHT, boxes: back },
});

describe("recogniseBackTurnover (#3786)", () => {
  for (const way of WAYS) {
    it(`knows a card turned ${way}, whatever the setting was`, () => {
      const scanned = card(UNEVEN, turned(UNEVEN, way));
      for (const current of WAYS) assert.equal(recogniseBackTurnover([scanned], current), way);
    });
  }

  it("knows stamps turned one by one although none is put back exactly", () => {
    // Up to 100 pixels off at 1200 dpi: two millimetres.
    const scanned = card(UNEVEN, turned(UNEVEN, "in_place", 50));
    assert.equal(recogniseBackTurnover([scanned], "card_left_right"), "in_place");
  });

  it("does not mind where on the glass the card was laid, nor a little tilt", () => {
    const back = turned(UNEVEN, "card_left_right").map((b) => ({
      ...b,
      x: b.x + 900 - 0.045 * b.y,
      y: b.y - 300 + 0.045 * b.x,
    }));
    const scanned = card(UNEVEN, back);
    assert.equal(recogniseBackTurnover([scanned], "in_place"), "card_left_right");
    assert.ok((fitTurnovers(scanned)?.card_left_right ?? -9) > -0.05, "the tilt is taken out");
  });

  it("still knows it when a piece was missed or two were read as one", () => {
    const back = turned(UNEVEN, "card_left_right");
    assert.equal(recogniseBackTurnover([card(UNEVEN.slice(1), back)], "in_place"), "card_left_right");
    const merged = [box(150, 200, 2530, 1430), ...UNEVEN.slice(2)];
    assert.equal(recogniseBackTurnover([card(merged, back)], "in_place"), "card_left_right");
  });

  it("does not tell where the card fits several ways", () => {
    for (const way of WAYS) {
      // Laid by hand, so no way fits exactly, and one always fits a little better than another.
      const back = turned(EVEN, way, 20);
      assert.equal(recogniseBackTurnover([card(EVEN, back)], "in_place"), null);
    }
    const one = UNEVEN.slice(0, 1);
    assert.equal(recogniseBackTurnover([card(one, turned(one, "card_left_right"))], "in_place"), null);
  });

  it("does not tell with no backs, no pieces, or a back of another card", () => {
    assert.equal(recogniseBackTurnover([], "in_place"), null);
    assert.equal(recogniseBackTurnover([card(UNEVEN, [])], "in_place"), null);
    const other = UNEVEN.map((b) => box(HEIGHT - b.y - b.h, b.x, b.h * 1.3, b.w * 0.8));
    assert.equal(recogniseBackTurnover([card(UNEVEN, other)], "in_place"), null);
    // Two of its pieces falling in place by chance are not enough.
    const over = turned(UNEVEN, "card_left_right");
    const chance = other.map((b, i) => (i === 2 || i === 7 ? over[i] : b));
    assert.equal(recogniseBackTurnover([card(UNEVEN, chance)], "in_place"), null);
  });

  it("lets the cards that tell answer for the ones that do not", () => {
    const even = card(EVEN, turned(EVEN, "card_top_bottom"));
    const uneven = card(UNEVEN, turned(UNEVEN, "card_top_bottom"));
    assert.equal(recogniseBackTurnover([even, even, uneven], "in_place"), "card_top_bottom");
  });

  it("does not tell when the cards disagree, but one in many does not decide", () => {
    const over = card(UNEVEN, turned(UNEVEN, "card_left_right"));
    const inPlace = card(UNEVEN, turned(UNEVEN, "in_place"));
    assert.equal(recogniseBackTurnover([over, inPlace], "card_left_right"), null);
    assert.equal(
      recogniseBackTurnover([over, over, over, over, inPlace], "in_place"),
      "card_left_right"
    );
  });

  it("keeps the setting between two ways that pair the same", () => {
    const covers = card(COVERS, turned(COVERS, "in_place"));
    assert.equal(recogniseBackTurnover([covers], "in_place"), "in_place");
    assert.equal(recogniseBackTurnover([covers], "card_left_right"), "card_left_right");
    // Upside down they are not, and that has to change.
    assert.equal(recogniseBackTurnover([covers], "card_top_bottom"), "in_place");
  });
});

type Rgb = readonly [number, number, number];
const CARD: Rgb = [14, 13, 30];
const STRIP_EDGE: Rgb = [95, 95, 125];
const PAPER: Rgb = [236, 224, 200];

class Picture {
  readonly data: Uint8ClampedArray;
  constructor(
    readonly width: number,
    readonly height: number,
    ground: Rgb = CARD
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
    this.rect(0, 0, width, height, ground);
  }
  rect(x: number, y: number, w: number, h: number, [r, g, b]: Rgb): this {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) this.data.set([r, g, b, 255], (yy * this.width + xx) * 4);
    }
    return this;
  }
  /** Every pixel mirrored about the upright axis, as a card turned left to right comes out. */
  mirrored(): Picture {
    const out = new Picture(this.width, this.height);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const from = (y * this.width + x) * 4;
        out.data.set(this.data.subarray(from, from + 4), (y * this.width + this.width - 1 - x) * 4);
      }
    }
    return out;
  }
}

const piecesOn = (picture: Picture) => findPieceBoxes(picture, readScan(picture).card);

describe("findPieceBoxes (#3786)", () => {
  it("finds each piece where it lies, and no dust", () => {
    const picture = new Picture(300, 200)
      .rect(20, 30, 50, 60, PAPER)
      .rect(100, 30, 80, 60, PAPER)
      .rect(250, 150, 6, 6, PAPER);
    assert.deepEqual(piecesOn(picture), [box(20, 30, 50, 60), box(100, 30, 80, 60)]);
  });

  it("does not join a row by the edge of the strip it stands in", () => {
    const picture = new Picture(300, 200)
      .rect(0, 90, 300, 3, STRIP_EDGE)
      .rect(20, 30, 50, 60, PAPER)
      .rect(100, 30, 80, 60, PAPER);
    const found = piecesOn(picture);
    assert.deepEqual(
      found.map((b) => [b.x, b.w]),
      [
        [20, 50],
        [100, 80],
      ]
    );
  });

  it("takes a stamp as dark as the card for one piece, by its margin", () => {
    const picture = new Picture(300, 200).rect(20, 30, 50, 60, PAPER).rect(22, 32, 46, 56, CARD);
    assert.deepEqual(piecesOn(picture), [box(20, 30, 50, 60)]);
  });

  it("looks inside a dark card that has the scanner's light lid around it", () => {
    const picture = new Picture(340, 240, [250, 250, 250])
      .rect(12, 12, 316, 216, CARD)
      .rect(40, 50, 50, 60, PAPER)
      .rect(120, 50, 80, 60, PAPER);
    assert.deepEqual(piecesOn(picture), [box(40, 50, 50, 60), box(120, 50, 80, 60)]);
  });

  it("and the boxes of two pictures tell how the card was turned", () => {
    const front = new Picture(400, 300).rect(0, 92, 400, 2, STRIP_EDGE);
    for (const [x, w] of [[15, 50], [85, 80], [185, 50]]) front.rect(x, 32, w, 60, PAPER);
    for (const [x, w] of [[20, 50], [90, 50]]) front.rect(x, 172, w, 60, PAPER);
    const side = (p: Picture) => ({ width: p.width, height: p.height, boxes: piecesOn(p) });
    const scanned: ScannedCard = { front: side(front), back: side(front.mirrored()) };
    assert.equal(scanned.front.boxes.length, 5);
    assert.equal(recogniseBackTurnover([scanned], "in_place"), "card_left_right");
  });
});
