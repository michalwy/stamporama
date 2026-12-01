import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readBoundedBody } from "../../src/lib/bounded-body";

// Reading a request body with a hard byte cap (#2746): the whole body when it fits, and a refusal —
// with the rest left unread — as soon as it runs past the cap, whatever its declared length said.

function chunked(sizes: number[]) {
  const state = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= sizes.length) return controller.close();
      controller.enqueue(new Uint8Array(sizes[state.pulled]).fill(state.pulled + 1));
      state.pulled += 1;
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { stream, state };
}

describe("readBoundedBody", () => {
  it("reads a body that fits, in order", async () => {
    const { stream } = chunked([2, 3]);
    const read = await readBoundedBody(stream, 5);
    assert.ok(read.ok);
    assert.deepEqual([...read.bytes], [1, 1, 2, 2, 2]);
  });

  it("answers an absent body as empty", async () => {
    const read = await readBoundedBody(null, 10);
    assert.ok(read.ok);
    assert.equal(read.bytes.byteLength, 0);
  });

  it("stops at the chunk that crosses the cap and cancels the rest", async () => {
    const { stream, state } = chunked([4, 4, 4, 4, 4, 4]);
    const read = await readBoundedBody(stream, 6);
    assert.equal(read.ok, false);
    assert.equal(state.pulled, 2);
    assert.equal(state.cancelled, true);
  });
});
