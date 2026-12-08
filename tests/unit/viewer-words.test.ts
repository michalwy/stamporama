import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  englishViewerWords,
  fillWords,
  splitKeys,
  viewerWords,
  VIEWER_WORD_LANGUAGES,
} from "../../src/lib/viewer-words";
import { SALE_SHARE_LANGUAGES } from "../../src/lib/sale-share-labels";
import { profileLabel } from "../../src/lib/scanning-profile";

// The measuring viewer's words on the buyer's page (#2913).

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const keys = (text: string) => (text.match(/\[\[/g) ?? []).length;

describe("the measuring viewer's words (#2913)", () => {
  const english = englishViewerWords("photo");
  const names = Object.keys(english) as (keyof typeof english)[];

  it("has words for every buyer language other than English", () => {
    for (const code of SALE_SHARE_LANGUAGES) {
      if (code !== "en") assert.ok(VIEWER_WORD_LANGUAGES.includes(code), code);
    }
  });

  it("gives every language every string, none blank, with English's placeholders and keys", () => {
    for (const code of VIEWER_WORD_LANGUAGES) {
      const words = viewerWords(code);
      assert.deepEqual(Object.keys(words).sort(), [...names].sort(), code);
      for (const name of names) {
        assert.ok(words[name].trim().length > 0, `${code}.${name} is blank`);
        assert.deepEqual(placeholders(words[name]), placeholders(english[name]), `${code}.${name}`);
        assert.equal(keys(words[name]), keys(english[name]), `${code}.${name} keys`);
      }
    }
  });

  it("falls back to English for a language without words", () => {
    assert.equal(viewerWords("xx").ruler, "Ruler");
    assert.equal(viewerWords("pl-PL").ruler, "Linijka");
  });

  it("keeps the app's English exactly: the scale's name is profileLabel's", () => {
    const profile = { name: "Epson V600", nominalDpi: 1200, calibration: { x: 1199, y: 1201 } };
    const words = englishViewerWords("tile");
    assert.equal(
      fillWords(words.profileScale, {
        name: profile.name,
        dpi: profile.nominalDpi,
        state: words.calibrated,
      }),
      profileLabel(profile)
    );
    assert.equal(words.dragRuler, "Drag across the tile to measure it.");
    assert.equal(englishViewerWords("photo").dragRuler, "Drag across the photo to measure it.");
  });

  it("draws [[x]] as a key", () => {
    assert.deepEqual(splitKeys("hold [[space]] · [[Esc]] clears"), [
      { text: "hold ", key: false },
      { text: "space", key: true },
      { text: " · ", key: false },
      { text: "Esc", key: true },
      { text: " clears", key: false },
    ]);
  });
});
