/**
 * How much one page sends at the same time (#3725).
 *
 * Several files go up at once, each in a few parts at once, and a browser allows **six connections to one
 * server** where it does not speak HTTP/2. Files that go through the app would take all six, and nothing else
 * on the page would be answered until they are in. So everything that carries a file's bytes takes its turn in
 * {@link onConnection}, which leaves one free. Turns are given in the order they were asked for, so the files
 * on their way share the connections.
 */

/** Files of one batch on their way at the same time. */
export const FILES_AT_ONCE = 3;

const CONNECTIONS = 5;

/** Let `atOnce` pieces of work run at a time, the others in the order they came. */
export function turns(atOnce: number): <T>(work: () => Promise<T>) => Promise<T> {
  let free = atOnce;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await work();
    } finally {
      // Handed on rather than given back, so that nobody who asks now gets in before who has waited.
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

/** Run a request that carries a file's bytes, once the page has a connection for it. */
export const onConnection = turns(CONNECTIONS);
