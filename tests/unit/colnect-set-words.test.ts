import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setLikeMatches } from "../../src/lib/colnect-set-words";

const hits = (note: string | null) => setLikeMatches(note).map((m) => m.text);

describe("setLikeMatches (#3085)", () => {
  it("finds the owner's example: a set word, a count of stamps and a catalogue range", () => {
    assert.deepEqual(hits("Set of 8 stamps Mi:PL 1338A-45A"), ["Set", "8 stamps", "1338A-45A"]);
  });

  it("returns where each hit is in the note as written", () => {
    const [m] = setLikeMatches("Nice Satz, postfrisch");
    assert.deepEqual(m, { start: 5, end: 9, text: "Satz" });
  });

  it("says nothing of an empty note or a plain one", () => {
    assert.deepEqual(hits(null), []);
    assert.deepEqual(hits(""), []);
    assert.deepEqual(hits("Mi 1338A, very fine, centered"), []);
    assert.deepEqual(hits("Perf. 11-12, light gum toning"), []);
    assert.deepEqual(hits("1 stamp only"), []);
    assert.deepEqual(hits("Envío para coleccionistas"), []);
  });

  it("matches whole words only", () => {
    assert.deepEqual(hits("Settled in a sunset frame"), []);
    assert.deepEqual(hits("Seriennummer unbekannt"), []);
  });

  it("knows the stamp counts of many languages, ignoring case and accents", () => {
    for (const note of [
      "8 Marken",
      "8 Werte",
      "8 znaczków",
      "8 ZNACZKOW",
      "8 wartości",
      "8 timbres",
      "8 valeurs",
      "8 francobolli",
      "8 valori",
      "8 sellos",
      "8 selos",
      "8 zegels",
      "8 známek",
      "8 марок",
      "12 values",
      "8x stamps",
    ]) {
      assert.equal(hits(note).length, 1, note);
    }
  });

  it("knows set words and multi-stamp formats", () => {
    for (const note of [
      "complete",
      "cpl.",
      "kompl.",
      "Kompletter Satz",
      "seria",
      "kpl",
      "série complète",
      "serie completa",
      "juego",
      "compleet",
      "kompletní",
      "серия",
      "pair",
      "strip of 3",
      "Block of 4",
      "Kleinbogen",
      "bloczek",
      "arkusz",
      "paire",
      "feuillet",
    ]) {
      assert.ok(hits(note).length >= 1, note);
    }
  });

  it("takes a range of catalogue numbers, written short or in full", () => {
    assert.deepEqual(hits("Mi 1338-1345"), ["1338-1345"]);
    assert.deepEqual(hits("Mi 1338/45"), ["1338/45"]);
    assert.deepEqual(hits("Fi 1188 – 1195"), ["1188 – 1195"]);
  });

  it("does not take two unrelated numbers for a range", () => {
    assert.deepEqual(hits("Mi 1345-1338"), []);
    assert.deepEqual(hits("Mi 1338-1900"), []);
    assert.deepEqual(hits("ref 123/2020"), []);
  });

  it("merges hits that overlap", () => {
    assert.deepEqual(hits("set set"), ["set", "set"]);
    assert.equal(setLikeMatches("8 stamps").length, 1);
  });
});
