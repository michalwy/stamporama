import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ANNOTATION_STYLE,
  DEFAULT_SNAPSHOT_TITLE,
  MAX_SNAPSHOT_MARKS,
  MIN_SNAPSHOT_EDGE,
  NO_MARKS,
  annotationAt,
  annotationFromDrag,
  changeMarks,
  markPrimitives,
  parseAnnotationStyle,
  parseSnapshotRequest,
  readStoredAnnotationStyle,
  restyleMark,
  rulerTicks,
  styleFieldsOf,
  snapshotOutputSize,
  snapshotOverlaySvg,
  snapshotRegion,
  textMarkAt,
  undoMarks,
  type Annotation,
  type AnnotationStyle,
  type Primitive,
} from "../../src/lib/annotations";

// Marking a detail and keeping it as a photo (#674, #1300). The live marks and the burnt-in ones are
// drawn from the same primitives in the same frame, so the arithmetic that moves a shape from the
// picture into the snapshot — and sizes it as it looked on screen — is the one place a circle could
// land beside the flaw it was drawn around, or a line come out thinner than it was drawn.

const D = DEFAULT_ANNOTATION_STYLE;
const YELLOW: AnnotationStyle = { colour: "yellow", thickness: 3, fontSize: 24 };

const VALID = {
  photoId: "photo-1",
  region: { x: 10, y: 20, w: 100, h: 50 },
  marks: [
    { kind: "ellipse", a: { x: 20, y: 30 }, b: { x: 60, y: 50 }, style: YELLOW },
    { kind: "distance", a: { x: 10, y: 20 }, b: { x: 110, y: 20 }, label: "4.23 mm at 1200 dpi", style: D },
    { kind: "rulerMark", a: { x: 10, y: 60 }, b: { x: 110, y: 60 }, scale: { x: 1200, y: 1200 }, style: D },
    { kind: "text", at: { x: 30, y: 30 }, text: " Plate flaw ", style: { ...YELLOW, colour: "red" } },
  ],
  title: "  Plate flaw  ",
  viewScale: 2,
};

const PLACE_ON_SCREEN = { origin: { x: 0, y: 0 }, scale: 1, screen: 1 };

describe("annotations (#674)", () => {
  it("makes a mark only from a drag that drew something", () => {
    assert.equal(annotationFromDrag("ellipse", { x: 5, y: 5 }, { x: 5, y: 5 }, D), null);
    // A ring needs both a width and a height — a flat drag is a line, not a circle of nothing.
    assert.equal(annotationFromDrag("ellipse", { x: 5, y: 5 }, { x: 30, y: 5 }, D), null);
    assert.deepEqual(annotationFromDrag("line", { x: 5, y: 5 }, { x: 30, y: 5 }, YELLOW), {
      kind: "line",
      a: { x: 5, y: 5 },
      b: { x: 30, y: 5 },
      style: YELLOW,
    });
  });

  it("keeps the part of the picture on screen, clamped to the picture", () => {
    // Scale 2, the picture's top-left at (−40, −20) on screen: the viewport's corner is (20, 10) on
    // the picture and its far corner, 400 × 300 later, is (220, 160).
    const view = { scale: 2, offsetX: -40, offsetY: -20 };
    assert.deepEqual(
      snapshotRegion(view, { width: 1000, height: 1000 }, { width: 400, height: 300 }),
      { x: 20, y: 10, w: 200, h: 150 }
    );
    // Panned past the edge: the empty panel is not part of the picture.
    assert.deepEqual(
      snapshotRegion({ scale: 1, offsetX: 100, offsetY: 0 }, { width: 200, height: 200 }, { width: 400, height: 300 }),
      { x: 0, y: 0, w: 200, h: 200 }
    );
    // Nothing of the picture visible at all.
    assert.equal(
      snapshotRegion({ scale: 1, offsetX: 500, offsetY: 0 }, { width: 200, height: 200 }, { width: 400, height: 300 }),
      null
    );
  });

  it("reads a request field by field and names an untitled snapshot", () => {
    const parsed = parseSnapshotRequest(VALID);
    assert.ok(parsed);
    assert.equal(parsed.title, "Plate flaw");
    assert.equal(parsed.marks.length, 4);
    assert.deepEqual(parsed.marks[3], {
      kind: "text",
      at: { x: 30, y: 30 },
      text: "Plate flaw",
      style: { ...YELLOW, colour: "red" },
    });
    // Each mark keeps its own style through the request (#1342).
    assert.deepEqual(
      parsed.marks.map((m) => m.style.colour),
      ["yellow", "white", "white", "red"]
    );
    assert.equal(parsed.viewScale, 2);
    assert.equal(parseSnapshotRequest({ ...VALID, title: "   " })?.title, DEFAULT_SNAPSHOT_TITLE);
    assert.equal(parseSnapshotRequest({ ...VALID, title: undefined })?.title, DEFAULT_SNAPSHOT_TITLE);
  });

  it("refuses anything that is not a request", () => {
    assert.equal(parseSnapshotRequest(null), null);
    assert.equal(parseSnapshotRequest({ ...VALID, photoId: "" }), null);
    assert.equal(parseSnapshotRequest({ ...VALID, region: { x: 1.5, y: 0, w: 10, h: 10 } }), null);
    assert.equal(parseSnapshotRequest({ ...VALID, region: { x: -1, y: 0, w: 10, h: 10 } }), null);
    assert.equal(parseSnapshotRequest({ ...VALID, region: { x: 0, y: 0, w: 2, h: 10 } }), null);
    const withMark = (mark: Record<string, unknown>) => parseSnapshotRequest({ ...VALID, marks: [{ style: D, ...mark }] });
    assert.equal(withMark({ kind: "star", a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }), null);
    // A measurement never travels without its figure, and so never without its scale.
    assert.equal(withMark({ kind: "distance", a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }), null);
    // …and a ruler mark never without the scale it was drawn at (#1300).
    assert.equal(withMark({ kind: "rulerMark", a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }), null);
    assert.equal(withMark({ kind: "rulerMark", a: { x: 0, y: 0 }, b: { x: 1, y: 1 }, dpi: 1200 }), null);
    assert.equal(
      withMark({ kind: "rulerMark", a: { x: 0, y: 0 }, b: { x: 1, y: 1 }, scale: { x: 1200, y: 12 } }),
      null
    );
    // A note of nothing is not a note.
    assert.equal(withMark({ kind: "text", at: { x: 0, y: 0 }, text: "  " }), null);
    assert.equal(withMark({ kind: "line", a: { x: Number.NaN, y: 0 }, b: { x: 1, y: 1 } }), null);
    const many = Array.from({ length: MAX_SNAPSHOT_MARKS + 1 }, () => VALID.marks[0]);
    assert.equal(parseSnapshotRequest({ ...VALID, marks: many }), null);
    // Every mark's style is one the viewer could have drawn (#1342), and the zoom a zoom.
    const line = { kind: "line", a: { x: 0, y: 0 }, b: { x: 1, y: 1 } };
    assert.ok(withMark(line));
    assert.equal(withMark({ ...line, style: undefined }), null);
    assert.equal(withMark({ ...line, style: { ...D, colour: "#ff00ff" } }), null);
    assert.equal(withMark({ ...line, style: { ...D, thickness: 4 } }), null);
    assert.equal(parseSnapshotRequest({ ...VALID, viewScale: 0 }), null);
    assert.equal(parseSnapshotRequest({ ...VALID, viewScale: "2" }), null);
  });

  it("renders at the source's size, enlarged to a legible minimum and capped", () => {
    // 1200 source pixels across a 1200 × 600 region: kept as it is.
    assert.deepEqual(snapshotOutputSize({ w: 1200, h: 600 }, { width: 1200, height: 600 }, 2500), {
      width: 1200,
      height: 600,
    });
    // A deep zoom, 80 × 40 source pixels: enlarged to the minimum, aspect kept.
    assert.deepEqual(snapshotOutputSize({ w: 80, h: 40 }, { width: 80, height: 40 }, 2500), {
      width: MIN_SNAPSHOT_EDGE,
      height: MIN_SNAPSHOT_EDGE / 2,
    });
    // A whole card: capped.
    assert.deepEqual(snapshotOutputSize({ w: 9000, h: 3000 }, { width: 9000, height: 3000 }, 2500), {
      width: 2500,
      height: 833,
    });
  });

  it("draws each mark where it was placed, relative to the region kept", () => {
    const svg = snapshotOverlaySvg(
      [
        { kind: "ellipse", a: { x: 20, y: 30 }, b: { x: 60, y: 50 }, style: D },
        { kind: "line", a: { x: 10, y: 20 }, b: { x: 110, y: 70 }, style: D },
      ],
      { x: 10, y: 20, w: 100, h: 50 },
      { width: 200, height: 100 },
      2
    );
    // The ring spans (20,30)–(60,50) on the picture, which is (10,10)–(50,30) in the region and
    // twice that in a snapshot drawn at double size: centre (60, 40), radii 40 and 20.
    assert.match(svg, /<ellipse cx="60" cy="40" rx="40" ry="20"/);
    // The line runs corner to corner of the region.
    assert.match(svg, /<line x1="0" y1="0" x2="200" y2="100"/);
    // A halo under the stroke, for paper and ink both.
    assert.equal((svg.match(/<ellipse /g) ?? []).length, 2);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="200" height="100">/);
  });

  it("sets a measurement's figure in the drawing, escaped and inside the picture", () => {
    const svg = snapshotOverlaySvg(
      [{ kind: "box", a: { x: 0, y: 0 }, b: { x: 100, y: 50 }, label: "21.5 × 25 mm at <1200> dpi", style: D }],
      { x: 0, y: 0, w: 100, h: 50 },
      { width: 800, height: 400 },
      // Kept at the resolution it was shown at: 800 screen pixels across the region.
      8
    );
    assert.match(svg, /<rect x="0" y="0" width="800" height="400" fill="none"/);
    assert.match(svg, /21\.5 × 25 mm at &lt;1200&gt; dpi<\/text>/);
    const plate = /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx=/.exec(svg);
    assert.ok(plate, "the figure has a plate behind it");
    const [x, y, w, h] = plate.slice(1).map(Number);
    assert.ok(x >= 0 && y >= 0 && x + w <= 800 && y + h <= 400, "the plate is not cut off");
  });
});

describe("annotation style (#1300)", () => {
  it("draws every stroke in the chosen colour over a halo, at the chosen thickness", () => {
    const style = { colour: "red" as const, thickness: 3, fontSize: 16 };
    const prims = markPrimitives({ kind: "line", a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, style }, PLACE_ON_SCREEN);
    const lines = prims.filter((p): p is Extract<Primitive, { type: "line" }> => p.type === "line");
    assert.equal(lines.length, 2);
    // Halo first, wider; the colour on top.
    assert.equal(lines[0].width, 5);
    assert.equal(lines[1].stroke, "#ff3b30");
    assert.equal(lines[1].width, 3);
  });

  it("draws a measurement's line at least 2 px over a halo 2 px each side, whatever the style (#2912)", () => {
    for (const kind of ["distance", "box"] as const) {
      const prims = markPrimitives(
        { kind, a: { x: 0, y: 0 }, b: { x: 10, y: 10 }, label: "", style: D },
        PLACE_ON_SCREEN
      );
      const strokes = prims.filter((p) => p.type === "line" || p.type === "rect" || p.type === "circle");
      const halos = strokes.slice(0, strokes.length / 2);
      const lines = strokes.slice(strokes.length / 2);
      for (const p of lines) assert.ok("width" in p && p.width >= 2, `${kind} stroke`);
      for (const p of halos) assert.ok("width" in p && p.width >= 6, `${kind} halo`);
    }
    // A mark drawn on purpose keeps its own weight.
    const line = markPrimitives({ kind: "line", a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, style: D }, PLACE_ON_SCREEN);
    const drawn = line.filter((p): p is Extract<Primitive, { type: "line" }> => p.type === "line");
    assert.equal(drawn[drawn.length - 1].width, D.thickness);
  });

  it("keeps a stroke's screen thickness in a snapshot taken at another resolution", () => {
    // Shown at zoom 0.5, kept at 1:1: every screen pixel covers two snapshot pixels.
    const svg = snapshotOverlaySvg(
      [{ kind: "line", a: { x: 0, y: 50 }, b: { x: 100, y: 50 }, style: { colour: "black", thickness: 2, fontSize: 16 } }],
      { x: 0, y: 0, w: 100, h: 100 },
      { width: 100, height: 100 },
      0.5
    );
    assert.match(svg, /stroke="#111111" stroke-width="4"/);
    // Black is drawn over a light halo, not a dark one.
    assert.match(svg, /stroke="rgba\(255,255,255,0.8\)" stroke-width="8"/);
  });

  it("draws each mark in the style it was drawn in, not the settings of the moment (#1342)", () => {
    // A red line drawn, the settings switched to yellow, the next line drawn: the first stays red.
    const red = annotationFromDrag("line", { x: 0, y: 0 }, { x: 10, y: 0 }, { ...D, colour: "red" });
    const yellow = annotationFromDrag("line", { x: 0, y: 5 }, { x: 10, y: 5 }, { ...D, colour: "yellow" });
    assert.ok(red && yellow);
    const strokeOf = (prims: Primitive[]) => {
      const last = prims.at(-1);
      return last?.type === "line" ? last.stroke : null;
    };
    assert.equal(strokeOf(markPrimitives(red, PLACE_ON_SCREEN)), "#ff3b30");
    assert.equal(strokeOf(markPrimitives(yellow, PLACE_ON_SCREEN)), "#ffd60a");
    // …and in a snapshot, each in its own.
    const svg = snapshotOverlaySvg([red, yellow], { x: 0, y: 0, w: 10, h: 10 }, { width: 100, height: 100 }, 10);
    assert.match(svg, /stroke="#ff3b30"/);
    assert.match(svg, /stroke="#ffd60a"/);
  });

  it("restyles one selected mark and leaves the rest as they were (#1342)", () => {
    const ring: Annotation = { kind: "ellipse", a: { x: 0, y: 0 }, b: { x: 10, y: 10 }, style: D };
    const line: Annotation = { kind: "line", a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, style: D };
    const marks = [ring, line];
    const next = restyleMark(marks, 1, { ...D, colour: "green", thickness: 5 });
    assert.deepEqual(next[0], ring);
    assert.deepEqual(next[1].style, { ...D, colour: "green", thickness: 5 });
    // No change, no new array — and so no Undo step for it.
    assert.equal(restyleMark(marks, 1, { ...D }), marks);
    assert.equal(restyleMark(marks, 7, YELLOW), marks);
    let h = changeMarks(NO_MARKS, marks);
    h = changeMarks(h, restyleMark(h.marks, 0, YELLOW));
    assert.equal(h.past.length, 2);
    assert.deepEqual(undoMarks(h).marks, marks);
  });

  it("offers for a selected mark only the settings that show on it", () => {
    assert.deepEqual(styleFieldsOf("text"), { thickness: false, fontSize: true });
    assert.deepEqual(styleFieldsOf("ellipse"), { thickness: true, fontSize: false });
    assert.deepEqual(styleFieldsOf("rulerMark"), { thickness: true, fontSize: true });
  });

  it("sets a note in the chosen colour and size, from its top-left corner", () => {
    const style = { colour: "yellow" as const, thickness: 5, fontSize: 24 };
    const prims = markPrimitives({ kind: "text", at: { x: 10, y: 20 }, text: "Retouch", style }, PLACE_ON_SCREEN);
    assert.equal(prims.length, 1);
    const [note] = prims;
    assert.ok(note.type === "text");
    assert.equal(note.text, "Retouch");
    assert.equal(note.fill, "#ffd60a");
    // Thickness is for lines; a note's size is its own.
    assert.equal(note.size, 24);
    assert.equal(note.x, 10);
    assert.ok(note.y > 20 && note.y < 20 + 24, "the baseline sits inside the first line below the corner");
  });

  it("reads a stored style forgivingly and a sent one strictly", () => {
    assert.deepEqual(readStoredAnnotationStyle(null), DEFAULT_ANNOTATION_STYLE);
    assert.deepEqual(readStoredAnnotationStyle("not json"), DEFAULT_ANNOTATION_STYLE);
    // A stale field costs that field, not the others.
    assert.deepEqual(readStoredAnnotationStyle(JSON.stringify({ colour: "blue", thickness: 7, fontSize: 32 })), {
      colour: "blue",
      thickness: DEFAULT_ANNOTATION_STYLE.thickness,
      fontSize: 32,
    });
    assert.equal(parseAnnotationStyle({ colour: "blue", thickness: 7, fontSize: 32 }), null);
    assert.deepEqual(parseAnnotationStyle({ colour: "blue", thickness: 5, fontSize: 32 }), {
      colour: "blue",
      thickness: 5,
      fontSize: 32,
    });
  });
});

describe("ruler mark (#1300)", () => {
  it("needs a stated scale to be drawn at all", () => {
    assert.equal(annotationFromDrag("rulerMark", { x: 0, y: 0 }, { x: 100, y: 0 }, D, null), null);
    assert.deepEqual(
      annotationFromDrag("rulerMark", { x: 0, y: 0 }, { x: 100, y: 0 }, D, { x: 600, y: 601 }),
      {
        kind: "rulerMark",
        a: { x: 0, y: 0 },
        b: { x: 100, y: 0 },
        scale: { x: 600, y: 601 },
        style: D,
      }
    );
  });

  it("chooses the finest graduation the zoom leaves room for", () => {
    // 50 screen px per mm: tenths are 5 px apart, too close; half millimetres are 25 px.
    const at50 = rulerTicks(3, 50);
    assert.equal(at50.minor, 0.5);
    assert.deepEqual(
      at50.ticks.map((t) => [t.mm, t.major]),
      [
        [0.5, false],
        [1, true],
        [1.5, false],
        [2, true],
        [2.5, false],
      ]
    );
    // 100 px per mm: tenths, long every half millimetre.
    const at100 = rulerTicks(1, 100);
    assert.equal(at100.minor, 0.1);
    assert.equal(at100.ticks.length, 9);
    assert.deepEqual(at100.ticks.filter((t) => t.major).map((t) => t.mm), [0.5]);
    // Zoomed right out: whole centimetres.
    assert.equal(rulerTicks(100, 0.8).minor, 10);
  });

  it("is labelled with its length in millimetres alone, measured at the scale it was drawn at", () => {
    // 600 px at 1200 dpi is 12.7 mm; at 600 dpi the same line is twice that. The scale measures the
    // mark but is not written on it (#1342).
    const prims = markPrimitives(
      { kind: "rulerMark", a: { x: 0, y: 100 }, b: { x: 600, y: 100 }, scale: { x: 1200, y: 1200 }, style: D },
      PLACE_ON_SCREEN
    );
    const label = prims.find((p) => p.type === "text");
    assert.ok(label && label.type === "text");
    assert.equal(label.text, "12.70 mm");
    const at600 = markPrimitives(
      { kind: "rulerMark", a: { x: 0, y: 100 }, b: { x: 600, y: 100 }, scale: { x: 600, y: 600 }, style: D },
      PLACE_ON_SCREEN
    ).find((p) => p.type === "text");
    assert.ok(at600 && at600.type === "text");
    assert.equal(at600.text, "25.40 mm");
    const svg = snapshotOverlaySvg(
      [{ kind: "rulerMark", a: { x: 0, y: 100 }, b: { x: 600, y: 100 }, scale: { x: 1200, y: 1200 }, style: D }],
      { x: 0, y: 0, w: 700, h: 200 },
      { width: 1400, height: 400 },
      2
    );
    assert.match(svg, />12\.70 mm<\/text>/);
    assert.doesNotMatch(svg, /dpi/);
    // Above the line, centred on it.
    assert.equal(label.anchor, "middle");
    assert.ok(label.y < 100);
    // 47.2 screen px per mm at 1:1: half-millimetre graduations, 25 of them, plus the two end caps —
    // each a halo and a stroke, plus the line's own two.
    const lines = prims.filter((p) => p.type === "line");
    assert.equal(lines.length, 2 * (1 + 2 + 25));
  });
});

describe("marks history (#1300)", () => {
  const ring: Annotation = { kind: "ellipse", a: { x: 0, y: 0 }, b: { x: 10, y: 10 }, style: D };
  const note: Annotation = { kind: "text", at: { x: 50, y: 50 }, text: "Flaw", style: D };

  it("undoes every change in turn — a mark, an edit, a removal and Clear", () => {
    let h = changeMarks(NO_MARKS, [ring]);
    h = changeMarks(h, [ring, note]);
    h = changeMarks(h, [ring, { ...note, text: "Plate flaw" }]);
    h = changeMarks(h, [ring]);
    h = changeMarks(h, []);
    assert.deepEqual(h.marks, []);
    h = undoMarks(h);
    assert.deepEqual(h.marks, [ring]);
    h = undoMarks(h);
    assert.deepEqual(h.marks, [ring, { ...note, text: "Plate flaw" }]);
    h = undoMarks(h);
    assert.deepEqual(h.marks, [ring, note]);
    h = undoMarks(undoMarks(h));
    assert.deepEqual(h, NO_MARKS);
    assert.equal(undoMarks(h), h);
  });

  it("finds the note under a click, the topmost first", () => {
    const marks: Annotation[] = [ring, note, { kind: "text", at: { x: 52, y: 52 }, text: "Second", style: D }];
    // At zoom 1 and 16 px type, a four-letter note spans ~48 × 20 picture px from its corner.
    assert.equal(textMarkAt(marks, { x: 60, y: 60 }, 1), 2);
    assert.equal(textMarkAt(marks, { x: 51, y: 51 }, 1), 1);
    assert.equal(textMarkAt(marks, { x: 5, y: 5 }, 1), null);
    // Zoomed in 4×, the same note covers a quarter of the picture.
    assert.equal(textMarkAt([note], { x: 70, y: 55 }, 4), null);
    assert.equal(textMarkAt([note], { x: 60, y: 54 }, 4), 0);
    // A note's box is its own size's: set at 32 px, the same note reaches twice as far (#1342).
    assert.equal(textMarkAt([{ ...note, style: { ...D, fontSize: 32 } }], { x: 70, y: 55 }, 4), 0);
  });

  it("finds the mark under a click — near a ring's or a line's stroke, anywhere on a note (#1342)", () => {
    const line: Annotation = { kind: "line", a: { x: 100, y: 100 }, b: { x: 200, y: 100 }, style: D };
    const bigRing: Annotation = { kind: "ellipse", a: { x: 0, y: 0 }, b: { x: 400, y: 200 }, style: D };
    const marks: Annotation[] = [bigRing, line, note];
    // On the line, and a few screen pixels off it.
    assert.equal(annotationAt(marks, { x: 150, y: 100 }, 1), 1);
    assert.equal(annotationAt(marks, { x: 150, y: 104 }, 1), 1);
    assert.equal(annotationAt(marks, { x: 150, y: 110 }, 1), null);
    // Beyond its end is not on it.
    assert.equal(annotationAt(marks, { x: 210, y: 100 }, 1), null);
    // A ring is taken by its rim, not its inside: a click inside it can still reach what is within.
    assert.equal(annotationAt(marks, { x: 400, y: 100 }, 1), 0);
    assert.equal(annotationAt(marks, { x: 200, y: 2 }, 1), 0);
    assert.equal(annotationAt(marks, { x: 300, y: 150 }, 1), null);
    // A note anywhere in its box; the last drawn wins.
    assert.equal(annotationAt(marks, { x: 60, y: 60 }, 1), 2);
    // Zoomed out, the same reach on screen covers more of the picture.
    assert.equal(annotationAt(marks, { x: 150, y: 110 }, 0.5), 1);
    // A thicker line is easier to hit.
    assert.equal(annotationAt([{ ...line, style: { ...D, thickness: 5 } }], { x: 150, y: 107 }, 1), 0);
  });
});

describe("perforation holes on a run (#2971)", () => {
  const run = (holes: { at: { x: number; y: number }[]; counted: boolean }) => ({
    kind: "distance" as const,
    a: { x: 0, y: 50 },
    b: { x: 300, y: 50 },
    label: "",
    style: D,
    holes,
  });
  const along = (n: number, spacing: number) =>
    Array.from({ length: n }, (_, i) => ({ x: i * spacing, y: 50 }));

  it("rings every counted hole and numbers the teeth between them", () => {
    const primitives = markPrimitives(run({ at: along(11, 30), counted: true }), PLACE_ON_SCREEN);
    const rings = primitives.filter((p) => p.type === "circle" && p.r > 6);
    // A halo and a stroke per hole, solid.
    assert.equal(rings.length, 22);
    assert.ok(rings.every((p) => p.type === "circle" && !p.dash));
    const numbers = primitives.filter((p) => p.type === "text").map((p) => (p.type === "text" ? p.text : ""));
    assert.deepEqual(numbers, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    // Set below a level run, away from the reading plate above its far end.
    assert.ok(primitives.every((p) => p.type !== "text" || p.y > 50));
  });

  it("dashes the rings of a typed count and numbers nothing", () => {
    const primitives = markPrimitives(run({ at: along(11, 30), counted: false }), PLACE_ON_SCREEN);
    const rings = primitives.filter((p) => p.type === "circle" && p.r > 6);
    assert.equal(rings.length, 22);
    assert.ok(rings.every((p) => p.type === "circle" && p.dash));
    assert.equal(primitives.filter((p) => p.type === "text").length, 0);
  });

  it("drops the numbers, then the rings, as the holes crowd together on screen", () => {
    const tight = markPrimitives(run({ at: along(11, 12), counted: true }), PLACE_ON_SCREEN);
    assert.equal(tight.filter((p) => p.type === "text").length, 0);
    assert.ok(tight.some((p) => p.type === "circle" && p.r < 6 && p.r >= 3));
    const crowded = markPrimitives(run({ at: along(11, 4), counted: true }), PLACE_ON_SCREEN);
    // Only the run's own two end rings are left.
    assert.equal(crowded.filter((p) => p.type === "circle").length, 4);
  });

  it("carries the holes through a snapshot request and burns the dashes in", () => {
    const holes = { at: along(11, 10), counted: false };
    const parsed = parseSnapshotRequest({ ...VALID, marks: [{ ...VALID.marks[1], holes }] });
    assert.ok(parsed);
    assert.deepEqual(parsed.marks[0], { ...VALID.marks[1], label: "4.23 mm at 1200 dpi", holes });
    const svg = snapshotOverlaySvg(parsed.marks, parsed.region, { width: 400, height: 200 }, 4);
    assert.match(svg, /stroke-dasharray=/);
  });

  it("refuses holes it cannot read, rather than drawing half of them", () => {
    const bad = [
      { at: along(11, 10) },
      { at: [{ x: 1, y: 1 }], counted: true },
      { at: [{ x: 1, y: 1 }, { x: "2", y: 1 }], counted: true },
      { at: along(401, 1), counted: true },
    ];
    for (const holes of bad) {
      assert.equal(parseSnapshotRequest({ ...VALID, marks: [{ ...VALID.marks[1], holes }] }), null);
    }
  });
});
