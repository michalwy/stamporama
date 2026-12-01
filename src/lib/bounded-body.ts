// Reading a request body with a hard byte cap (#2746). Pure: no Prisma, no request context, so
// `pnpm test:unit` holds it.
//
// `request.json()` and `request.formData()` buffer whatever arrives, however much that is, and a
// declared `Content-Length` is only a claim — a chunked request has none, and nothing compares it
// with what is sent. So a route that takes a body from somebody without a session reads the stream
// itself, counting, and stops at the cap: at most `maxBytes` (plus the one chunk that crossed it) is
// ever held, and the rest is never pulled from the socket.

export type BoundedBody = { ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false };

/** Read `body` whole, or answer `{ ok: false }` as soon as it runs past `maxBytes`. */
export async function readBoundedBody(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number
): Promise<BoundedBody> {
  if (!body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}
