import { addressLines, countryLines } from "./countries";

// Where everything stands on an addressed envelope or label (#3722), in millimetres — pure, so the
// dialog's preview and the paper are one layout, and the rules are tested without a printer.
//
// The rules are the post's: the recipient stands low on the right, the top right corner is for the
// postage, the lowest 15 mm are read by machines and stay empty, and the country comes last.
//
// **On an envelope each address is anchored in its corner and grows from there** (#3730, the owner,
// 2026-12-28): the recipient from the bottom right, up and to the left, the sender from the top left. A
// line is never broken and the text never made smaller, since breaking a long line is the collector's own
// job; an address that reaches what should stay free is only said to ({@link layoutWarnings}).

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

/** What the browser's print window has to be told, since a page cannot choose the paper of a printer: it
 *  gives its size, and only a saved PDF follows it. The margins and the scale are right as they are. */
export function paperAdvice(page: EnvelopeSize): string {
  const paper = page === SHEET ? "A4" : envelopeSizeLabel(page);
  return `In the print window choose the paper ${paper}, and leave the margins and the scale at their defaults.`;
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
  { key: "larger", label: "Larger", scale: 1.45 },
  { key: "largest", label: "Largest", scale: 1.75 },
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
  /** Whether the priority mark is printed. */
  priority?: boolean;
}

/** Where the two addresses and the priority mark stand: from the edges of the corner each is anchored in. */
export interface EnvelopePlaces {
  recipientRightMm: number;
  recipientBottomMm: number;
  senderLeftMm: number;
  senderTopMm: number;
  priorityLeftMm: number;
  priorityTopMm: number;
}

/** The recipient low on the right, as far off the 15 mm kept clear as a printer may be off; the priority
 *  mark on the left, under the sender. */
export const ENVELOPE_PLACES: EnvelopePlaces = {
  recipientRightMm: 15,
  recipientBottomMm: 20,
  senderLeftMm: 10,
  senderTopMm: 10,
  priorityLeftMm: 10,
  priorityTopMm: 45,
};

/** Further than this from its corner no address is on an envelope a printer takes. */
export const ENVELOPE_PLACE_MAX_MM = 300;

/** How far this printer has to be corrected: right and down. */
export interface PrinterCorrection {
  offsetXMm: number;
  offsetYMm: number;
}

/** What on an envelope has a place in the settings. */
export type PlacedBlock = "sender" | "recipient" | "priority";

/** Lines of text that are never broken, anchored in a corner of the page. */
export interface TextBlock {
  key: PlacedBlock | "note";
  corner: "top-left" | "bottom-right";
  /** From the left edge, or from the right one. */
  xMm: number;
  /** From the top edge, or from the bottom one. */
  yMm: number;
  fontMm: number;
  lines: { text: string; strong?: boolean }[];
  /** In a frame, in {@link PRIORITY_BLUE}. */
  framed?: true;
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
  /** What an address that is in it reaches, in a sentence. */
  name: string;
}

export interface PrintLayout {
  page: EnvelopeSize;
  /** What the addresses have to stay on: the envelope, or the label. */
  area: PrintedRule & { name: string };
  blocks: TextBlock[];
  rules: PrintedRule[];
  guides: Guide[];
}

export const LINE_HEIGHT = 1.35;
const SMALLEST_FONT_MM = 2.4;
const CLEAR_BOTTOM_MM = 15;
const RULE_MM = 0.2;

/** How wide a line is, as a part of the text's height. */
export type TextMeasure = (line: { text: string; strong?: boolean }) => number;

/** Where nothing can be measured: a letter as wide as it is on average, on the wide side. */
export const roughMeasure: TextMeasure = (line) => line.text.length * (line.strong ? 0.75 : 0.56);

const widest = (lines: TextBlock["lines"], measure: TextMeasure) => Math.max(0, ...lines.map(measure));

/** The font wanted, or the largest smaller one with which the lines fit a box as they are. */
function fittingFont(
  lines: TextBlock["lines"],
  wantedMm: number,
  box: { widthMm: number; heightMm: number },
  measure: TextMeasure
): number {
  const fits = Math.min(box.widthMm / widest(lines, measure), box.heightMm / (lines.length * LINE_HEIGHT));
  return Math.max(SMALLEST_FONT_MM, Math.min(wantedMm, Math.floor(fits * 100) / 100));
}

/** The post's own sticker is blue; dark enough to be read in black and white. */
export const PRIORITY_BLUE = "#0b3d91";
/** A frame's line and the space inside it, in parts of the text's height. */
export const FRAME = { line: 0.12, acrossPad: 0.5, downPad: 0.2 };

/** The place a block takes on the page. */
export function blockBox(page: EnvelopeSize, block: TextBlock, measure: TextMeasure): PrintedRule {
  const across = block.framed ? 2 * (FRAME.line + FRAME.acrossPad) : 0;
  const down = block.framed ? 2 * (FRAME.line + FRAME.downPad) : 0;
  const widthMm = (widest(block.lines, measure) + across) * block.fontMm;
  const heightMm = (block.lines.length * LINE_HEIGHT + down) * block.fontMm;
  const fromFar = block.corner === "bottom-right";
  return {
    leftMm: fromFar ? page.widthMm - block.xMm - widthMm : block.xMm,
    topMm: fromFar ? page.heightMm - block.yMm - heightMm : block.yMm,
    widthMm,
    heightMm,
  };
}

/** The step an address moves in when it is dragged. */
const DRAG_STEP_MM = 0.5;

/**
 * Where a block stands once it is dragged `right` and `down` (#3744, the owner, 2026-12-29): still counted
 * from its own corner, so a longer address grows from there. It stays on the page, whose size less the
 * block's own is `free`.
 */
export function draggedPlace(
  block: Pick<TextBlock, "corner" | "xMm" | "yMm">,
  by: { rightMm: number; downMm: number },
  free: { widthMm: number; heightMm: number }
): { xMm: number; yMm: number } {
  const sign = block.corner === "top-left" ? 1 : -1;
  const place = (mm: number, most: number) => {
    const step = Math.round(mm / DRAG_STEP_MM) * DRAG_STEP_MM;
    // A block at the far edge stands at what is left there, not at the nearest step beyond it.
    return Math.max(0, Math.min(step, Math.floor(most * 10) / 10, ENVELOPE_PLACE_MAX_MM));
  };
  return {
    xMm: place(block.xMm + sign * by.rightMm, free.widthMm),
    yMm: place(block.yMm + sign * by.downMm, free.heightMm),
  };
}

/** The settings that hold the place of a block. */
export function placeSettings(
  what: PlacedBlock,
  at: { xMm: number; yMm: number }
): Partial<EnvelopePlaces> {
  switch (what) {
    case "recipient":
      return { recipientRightMm: at.xMm, recipientBottomMm: at.yMm };
    case "sender":
      return { senderLeftMm: at.xMm, senderTopMm: at.yMm };
    case "priority":
      return { priorityLeftMm: at.xMm, priorityTopMm: at.yMm };
  }
}

/** Touching is not reaching. */
const TOUCH_MM = 0.05;

function overlap(a: PrintedRule, b: PrintedRule): boolean {
  return (
    a.leftMm + a.widthMm > b.leftMm + TOUCH_MM &&
    b.leftMm + b.widthMm > a.leftMm + TOUCH_MM &&
    a.topMm + a.heightMm > b.topMm + TOUCH_MM &&
    b.topMm + b.heightMm > a.topMm + TOUCH_MM
  );
}

function inside(a: PrintedRule, area: PrintedRule): boolean {
  return (
    a.leftMm >= area.leftMm - TOUCH_MM &&
    a.topMm >= area.topMm - TOUCH_MM &&
    a.leftMm + a.widthMm <= area.leftMm + area.widthMm + TOUCH_MM &&
    a.topMm + a.heightMm <= area.topMm + area.heightMm + TOUCH_MM
  );
}

/** What an address reaches that it should not. It is printed all the same. */
export function layoutWarnings(layout: PrintLayout, measure: TextMeasure): string[] {
  const box = (key: TextBlock["key"]) => {
    const block = layout.blocks.find((b) => b.key === key);
    return block && block.lines.length > 0 ? blockBox(layout.page, block, measure) : null;
  };
  const recipient = box("recipient");
  const sender = box("sender");
  const priority = box("priority");
  const warnings: string[] = [];
  for (const [name, at] of [["The buyer’s address", recipient], ["Your address", sender], ["The priority mark", priority]] as const) {
    if (!at) continue;
    if (!inside(at, layout.area)) warnings.push(`${name} does not fit on the ${layout.area.name}.`);
    else for (const guide of layout.guides) if (overlap(at, guide)) warnings.push(`${name} reaches ${guide.name}.`);
  }
  if (recipient && sender && overlap(recipient, sender)) warnings.push("The two addresses overlap.");
  if (priority && ((recipient && overlap(priority, recipient)) || (sender && overlap(priority, sender)))) {
    warnings.push("The priority mark overlaps an address.");
  }
  return warnings;
}

/** Whether the letter leaves the sender's country, and so needs the countries on it. */
function goesAbroad(addresses: EnvelopeAddresses): boolean {
  return addresses.country !== addresses.senderCountry;
}

function recipientLines(addresses: EnvelopeAddresses, words: EnvelopeCountryNames): TextBlock["lines"] {
  return [
    ...addressLines(addresses.recipient).map((text) => ({ text })),
    ...(goesAbroad(addresses)
      ? countryLines(addresses.country, addresses.senderCountry, words.countryInTwoLanguages).map((text) => ({
          text,
          strong: true,
        }))
      : []),
  ];
}

function senderLines(addresses: EnvelopeAddresses, words: EnvelopeCountryNames): string[] {
  const lines = addressLines(addresses.sender ?? "");
  if (lines.length === 0) return [];
  return goesAbroad(addresses)
    ? [...lines, ...countryLines(addresses.senderCountry, addresses.senderCountry, words.countryInTwoLanguages)]
    : lines;
}

/** How large each address is printed, chosen apart from the other (#3742, the owner, 2026-12-29). */
export interface EnvelopeTextSizes {
  /** The recipient's. */
  textSize: EnvelopeTextSize;
  senderTextSize: EnvelopeTextSize;
}

/** How the countries of a letter abroad are said (#3744, the owner, 2026-12-29). */
export interface EnvelopeCountryNames {
  /** In the sender's language and in English; otherwise in English alone. */
  countryInTwoLanguages: boolean;
}

/** How the priority mark is worded (#3744): Poczta Polska's rules ask for these two words on the side of the
 *  address, on its blue sticker or written on. The French one is what every post reads. */
function priorityWords(postedIn: string): string[] {
  return [postedIn === "PL" ? "PRIORYTET" : "PRIORITY", "PRIORITAIRE"];
}

/** When the priority mark is printed. */
export const PRIORITY_MARKS = [
  { key: "service", label: "For a priority service" },
  { key: "always", label: "Always" },
  { key: "never", label: "Never" },
] as const;
export type PriorityMark = (typeof PRIORITY_MARKS)[number]["key"];

export function priorityMark(value: string): PriorityMark {
  return PRIORITY_MARKS.find((m) => m.key === value)?.key ?? "service";
}

/** Whether a parcel gets the mark: `byPriority` says that the service it is sent by is a priority one. */
export function printsPriority(mark: PriorityMark, byPriority: boolean): boolean {
  return mark === "always" || (mark === "service" && byPriority);
}

/** What of the settings a single print can change and hand on to its size of envelope. */
export interface EnvelopeLook extends EnvelopePlaces, EnvelopeTextSizes, EnvelopeCountryNames {
  printSender: boolean;
}

/**
 * What every size of envelope can have for itself (#3744, the owner, 2026-12-29): the common settings hold,
 * over them those of the size, and over them what is changed for one print.
 */
export interface EnvelopeStyle extends EnvelopeLook, PrinterCorrection {
  priorityMark: PriorityMark;
}

/** The settings of one size, only those it has of its own. */
export type EnvelopeTypeStyle = EnvelopeSize & Partial<EnvelopeStyle>;

export const sameSize = (a: EnvelopeSize, b: EnvelopeSize) => a.widthMm === b.widthMm && a.heightMm === b.heightMm;

/** What a size of envelope has of its own. */
export function ownStyle(types: readonly EnvelopeTypeStyle[], size: EnvelopeSize): Partial<EnvelopeStyle> {
  const own: Partial<EnvelopeTypeStyle> = { ...types.find((t) => sameSize(t, size)) };
  delete own.widthMm;
  delete own.heightMm;
  return own;
}

/** The settings an envelope of `size` is printed with: the common ones under its own. */
export function styleOf<T extends EnvelopeStyle & { types: readonly EnvelopeTypeStyle[] }>(settings: T, size: EnvelopeSize): T {
  return { ...settings, ...ownStyle(settings.types, size) };
}

/** What of `changes` is other than the settings already say. */
export function realChanges(settings: EnvelopeLook, changes: Partial<EnvelopeLook>): Partial<EnvelopeLook> {
  return Object.fromEntries(
    Object.entries(changes).filter(([key, value]) => settings[key as keyof EnvelopeLook] !== value)
  );
}

const scaleOf = (textSize: EnvelopeTextSize) => ENVELOPE_TEXT_SIZES.find((s) => s.key === textSize)!.scale;

/** The height of the text on a C6, the envelope the others are measured against. */
const RECIPIENT_FONT_MM = 4.2;
const SENDER_FONT_MM = 3.3;
const PRIORITY_FONT_MM = 3.6;

const POINT_MM = 25.4 / 72;

/** A size of the recipient's text or the sender's in points, on an envelope of `size`. */
export function textSizePoints(
  who: "recipient" | "sender",
  textSize: EnvelopeTextSize,
  size: EnvelopeSize = ENVELOPE_FORMATS[0]
): number {
  const usualMm = who === "recipient" ? RECIPIENT_FONT_MM : SENDER_FONT_MM;
  return Math.round((usualMm * scaleOf(textSize) * envelopeTextScale(size)) / POINT_MM);
}

/**
 * How much larger the text is than on a C6: as much as the envelope is, by the square root of its area, so
 * that a C5 looks like a C6 held closer (#3740, the owner, 2026-12-29). By the area and not by a side, since
 * a long narrow envelope is not as large as it is long. Never smaller than on a C6, to stay readable.
 */
export function envelopeTextScale(size: EnvelopeSize): number {
  const [c6] = ENVELOPE_FORMATS;
  return Math.max(1, Math.sqrt((size.widthMm * size.heightMm) / (c6.widthMm * c6.heightMm)));
}

/** An address straight on an envelope. */
export function envelopeLayout(
  size: EnvelopeSize,
  addresses: EnvelopeAddresses,
  settings: EnvelopePlaces & EnvelopeTextSizes & EnvelopeCountryNames
): PrintLayout {
  const scale = envelopeTextScale(size);
  const small = Math.min(1, size.widthMm / 200);
  const postage = { widthMm: 62 * small, heightMm: 38 * small };
  const blocks: TextBlock[] = [];
  const sender = senderLines(addresses, settings);
  if (sender.length > 0) {
    blocks.push({
      key: "sender",
      corner: "top-left",
      xMm: settings.senderLeftMm,
      yMm: settings.senderTopMm,
      fontMm: SENDER_FONT_MM * scaleOf(settings.senderTextSize) * scale,
      lines: sender.map((text) => ({ text })),
    });
  }
  blocks.push({
    key: "recipient",
    corner: "bottom-right",
    xMm: settings.recipientRightMm,
    yMm: settings.recipientBottomMm,
    fontMm: RECIPIENT_FONT_MM * scaleOf(settings.textSize) * scale,
    lines: recipientLines(addresses, settings),
  });
  if (addresses.priority) {
    blocks.push({
      key: "priority",
      corner: "top-left",
      xMm: settings.priorityLeftMm,
      yMm: settings.priorityTopMm,
      fontMm: PRIORITY_FONT_MM * scale,
      lines: priorityWords(addresses.senderCountry).map((text) => ({ text, strong: true })),
      framed: true,
    });
  }
  return {
    page: size,
    area: { name: "envelope", leftMm: 0, topMm: 0, ...size },
    blocks,
    rules: [],
    guides: [
      {
        label: "postage",
        name: "the corner for the postage",
        leftMm: size.widthMm - 5 - postage.widthMm,
        topMm: 5,
        ...postage,
      },
      {
        label: `${CLEAR_BOTTOM_MM} mm kept clear`,
        name: `the lowest ${CLEAR_BOTTOM_MM} mm, which the post keeps clear`,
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

/** The sender's lines behind one another, as many to a row as fit; a line is never broken between rows. */
function senderRows(lines: readonly string[], widthMm: number, fontMm: number, measure: TextMeasure): string[] {
  const rows: string[] = [];
  for (const line of lines) {
    const longer = rows.length > 0 ? `${rows[rows.length - 1]}, ${line}` : line;
    if (rows.length > 0 && measure({ text: longer }) * fontMm <= widthMm) rows[rows.length - 1] = longer;
    else rows.push(line);
  }
  return rows;
}

/**
 * An address on one place of an A4 sheet of labels, the sender small above it. A label is as large as it
 * is and has margins of its own, so here the text gets smaller until its lines fit unbroken.
 */
export function labelLayout(
  sheet: LabelSheet,
  place: number,
  addresses: EnvelopeAddresses,
  settings: EnvelopeTextSizes & EnvelopeCountryNames,
  measure: TextMeasure
): PrintLayout {
  const at = labelPlace(sheet, place);
  const inset = 8;
  const widthMm = sheet.widthMm - 2 * inset;
  const xMm = at.leftMm + inset;
  const blocks: TextBlock[] = [];
  let top = inset;
  const sender = senderLines(addresses, settings);
  if (sender.length > 0) {
    const wantedMm = 2.8 * scaleOf(settings.senderTextSize);
    const lines = senderRows(sender, widthMm, wantedMm, measure).map((text) => ({ text }));
    const fontMm = fittingFont(lines, wantedMm, { widthMm, heightMm: sheet.heightMm / 3 }, measure);
    blocks.push({ key: "sender", corner: "top-left", xMm, yMm: at.topMm + top, fontMm, lines });
    top += lines.length * fontMm * LINE_HEIGHT + 2;
  }
  let bottom = inset;
  if (addresses.priority) {
    // One line along the bottom of the label, where no address is.
    const fontMm = 3;
    const mark: TextBlock = {
      key: "priority",
      corner: "top-left",
      xMm,
      yMm: 0,
      fontMm,
      lines: [{ text: priorityWords(addresses.senderCountry).join(" / "), strong: true }],
      framed: true,
    };
    const { heightMm } = blockBox(SHEET, mark, measure);
    blocks.push({ ...mark, yMm: at.topMm + sheet.heightMm - bottom - heightMm });
    bottom += heightMm + 2;
  }
  const lines = recipientLines(addresses, settings);
  if (lines.length > 0) {
    const heightMm = sheet.heightMm - top - bottom;
    const fontMm = fittingFont(lines, 4.6 * scaleOf(settings.textSize), { widthMm, heightMm }, measure);
    const free = Math.max(0, heightMm - lines.length * fontMm * LINE_HEIGHT);
    blocks.push({ key: "recipient", corner: "top-left", xMm, yMm: at.topMm + top + free / 2, fontMm, lines });
  }
  return {
    page: SHEET,
    area: { name: "label", ...at, widthMm: sheet.widthMm, heightMm: sheet.heightMm },
    blocks,
    rules: cornerMarks(at.leftMm, at.topMm, sheet.widthMm, sheet.heightMm),
    guides: [],
  };
}

/** Where the cross of a test print has to come out, from the left and the top edge. */
export const TEST_CROSS = { leftMm: 30, topMm: 80 };

/** A test print: the collector's own envelope with a made-up recipient and a cross whose place can be
 *  measured, to find the two corrections. */
export function testEnvelopeLayout(
  size: EnvelopeSize,
  sender: { address: string | null; country: string },
  settings: EnvelopeStyle
): PrintLayout {
  const layout = envelopeLayout(
    size,
    {
      recipient: "Test Recipient\n1 Sample Street\n00-000 Sampletown",
      country: sender.country,
      sender: sender.address,
      senderCountry: sender.country,
      priority: settings.priorityMark !== "never",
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
    corner: "top-left",
    xMm: 10,
    yMm: topMm + arm + 1,
    fontMm: 2.6,
    lines: [{ text: `The cross should be ${leftMm} mm from the left edge` }, { text: `and ${topMm} mm from the top.` }],
  });
  return layout;
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The font of an address: plain, and on every computer. */
export const ENVELOPE_FONT = `Arial, "Liberation Sans", "DejaVu Sans", Helvetica, sans-serif`;

/** What the page's box is short of the paper, so that rounding never makes a second page. */
const TRIM_MM = 0.5;

/**
 * The layout as a page of its own, as large as the envelope or the sheet, for the browser to print, moved by
 * what this printer is off by. `title` is what a saved PDF is called; it names the sale and never the
 * recipient.
 */
export function printDocumentHtml(layout: PrintLayout, title: string, correction: PrinterCorrection): string {
  const { offsetXMm: right, offsetYMm: down } = correction;
  const rules = layout.rules.map(
    (rule) =>
      `<div class="r" style="left:${mm(rule.leftMm + right)};top:${mm(rule.topMm + down)};width:${mm(rule.widthMm)};height:${mm(rule.heightMm)}"></div>`
  );
  const blocks = layout.blocks.map((block) => {
    const at =
      block.corner === "top-left"
        ? `left:${mm(block.xMm + right)};top:${mm(block.yMm + down)}`
        : `right:${mm(block.xMm - right)};bottom:${mm(block.yMm - down - TRIM_MM)}`;
    const lines = block.lines.map(
      (line) => `<div${line.strong ? ' class="s"' : ""}>${escapeHtml(line.text)}</div>`
    );
    return `<div class="b${block.framed ? " f" : ""}" style="${at};font-size:${mm(block.fontMm)}">${lines.join("")}</div>`;
  });
  const { widthMm, heightMm } = layout.page;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page{size:${mm(widthMm)} ${mm(heightMm)};margin:0}
html,body{margin:0;padding:0;background:#fff;color:#000}
.p{position:relative;overflow:hidden;width:${mm(widthMm)};height:${mm(heightMm - TRIM_MM)};break-after:avoid;font-family:${ENVELOPE_FONT};line-height:${LINE_HEIGHT}}
.b{position:absolute;white-space:nowrap}
.s{font-weight:700}
.f{border:${FRAME.line}em solid;border-radius:0.2em;padding:${FRAME.downPad}em ${FRAME.acrossPad}em;color:${PRIORITY_BLUE};text-align:center;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.r{position:absolute;background:#999;-webkit-print-color-adjust:exact;print-color-adjust:exact}
</style></head><body><div class="p">${rules.join("")}${blocks.join("")}</div></body></html>`;
}

const mm = (value: number) => `${Math.round(value * 100) / 100}mm`;
