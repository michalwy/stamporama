// The server's log (#3653). Every line the server's own code writes goes through one of the three functions
// below, and `eslint.config.mjs` refuses any other way. **Nothing that somebody typed goes into a line**: an
// error is handed over as the last argument, never written into the text, and `error-text.ts` decides what of
// it is said. A text names things by their identifiers, not by the names people gave them.

import { reportError } from "./error-reporter";
import { calledFrom, errorText, isError, logWord } from "./error-text";

type Level = "log" | "warn" | "error";
type Write = (...said: unknown[]) => void;

/** The console's own methods, once `takeOverConsole` has replaced them. On `globalThis`, because Next.js
 *  bundles this module more than once. */
const globalForLog = globalThis as { stamporamaConsole?: Readonly<Record<Level, Write>> };

function write(level: Level, text: string, caught: readonly unknown[]): void {
  const line = [text, ...caught.map(errorText)].join(": ");
  const to = globalForLog.stamporamaConsole ?? console;
  // On a developer's own machine the whole error is what is wanted.
  if (caught.length > 0 && process.env.NODE_ENV === "development") to[level](line, ...caught);
  else to[level](line);
}

/** What the server did. */
export const logInfo = (text: string): void => write("log", text, []);

/** What it gets along without, with the error behind it if there is one. */
export const logWarning = (text: string, ...caught: [error?: unknown]): void => write("warn", text, caught);

/** What went wrong. */
export function logError(text: string, ...caught: [error?: unknown]): void {
  write("error", text, caught);
  // Of the text only its tag: the rest names things by their identifiers.
  if (caught.length > 0) reportError(caught[0], { during: /^\[([\w-]+)\]/.exec(text)?.[1] ?? "app" });
}

/** What the libraries say that an administrator can act on or search for, up to where a value may follow. */
const KNOWN_OUTPUT = [
  // Next.js
  "unhandledRejection",
  "uncaughtException",
  "Failed to handle request",
  "Failed to find Server Action",
  "Request body exceeded",
  "does not match `origin` header",
  "Error handling upgrade request",
  "upstream image",
  // Better Auth
  "Invalid origin",
  "Invalid callbackURL",
  "Invalid redirectURL",
  "User not found",
  "Password not found",
  "Invalid password",
  "Failed to create user",
  "Failed to create session",
  "Rate limiting could not determine a client IP",
  "your BETTER_AUTH_SECRET should be at least 32 characters long",
  "your BETTER_AUTH_SECRET appears low-entropy",
  "Base URL is not set",
];

/** A line of a library: what of its text is known, where in the library the rest is found, and the errors
 *  that came with it. */
function libraryLine(said: readonly unknown[], writer: Write): string {
  const text = said.filter((part) => typeof part === "string").join(" ");
  const known = KNOWN_OUTPUT.find((words) => text.includes(words));
  const errors = said.filter(isError);
  // What Next.js shows on the page of an error, so that the two can be put together.
  const digest = errors.map((error) => (error as { digest?: unknown }).digest).find((value) => value !== undefined);
  const from = calledFrom(writer);
  return [
    `[library] ${known ?? (errors.length > 0 ? "an error" : "a text that is left out")}`,
    digest === undefined ? "" : ` (digest ${logWord(digest)})`,
    from && `, written at ${from}`,
    ...errors.map((error) => `: ${errorText(error)}`),
  ].join("");
}

/**
 * From here on, what a library prints becomes a line without its text: Next.js prints an error nobody caught
 * with its message, and the sign-in library quotes the address it was given. Called once, first thing, by a
 * process of an installation; not in development, where the text is what one looks for.
 */
export function takeOverConsole(): void {
  if (globalForLog.stamporamaConsole || process.env.NODE_ENV === "development") return;
  const own = { log: console.log.bind(console), warn: console.warn.bind(console), error: console.error.bind(console) };
  globalForLog.stamporamaConsole = own;
  const instead = (level: Level): Write => {
    const writer: Write = (...said) => {
      // Next.js sets its texts off with empty lines.
      if (said.some((part) => part !== "")) own[level](libraryLine(said, writer));
      const error = level === "error" ? said.find(isError) : undefined;
      // In a moment: Next.js also hands over an error of a request with its route (`src/instrumentation.ts`), and that report says more.
      if (error) setTimeout(() => reportError(error, { during: "library" }), 100).unref();
    };
    return writer;
  };
  console.error = console.trace = instead("error");
  console.warn = instead("warn");
  console.log = console.info = console.debug = console.dir = instead("log");
}
