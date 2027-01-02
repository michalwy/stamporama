import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readPerforation, SIDES, type PerforationSides, type Side, type SideReading } from "../../src/lib/scan-perforation";
import { drawStamp, teeth, type DrawnStamp } from "../fixtures/drawn-stamp";

// The reading of a stamp's perforation from its picture (#3805), over stamps drawn with a known one.
// What is held here is the two things the collector asked for: a 10 is never a 13, and a side that
// cannot be read says so.

const PER_MM = 16;

function read(stamp: DrawnStamp, perMm = PER_MM): PerforationSides | null {
  return readPerforation(drawStamp({ ...stamp, perMm }), { x: perMm, y: perMm });
}

const COMB: DrawnStamp = { width: teeth(12, 11.5), height: teeth(14, 11), horizontal: 11.5, vertical: 11 };
/** Four sides struck one at a time: no side's holes meet the corner. */
const LINE: DrawnStamp = {
  width: 21.3,
  height: 26.1,
  horizontal: 12.5,
  vertical: 12.5,
  offsets: { top: 0.3, right: 0.55, bottom: 0.45, left: 0.35 },
};

function assertGauges(got: PerforationSides | null, horizontal: number, vertical: number, within = 0.06): void {
  assert.ok(got, "nothing was read");
  for (const side of SIDES) {
    const reading: SideReading = got.sides[side];
    const wanted = side === "top" || side === "bottom" ? horizontal : vertical;
    assert.ok(typeof reading === "object", `${side} is ${String(reading)}`);
    assert.ok(Math.abs(reading.gauge - wanted) <= within, `${side}: ${reading.gauge} for ${wanted}`);
  }
}

describe("a perforation read off a picture (#3805)", () => {
  it("reads both gauges of a comb-perforated stamp, and its corners on the grid", () => {
    const got = read(COMB);
    assertGauges(got, 11.5, 11);
    assert.ok(got!.corners !== null && got!.corners < 0.13, `corners ${got!.corners}`);
  });

  it("reads the gauges a stamp can have, from 8 to 16", () => {
    for (const [horizontal, vertical] of [[8, 8.5], [10, 10], [13, 13], [14, 14.25], [16, 15.5]]) {
      assertGauges(
        read({
          width: teeth(Math.round(horizontal * 1.1), horizontal),
          height: teeth(Math.round(vertical * 1.3), vertical),
          horizontal,
          vertical,
        }),
        horizontal,
        vertical
      );
    }
  });

  it("finds a line-perforated stamp's corners off the grid", () => {
    const got = read(LINE);
    assertGauges(got, 12.5, 12.5);
    assert.ok(got!.corners !== null && got!.corners > 0.18, `corners ${got!.corners}`);
  });

  it("reads a stamp lying askew along its own edges", () => {
    for (const tilt of [-3, 1.5, 4]) assertGauges(read({ ...COMB, tilt }), 11.5, 11);
  });

  it("reads a stamp cut close, with hardly any background around it", () => {
    assertGauges(read({ ...COMB, margin: 0.05 }), 11.5, 11);
  });

  it("gives the same answer at the resolutions a scan is made at", () => {
    for (const dpi of [200, 300, 600]) assertGauges(read(COMB, dpi / 25.4), 11.5, 11, 0.1);
  });

  it("measures each axis with its own scale", () => {
    // Drawn with square pixels and stated 10% finer down than across: the vertical sides are longer.
    const got = readPerforation(drawStamp({ ...COMB, perMm: PER_MM }), { x: PER_MM, y: PER_MM / 1.1 });
    assertGauges(got, 11.5, 11 / 1.1);
  });

  it("calls the sides of an imperforate stamp straight, and gives them no gauge", () => {
    const got = read({ width: 21, height: 26, horizontal: null, vertical: null });
    assert.deepEqual(got, { sides: { top: "straight", right: "straight", bottom: "straight", left: "straight" }, corners: null });
  });

  it("reads a stamp imperforate on two sides as just that", () => {
    const got = read({ width: teeth(12, 11), height: 26, horizontal: 11, vertical: null });
    assert.equal(got!.sides.left, "straight");
    assert.equal(got!.sides.right, "straight");
    assert.ok(typeof got!.sides.top === "object" && Math.abs(got!.sides.top.gauge - 11) < 0.06);
    assert.equal(got!.corners, null);
  });

  it("refuses a torn side and still reads the others", () => {
    // Torn in a ragged line along the whole top.
    const got = read({ ...COMB, torn: (x, y) => y < 1.4 + 0.9 * Math.sin(x * 0.9) + 0.5 * Math.sin(x * 2.3 + 1) });
    assert.equal(got!.sides.top, "unread");
    for (const side of ["right", "bottom", "left"] as Side[]) assert.ok(typeof got!.sides[side] === "object", side);
    assert.equal(got!.corners, null, "three sides say nothing of the type");
  });

  it("reads a side with a tooth broken off", () => {
    const step = 20 / 11.5;
    const got = read({ ...COMB, torn: (x, y) => y < 0.7 && x > 4 * step && x < 5 * step });
    assertGauges(got, 11.5, 11);
  });

  it("reads nothing where there is no dark background", () => {
    assert.equal(read({ ...COMB, background: 235 }), null, "a white lid");
    assert.equal(read({ ...COMB, margin: -2 }), null, "a cut inside the stamp");
  });

  it("reads nothing off a picture too small to hold a stamp, or without a scale", () => {
    assert.equal(readPerforation({ data: new Uint8Array(30 * 30 * 3), width: 30, height: 30, channels: 3 }, { x: 16, y: 16 }), null);
    assert.equal(readPerforation(drawStamp(COMB), { x: 0, y: 16 }), null);
  });

  it("reads a grey picture as it does a coloured one", () => {
    const colour = drawStamp(COMB);
    const grey = Uint8Array.from({ length: colour.width * colour.height }, (_, i) => colour.data[i * 3]);
    assert.deepEqual(
      readPerforation({ ...colour, data: grey, channels: 1 }, { x: PER_MM, y: PER_MM }),
      readPerforation(colour, { x: PER_MM, y: PER_MM })
    );
  });
});
