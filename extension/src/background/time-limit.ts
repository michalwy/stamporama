// **A time limit on a browser call** (#2786). `chrome.scripting.executeScript` and
// `chrome.tabs.sendMessage` answer only when the tab's renderer does, and a tab that has stopped
// answering — frozen in the background, or hung — never does. A run that awaits one without a limit
// holds its spinner, and its in-flight guard, for as long as the worker lives.

/** Thrown when {@link withTimeLimit} gives up. Its message is a sentence the caller may show. */
export class TimeLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimeLimitError";
  }
}

/**
 * `promise`, or a {@link TimeLimitError} once `ms` have passed without it settling. The promise
 * itself is not cancelled — the browser offers no way to — only no longer waited for.
 */
export function withTimeLimit<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeLimitError(message)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}
