import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { colnectStampPath, isColnectStampPage, readColnectStampPhoto } from "./photo";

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
