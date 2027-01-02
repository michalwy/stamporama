// The **Colnect photo handoff** (#3788): how "which picture does Colnect show for this stamp" crosses
// from the tile identify dialog's *It could be* list into the extension, and how the answer comes back.
//
// The market handoff's contract again (#2454), on a tenth element: the page writes a task into a hidden
// node as JSON, the extension answers with `data-*` attributes on that same node. What crosses back is
// the picture's **address**, not its bytes: the picture's server sends no CORS headers, so the Colnect
// page cannot read them, while the page that asked can draw the address as any picture.
//
// Mirrored by hand in `src/app/c/[collectionSlug]/identify/assistant-photo-handoff.ts` — separate
// builds, no import path between them.

/** Element id the task lives in, and the node whose attributes carry the answer back. */
export const PHOTO_ELEMENT_ID = "stamporama-assistant-colnect-photo";

/** Set on `<html>` by an Assistant that reads pictures. The page asks on a hover, so a build that
 *  ignores the node must be known beforehand rather than found out by a wait on every link. */
export const PHOTO_CAPABLE_ATTRIBUTE = "data-stamporama-assistant-colnect-photo";

export interface PhotoTask {
  colnectId: string;
}

export interface PhotoHandoff {
  v: 1;
  /** Identifies this read, so an answer states which one it answers. Any non-empty string. */
  requestId: string;
  task: PhotoTask;
}

/**
 * How a read ended.
 *
 * - `done` — the stamp's page was read; `data-photo-url` holds the picture's address, or is absent
 *   where Colnect has no picture of the stamp, and `data-photo-variants` what it says of variants.
 * - `challenged` — Colnect asked for a human, or for fewer requests. The page stops asking.
 * - `error` — the page could not be read.
 */
export type PhotoHandoffState = "done" | "challenged" | "error";

export const PHOTO_STATE_ATTRIBUTE = "data-photo-state";
export const PHOTO_REQUEST_ATTRIBUTE = "data-photo-request";
export const PHOTO_MESSAGE_ATTRIBUTE = "data-photo-message";
export const PHOTO_URL_ATTRIBUTE = "data-photo-url";
/** What the stamp's page says of its variants (#3812), as JSON — `null` where that could not be told. On
 *  every `done` answer; a build from before it never sets it. */
export const PHOTO_VARIANTS_ATTRIBUTE = "data-photo-variants";

/** Validate whatever the page wrote into the element, or `null`. The item id goes into a path on
 *  Colnect, so it is checked to be a plain one. */
export function parsePhotoHandoff(raw: string | null | undefined): PhotoHandoff | null {
  if (!raw || !raw.trim()) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const h = data as Record<string, unknown>;
  if (h.v !== 1) return null;
  const requestId = typeof h.requestId === "string" ? h.requestId.trim() : "";
  if (!requestId) return null;
  if (typeof h.task !== "object" || h.task === null) return null;
  const { colnectId } = h.task as Record<string, unknown>;
  if (typeof colnectId !== "string" || !/^\d+$/.test(colnectId.trim())) return null;
  return { v: 1, requestId, task: { colnectId: colnectId.trim() } };
}
