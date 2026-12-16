// The four stamp-attribute dictionaries (#71/#72) — colour, watermark, paper, printing method — as
// one closed set, so the domain module, the actions and the Settings panel are written once and
// dispatch over a kind rather than existing four times. Pure: no Prisma, no React, no
// `server-only`, so the panel can read the labels and the domain module the kinds.

import { parseSizeMm } from "./stamp-size";
import { ISSUE_FORMAT_FILTER_PARAM } from "./issue-format-filter";

export const STAMP_ATTRIBUTE_KINDS = ["color", "watermark", "paper", "printing"] as const;

export type StampAttributeKind = (typeof STAMP_ATTRIBUTE_KINDS)[number];

/** How each dictionary is named on screen. `noun` is the thing a row is ("colour"), used in
 * buttons, dialog titles and error messages; `heading` heads its section on the Attributes tab;
 * `field` labels the one value a stamp has, on the stamp form and its detail card. */
export const STAMP_ATTRIBUTE_LABELS: Readonly<
  Record<
    StampAttributeKind,
    { noun: string; plural: string; heading: string; field: string; example: string }
  >
> = {
  color: {
    noun: "colour",
    plural: "colours",
    heading: "Colours",
    field: "Colour",
    example: "e.g. Carmine",
  },
  watermark: {
    noun: "watermark",
    plural: "watermarks",
    heading: "Watermarks",
    field: "Watermark",
    example: "e.g. Lozenges",
  },
  paper: {
    noun: "paper",
    plural: "papers",
    heading: "Papers",
    field: "Paper",
    example: "e.g. Thin paper",
  },
  printing: {
    noun: "printing method",
    plural: "printing methods",
    heading: "Printing methods",
    field: "Printing method",
    example: "e.g. Photogravure",
  },
};

export function isStampAttributeKind(value: unknown): value is StampAttributeKind {
  return typeof value === "string" && (STAMP_ATTRIBUTE_KINDS as readonly string[]).includes(value);
}

/** The two attributes that are **not** dictionaries (#71): printed facts about one stamp, stored as
 * printed and never translated. Named here beside the four kinds so the six read as one set
 * wherever they are entered or shown. */
export const STAMP_TEXT_ATTRIBUTES = ["denomination", "perforation", "inscriptions"] as const;

export type StampTextAttribute = (typeof STAMP_TEXT_ATTRIBUTES)[number];

export const STAMP_TEXT_ATTRIBUTE_LABELS: Readonly<
  Record<StampTextAttribute, { field: string; example: string }>
> = {
  denomination: { field: "Denomination", example: "e.g. 10 gr" },
  perforation: { field: "Perforation", example: "e.g. 11½" },
  // What is printed on the stamp (#3265), as printed — a third text attribute.
  inscriptions: { field: "Inscriptions", example: "e.g. POCZTA POLSKA" },
};

/**
 * A stamp's six attributes resolved for **display** — the dictionary references already turned into
 * the names they point at. What every read model carries and every screen draws, so a row, a tree
 * node and a detail card cannot each resolve a `colorId` their own way. Null is the normal value.
 */
export interface StampAttributeLabels {
  denomination: string | null;
  perforation: string | null;
  /** What is printed on the stamp (#3265); optional so read models built before it still type. */
  inscriptions?: string | null;
  color: string | null;
  watermark: string | null;
  paper: string | null;
  printing: string | null;
}

export const NO_STAMP_ATTRIBUTES: StampAttributeLabels = {
  denomination: null,
  perforation: null,
  color: null,
  watermark: null,
  paper: null,
  printing: null,
};

/** Display order and field label of the six, in one place: the form's fields, the detail card's
 * rows and the list line's values all walk this, so they cannot disagree about what an attribute is
 * called or where it comes in the reading. Denomination and perforation lead because they are what
 * a catalogue prints first. */
export const STAMP_ATTRIBUTE_FIELDS: readonly {
  key: keyof StampAttributeLabels;
  label: string;
}[] = [
  { key: "denomination", label: STAMP_TEXT_ATTRIBUTE_LABELS.denomination.field },
  { key: "perforation", label: STAMP_TEXT_ATTRIBUTE_LABELS.perforation.field },
  ...STAMP_ATTRIBUTE_KINDS.map((kind) => ({
    key: kind as keyof StampAttributeLabels,
    label: STAMP_ATTRIBUTE_LABELS[kind].field,
  })),
  // Last: a line of printed words, longer than the rest (#3265).
  { key: "inscriptions", label: STAMP_TEXT_ATTRIBUTE_LABELS.inscriptions.field },
];

/** The attributes the stamp actually states, in display order — what a card lists and a row line
 * draws. Empty means the stamp states none, which is the case a caller omits itself for. */
export function statedStampAttributes(
  attributes: StampAttributeLabels | null | undefined
): { key: keyof StampAttributeLabels; label: string; value: string }[] {
  if (!attributes) return [];
  return STAMP_ATTRIBUTE_FIELDS.flatMap(({ key, label }) => {
    const value = attributes[key];
    return value ? [{ key, label, value }] : [];
  });
}

/**
 * The six as a write takes them (#736). `undefined` leaves the stored value untouched — the form
 * did not render that field, which is what a dictionary with no entries and a not-yet-loaded dialog
 * both look like — `null` clears it, a string sets it.
 */
export interface StampAttributeInput {
  denomination?: string | null;
  perforation?: string | null;
  inscriptions?: string | null;
  colorId?: string | null;
  watermarkId?: string | null;
  paperId?: string | null;
  printingId?: string | null;
  /** The form the stamp was issued in (#2439) — souvenir sheet, booklet pane… — on the same rule:
   * `null` is an ordinary stamp. Not one of the six, but entered on the same form and written by the
   * same patch, so it rides the same field list. */
  issueFormatId?: string | null;
  /** The size, in millimetres (#763), on the same `undefined` / `null` / value rule as the six —
   * but numbers, because unlike a denomination a size is arithmetic: it is divided into a hawid
   * strip. Parsed by {@link parseStampSizeInput}, which reports a figure it cannot read instead of
   * letting it arrive here as a null that would erase a real measurement. */
  widthMm?: number | null;
  heightMm?: number | null;
  /** The scanning profile the size in the form was measured with (#1443) — sent by the stamp form
   * only while its figures are still the measurement it accepted. Never a column write of its own:
   * `stampSizeProfileWrite` turns it and the figures into `Stamp.sizeScanningProfileId`. */
  sizeMeasuredWith?: string | null;
}

/** The two size columns, named where the six are so the eight read as one set at every call site
 * that walks them. Separate from {@link STAMP_ATTRIBUTE_INPUT_FIELDS} because these are numbers and
 * that loop is over strings. */
export const STAMP_SIZE_INPUT_FIELDS = ["widthMm", "heightMm"] as const;

export type StampSizeInputField = (typeof STAMP_SIZE_INPUT_FIELDS)[number];

/** How each is labelled on the form and on the stamp's own screen. */
export const STAMP_SIZE_LABELS: Readonly<
  Record<StampSizeInputField, { field: string; example: string }>
> = {
  widthMm: { field: "Width (mm)", example: "e.g. 21.5" },
  heightMm: { field: "Height (mm)", example: "e.g. 25.5" },
};

/** The six column names a write and a form both address them by — and the issue format's
 * (#2439), a reference written on exactly the same `undefined` / `null` / id rule. */
export const STAMP_ATTRIBUTE_INPUT_FIELDS = [
  ...STAMP_TEXT_ATTRIBUTES,
  ...STAMP_ATTRIBUTE_KINDS.map((kind) => `${kind}Id` as const),
  "issueFormatId",
] as const satisfies readonly (keyof StampAttributeInput)[];

/** The stamp form's six fields off a submitted `FormData` (#736), parsed once for both the add and
 * the edit action so the two cannot read the same form differently. A field the form did not render
 * is left out entirely rather than read as a blank. */
export function parseStampAttributes(formData: FormData): StampAttributeInput {
  const input: StampAttributeInput = {};
  for (const field of STAMP_ATTRIBUTE_INPUT_FIELDS) {
    if (!formData.has(field)) continue;
    input[field] = ((formData.get(field) as string | null) ?? "").trim() || null;
  }
  return input;
}

/**
 * The two size fields off the same form (#763) — **with the reading that failed**, which is why
 * they are parsed apart from the six.
 *
 * A denomination this app cannot read is still a denomination and is stored as typed. A size it
 * cannot read is nothing at all, and storing it as *no size* would be worse than refusing it: the
 * stamp then borrows its checklist neighbour's figure (`stamp-size.ts`) and a hawid gets cut to a
 * number the collector never accepted. So an unreadable figure comes back as a message the action
 * returns, and nothing is written.
 */
export function parseStampSizeInput(formData: FormData): {
  input: StampAttributeInput;
  error: string | null;
} {
  const input: StampAttributeInput = {};
  for (const field of STAMP_SIZE_INPUT_FIELDS) {
    if (!formData.has(field)) continue;
    const parsed = parseSizeMm(formData.get(field) as string | null);
    if (!parsed.ok) {
      return {
        input: {},
        error: `${STAMP_SIZE_LABELS[field].field} must be a figure in millimetres, like 21.5.`,
      };
    }
    input[field] = parsed.mm;
  }
  const measuredWith = formData.get("sizeMeasuredWith");
  if (typeof measuredWith === "string" && measuredWith) input.sizeMeasuredWith = measuredWith;
  return { input, error: null };
}

/** The subset of {@link StampAttributeInput} a caller actually supplied, as a Prisma `data` patch:
 * a key left `undefined` is dropped, so a write that does not manage the attributes cannot blank
 * them. The same rule `colnectId` follows on the stamp update. */
export function pickStampAttributeWrites(input: StampAttributeInput): StampAttributeInput {
  const writes: StampAttributeInput = {};
  for (const field of STAMP_ATTRIBUTE_INPUT_FIELDS) {
    if (input[field] !== undefined) writes[field] = input[field] || null;
  }
  // The size on the same rule (#763), but without the `|| null`: nothing this app accepts as a
  // dimension is falsy, and a coercion there would be a rule waiting to erase a figure.
  for (const field of STAMP_SIZE_INPUT_FIELDS) {
    if (input[field] !== undefined) writes[field] = input[field];
  }
  return writes;
}

/** The list filters the four dictionaries get (#737), keyed the way the URL, the query hook and
 * `StampListFilterOpts` all name them. Denomination and perforation are absent on purpose: they are
 * free text and are matched by the list's own search box. */
export const STAMP_ATTRIBUTE_FILTER_KEYS = STAMP_ATTRIBUTE_KINDS.map(
  (kind) => `${kind}Ids` as const
);

/** The keys the Stamps list carries its catalogue filters under: the four dictionaries, and the
 * issue format (#2440), which travels with them — the same multi-select reading over a stamp column,
 * with `ORDINARY_STAMP_ISSUE_FORMAT` standing for the stamps that have none. */
export const STAMP_LIST_CATALOGUE_FILTER_KEYS = [
  ...STAMP_ATTRIBUTE_FILTER_KEYS,
  ISSUE_FORMAT_FILTER_PARAM,
] as const;

export type StampAttributeFilterKey = (typeof STAMP_LIST_CATALOGUE_FILTER_KEYS)[number];

export type StampAttributeFilters = Partial<Record<StampAttributeFilterKey, string[]>>;

/** The catalogue filters off a query string, each a comma-joined id list. An absent or empty param
 * is *no filter*, which is what an empty `MultiSelectFilter` selection means everywhere else. */
export function stampAttributeFiltersFromParams(
  sp: URLSearchParams | { get(key: string): string | null }
): StampAttributeFilters {
  const filters: StampAttributeFilters = {};
  for (const key of STAMP_LIST_CATALOGUE_FILTER_KEYS) {
    const ids = (sp.get(key) ?? "").split(",").filter(Boolean);
    if (ids.length > 0) filters[key] = ids;
  }
  return filters;
}
