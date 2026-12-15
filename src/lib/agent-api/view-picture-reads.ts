// The limits and the arithmetic of `get_view_pictures` (#3237, ADR-0091) — the one tool every view
// shares, for the thumbnails it draws.
//
// **Imports nothing**, for two readers at once: `pnpm test:unit` holds it, and a view's own bundle
// imports the limits from here (`mcp-views/shared/pictures.ts`), so the number a view batches by and
// the number the tool refuses above are one constant.

/** The tool's name: a view calls it by this, and it is the operation's. */
export const VIEW_PICTURES_TOOL = "get_view_pictures";

/** What a picture may be of. */
export const VIEW_PICTURE_KINDS = ["stamp", "copy", "offer"] as const;
export type ViewPictureKind = (typeof VIEW_PICTURE_KINDS)[number];

/** One thing a view wants a picture of. `id` is the row's id, as every tool answers it. */
export interface ViewPictureRef {
  readonly kind: ViewPictureKind;
  readonly id: string;
}

/** Things one call may name. A view with more asks again: a list is drawn a screen at a time. */
export const MAX_VIEW_PICTURES = 24;

/** The longest edge, in pixels: a thumbnail beside a line of a list, sharp on a dense screen. */
export const MAX_VIEW_PICTURE_EDGE = 200;
export const MIN_VIEW_PICTURE_EDGE = 64;
export const DEFAULT_VIEW_PICTURE_EDGE = MAX_VIEW_PICTURE_EDGE;

/**
 * The most base64 characters of pictures one answer carries.
 *
 * A host caps what a tool may answer — Claude at about 150,000 characters, past which the answer is
 * put aside as a file instead of handed over — and a thumbnail's size depends on what is in it, so a
 * count alone cannot keep an answer under any cap. The tool therefore stops adding pictures when the
 * next one would pass this, and names what it left out as `remaining`, for the view to ask again.
 * The margin under the cap is for the JSON around the pictures.
 */
export const VIEW_PICTURE_BUDGET_CHARS = 120_000;

/** How many base64 characters `byteLength` bytes take. */
export function base64Length(byteLength: number): number {
  return Math.ceil(byteLength / 3) * 4;
}

/**
 * Whether a picture of `nextChars` still goes into an answer already carrying `usedChars` in
 * `answered` pictures. **The first always does**, whatever its size: an answer that could never
 * carry some picture would have the view ask for it for ever.
 */
export function fitsPictureBudget(usedChars: number, nextChars: number, answered: number): boolean {
  return answered === 0 || usedChars + nextChars <= VIEW_PICTURE_BUDGET_CHARS;
}

/**
 * What a call names, in the order it will be answered: stamps, then copies, then offers, each in the
 * order sent and once.
 */
export function viewPictureRefs(named: {
  readonly stamps: readonly string[];
  readonly copies: readonly string[];
  readonly offers: readonly string[];
}): ViewPictureRef[] {
  const refs: ViewPictureRef[] = [];
  const add = (kind: ViewPictureKind, ids: readonly string[]) => {
    for (const id of new Set(ids)) refs.push({ kind, id });
  };
  add("stamp", named.stamps);
  add("copy", named.copies);
  add("offer", named.offers);
  return refs;
}

/** The key a view files a picture under: `stamp:<id>`, `copy:<id>`, `offer:<id>`. */
export function viewPictureKey(ref: ViewPictureRef): string {
  return `${ref.kind}:${ref.id}`;
}

/** The sentence a reader without a view gets in place of the pictures. */
export function viewPicturesSummary(counts: {
  readonly pictures: number;
  readonly withoutPicture: number;
  readonly remaining: number;
}): string {
  const parts = [`${counts.pictures} ${counts.pictures === 1 ? "thumbnail" : "thumbnails"} for a view`];
  if (counts.withoutPicture > 0) parts.push(`${counts.withoutPicture} with no picture`);
  if (counts.remaining > 0) parts.push(`${counts.remaining} left to ask for again`);
  return `${parts.join(", ")}. This tool is for Stamporama's views: the pictures are drawn there and are not in this text.`;
}
