// Writing down a figure that moves faster than it is worth storing (#3451; ADR-0094 §9): the progress
// of a pass, reported once per offer, read by a screen about once a second.
//
// **The work never waits for it.** `put` only remembers the value. One write is on its way at a time,
// so two can never arrive in the wrong order, and one begins at most every `everyMs`, with whatever
// is the latest by then; the values in between are never written. A write that fails is logged and
// the next one is tried: a figure on a screen is no reason to fail the work it is about.
//
// Pure (no database, no `server-only`), so the unit suite holds it.

export interface LatestValueWriter<T> {
  put(value: T): void;
  /** Write nothing more. Resolves once the write on its way, if there is one, has arrived. */
  stop(): Promise<void>;
}

export function latestValueWriter<T>({
  write,
  everyMs,
  onError,
}: {
  write: (value: T) => Promise<unknown>;
  everyMs: number;
  onError: (error: unknown) => void;
}): LatestValueWriter<T> {
  let waiting: { value: T } | null = null;
  let writing: Promise<void> | null = null;
  let pause: NodeJS.Timeout | null = null;
  let stopped = false;

  function next(): void {
    if (stopped || writing || pause || !waiting) return;
    const { value } = waiting;
    waiting = null;
    pause = setTimeout(() => {
      pause = null;
      next();
    }, everyMs);
    // Never what keeps a process alive.
    pause.unref();
    writing = write(value)
      .then(() => {}, onError)
      .then(() => {
        writing = null;
        next();
      });
  }

  return {
    put(value) {
      waiting = { value };
      next();
    },
    async stop() {
      stopped = true;
      if (pause) clearTimeout(pause);
      await writing;
    },
  };
}
