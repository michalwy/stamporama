import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PHOTO_HINT_CHARS,
  PHOTO_READ_STALE_MS,
  clampCrop,
  cleanPhotoHint,
  initialCrop,
  isPhotoType,
  photoReadMessage,
  photoReadStatus,
} from "@/lib/ai-suggestions/photo-identify-rules";
import { tileIntroText } from "@/lib/ai-suggestions/shortlist-rules";

// The pure rules of "What stamp is this?" (#3267; ADR-0089 §13).

describe("photoReadStatus", () => {
  const at = new Date("2026-12-16T10:00:00Z");
  const later = (ms: number) => new Date(at.getTime() + ms);
  const read = (status: string, uploadId: string | null = null) => ({ status, createdAt: at, uploadId });
  it("keeps a stored state", () => {
    assert.equal(photoReadStatus(read("done"), at), "done");
    assert.equal(photoReadStatus(read("no_answer"), at), "no_answer");
    assert.equal(photoReadStatus(read("failed"), at), "failed");
  });
  it("shows a read still reading as reading, until one without its picture has plainly been cut off", () => {
    assert.equal(photoReadStatus(read("reading"), later(30_000)), "reading");
    assert.equal(photoReadStatus(read("reading"), later(PHOTO_READ_STALE_MS + 1)), "failed");
  });
  it("shows a read that still has its picture as reading however long it waits: it will be read (#3452)", () => {
    assert.equal(photoReadStatus(read("reading", "upload"), later(PHOTO_READ_STALE_MS + 1)), "reading");
  });
  it("treats an unknown state as failed", () => {
    assert.equal(photoReadStatus(read("odd"), at), "failed");
  });
});

describe("cleanPhotoHint", () => {
  it("trims to one line and its length, and answers null for nothing", () => {
    assert.equal(cleanPhotoHint("  only \n postage   dues "), "only postage dues");
    assert.equal(cleanPhotoHint("   "), null);
    assert.equal(cleanPhotoHint(42), null);
    assert.equal(cleanPhotoHint("x".repeat(500))?.length, MAX_PHOTO_HINT_CHARS);
  });
});

describe("photos and words", () => {
  it("takes the phone camera's pictures", () => {
    assert.ok(isPhotoType("image/jpeg"));
    assert.ok(isPhotoType("image/heic"));
    assert.ok(!isPhotoType("application/pdf"));
  });
  it("says why a read has no shortlist", () => {
    assert.match(photoReadMessage("turns"), /closer photo/);
    assert.match(photoReadMessage("refusal"), /declined/);
  });
  it("tells the AI a loose read is a phone photo, and a tile read stays as it was", () => {
    assert.match(tileIntroText({ boxMm: null, photo: true }), /photographed with a phone/);
    assert.match(tileIntroText({ boxMm: null }), /^Here is the piece\.\n/);
  });
});

describe("the crop", () => {
  it("starts in the middle with a margin", () => {
    assert.deepEqual(initialCrop(1000, 500), { x: 100, y: 50, w: 800, h: 400 });
  });
  it("stays inside the photo and never shrinks below its minimum", () => {
    assert.deepEqual(clampCrop({ x: -50, y: 900, w: 300, h: 300 }, 1000, 1000), { x: 0, y: 700, w: 300, h: 300 });
    assert.deepEqual(clampCrop({ x: 10, y: 10, w: 5, h: 5 }, 1000, 1000), { x: 10, y: 10, w: 40, h: 40 });
    assert.deepEqual(clampCrop({ x: 0, y: 0, w: 5000, h: 5000 }, 1000, 800), { x: 0, y: 0, w: 1000, h: 800 });
  });
});
