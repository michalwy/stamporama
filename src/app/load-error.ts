// What a read of the app's own API failed with (#3691), so a screen can tell "it is not there" from "it
// could not be read". The routes answer 404 for the first only (#3686).

/** A read that was answered, and not with what was asked for. */
export class LoadError extends Error {
  constructor(
    message: string,
    /** The status of the answer. */
    readonly status: number,
  ) {
    super(message);
    this.name = "LoadError";
  }
}

/** Whether the server said that the thing is not there. A lost connection or a fault is not that. */
export function isGone(error: unknown): boolean {
  return error instanceof LoadError && error.status === 404;
}

/** TanStack Query's own three more tries, except where the answer was that the thing is not there. */
export function retryLoad(failures: number, error: unknown): boolean {
  return !isGone(error) && failures < 3;
}
