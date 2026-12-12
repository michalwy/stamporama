import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { COPY_ID_ATTR, colnectCopyIdTargets, colnectStampIdFromHref, renderCopyIdButtons } from "./copy-id";

// Copy ID on Colnect pages (#3058). The fixtures are the ones `parse.test.ts` keeps verbatim from
// real pages: a list page, a single stamp's page with minor variants, and the site-wide search.

const LIST_PAGE = `
<html><body>
  <div class="pl-it">
    <div class="ibox" data-xid="3690001">
      <img src="https://i.colnect.net/f/3690/001/Foo.jpg" alt="Foo">
    </div>
    <a href="/en/stamps/stamp/3690001-Foo/">Poland 1998 Foo</a>
    <dl>
      <dt>Catalog codes:</dt>
      <dd><strong>Mi:</strong>PL 3690, <strong>Sn:</strong>PL 3382</dd>
    </dl>
  </div>

  <div class="pl-it">
    <div class="ibox" data-xid="3701002">
      <img data-src="https://i.colnect.net/f/3701/002/Bar.jpg" src="data:image/gif;base64,R0lGOD" alt="Bar">
    </div>
    <a href="/en/stamps/stamp/3701002-Bar/">Poland 1998 Bar</a>
    <dl>
      <dt>Catalog codes:</dt>
      <dd><strong>Mi:</strong>PL 3701y, <strong>Sn:</strong>Unlisted, <strong>Yt:</strong>BL132</dd>
    </dl>
  </div>

  <div class="pl-it">
    <a href="/en/stamps/stamp/778899-Baz/">Baz</a>
    <dl>
      <dt>Catalog codes:</dt>
      <dd><strong>Mi:</strong>PL 3706-3711</dd>
    </dl>
  </div>

  <div class="pl-it">
    <div class="ibox" data-xid="999"></div>
    <a href="/en/stamps/stamp/999-NoCodes/">No codes</a>
    <dl><dt>Issued on:</dt><dd>1998</dd></dl>
  </div>
</body></html>`;

const STAMP_PAGE = `
<html><body>
  <div class="pl-it">
    <h1>Stamp catalog : Stamp › <span id="name">Romuald Traugutt surcharge 5zł on 25gr</span></h1>
    <div id="item_pics_row">
      <img src="//i.colnect.net/f/7468/104/Main.jpg" alt="Romuald Traugutt surcharge 5zł on 25gr">
    </div>
    <div class="i_d"><dl>
      <dt>Country:</dt><dd><a href="/en/stamps/years/country/172-Poland">Poland</a></dd>
      <dt>Issued on:</dt><dd><a href="/en/stamps/countries/year/1945">1945</a>-01-22</dd>
      <dt>Catalog codes:</dt>
      <dd><strong>Michel</strong> PL 389<br><strong>Stamp Number</strong> PL 362<br><strong>Polish Stamps Catalog (Fischer)</strong> PL 347a</dd>
    </dl></div>

    <div id="minorvariants" class="year_variants minor_variants nested_items"><ul>
      <li id="v1133075" data-id="1133075">
        <div class="variant_row">
          <div class="st_codes"><strong>Mi:</strong>PL 389U<br><strong>Sg:</strong>PL 507b<br><strong>Pol:</strong>PL 347nz</div>
          <div class="variant_pics st_pictures"><span class="item_z_pic_lazy">
            <img class="lzy" data-src="//i.colnect.net/t/8240/676/V1.jpg" src="data:image/gif;base64,R0lGOD">
          </span></div>
          <div class="st_diff"><div class="i_d"><dl>
            <dt>Colors:</dt><dd><a href="#">Grey red</a></dd>
            <dt>Perforation:</dt><dd><a href="#">Imperforate</a></dd>
          </dl></div></div>
          <div class="variants_more"><a href="https://colnect.com/en/stamps/stamp/1133075-X-Poland">More details</a></div>
        </div>
        <ul class="oth_inv"></ul>
      </li>
      <li id="v1641582" data-id="1641582">
        <div class="variant_row">
          <div class="st_codes"><strong>Pol:</strong>PL 347a B10<br><strong>Mi:</strong>Unlisted</div>
          <div class="variant_pics st_pictures"><span class="item_z_pic_lazy">
            <img class="lzy" data-src="//i.colnect.net/t/23130/423/V2.jpg" src="data:image/gif;base64,R0lGOD">
          </span></div>
          <div class="st_diff"><div class="i_d"><dl>
            <dt>Description:</dt><dd class="item_description">Big spot above the right eye</dd>
          </dl></div></div>
          <div class="variants_more"><a href="https://colnect.com/en/stamps/stamp/1641582-X-Poland">More details</a></div>
        </div>
      </li>
      <li id="vnope" data-id="555000">
        <div class="variant_row"><div class="st_codes"></div></div>
      </li>
    </ul></div>
  </div>
</body></html>`;

const SEARCH_PAGE = `
<html><body>
  <div id="search_box">
    <a title="Stamp: Imperial eagle in a circle (German Realm)
Mi:DR 47d, Sn:DE 48, Yt:DR 47, Sg:DR 48b, AFA:DR 47, Un:DR 47" href="/en/stamps/stamp/873427-Imperial_eagle_in_a_circle-Crown_Eagle-German_Realm"><div class="wrapper"><img class="lzy" data-src="//i.colnect.net/t/5914/599/E.jpg" src="data:image/gif;base64,R0lGOD"></div><div>Stamp: Imperial eagle in a circle (German Realm)<br><strong>Mi:</strong>DR 47d, <strong>Un:</strong>DR 4...</div></a>
    <a title="Stamp: Dr. Sun Yat-sen (1866-1925) (Taiwan (Republic of China))
Mi:TW 46, Sn:TW 46, Yt:TW 56, Sg:TW 47, Chi:TW 70" href="/en/stamps/stamp/680736-Dr_Sun_Yat-sen-Taiwan_Republic_of_China"><div class="wrapper"><img data-src="//i.colnect.net/t/3891/667/S.jpg"></div><div>…</div></a>
    <a title="Stamp: Mother's Day (Dia de la Madre) (Argentina)
Gz :AR 794a-TV" href="/en/stamps/stamp/1618442-Mothers_Day_Dia_de_la_Madre-Argentina"><div class="wrapper"><img data-src="//i.colnect.net/t/22866/102/M.jpg"></div><div>…</div></a>
    <a title="Coin: 47 Something (Poland)
Mi:XX 1" href="/en/coins/coin/12345-Something-Poland"><div>…</div></a>
    <a title="Stamp: No codes at all (Poland)" href="/en/stamps/stamp/999-No_codes-Poland"><div>…</div></a>
    <a class="hidden"></a>
  </div>
</body></html>`;

const docOf = (html: string) => parseHTML(html).document as unknown as Document;
const STAMP_URL = "https://colnect.com/en/stamps/stamp/119781-John_Paul_II_holding_Crucifix-Poland";
const ok = async () => true;

function buttons(doc: Document): string[] {
  return Array.from(doc.querySelectorAll(`[${COPY_ID_ATTR}]`)).map((b) => b.getAttribute(COPY_ID_ATTR) ?? "");
}

describe("colnectStampIdFromHref (#3058)", () => {
  it("reads the ID leading a stamp path or link", () => {
    assert.equal(colnectStampIdFromHref("/en/stamps/stamp/119781-John_Paul_II"), "119781");
    assert.equal(colnectStampIdFromHref("https://colnect.com/en/stamps/stamp/198522-Uhlan#minorvariants"), "198522");
    assert.equal(colnectStampIdFromHref("/en/stamps/stamp/873427"), "873427");
  });
  it("reads nothing elsewhere", () => {
    assert.equal(colnectStampIdFromHref("/en/stamps/list/catalog_code/PL+3962"), null);
    assert.equal(colnectStampIdFromHref("/en/coins/coin/12345-Something"), null);
    assert.equal(colnectStampIdFromHref(null), null);
  });
});

describe("Copy ID buttons (#3058)", () => {
  it("puts one on each list card, from data-xid or the stamp link", () => {
    const doc = docOf(LIST_PAGE);
    assert.equal(renderCopyIdButtons(doc, "https://colnect.com/en/stamps/list/catalog_code/PL+3962", ok), 4);
    assert.deepEqual(buttons(doc), ["3690001", "3701002", "778899", "999"]);
    // Beside the stamp link, not inside it: a click must not follow the link.
    const b = doc.querySelector(`[${COPY_ID_ATTR}="3690001"]`);
    assert.equal(b?.previousElementSibling?.getAttribute("href"), "/en/stamps/stamp/3690001-Foo/");
  });

  it("puts the page's own ID by the stamp's name, and one on each minor variant", () => {
    const doc = docOf(STAMP_PAGE);
    renderCopyIdButtons(doc, STAMP_URL, ok);
    assert.deepEqual(buttons(doc), ["119781", "1133075", "1641582", "555000"]);
    assert.equal(doc.querySelector(`[${COPY_ID_ATTR}="119781"]`)?.previousElementSibling?.id, "name");
  });

  it("puts no page button where the address is not a stamp's", () => {
    const doc = docOf(STAMP_PAGE);
    const kinds = colnectCopyIdTargets(doc, "https://colnect.com/en/stamps/list/x").map((t) => t.kind);
    assert.ok(!kinds.includes("page"));
  });

  it("puts one inside each stamp search result, none on other categories", () => {
    const doc = docOf(SEARCH_PAGE);
    renderCopyIdButtons(doc, "https://colnect.com/en/search", ok);
    assert.deepEqual(buttons(doc), ["873427", "680736", "1618442", "999"]);
  });

  it("adds nothing on a second scan of the same page", () => {
    const doc = docOf(STAMP_PAGE);
    renderCopyIdButtons(doc, STAMP_URL, ok);
    assert.equal(renderCopyIdButtons(doc, STAMP_URL, ok), 0);
    assert.equal(buttons(doc).length, 4);
  });

  it("copies the bare number and says so", async () => {
    const doc = docOf(LIST_PAGE);
    const copied: string[] = [];
    renderCopyIdButtons(doc, "https://colnect.com/en/stamps/list/x", async (t) => {
      copied.push(t);
      return true;
    });
    const b = doc.querySelector(`[${COPY_ID_ATTR}="778899"]`) as HTMLElement;
    assert.equal(b.textContent, "Copy ID 778899");
    b.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event("click"));
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(copied, ["778899"]);
    assert.equal(b.textContent, "Copied ✓");
  });
});
