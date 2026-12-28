import { addressLines, countryLines } from "./countries";

// Where everything stands on an addressed envelope or label (#3722), in millimetres — pure, so the
// dialog's preview and the paper are one layout, and the rules are tested without a printer.
//
// The rules are the post's: the recipient stands in the right half, the top right corner is for the
// postage, the lowest 15 mm are read by machines and stay empty, and the country comes last.

export interface EnvelopeSize {
  /** The longer side. */
  widthMm: number;
  heightMm: number;
}

export const ENVELOPE_FORMATS = [
  { key: "C6", widthMm: 162, heightMm: 114 },
  { key: "DL", widthMm: 220, heightMm: 110 },
  { key: "C5", widthMm: 229, heightMm: 162 },
  { key: "C4", widthMm: 324, heightMm: 229 },
] as const satisfies readonly ({ key: string } & EnvelopeSize)[];

/** The sizes an envelope of one's own can have: the smallest a letter may be, and a large mailer. */
export const ENVELOPE_MIN: EnvelopeSize = { widthMm: 140, heightMm: 90 };
export const ENVELOPE_MAX_MM = 600;

/** What is said to a size {@link envelopeSize} refuses. */
export const ENVELOPE_SIZE_MESSAGE = `An envelope is at least ${ENVELOPE_MIN.widthMm} × ${ENVELOPE_MIN.heightMm} mm and at most ${ENVELOPE_MAX_MM} mm long, in whole millimetres.`;

/** The two sides as a size, the longer one across; null where they are no envelope's. */
export function envelopeSize(sideMm: number, otherSideMm: number): EnvelopeSize | null {
  const widthMm = Math.max(sideMm, otherSideMm);
  const heightMm = Math.min(sideMm, otherSideMm);
  if (!Number.isInteger(widthMm) || !Number.isInteger(heightMm)) return null;
  if (widthMm > ENVELOPE_MAX_MM || widthMm < ENVELOPE_MIN.widthMm || heightMm < ENVELOPE_MIN.heightMm) return null;
  return { widthMm, heightMm };
}

/** *C5 · 229 × 162 mm*, or the millimetres alone for a size without a name. */
export function envelopeSizeLabel(size: EnvelopeSize): string {
  const format = envelopeFormatKey(size);
  const mm = `${size.widthMm} × ${size.heightMm} mm`;
  return format ? `${format} · ${mm}` : mm;
}

export function envelopeFormatKey(size: EnvelopeSize): string | null {
  return ENVELOPE_FORMATS.find((f) => f.widthMm === size.widthMm && f.heightMm === size.heightMm)?.key ?? null;
}

/** The widest and the longest sheet an A4 printer takes. */
const PRINTER_WIDTH_MM = 216;
const PRINTER_LENGTH_MM = 356;

/** Whether the envelope does not go through an A4 printer, so that its address is printed on a label. */
export function needsLabel(size: EnvelopeSize): boolean {
  return size.heightMm > PRINTER_WIDTH_MM || size.widthMm > PRINTER_LENGTH_MM;
}

export const ENVELOPE_TEXT_SIZES = [
  { key: "small", label: "Small", scale: 0.85 },
  { key: "normal", label: "Normal", scale: 1 },
  { key: "large", label: "Large", scale: 1.2 },
] as const;
export type EnvelopeTextSize = (typeof ENVELOPE_TEXT_SIZES)[number]["key"];

export function envelopeTextSize(value: string): EnvelopeTextSize {
  return ENVELOPE_TEXT_SIZES.find((s) => s.key === value)?.key ?? "normal";
}

export const SHEET: EnvelopeSize = { widthMm: 210, heightMm: 297 };

/** The A4 sheets of labels known here, named by how many labels they hold. */
export const LABEL_SHEETS = [
  { key: "4", columns: 2, rows: 2, widthMm: 105, heightMm: 148 },
  { key: "8", columns: 2, rows: 4, widthMm: 105, heightMm: 74 },
  { key: "10", columns: 2, rows: 5, widthMm: 105, heightMm: 57 },
] as const;
export type LabelSheet = (typeof LABEL_SHEETS)[number];
export type LabelSheetKey = LabelSheet["key"];

export function labelSheet(key: string): LabelSheet {
  return LABEL_SHEETS.find((s) => s.key === key) ?? LABEL_SHEETS[1];
}

export function labelCount(sheet: LabelSheet): number {
  return sheet.columns * sheet.rows;
}

/** The first place of the sheet no label was printed on; null once every one was. */
export function nextLabelPlace(sheet: LabelSheet, used: readonly number[]): number | null {
  for (let place = 1; place <= labelCount(sheet); place++) if (!used.includes(place)) return place;
  return null;
}

/** Where a place lies on the sheet, counted from 1 along the rows. */
export function labelPlace(sheet: LabelSheet, place: number): { leftMm: number; topMm: number } {
  const at = place - 1;
  return {
    leftMm: (at % sheet.columns) * sheet.widthMm,
    // A sheet whose rows do not fill the page has the rest shared between its top and its bottom.
    topMm: (SHEET.heightMm - sheet.rows * sheet.heightMm) / 2 + Math.floor(at / sheet.columns) * sheet.heightMm,
  };
}

/** What is printed, whatever it is printed on. */
export interface EnvelopeAddresses {
  /** The recipient's lines as pasted, and where they are. */
  recipient: string;
  country: string;
  /** The sender's lines, or null to leave the sender out. */
  sender: string | null;
  /** Where the letter is posted: the sender's country, printed or not. */
  senderCountry: string;
}

export interface PrintSettings {
  textSize: EnvelopeTextSize;
  /** How far this printer has to be corrected: right and down. */
  offsetXMm: number;
  offsetYMm: number;
}

export interface TextBlock {
  key: "sender" | "recipient" | "note";
  leftMm: number;
  topMm: number;
  widthMm: number;
  heightMm: number;
  fontMm: number;
  /** In the middle of its height, or at its top. */
  middle: boolean;
  lines: { text: string; strong?: boolean }[];
}

/** A thin printed line: one of its two sides is no thicker than the line itself. */
export interface PrintedRule {
  leftMm: number;
  topMm: number;
  widthMm: number;
  heightMm: number;
}

/** An area kept free, drawn on the screen and never printed. */
export interface Guide extends PrintedRule {
  label: string;
}

export interface PrintLayout {
  page: EnvelopeSize;
  blocks: TextBlock[];
  rules: PrintedRule[];
  guides: Guide[];
}

export const LINE_HEIGHT = 1.35;
/** How wide a letter is on average, as a part of the text's height; on the wide side. */
const LETTER_WIDTH = 0.56;
const SMALLEST_FONT_MM = 2.4;
const CLEAR_BOTTOM_MM = 15;
const RULE_MM = 0.2;

/** How many lines the texts take in a width, long ones broken. */
function linesTaken(lines: readonly { text: string }[], fontMm: number, widthMm: number): number {
  const perLine = Math.max(1, Math.floor(widthMm / (fontMm * LETTER_WIDTH)));
  return lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.text.length / perLine)), 0);
}

/** The font wanted, or the largest smaller one with which the lines fit their box. */
function fittingFont(block: Omit<TextBlock, "fontMm">, wantedMm: number): number {
  let font = wantedMm;
  while (
    font > SMALLEST_FONT_MM &&
    linesTaken(block.lines, font, block.widthMm) * font * LINE_HEIGHT > block.heightMm
  ) {
    font -= 0.1;
  }
  return Math.round(font * 100) / 100;
}

function textBlock(block: Omit<TextBlock, "fontMm">, wantedFontMm: number): TextBlock {
  return { ...block, fontMm: fittingFont(block, wantedFontMm) };
}

/** Whether the letter leaves the sender's country, and so needs the countries on it. */
function goesAbroad(addresses: EnvelopeAddresses): boolean {
  return addresses.country !== addresses.senderCountry;
}

function recipientLines(addresses: EnvelopeAddresses): TextBlock["lines"] {
  return [
    ...addressLines(addresses.recipient).map((text) => ({ text })),
    ...(goesAbroad(addresses)
      ? countryLines(addresses.country, addresses.senderCountry).map((text) => ({ text, strong: true }))
      : []),
  ];
}

function senderLines(addresses: EnvelopeAddresses): string[] {
  const lines = addressLines(addresses.sender ?? "");
  if (lines.length === 0) return [];
  return goesAbroad(addresses)
    ? [...lines, ...countryLines(addresses.senderCountry, addresses.senderCountry)]
    : lines;
}

const scaleOf = (settings: PrintSettings) => ENVELOPE_TEXT_SIZES.find((s) => s.key === settings.textSize)!.scale;

/** The whole layout moved by the printer's correction. The guides stay: they are the envelope's. */
function corrected(layout: PrintLayout, settings: PrintSettings): PrintLayout {
  const move = <T extends { leftMm: number; topMm: number }>(at: T): T => ({
    ...at,
    leftMm: at.leftMm + settings.offsetXMm,
    topMm: at.topMm + settings.offsetYMm,
  });
  return { ...layout, blocks: layout.blocks.map(move), rules: layout.rules.map(move) };
}

/** An address straight on an envelope. */
export function envelopeLayout(
  size: EnvelopeSize,
  addresses: EnvelopeAddresses,
  settings: PrintSettings
): PrintLayout {
  return corrected(addressedEnvelope(size, addresses, settings), settings);
}

/** The envelope's layout before the printer's correction. */
function addressedEnvelope(size: EnvelopeSize, addresses: EnvelopeAddresses, settings: PrintSettings): PrintLayout {
  const scale = scaleOf(settings);
  const small = Math.min(1, size.widthMm / 200);
  const postage = { widthMm: 62 * small, heightMm: 38 * small };
  const postageBottom = 5 + postage.heightMm;
  const left = size.widthMm * 0.52;
  const top = postageBottom + 3;
  const blocks: TextBlock[] = [];
  const sender = senderLines(addresses);
  if (sender.length > 0) {
    blocks.push(
      textBlock(
        {
          key: "sender",
          leftMm: 10,
          topMm: 9,
          widthMm: size.widthMm - postage.widthMm - 5 - 10 - 5,
          heightMm: postageBottom - 9,
          middle: false,
          lines: sender.map((text) => ({ text })),
        },
        3.3 * scale
      )
    );
  }
  blocks.push(
    textBlock(
      {
        key: "recipient",
        leftMm: left,
        topMm: top,
        widthMm: size.widthMm - left - 8,
        heightMm: size.heightMm - top - CLEAR_BOTTOM_MM - 2,
        middle: true,
        lines: recipientLines(addresses),
      },
      (size.widthMm > 200 ? 4.6 : 4.2) * scale
    )
  );
  return {
    page: size,
    blocks,
    rules: [],
    guides: [
      { label: "postage", leftMm: size.widthMm - 5 - postage.widthMm, topMm: 5, ...postage },
      {
        label: `${CLEAR_BOTTOM_MM} mm kept clear`,
        leftMm: 0,
        topMm: size.heightMm - CLEAR_BOTTOM_MM,
        widthMm: size.widthMm,
        heightMm: CLEAR_BOTTOM_MM,
      },
    ],
  };
}

/** Marks at the four corners of a label: where to cut when the sheet is plain paper. */
function cornerMarks(left: number, top: number, width: number, height: number): PrintedRule[] {
  const long = 3;
  const right = left + width - RULE_MM;
  const bottom = top + height - RULE_MM;
  return [
    { leftMm: left, topMm: top, widthMm: long, heightMm: RULE_MM },
    { leftMm: left, topMm: top, widthMm: RULE_MM, heightMm: long },
    { leftMm: right - long, topMm: top, widthMm: long, heightMm: RULE_MM },
    { leftMm: right, topMm: top, widthMm: RULE_MM, heightMm: long },
    { leftMm: left, topMm: bottom, widthMm: long, heightMm: RULE_MM },
    { leftMm: left, topMm: bottom - long, widthMm: RULE_MM, heightMm: long },
    { leftMm: right - long, topMm: bottom, widthMm: long, heightMm: RULE_MM },
    { leftMm: right, topMm: bottom - long, widthMm: RULE_MM, heightMm: long },
  ];
}

/** An address on one place of an A4 sheet of labels, the sender in a small line above it. */
export function labelLayout(
  sheet: LabelSheet,
  place: number,
  addresses: EnvelopeAddresses,
  settings: PrintSettings
): PrintLayout {
  const scale = scaleOf(settings);
  const at = labelPlace(sheet, place);
  const inset = 8;
  const width = sheet.widthMm - 2 * inset;
  const blocks: TextBlock[] = [];
  const sender = senderLines(addresses);
  const senderHeight = sender.length > 0 ? 9 : 0;
  if (sender.length > 0) {
    blocks.push(
      textBlock(
        {
          key: "sender",
          leftMm: at.leftMm + inset,
          topMm: at.topMm + inset,
          widthMm: width,
          heightMm: senderHeight,
          middle: false,
          lines: [{ text: sender.join(", ") }],
        },
        2.8 * scale
      )
    );
  }
  const top = inset + senderHeight + 1;
  blocks.push(
    textBlock(
      {
        key: "recipient",
        leftMm: at.leftMm + inset,
        topMm: at.topMm + top,
        widthMm: width,
        heightMm: sheet.heightMm - top - inset,
        middle: true,
        lines: recipientLines(addresses),
      },
      4.6 * scale
    )
  );
  return corrected(
    {
      page: SHEET,
      blocks,
      rules: cornerMarks(at.leftMm, at.topMm, sheet.widthMm, sheet.heightMm),
      guides: [],
    },
    settings
  );
}

/** Where the cross of a test print has to come out, from the left and the top edge. */
export const TEST_CROSS = { leftMm: 30, topMm: 80 };

/** A test print: the collector's own envelope with a made-up recipient and a cross whose place can be
 *  measured, to find the two corrections. */
export function testEnvelopeLayout(
  size: EnvelopeSize,
  sender: { address: string | null; country: string },
  settings: PrintSettings
): PrintLayout {
  const layout = addressedEnvelope(
    size,
    {
      recipient: "Test Recipient\n1 Sample Street\n00-000 Sampletown",
      country: sender.country,
      sender: sender.address,
      senderCountry: sender.country,
    },
    settings
  );
  const { leftMm, topMm } = TEST_CROSS;
  const arm = 5;
  const half = RULE_MM / 2;
  layout.rules.push(
    { leftMm: leftMm - arm, topMm: topMm - half, widthMm: 2 * arm, heightMm: RULE_MM },
    { leftMm: leftMm - half, topMm: topMm - arm, widthMm: RULE_MM, heightMm: 2 * arm }
  );
  layout.blocks.push({
    key: "note",
    leftMm: 10,
    topMm: topMm + arm + 1,
    widthMm: size.widthMm * 0.52 - 14,
    heightMm: 9,
    fontMm: 2.6,
    middle: false,
    lines: [{ text: `The cross should be ${leftMm} mm from the left edge and ${topMm} mm from the top.` }],
  });
  return corrected(layout, settings);
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The font of an address: plain, and on every computer. */
export const ENVELOPE_FONT = `Arial, "Liberation Sans", "DejaVu Sans", Helvetica, sans-serif`;

/**
 * The layout as a page of its own, as large as the envelope or the sheet, for the browser to print.
 * `title` is what a saved PDF is called; it names the sale and never the recipient.
 */
export function printDocumentHtml(layout: PrintLayout, title: string): string {
  const box = (at: PrintedRule) =>
    `left:${mm(at.leftMm)};top:${mm(at.topMm)};width:${mm(at.widthMm)};height:${mm(at.heightMm)}`;
  const rules = layout.rules.map((rule) => `<div class="r" style="${box(rule)}"></div>`);
  const blocks = layout.blocks.map(
    (block) =>
      `<div class="b" style="${box(block)};font-size:${mm(block.fontMm)};justify-content:${
        block.middle ? "center" : "flex-start"
      }">${block.lines
        .map((line) => `<div${line.strong ? ' class="s"' : ""}>${escapeHtml(line.text)}</div>`)
        .join("")}</div>`
  );
  const { widthMm, heightMm } = layout.page;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page{size:${mm(widthMm)} ${mm(heightMm)};margin:0}
html,body{margin:0;padding:0;background:#fff;color:#000}
.p{position:relative;overflow:hidden;width:${mm(widthMm)};height:${mm(heightMm - 0.5)};break-after:avoid;font-family:${ENVELOPE_FONT};line-height:${LINE_HEIGHT}}
.b{position:absolute;display:flex;flex-direction:column;overflow-wrap:anywhere}
.s{font-weight:700}
.r{position:absolute;background:#999;-webkit-print-color-adjust:exact;print-color-adjust:exact}
</style></head><body><div class="p">${rules.join("")}${blocks.join("")}</div></body></html>`;
}

const mm = (value: number) => `${Math.round(value * 100) / 100}mm`;
