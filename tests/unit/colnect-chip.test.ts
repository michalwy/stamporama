import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ColnectChip, ColnectPictureButton } from "@/app/c/[collectionSlug]/shared/colnect-chip";
import { copyPicture, scanPicture, stampPicture } from "@/app/c/[collectionSlug]/shared/colnect-photo-panel";

// #3818. Rendered on the server, where no Assistant has said that it reads pictures: what every browser
// without one is left with. The icon itself is the browser's.

describe("the Colnect button", () => {
  it("is the link alone without an Assistant that reads pictures", () => {
    const html = renderToStaticMarkup(createElement(ColnectChip, { colnectId: " 149698 " }));
    assert.match(html, /href="https:\/\/colnect\.com\/en\/stamps\/stamp\/149698"/);
    assert.doesNotMatch(html, /<button/);
    assert.equal(renderToStaticMarkup(createElement(ColnectPictureButton, { colnectId: "149698" })), "");
  });

  it("is a search for a stamp with no item-ID, and nothing with no number either", () => {
    const html = renderToStaticMarkup(createElement(ColnectChip, { colnectId: null, searchQuery: "PL 1170" }));
    assert.match(html, /stamps\/list\/catalog_code\/PL\+1170/);
    assert.equal(renderToStaticMarkup(createElement(ColnectChip, { colnectId: null })), "");
  });
});

describe("the collector's own picture beside Colnect's", () => {
  const photo = (id: string) => ({ id }) as Parameters<typeof copyPicture>[1][number];

  it("is the first photo of the copy or the stamp, and none where there is none", () => {
    assert.deepEqual(copyPicture("c", [photo("a"), photo("b")]), {
      src: "/api/collections/c/photos/a/full",
      thumbSrc: "/api/collections/c/photos/a/thumb",
      label: "Your copy",
    });
    assert.equal(stampPicture("c", [photo("a")])?.label, "Catalogue photo");
    assert.equal(stampPicture("c", []), null);
  });

  it("is a tile's front where it has one", () => {
    const sides = [
      { side: "back", photoId: "b" },
      { side: "front", photoId: "f" },
    ];
    assert.equal(scanPicture("c", sides)?.src, "/api/collections/c/photos/f/full");
    assert.equal(scanPicture("c", sides.slice(0, 1))?.src, "/api/collections/c/photos/b/full");
    assert.equal(scanPicture("c", []), null);
  });
});
