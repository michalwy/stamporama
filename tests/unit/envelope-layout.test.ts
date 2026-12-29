import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  blockBox,
  draggedPlace,
  ENVELOPE_TEXT_SIZES,
  ENVELOPE_FORMATS,
  ENVELOPE_PLACES,
  envelopeLayout,
  envelopeSize,
  envelopeSizeLabel,
  labelCount,
  labelLayout,
  labelPlace,
  labelSheet,
  LABEL_SHEETS,
  layoutWarnings,
  needsLabel,
  nextLabelPlace,
  paperAdvice,
  placeSettings,
  printsPriority,
  printDocumentHtml,
  roughMeasure as measure,
  realChanges,
  SHEET,
  styleOf,
  testEnvelopeLayout,
  textSizePoints,
  TEST_CROSS,
  type EnvelopeAddresses,
  type EnvelopePlaces,
  type PrintedRule,
  type PrintLayout,
} from "../../src/lib/envelope-layout";

// Every name and address here is made up.

const settings = {
  textSize: "normal" as const,
  senderTextSize: "normal" as const,
  countryInTwoLanguages: true,
  printSender: true,
  priorityMark: "service" as const,
  offsetXMm: 0,
  offsetYMm: 0,
  ...ENVELOPE_PLACES,
};
const exact = { offsetXMm: 0, offsetYMm: 0 };
const abroad: EnvelopeAddresses = {
  recipient: "Hans Muster\nMusterstraße 12\n10115 Berlin",
  country: "DE",
  sender: "Jan Przykładowy\nul. Przykładowa 5/7\n00-001 Warszawa",
  senderCountry: "PL",
};
const home: EnvelopeAddresses = { ...abroad, recipient: "Anna Testowa\nul. Wzorcowa 8\n30-002 Kraków", country: "PL" };
const block = (layout: PrintLayout, key: string) => layout.blocks.find((b) => b.key === key);
const boxOf = (layout: PrintLayout, key: string) => blockBox(layout.page, block(layout, key)!, measure);
const right = (at: PrintedRule) => at.leftMm + at.widthMm;
const bottom = (at: PrintedRule) => at.topMm + at.heightMm;
const near = (a: number, b: number, what?: string) => assert.ok(Math.abs(a - b) < 0.01, `${what ?? ""} ${a} is not ${b}`);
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
    const english = { ...settings, countryInTwoLanguages: false };
    for (const layout of [envelopeLayout(format("C5"), abroad, english), labelLayout(labelSheet("4"), 1, abroad, english, measure)]) {
      assert.equal(text(layout, "recipient")!.at(-1), "GERMANY", "in English alone (#3744)");
      assert.match(text(layout, "sender")!.at(-1)!, /(^|, )POLAND$/);
    }
    const within = envelopeLayout(format("C5"), home, settings);
    assert.deepEqual(text(within, "recipient"), ["Anna Testowa", "ul. Wzorcowa 8", "30-002 Kraków"]);
    assert.equal(text(within, "sender")?.at(-1), "00-001 Warszawa");
  });

  it("leaves the sender out where there is none", () => {
    assert.equal(block(envelopeLayout(format("C6"), { ...abroad, sender: null }, settings), "sender"), undefined);
    assert.equal(block(envelopeLayout(format("C6"), { ...abroad, sender: " \n" }, settings), "sender"), undefined);
  });

  const places: Partial<EnvelopePlaces> = { recipientRightMm: 12.5, recipientBottomMm: 18, senderLeftMm: 7, senderTopMm: 6 };

  it("ends the recipient at its distances from the bottom right corner, whatever its lines (#3730)", () => {
    const longer = `${abroad.recipient}\nHinterhaus, dritter Stock links`;
    for (const size of [...printed, { widthMm: 140, heightMm: 90 }]) {
      const at = boxOf(envelopeLayout(size, abroad, { ...settings, ...places }), "recipient");
      const grown = boxOf(envelopeLayout(size, { ...abroad, recipient: longer }, { ...settings, ...places }), "recipient");
      for (const box of [at, grown]) {
        near(right(box), size.widthMm - 12.5, envelopeSizeLabel(size));
        near(bottom(box), size.heightMm - 18, envelopeSizeLabel(size));
      }
      assert.ok(grown.leftMm < at.leftMm && grown.topMm < at.topMm, "it grows up and to the left");
    }
  });

  it("starts the sender at its distances from the top left corner", () => {
    const at = boxOf(envelopeLayout(format("C5"), abroad, { ...settings, ...places }), "sender");
    assert.deepEqual([at.leftMm, at.topMm], [7, 6]);
  });

  it("neither breaks a line nor makes the text smaller, however long the address is", () => {
    const lines = Array.from({ length: 12 }, (_, i) => `Line ${i} of a very long address of a very large company`);
    const long = envelopeLayout(format("DL"), { ...home, recipient: lines.join("\n") }, settings);
    assert.deepEqual(text(long, "recipient"), lines);
    assert.equal(block(long, "recipient")!.fontMm, block(envelopeLayout(format("DL"), home, settings), "recipient")!.fontMm);
  });

  it("has text as large as the envelope is, and never smaller than on a C6 (#3740)", () => {
    const fonts = (size: { widthMm: number; heightMm: number }) => {
      const layout = envelopeLayout(size, abroad, settings);
      return ["recipient", "sender"].map((key) => Math.round(block(layout, key)!.fontMm * 10) / 10);
    };
    assert.deepEqual(fonts(format("C6")), [4.2, 3.3]);
    assert.deepEqual(fonts(format("DL")), [4.8, 3.8]);
    assert.deepEqual(fonts(format("C5")), [6, 4.7]);
    assert.deepEqual(fonts({ widthMm: 140, heightMm: 90 }), [4.2, 3.3]);
    // The same part of the envelope's width as on a C6.
    const part = (key: string) => {
      const layout = envelopeLayout(format(key), abroad, settings);
      return boxOf(layout, "recipient").widthMm / layout.page.widthMm;
    };
    assert.ok(Math.abs(part("C5") - part("C6")) < 0.005);
  });

  it("follows the text size of each address, and leaves the other alone (#3742)", () => {
    const font = (layout: PrintLayout, key: string) => block(layout, key)!.fontMm;
    for (const print of [
      (change: object) => envelopeLayout(format("C5"), abroad, { ...settings, ...change }),
      (change: object) => labelLayout(labelSheet("4"), 1, home, { ...settings, ...change }, measure),
    ]) {
      const usual = print({});
      for (const { key, scale } of ENVELOPE_TEXT_SIZES) {
        const to = print({ textSize: key });
        near(font(to, "recipient") / font(usual, "recipient"), scale, key);
        assert.equal(font(to, "sender"), font(usual, "sender"));
        const from = print({ senderTextSize: key });
        near(font(from, "sender") / font(usual, "sender"), scale, key);
        assert.equal(font(from, "recipient"), font(usual, "recipient"));
      }
    }
  });

  it("has five text sizes, said in points on a C6", () => {
    const points = (who: "recipient" | "sender") => ENVELOPE_TEXT_SIZES.map((s) => textSizePoints(who, s.key));
    assert.deepEqual(points("recipient"), [10, 12, 14, 17, 21]);
    assert.deepEqual(points("sender"), [8, 9, 11, 14, 16]);
    assert.equal(textSizePoints("recipient", "normal", format("C5")), 17, "or on another envelope (#3744)");
  });

  it("has room for a usual address at the largest text size, on every envelope and label", () => {
    const largest = { ...settings, textSize: "largest" as const, senderTextSize: "largest" as const };
    for (const size of printed) assert.deepEqual(layoutWarnings(envelopeLayout(size, abroad, largest), measure), [], size.key);
    for (const sheet of LABEL_SHEETS) {
      assert.deepEqual(layoutWarnings(labelLayout(sheet, 1, abroad, largest, measure), measure), [], sheet.key);
    }
  });
});

describe("the settings of one size of envelope (#3744)", () => {
  const own = { widthMm: 229, heightMm: 162, textSize: "large" as const, offsetXMm: 2 };
  const common = { ...settings, types: [own] };

  it("lie over the common ones, which hold for the rest", () => {
    const c5 = styleOf(common, format("C5"));
    assert.deepEqual([c5.textSize, c5.senderTextSize, c5.offsetXMm, c5.recipientRightMm], ["large", "normal", 2, 15]);
    assert.equal(styleOf(common, format("C6")).textSize, "normal");
    const later = styleOf({ ...common, textSize: "small", senderTextSize: "small" }, format("C5"));
    assert.deepEqual([later.textSize, later.senderTextSize], ["large", "small"], "a common setting changed later is followed");
  });

  it("take over from one print only what was really changed", () => {
    assert.deepEqual(realChanges(settings, { textSize: "normal", senderTopMm: 12, printSender: true }), { senderTopMm: 12 });
  });
});

describe("the priority mark (#3744)", () => {
  const sent = { ...abroad, priority: true };

  it("is printed for a priority service, unless the settings say always or never", () => {
    const printed = (byPriority: boolean) => (["service", "always", "never"] as const).map((m) => printsPriority(m, byPriority));
    assert.deepEqual(printed(true), [true, true, false]);
    assert.deepEqual(printed(false), [false, true, false]);
  });

  it("says it in the two words the post asks for, framed", () => {
    const mark = block(envelopeLayout(format("C6"), sent, settings), "priority")!;
    assert.deepEqual(mark.lines.map((l) => l.text), ["PRIORYTET", "PRIORITAIRE"]);
    assert.equal(mark.framed, true);
    const posted = envelopeLayout(format("C6"), { ...sent, senderCountry: "GB" }, settings);
    assert.deepEqual(text(posted, "priority"), ["PRIORITY", "PRIORITAIRE"]);
    assert.equal(block(envelopeLayout(format("C6"), abroad, settings), "priority"), undefined);
  });

  it("is clear of everything at its usual place, and says what it reaches elsewhere", () => {
    for (const size of printed) {
      assert.deepEqual(layoutWarnings(envelopeLayout(size, sent, settings), measure), [], size.key);
    }
    const at = (change: object) => layoutWarnings(envelopeLayout(format("C6"), sent, { ...settings, ...change }), measure);
    assert.match(at({ priorityLeftMm: 120, priorityTopMm: 8 }).join(), /priority mark reaches the corner for the postage/);
    assert.match(at({ priorityTopMm: 95 }).join(), /priority mark reaches the lowest 15 mm/);
    assert.match(at({ priorityTopMm: 12 }).join(), /priority mark overlaps an address/);
  });

  it("has a line of its own at the foot of a label", () => {
    for (const sheet of LABEL_SHEETS) {
      const layout = labelLayout(sheet, 1, sent, settings, measure);
      assert.deepEqual(text(layout, "priority"), ["PRIORYTET / PRIORITAIRE"]);
      assert.deepEqual(layoutWarnings(layout, measure), [], sheet.key);
    }
  });

  it("is blue on paper", () => {
    assert.match(printDocumentHtml(envelopeLayout(format("C6"), sent, settings), "x", exact), /class="b f"/);
  });
});

describe("an address dragged on the picture (#3744)", () => {
  const free = { widthMm: 100, heightMm: 80 };
  const drag = (corner: "top-left" | "bottom-right", rightMm: number, downMm: number) =>
    draggedPlace({ corner, xMm: 15, yMm: 20 }, { rightMm, downMm }, free);

  it("is still counted from its own corner", () => {
    assert.deepEqual(drag("top-left", 5, 3), { xMm: 20, yMm: 23 });
    assert.deepEqual(drag("bottom-right", 5, 3), { xMm: 10, yMm: 17 });
    assert.deepEqual(placeSettings("recipient", { xMm: 10, yMm: 17 }), { recipientRightMm: 10, recipientBottomMm: 17 });
    assert.deepEqual(placeSettings("sender", { xMm: 20, yMm: 23 }), { senderLeftMm: 20, senderTopMm: 23 });
    assert.deepEqual(placeSettings("priority", { xMm: 12, yMm: 50 }), { priorityLeftMm: 12, priorityTopMm: 50 });
  });

  it("moves in half millimetres and stays on the page", () => {
    assert.deepEqual(drag("top-left", 0.3, 0.2), { xMm: 15.5, yMm: 20 });
    assert.deepEqual(drag("top-left", -40, 500), { xMm: 0, yMm: 80 });
    assert.deepEqual(drag("bottom-right", 40, -500), { xMm: 0, yMm: 80 });
    const wide = draggedPlace({ corner: "bottom-right", xMm: 15, yMm: 20 }, { rightMm: -9, downMm: 0 }, { widthMm: -4, heightMm: 80 });
    assert.deepEqual(wide, { xMm: 0, yMm: 20 }, "one too wide for the page stands at its edge");
  });
});

describe("what an address reaches that it should not", () => {
  const warned = (recipient: string, change: Partial<EnvelopePlaces> = {}) =>
    layoutWarnings(envelopeLayout(format("C6"), { ...home, recipient }, { ...settings, ...change }), measure);

  it("is nothing for a usual address at the usual places, on every envelope", () => {
    for (const size of printed) {
      for (const usual of [abroad, home]) {
        assert.deepEqual(layoutWarnings(envelopeLayout(size, usual, settings), measure), [], size.key);
      }
    }
    assert.deepEqual(warned(""), []);
  });

  it("is the postage, the strip kept clear, the edge or the other address", () => {
    assert.deepEqual(warned(Array(12).fill("Line").join("\n")), ["The buyer’s address reaches the corner for the postage."]);
    assert.deepEqual(warned(home.recipient, { recipientBottomMm: 14 }), [
      "The buyer’s address reaches the lowest 15 mm, which the post keeps clear.",
    ]);
    assert.deepEqual(warned("A".repeat(80)), ["The buyer’s address does not fit on the envelope."]);
    assert.deepEqual(warned(home.recipient, { recipientRightMm: 100, recipientBottomMm: 80 }), ["The two addresses overlap."]);
    assert.deepEqual(warned(home.recipient, { senderLeftMm: 90 }), ["Your address reaches the corner for the postage."]);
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

  it("holds both addresses inside it, with no line broken", () => {
    for (const sheet of LABEL_SHEETS) {
      const place = labelCount(sheet);
      const at = labelPlace(sheet, place);
      const layout = labelLayout(sheet, place, abroad, settings, measure);
      assert.deepEqual(layout.page, SHEET);
      assert.deepEqual(text(layout, "recipient"), ["Hans Muster", "Musterstraße 12", "10115 Berlin", "NIEMCY / GERMANY"]);
      assert.deepEqual(text(layout, "sender")!.join(", ").split(", ").length, 4);
      for (const key of ["sender", "recipient"]) {
        const b = boxOf(layout, key);
        assert.ok(b.leftMm >= at.leftMm && right(b) <= at.leftMm + sheet.widthMm, sheet.key);
        assert.ok(b.topMm >= at.topMm && bottom(b) <= at.topMm + sheet.heightMm, sheet.key);
      }
      assert.ok(bottom(boxOf(layout, "sender")) <= boxOf(layout, "recipient").topMm);
      assert.deepEqual(layoutWarnings(layout, measure), []);
    }
  });

  it("makes the text smaller where the address would not fit, and says when even that does not help", () => {
    const sheet = labelSheet("8");
    const of = (length: number) => labelLayout(sheet, 1, { ...home, recipient: "a".repeat(length) }, settings, measure);
    assert.ok(block(of(50), "recipient")!.fontMm < block(of(10), "recipient")!.fontMm);
    assert.deepEqual(layoutWarnings(of(50), measure), []);
    assert.deepEqual(layoutWarnings(of(200), measure), ["The buyer’s address does not fit on the label."]);
  });
});

describe("the test print", () => {
  it("puts its cross where it says, clear of the made-up address", () => {
    for (const size of printed) {
      const layout = testEnvelopeLayout(size, { address: null, country: "PL" }, settings);
      const [across, down] = layout.rules;
      near(across.leftMm + across.widthMm / 2, TEST_CROSS.leftMm);
      near(down.topMm + down.heightMm / 2, TEST_CROSS.topMm);
      assert.ok(right(boxOf(layout, "note")) < boxOf(layout, "recipient").leftMm, size.key);
      assert.ok(bottom(boxOf(layout, "note")) < size.heightMm, size.key);
    }
  });
});

describe("the printed document", () => {
  it("is one page as large as the paper, and holds what was typed as text", () => {
    const layout = envelopeLayout(format("C6"), { ...abroad, recipient: `<img src=x onerror="alert(1)">\n1 & 2` }, settings);
    const html = printDocumentHtml(layout, "Envelope", exact);
    assert.match(html, /@page\{size:162mm 114mm;margin:0\}/);
    assert.ok(!html.includes("<img"));
    assert.ok(html.includes("&#60;img src=x onerror=&#34;alert(1)&#34;&#62;"));
    assert.ok(html.includes("1 &#38; 2"));
    assert.ok(!html.includes("postage"), "the guides are not printed");
  });

  it("anchors each address in its corner, moved by what the printer is off by", () => {
    const layout = envelopeLayout(format("C6"), abroad, settings);
    const html = printDocumentHtml(layout, "Envelope", { offsetXMm: 2, offsetYMm: -1.5 });
    assert.ok(html.includes("left:12mm;top:8.5mm;"));
    // Half a millimetre less from the bottom: the page's box is that much short of the paper.
    assert.ok(html.includes("right:13mm;bottom:21mm;"));
    assert.ok(html.includes("white-space:nowrap"));
  });

  it("needs its paper chosen, which the page says and cannot do", () => {
    assert.match(paperAdvice(format("C6")), /the paper C6 · 162 × 114 mm,/);
    assert.match(paperAdvice(SHEET), /the paper A4,/);
  });
});
