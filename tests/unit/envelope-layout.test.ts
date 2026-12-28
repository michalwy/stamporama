import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ENVELOPE_FORMATS,
  envelopeLayout,
  envelopeSize,
  envelopeSizeLabel,
  labelCount,
  labelLayout,
  labelPlace,
  labelSheet,
  LABEL_SHEETS,
  needsLabel,
  nextLabelPlace,
  printDocumentHtml,
  SHEET,
  testEnvelopeLayout,
  TEST_CROSS,
  type EnvelopeAddresses,
  type PrintLayout,
  type PrintSettings,
} from "../../src/lib/envelope-layout";

// Every name and address here is made up.

const settings: PrintSettings = { textSize: "normal", offsetXMm: 0, offsetYMm: 0 };
const abroad: EnvelopeAddresses = {
  recipient: "Hans Muster\nMusterstraße 12\n10115 Berlin",
  country: "DE",
  sender: "Jan Przykładowy\nul. Przykładowa 5/7\n00-001 Warszawa",
  senderCountry: "PL",
};
const home: EnvelopeAddresses = { ...abroad, recipient: "Anna Testowa\nul. Wzorcowa 8\n30-002 Kraków", country: "PL" };
const block = (layout: PrintLayout, key: string) => layout.blocks.find((b) => b.key === key);
const text = (layout: PrintLayout, key: string) => block(layout, key)?.lines.map((l) => l.text);
const format = (key: string) => ENVELOPE_FORMATS.find((f) => f.key === key)!;
const printed = ENVELOPE_FORMATS.filter((f) => !needsLabel(f));

describe("an envelope's size (#3722)", () => {
  it("has the longer side across, however it was typed", () => {
    assert.deepEqual(envelopeSize(120, 176), { widthMm: 176, heightMm: 120 });
  });

  it("is refused where no letter has it", () => {
    for (const [a, b] of [[0, 0], [100, 80], [140, 80], [700, 200], [176.5, 120], [Number.NaN, 120]]) {
      assert.equal(envelopeSize(a, b), null, `${a} × ${b}`);
    }
  });

  it("is named where it has a name", () => {
    assert.equal(envelopeSizeLabel({ widthMm: 229, heightMm: 162 }), "C5 · 229 × 162 mm");
    assert.equal(envelopeSizeLabel({ widthMm: 176, heightMm: 120 }), "176 × 120 mm");
  });

  it("asks for a label only where no A4 printer takes it", () => {
    assert.deepEqual(ENVELOPE_FORMATS.filter(needsLabel).map((f) => f.key), ["C4"]);
    assert.equal(needsLabel({ widthMm: 220, heightMm: 220 }), true);
    assert.equal(needsLabel({ widthMm: 400, heightMm: 120 }), true);
  });
});

describe("an addressed envelope", () => {
  it("says both countries on a letter abroad, and none within the country", () => {
    const out = envelopeLayout(format("C5"), abroad, settings);
    assert.deepEqual(text(out, "recipient"), ["Hans Muster", "Musterstraße 12", "10115 Berlin", "NIEMCY / GERMANY"]);
    assert.equal(text(out, "sender")?.at(-1), "POLSKA / POLAND");
    const within = envelopeLayout(format("C5"), home, settings);
    assert.deepEqual(text(within, "recipient"), ["Anna Testowa", "ul. Wzorcowa 8", "30-002 Kraków"]);
    assert.equal(text(within, "sender")?.at(-1), "00-001 Warszawa");
  });

  it("leaves the sender out where there is none", () => {
    assert.equal(block(envelopeLayout(format("C6"), { ...abroad, sender: null }, settings), "sender"), undefined);
    assert.equal(block(envelopeLayout(format("C6"), { ...abroad, sender: " \n" }, settings), "sender"), undefined);
  });

  it("keeps the recipient in the right half, off the postage and the lowest 15 mm", () => {
    for (const size of [...printed, { widthMm: 140, heightMm: 90 }]) {
      const layout = envelopeLayout(size, abroad, settings);
      const to = block(layout, "recipient")!;
      const [postage, clear] = layout.guides;
      assert.ok(to.leftMm >= size.widthMm / 2, envelopeSizeLabel(size));
      assert.ok(to.leftMm + to.widthMm <= size.widthMm);
      assert.ok(to.topMm >= postage.topMm + postage.heightMm);
      assert.ok(to.topMm + to.heightMm <= clear.topMm);
      assert.equal(clear.topMm, size.heightMm - 15);
      const from = block(layout, "sender")!;
      assert.ok(from.leftMm + from.widthMm <= postage.leftMm);
      assert.ok(from.topMm + from.heightMm <= to.topMm);
    }
  });

  it("makes the text smaller where the address would not fit", () => {
    const long = Array.from({ length: 12 }, (_, i) => `Line ${i} of a very long address of a very large company`);
    const layout = envelopeLayout(format("DL"), { ...abroad, recipient: long.join("\n") }, settings);
    const usual = envelopeLayout(format("DL"), abroad, settings);
    assert.ok(block(layout, "recipient")!.fontMm < block(usual, "recipient")!.fontMm);
  });

  it("follows the text size and the printer's correction, and leaves the guides where the envelope has them", () => {
    const plain = envelopeLayout(format("C5"), abroad, settings);
    const moved = envelopeLayout(format("C5"), abroad, { textSize: "large", offsetXMm: 2, offsetYMm: -1.5 });
    assert.ok(block(moved, "recipient")!.fontMm > block(plain, "recipient")!.fontMm);
    assert.equal(block(moved, "recipient")!.leftMm, block(plain, "recipient")!.leftMm + 2);
    assert.equal(block(moved, "sender")!.topMm, block(plain, "sender")!.topMm - 1.5);
    assert.deepEqual(moved.guides, plain.guides);
  });
});

describe("a label", () => {
  it("has its place on the sheet, along the rows", () => {
    const sheet = labelSheet("8");
    assert.deepEqual(labelPlace(sheet, 1), { leftMm: 0, topMm: 0.5 });
    assert.deepEqual(labelPlace(sheet, 4), { leftMm: 105, topMm: 74.5 });
    for (const s of LABEL_SHEETS) {
      const last = labelPlace(s, labelCount(s));
      assert.ok(last.leftMm + s.widthMm <= SHEET.widthMm && last.topMm + s.heightMm <= SHEET.heightMm, s.key);
    }
  });

  it("goes on the first place not used, until the sheet is", () => {
    const sheet = labelSheet("4");
    assert.equal(nextLabelPlace(sheet, []), 1);
    assert.equal(nextLabelPlace(sheet, [1, 2, 4]), 3);
    assert.equal(nextLabelPlace(sheet, [1, 2, 3, 4]), null);
  });

  it("holds both addresses inside it", () => {
    for (const sheet of LABEL_SHEETS) {
      const place = labelCount(sheet);
      const at = labelPlace(sheet, place);
      const layout = labelLayout(sheet, place, abroad, settings);
      assert.deepEqual(layout.page, SHEET);
      assert.equal(text(layout, "recipient")?.at(-1), "NIEMCY / GERMANY");
      assert.equal(text(layout, "sender")?.length, 1);
      for (const b of layout.blocks) {
        assert.ok(b.leftMm >= at.leftMm && b.leftMm + b.widthMm <= at.leftMm + sheet.widthMm, sheet.key);
        assert.ok(b.topMm >= at.topMm && b.topMm + b.heightMm <= at.topMm + sheet.heightMm, sheet.key);
      }
    }
  });
});

describe("the test print", () => {
  it("puts its cross where it says, moved by the correction", () => {
    const sender = { address: null, country: "PL" };
    for (const size of printed) {
      const layout = testEnvelopeLayout(size, sender, { ...settings, offsetXMm: 3 });
      const across = layout.rules[0];
      assert.equal(across.leftMm + across.widthMm / 2, TEST_CROSS.leftMm + 3);
      assert.ok(TEST_CROSS.topMm + 20 < size.heightMm, size.key);
    }
  });
});

describe("the printed document", () => {
  it("is one page as large as the paper, and holds what was typed as text", () => {
    const layout = envelopeLayout(format("C6"), { ...abroad, recipient: `<img src=x onerror="alert(1)">\n1 & 2` }, settings);
    const html = printDocumentHtml(layout, "Envelope");
    assert.match(html, /@page\{size:162mm 114mm;margin:0\}/);
    assert.ok(!html.includes("<img"));
    assert.ok(html.includes("&#60;img src=x onerror=&#34;alert(1)&#34;&#62;"));
    assert.ok(html.includes("1 &#38; 2"));
    assert.ok(!html.includes("postage"), "the guides are not printed");
  });
});
