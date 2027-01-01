// A generator of text as the body of a download (#3782). Pure: no Prisma, no request context, so
// `pnpm test:unit` holds it.
//
// **A `pull` never ends with nothing done.** A `ReadableStream` asks for more after something was
// enqueued, not after a `pull` that came back empty-handed: with a read waiting, such a `pull` is the
// last one, and the download neither goes on nor ends. A generator that writes a batch at a time
// yields an empty string for a batch that has no rows, which is ordinary, so the stream reads on past
// it here rather than every generator having to remember not to yield one.

/**
 * `chunks` as a byte stream that reads them only as fast as the client takes them. Cancelling the
 * stream stops the generator; an error in it is handed to `onError` and breaks the stream.
 */
export function textStream(
  chunks: AsyncGenerator<string>,
  onError: (error: unknown) => void
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        for (;;) {
          const next = await chunks.next();
          // Cancelled while the chunk was being read: the stream is closed and takes nothing more.
          if (cancelled) return;
          if (next.done) {
            controller.close();
            return;
          }
          if (next.value.length > 0) {
            controller.enqueue(encoder.encode(next.value));
            return;
          }
        }
      } catch (error) {
        onError(error);
        controller.error(error);
      }
    },
    async cancel() {
      cancelled = true;
      await chunks.return(undefined);
    },
  });
}
