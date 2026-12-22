import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_UPLOAD_CHUNK_KB,
  FALLBACK_UPLOAD_CHUNK_BYTES,
  MAX_UPLOAD_CHUNK_KB,
  MIN_UPLOAD_CHUNK_KB,
  chunkCount,
  chunkRange,
  fallbackUploadChunkBytes,
  resolveUploadChunkBytes,
} from "../../src/lib/upload-chunk-rules";

// How large a piece of a card scan may be (#590). What an operator who has configured nothing gets
// matters more than it looks: the whole feature is worth nothing if their proxy refuses it.
describe("upload chunk rules (#590)", () => {
  it("falls back below the strictest common proxy default (#3592)", () => {
    // nginx ships `client_max_body_size 1m`. A chunk sized *at* the limit leaves no room for the
    // request line and headers a proxy may count with the body, so the fallback sits under it.
    assert.ok(FALLBACK_UPLOAD_CHUNK_BYTES < 1024 * 1024);
    assert.equal(resolveUploadChunkBytes(undefined), 4 * 1024 * 1024);
    for (const unset of [undefined, "", "nonsense"]) {
      assert.equal(fallbackUploadChunkBytes(unset), FALLBACK_UPLOAD_CHUNK_BYTES);
    }
  });

  it("does not fall back from a size the operator set (#3592)", () => {
    assert.equal(fallbackUploadChunkBytes("8192"), null);
    assert.equal(fallbackUploadChunkBytes("1"), null);
  });

  it("takes the operator's override", () => {
    assert.equal(resolveUploadChunkBytes("2048"), 2048 * 1024);
    assert.equal(resolveUploadChunkBytes(" 256 "), 256 * 1024);
  });

  it("clamps rather than refuses, so a typo cannot break the upload path", () => {
    assert.equal(resolveUploadChunkBytes("1"), MIN_UPLOAD_CHUNK_KB * 1024);
    assert.equal(resolveUploadChunkBytes("999999"), MAX_UPLOAD_CHUNK_KB * 1024);
    assert.equal(resolveUploadChunkBytes("nonsense"), DEFAULT_UPLOAD_CHUNK_KB * 1024);
    assert.equal(resolveUploadChunkBytes("-4"), DEFAULT_UPLOAD_CHUNK_KB * 1024);
    assert.equal(resolveUploadChunkBytes(""), DEFAULT_UPLOAD_CHUNK_KB * 1024);
  });

  it("counts the parts a file is sent in, the last one short", () => {
    assert.equal(chunkCount(1000, 400), 3);
    assert.equal(chunkCount(800, 400), 2);
    assert.equal(chunkCount(1, 400), 1);
    assert.equal(chunkCount(0, 400), 0);
  });

  it("ranges cover the file exactly once", () => {
    const total = 1000;
    const size = 400;
    const ranges = Array.from({ length: chunkCount(total, size) }, (_, i) =>
      chunkRange(i, total, size)
    );
    assert.deepEqual(ranges, [
      { start: 0, end: 400 },
      { start: 400, end: 800 },
      { start: 800, end: 1000 },
    ]);
    assert.equal(
      ranges.reduce((sum, r) => sum + (r.end - r.start), 0),
      total
    );
  });
});
