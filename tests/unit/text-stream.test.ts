import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { textStream } from "../../src/lib/text-stream";

// A generator of text as a download (#3782): every chunk with text arrives and the stream ends,
// wherever the generator yields an empty one — which it does for each batch that has no rows.

/** `work`, or a failure when it is not done in two seconds: a stream that hangs fails its own test. */
async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("the stream did not end in two seconds")), 2_000);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A generator that waits before each chunk, as one reading a database does. */
async function* slowly(chunks: readonly string[]): AsyncGenerator<string> {
  for (const chunk of chunks) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    yield chunk;
  }
}

const unexpected = (error: unknown) => assert.fail(`no error was expected: ${String(error)}`);

/** Every chunk a reader gets, in order. */
async function read(stream: ReadableStream<Uint8Array>): Promise<string[]> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const got: string[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return got;
    got.push(decoder.decode(value));
  }
}

describe("textStream", () => {
  const cases: [name: string, chunks: string[]][] = [
    ["no empty chunk", ["a", "b"]],
    ["an empty chunk first", ["", "a", "b"]],
    ["an empty chunk in the middle", ["a", "", "b"]],
    ["several empty chunks in a row", ["a", "", "", "", "b"]],
    ["an empty chunk last", ["a", "b", ""]],
    ["only empty chunks", ["", ""]],
    ["no chunk at all", []],
  ];
  for (const [name, chunks] of cases) {
    it(`gives every chunk with text and ends: ${name}`, async () => {
      const got = await inTime(read(textStream(slowly(chunks), unexpected)));
      assert.deepEqual(got, chunks.filter((chunk) => chunk.length > 0));
    });
  }

  it("ends as the body of a response", async () => {
    const response = new Response(textStream(slowly(["zażółć\n", "", "gęślą\n", ""]), unexpected));
    assert.equal(await inTime(response.text()), "zażółć\ngęślą\n");
  });

  it("breaks the stream and reports the error when the generator fails, after an empty chunk too", async () => {
    const failure = new Error("the database went away");
    async function* failing(): AsyncGenerator<string> {
      yield "a";
      yield "";
      throw failure;
    }
    const reported: unknown[] = [];
    await assert.rejects(inTime(read(textStream(failing(), (error) => reported.push(error)))), failure);
    assert.deepEqual(reported, [failure]);
  });

  it("stops the generator when the download is cancelled, and reports no error", async () => {
    let stopped = false;
    let yielded = 0;
    async function* endless(): AsyncGenerator<string> {
      try {
        for (;;) {
          await new Promise((resolve) => setTimeout(resolve, 1));
          yielded += 1;
          // Empty from the second chunk on, so the cancel arrives while the stream is reading on.
          yield yielded === 1 ? "a" : "";
        }
      } finally {
        stopped = true;
      }
    }
    const reported: unknown[] = [];
    const reader = textStream(endless(), (error) => reported.push(error)).getReader();
    await inTime(reader.read());
    await inTime(reader.cancel());
    assert.equal(stopped, true);
    const before = yielded;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(yielded, before);
    assert.deepEqual(reported, []);
  });
});
