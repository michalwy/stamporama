import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LOT_TOOLS,
  MAX_LOT_DESCRIPTION_CHARS,
  MAX_LOT_PHOTOS,
  checkLotRead,
  cleanLotDescription,
  cleanLotPhotoUrls,
  isLotPhotoType,
  lotIntroText,
  maxLotCostMicroUsd,
} from "../../src/lib/ai-suggestions/lot-read-rules";

// The pure half of **Read lot** (#3266; ADR-0089 §11): what is sent, and what of the answer is kept.

const GRADES = [
  { id: "g-mnh", name: "Mint Never Hinged", abbreviation: "MNH" },
  { id: "g-mh", name: "Mint Hinged", abbreviation: "MH" },
  { id: "g-u", name: "Used", abbreviation: "U" },
];

describe("cleanLotPhotoUrls", () => {
  it("keeps https addresses only, each once, at most six", () => {
    const urls = [
      "http://insecure.example/a.jpg",
      "https://user:pw@example.com/b.jpg",
      "https://example.com:8443/c.jpg",
      "not a url",
      42,
      ...Array.from({ length: 8 }, (_, i) => `https://a.allegroimg.com/original/${i}.jpg`),
      "https://a.allegroimg.com/original/0.jpg",
    ];
    const cleaned = cleanLotPhotoUrls(urls);
    assert.equal(cleaned.length, MAX_LOT_PHOTOS);
    assert.equal(cleaned[0], "https://a.allegroimg.com/original/0.jpg");
    assert.equal(new Set(cleaned).size, cleaned.length);
  });

  it("reads nothing out of something that is not a list", () => {
    assert.deepEqual(cleanLotPhotoUrls("https://example.com/a.jpg"), []);
    assert.deepEqual(cleanLotPhotoUrls(undefined), []);
  });
});

describe("cleanLotDescription", () => {
  it("folds spaces, keeps lines, drops blank ones", () => {
    assert.equal(cleanLotDescription("  Fi 348   **\n\n\n 10 stamps \r\n"), "Fi 348 **\n10 stamps");
  });

  it("cuts a long description", () => {
    const cut = cleanLotDescription("x".repeat(MAX_LOT_DESCRIPTION_CHARS + 50));
    assert.equal(cut.length, MAX_LOT_DESCRIPTION_CHARS);
    assert.ok(cut.endsWith("…"));
  });

  it("is empty for anything not text", () => {
    assert.equal(cleanLotDescription(null), "");
  });
});

describe("lotIntroText", () => {
  it("states the lot, the collector's grades, the description quoted and the photos", () => {
    const text = lotIntroText({
      platform: "Allegro",
      title: "Fi 348-357",
      lotNo: "187",
      description: "Seria czysta",
      photos: 2,
      grades: GRADES,
    });
    assert.match(text, /An auction lot on Allegro\./);
    assert.match(text, /Title: Fi 348-357/);
    assert.match(text, /MNH \(Mint Never Hinged\), MH \(Mint Hinged\), U \(Used\)/);
    assert.match(text, /"""\nSeria czysta\n"""/);
    assert.match(text, /The lot's 2 photos follow\./);
  });

  it("says when there is no description and no photo", () => {
    const text = lotIntroText({ platform: null, title: null, lotNo: null, description: "", photos: 0, grades: [] });
    assert.match(text, /The page has no description\./);
    assert.match(text, /There are no photos/);
    assert.match(text, /no grades/);
  });
});

describe("checkLotRead", () => {
  const seen = new Map([
    ["st 1", "s1"],
    ["st 2", "s2"],
  ]);

  it("keeps lines naming shown stamps, resolves grades, adds up repeats", () => {
    const checked = checkLotRead(
      {
        reads: "Poland 1945",
        lines: [
          { ref: "ST 1", quantity: 2, grades: ["mnh"], note: "" },
          { ref: "st 1", quantity: 1, grades: ["Mint Never Hinged"], note: "second set" },
          { ref: "st 2", quantity: 1, grades: ["MNH", "MH", "XF"], note: "" },
          { ref: "st 3", quantity: 1, grades: [], note: "" },
          { ref: "st 2", quantity: 0, grades: [], note: "" },
          { ref: "st 2", quantity: 1.5, grades: [], note: "" },
        ],
      },
      seen,
      GRADES
    );
    assert.equal(checked.readout, "Poland 1945");
    assert.equal(checked.dropped, 3);
    assert.deepEqual(checked.lines, [
      { stampId: "s1", quantity: 3, conditionIds: ["g-mnh"], note: "second set" },
      { stampId: "s2", quantity: 1, conditionIds: ["g-mnh", "g-mh"], note: "" },
    ]);
  });

  it("reads an answer of the wrong shape as no lines", () => {
    assert.deepEqual(checkLotRead("nonsense", seen, GRADES), { lines: [], readout: "", dropped: 0 });
  });
});

describe("the lot read's tools and limits", () => {
  it("are the tile read's catalogue tools with an answer of their own", () => {
    assert.deepEqual(LOT_TOOLS.map((t) => t.name), ["search_catalogue", "browse_issues", "view_stamps", "submit_lot"]);
  });

  it("stop a read at a few cents on Haiku", () => {
    assert.equal(maxLotCostMicroUsd("claude-haiku-5-5"), 60_000);
    assert.ok(maxLotCostMicroUsd("claude-sonnet-5-6") > 60_000);
  });

  it("take pictures as JPEG, PNG, WebP or GIF", () => {
    assert.equal(isLotPhotoType("image/jpeg"), true);
    assert.equal(isLotPhotoType("image/heic"), false);
  });
});
