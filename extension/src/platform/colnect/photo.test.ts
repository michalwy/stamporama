import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { colnectStampPath, isColnectStampPage, readColnectStampPhoto, readColnectStampVariants } from "./photo";

// Markup from the live page of item 873427 (2027-01-01), trimmed.
const page = (pics: string) =>
  parseHTML(`<!doctype html><html><head><title>Stamp</title></head><body><main id="pageContent">
    <div id="item_full_top"><h1 id="name">Imperial eagle in a circle</h1>
      <div class="pl-it"><div id="item_pics_row">${pics}</div></div></div>
    <ul class="nested_items"><li data-id="1"><img class="lzy" data-src="//i.colnect.net/t/8240/676/V1.jpg" src="data:image/gif;base64,R0lGOD"></li></ul>
  </main></body></html>`).document as unknown as Document;

describe("colnectStampPath (#3788)", () => {
  it("is the stamp's page by its id alone", () => {
    assert.equal(colnectStampPath(" 873427 "), "/en/stamps/stamp/873427");
  });
  it("refuses anything that is not a plain item id", () => {
    assert.throws(() => colnectStampPath("1/../../sell"));
  });
});

describe("readColnectStampPhoto (#3788)", () => {
  it("reads the lazy picture's address, not its placeholder, and passes over an empty slot", () => {
    const doc = page(
      `<div class="item_z_pic"></div><div class="item_z_pic"><img class="lzy_deferred" alt="Imperial eagle" data-src="//i.colnect.net/f/5914/599/Imperial-eagle-in-a-circle.jpg" height="300" width="269" src="data:image/gif;base64,R0lGOD"></div>`
    );
    assert.equal(readColnectStampPhoto(doc), "https://i.colnect.net/f/5914/599/Imperial-eagle-in-a-circle.jpg");
  });

  it("reads a picture already in `src`, and encodes an address that is not plain ASCII", () => {
    const doc = page(`<div class="item_z_pic"><img src="//i.colnect.net/f/8240/676/5zł.jpg"></div>`);
    assert.equal(readColnectStampPhoto(doc), "https://i.colnect.net/f/8240/676/5z%C5%82.jpg");
  });

  it("says none where the stamp has no picture — never a variant's", () => {
    assert.equal(readColnectStampPhoto(page("")), null);
    assert.equal(readColnectStampPhoto(page(`<div class="item_z_pic"><img src="data:image/gif;base64,R0lGOD"></div>`)), null);
  });

  it("takes an address on Colnect's picture server only", () => {
    for (const src of ["https://example.com/a.jpg", "http://i.colnect.net/a.jpg", "https://i.colnect.net.example.com/a.jpg"]) {
      assert.equal(readColnectStampPhoto(page(`<div class="item_z_pic"><img src="${src}"></div>`)), null, src);
    }
  });

  it("refuses a page that is not a stamp's", () => {
    const { document } = parseHTML(`<html><body><h1>Sign in</h1></body></html>`);
    assert.equal(isColnectStampPage(document as unknown as Document), false);
    assert.throws(() => readColnectStampPhoto(document as unknown as Document), /did not show the stamp's page/);
  });
});

// The rows as they stand on the live pages (2027-01-02), among two that say nothing of variants.
const VARIANTS = `<dt>Variants:</dt><dd><strong><a href="/en/stamps/list/variant/873427-Imperial_eagle_in_a_circle-Crown_Eagle-German_Realm">Click to see variants</a></strong></dd>`;
const OVERPRINTS = `<dt>Overprints:</dt><dd><strong><a href="/en/stamps/list/overprint_variant/167633-Imperial_Eagle">Click to see overprints and surcharges</a></strong></dd>`;
const HAS_MINOR = `<dt></dt><dd class="minor_variants_dd"><a href="/en/stamps/stamp/873427-Imperial_eagle#minorvariants"><strong>Has minor variants: 17</strong></a></dd>`;
const MINOR_OF = `<dt></dt><dd class="minor_variants_dd"><a href="/en/stamps/stamp/136748-Romuald_Traugutt"><strong>Minor variant of #136748</strong></a></dd>`;
const MINOR_LIST = `<div id="minorvariants" class="year_variants minor_variants nested_items"><ul><li id="v1" data-id="1"><div class="st_diff"><div class="i_d"><dl>${VARIANTS}</dl></div></div></li></ul></div>`;
const factsPage = (rows: string, after = "") =>
  parseHTML(`<!doctype html><html><body><div id="item_full_top"><div class="pl-it"><div id="item_full_details"><div class="i_d"><dl>
    <dt>Country:</dt><dd><a href="/en/stamps/list/country/1">Poland</a></dd>${rows}
    <dt>Description:</dt><dd>Not a minor variant of anything, whatever the other variants are.</dd></dl></div></div></div>${after}</div></body></html>`)
    .document as unknown as Document;

describe("readColnectStampVariants (#3812)", () => {
  it("says of a stamp with neither that it has none, whatever its description and overprints say", () => {
    assert.deepEqual(readColnectStampVariants(factsPage(OVERPRINTS)), { variants: false, minorVariants: 0, minorVariantOf: null });
  });

  it("reads variants and minor variants, both where both are stated", () => {
    assert.deepEqual(readColnectStampVariants(factsPage(VARIANTS)), { variants: true, minorVariants: 0, minorVariantOf: null });
    assert.deepEqual(readColnectStampVariants(factsPage(VARIANTS + OVERPRINTS + HAS_MINOR, MINOR_LIST)), {
      variants: true,
      minorVariants: 17,
      minorVariantOf: null,
    });
  });

  it("does not take a minor variant's own row for the stamp's", () => {
    assert.deepEqual(readColnectStampVariants(factsPage(HAS_MINOR, MINOR_LIST)), { variants: false, minorVariants: 17, minorVariantOf: null });
  });

  it("reads which stamp it is a minor variant of", () => {
    assert.deepEqual(readColnectStampVariants(factsPage(MINOR_OF)), { variants: false, minorVariants: 0, minorVariantOf: "136748" });
  });

  it("says that it could not tell rather than none", () => {
    assert.equal(readColnectStampVariants(page("")), null, "no facts on the page");
    assert.equal(readColnectStampVariants(factsPage(`<dt></dt><dd class="minor_variants_dd">Something new</dd>`)), null);
    assert.equal(readColnectStampVariants(factsPage("", MINOR_LIST)), null, "a list the facts do not mention");
  });
});
