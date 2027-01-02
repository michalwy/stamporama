import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_STAMPS_PER_PHOTO,
  cleanReadText,
  lotPickRequestText,
  lotPhotoRequestText,
  parseLotPhoto,
  parseLotPicks,
  readStampText,
  type PickQuestion,
} from "@/lib/ai-suggestions/lot-check-rules";

// What is asked about a photo of a lot, and what of the answer is believed (#3815; ADR-0089 §18).

const PICTURE = { width: 1000, height: 2000 };
const row = (left: number, top: number, more = {}) => ({
  left, top, right: left + 100, bottom: top + 200, area: "Poland", value: "10 gr", year: 1924, overprint: "", design: "eagle",
  colour: "brown", number: "", postmark: "seen", sure: true, doubt: "", ...more,
});

describe("the stamps read off a photo", () => {
  it("keeps the place in fractions and turns empty words into nothing", () => {
    const [stamp] = parseLotPhoto({ stamps: [row(100, 400, { overprint: "none", doubt: " " })] }, PICTURE);
    assert.deepEqual([stamp.x, stamp.y, stamp.width, stamp.height].map((n) => Number(n.toFixed(3))), [0.1, 0.2, 0.1, 0.1]);
    assert.equal(stamp.overprint, null);
    assert.equal(stamp.doubt, null);
    assert.equal(readStampText(stamp), "Poland · 10 gr · 1924 · eagle · brown");
  });
  it("drops what is no box and the same stamp named twice, and keeps the box on the photo", () => {
    const stamps = parseLotPhoto(
      { stamps: [row(0, 0), row(5, 5), row(300, 0, { right: 290 }), row(950, 0), row(400, 0, { left: "x" }), null] },
      PICTURE
    );
    assert.equal(stamps.length, 2);
    assert.ok(stamps[1].x + stamps[1].width <= 1);
  });
  it("believes no year outside stamps' time, no postmark of its own making, and no more stamps than fit", () => {
    const [stamp] = parseLotPhoto({ stamps: [row(0, 0, { year: 0, postmark: "maybe", sure: "yes" })] }, PICTURE);
    assert.equal(stamp.year, null);
    assert.equal(stamp.postmark, "unclear");
    assert.equal(stamp.sure, false);
    const many = Array.from({ length: 90 }, (_, i) => row((i % 9) * 110, Math.floor(i / 9) * 195, { bottom: Math.floor(i / 9) * 195 + 190 }));
    assert.equal(parseLotPhoto({ stamps: many }, PICTURE).length, MAX_STAMPS_PER_PHOTO);
    assert.deepEqual(parseLotPhoto("nothing", PICTURE), []);
  });
  it("names the collection's areas and the picture's size", () => {
    const text = lotPhotoRequestText(PICTURE, ["Poland", "Danzig"]);
    assert.match(text, /1000 pixels wide and 2000 pixels high/);
    assert.match(text, /Poland; Danzig/);
    assert.equal(cleanReadText("a\n b"), "a b");
  });
});

const QUESTIONS: PickQuestion[] = [
  {
    place: { x: 0.1, y: 0.2, width: 0.1, height: 0.1 },
    seen: "Poland · 10 gr",
    offered: [
      { stampNo: 7, variantOfNo: null, parts: ["Mi 200", 1924, "Eagle", null] },
      { stampNo: 8, variantOfNo: 7, parts: ["Mi 200 A"] },
      { stampNo: 9, variantOfNo: null, parts: ["Mi 300"] },
    ],
  },
  { place: { x: 0, y: 0, width: 0.1, height: 0.1 }, seen: "Danzig", offered: [{ stampNo: 20, variantOfNo: null, parts: [] }] },
];

describe("which of these", () => {
  it("prints each stamp's box and its own list", () => {
    const text = lotPickRequestText(PICTURE, QUESTIONS);
    assert.match(text, /1\. Box \(left, top, right, bottom\) 100, 400, 200, 600\. Read as: Poland · 10 gr/);
    assert.match(text, /st 7 \| Mi 200 \| 1924 \| Eagle\n/);
    assert.match(text, /st 8 \| Mi 200 A \| variant of st 7/);
  });
  it("believes only refs from the stamp's own list, each once", () => {
    const picks = parseLotPicks(
      {
        stamps: [
          { number: 1, pick: "st 7", alike: ["st 9", "st 9", "st 7", "st 20", ""], sure: true, doubt: "" },
          { number: 1, pick: "st 9", alike: [], sure: true, doubt: "" },
          { number: 2, pick: "st 7", alike: ["20"], sure: false, doubt: "perforation" },
          { number: 3, pick: "st 7", alike: [], sure: true, doubt: "" },
        ],
      },
      QUESTIONS
    );
    assert.deepEqual(picks.get(0), { pick: 7, alike: [9], sure: true, doubt: null });
    assert.deepEqual(picks.get(1), { pick: null, alike: [20], sure: false, doubt: "perforation" });
    assert.equal(picks.size, 2);
  });
});
