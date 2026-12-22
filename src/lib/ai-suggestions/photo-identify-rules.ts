// The pure half of "What stamp is this?" (#3267; ADR-0089 §13): the limits, the read's states as the
// screen shows them, and the words for a read that came back without a shortlist.

/** The collection's reads kept, newest first; older ones are deleted with their thumbnails. */
export const MAX_PHOTO_READS_KEPT = 20;
/** The thumbnail kept to show the photo again: its longest edge, in pixels. */
export const PHOTO_THUMB_EDGE = 320;
/** The largest photo the phone may send. A phone camera's JPEG is a few megabytes. */
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
/** A read that has no picture to be read from and is still `reading` after this long will not be
 *  finished: its picture was swept, or an earlier version began it. It is shown as failed. */
export const PHOTO_READ_STALE_MS = 5 * 60_000;
/** How often one photo is begun, each time after a process stopped in the middle, before it is given up:
 *  what an interrupted read asked is paid for and lost. */
export const MAX_PHOTO_READ_ATTEMPTS = 3;
/** What a read that will not be finished says. */
export const PHOTO_CUT_OFF_TEXT = "The read did not finish. Try again.";
/** The hint's length, as the tile read's (#3206). */
export const MAX_PHOTO_HINT_CHARS = 200;
/** The screen looks at a read in progress this often. */
export const PHOTO_READ_POLL_MS = 1_500;

export type PhotoReadStatus = "reading" | "done" | "no_answer" | "failed";

/**
 * A stored status as the screen shows it. A read with its picture waits for whichever process does the
 * work, however long that takes; one without will never be finished, and is failed after a while.
 */
export function photoReadStatus(
  read: { status: string; createdAt: Date; uploadId: string | null },
  now: Date
): PhotoReadStatus {
  if (read.status === "reading") {
    return read.uploadId === null && now.getTime() - read.createdAt.getTime() > PHOTO_READ_STALE_MS ? "failed" : "reading";
  }
  if (read.status === "done" || read.status === "no_answer" || read.status === "failed") return read.status;
  return "failed";
}

/** The collector's hint, trimmed to one line and its length, or null. */
export function cleanPhotoHint(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = value.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, MAX_PHOTO_HINT_CHARS) : null;
}

const NO_ANSWER: Record<"turns" | "cost" | "refusal" | "cut_short", string> = {
  turns: "The AI did not settle on an answer. Try a closer photo.",
  cost: "The read was stopped: it was costing more than a read should.",
  refusal: "The AI declined to read this photo.",
  cut_short: "The AI's answer was cut short.",
};

/** Why a read came back without a shortlist. */
export function photoReadMessage(why: "turns" | "cost" | "refusal" | "cut_short"): string {
  return NO_ANSWER[why];
}

/** Whether a file the phone sends is a picture the read takes. */
export function isPhotoType(type: string): boolean {
  return ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"].includes(type);
}

/** The crop the screen starts with: the middle of the photo, leaving a margin all round. */
export function initialCrop(width: number, height: number): { x: number; y: number; w: number; h: number } {
  const margin = 0.1;
  return { x: width * margin, y: height * margin, w: width * (1 - 2 * margin), h: height * (1 - 2 * margin) };
}

/** A crop kept inside the photo and at least `min` pixels on each side. */
export function clampCrop(
  crop: { x: number; y: number; w: number; h: number },
  width: number,
  height: number,
  min = 40
): { x: number; y: number; w: number; h: number } {
  const w = Math.max(Math.min(min, width), Math.min(crop.w, width));
  const h = Math.max(Math.min(min, height), Math.min(crop.h, height));
  const x = Math.min(Math.max(0, crop.x), width - w);
  const y = Math.min(Math.max(0, crop.y), height - h);
  return { x, y, w, h };
}
