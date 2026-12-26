// What of an error may stand in the server's log (#3653) and in the record of background jobs (#3667). Its message may not: Prisma prints every field of
// a refused call, a database quotes the value it refuses, and with them what somebody typed. So a line gets
// the error's type, its code, the names of the database's own things, the places in the code, and the
// message only where it is known to hold no such value.
//
// `server-log.ts` writes the lines. Pure on purpose, but for the list it reads: every module may log.

import { ERROR_TEXTS } from "./generated-error-texts";

const loggable = Symbol.for("stamporama.loggable-error");

/** An error whose message may be logged as it is: fixed words, counts, and values from the installation's own
 *  settings or the build itself. Never one that came from a person, a request or a collector's row. */
export class LoggableError extends Error {
  // Not `instanceof`: Next.js bundles this module more than once.
  readonly [loggable] = true;
}

/** Whole sentences of PostgreSQL, its driver and Node.js. None has a place for a value. */
const FIXED_SENTENCES: ReadonlySet<string> = new Set([
  "the database system is shutting down",
  "the database system is starting up",
  "the database system is in recovery mode",
  "the database system is not yet accepting connections",
  "terminating connection due to administrator command",
  "canceling statement due to statement timeout",
  "canceling statement due to lock timeout",
  "canceling statement due to user request",
  "sorry, too many clients already",
  "deadlock detected",
  "Connection terminated",
  "Connection terminated unexpectedly",
  "Connection terminated due to connection timeout",
  "timeout exceeded when trying to connect",
  "timeout expired",
  "Query read timeout",
  "Client was closed and is not queryable",
  "Cannot use a pool after calling end on the pool",
  "fetch failed",
  "terminated",
  "other side closed",
  "socket hang up",
  "aborted",
  "Connect Timeout Error",
  "Headers Timeout Error",
  "Body Timeout Error",
  "The operation was aborted due to timeout",
  "This operation was aborted",
  "Input buffer contains unsupported image format",
  "Input file is missing",
]);

const OUR_FIXED: ReadonlySet<string> = new Set(ERROR_TEXTS.filter((pieces) => pieces.length === 1).map(([text]) => text));
const OUR_TEMPLATES = ERROR_TEXTS.filter((pieces) => pieces.length > 1);

/** The words of a message that stand in a source, with "…" for each value; null when none is known. */
function knownWords(message: string): string | null {
  if (FIXED_SENTENCES.has(message) || OUR_FIXED.has(message)) return message;
  return OUR_TEMPLATES.find((pieces) => fits(message, pieces))?.join("…") ?? null;
}

function fits(message: string, pieces: readonly string[]): boolean {
  const last = pieces[pieces.length - 1];
  const end = message.length - last.length;
  let from = pieces[0].length;
  if (!message.startsWith(pieces[0]) || !message.endsWith(last)) return false;
  for (const piece of pieces.slice(1, -1)) {
    const at = message.indexOf(piece, from);
    if (at < 0) return false;
    from = at + piece.length;
  }
  return from <= end;
}

/** A type, a code or a name as it may stand in the log. Anybody can set one, so it is held to a form. */
export function logWord(value: unknown): string {
  const text = String(value);
  return /^[\w-]{1,80}$/.test(text) ? text : "other";
}

const isSaid = (value: unknown): value is string | number => typeof value === "string" || typeof value === "number";
const fieldsOf = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? { ...value } : {});

/** Beyond this an error's causes are no longer followed. */
const CAUSES_SHOWN = 3;

/** An error for a line of the log or of the record of jobs, on one line and without what somebody may have typed. */
export function errorText(error: unknown): string {
  return withCauses(error)
    .map((one) => (isError(one) ? oneError(one) : `not an error but ${one === null ? "null" : typeof one}`))
    .join("; cause: ");
}

/** The error and what caused it. Something thrown that is no error ends the list. */
function withCauses(error: unknown): unknown[] {
  const found: unknown[] = [error];
  for (let current = error; found.length <= CAUSES_SHOWN && isError(current) && current.cause !== undefined; ) {
    current = current.cause;
    found.push(current);
  }
  return found;
}

/** What of an error may leave the installation where its administrator says so (`telemetry.ts`, #3674): less
 *  than the log has. No value at all, not one of a `LoggableError` either, and no names from the database. */
export interface ErrorFacts {
  readonly type: string;
  readonly code: string | null;
  /** Only when its words are known, with "…" for each value. */
  readonly message: string | null;
  /** Nearest first. */
  readonly places: readonly Place[];
}

/** An error and its causes, the error first. */
export function errorFacts(error: unknown): ErrorFacts[] {
  return withCauses(error).map((one) => {
    if (!isError(one)) return { type: "not-an-error", code: null, message: null, places: [] };
    const code = codeOf(fieldsOf(one));
    return {
      type: reportWord(one.name),
      code: code === undefined ? null : reportWord(code),
      message: typeof one.message === "string" ? knownWords(one.message) : null,
      places: placesIn(callsOf(one)),
    };
  });
}

/** `logWord` for a report, which takes 60 characters at most. */
export function reportWord(value: unknown): string {
  const word = logWord(value);
  return word.length <= 60 ? word : "other";
}

/** Also one made in another realm, as those of a test runner or a sandbox are. */
export const isError = (value: unknown): value is Error =>
  value instanceof Error || Object.prototype.toString.call(value) === "[object Error]";

/** A database and Node.js give a `code`, Allegro, the AI's provider and the sign-in library a `status`, S3 the last. */
const codeOf = (fields: Record<string, unknown>) =>
  [fields.code, fields.status, fieldsOf(fields.$metadata).httpStatusCode].find(isSaid);

function oneError(error: Error): string {
  const fields = fieldsOf(error);
  const code = codeOf(fields);
  const whole = loggable in error;
  // One that says itself what is the matter needs no "Error" before it.
  const kind = whole && error.name === "Error" ? "" : logWord(error.name);
  const words = typeof error.message !== "string" ? null : whole ? error.message : knownWords(error.message);
  // A message about a setting says all there is to do about it.
  const place = whole ? "" : placeText(placesIn(callsOf(error)));
  return [
    kind,
    code === undefined ? "" : ` ${logWord(code)}`,
    words ? `${kind && ": "}${words.replace(/\s+/g, " ")}` : "",
    databaseNames(fields),
    place,
  ].join("");
}

/** The database's own names beside a code: which table, column or rule. From the driver, or as Prisma
 *  passes them on. Its `detail` and its message hold the refused value and are left out. */
function databaseNames(fields: Record<string, unknown>): string {
  const named: string[] = [];
  const add = (what: string, value: unknown) => {
    const names = (Array.isArray(value) ? value : [value]).filter(isSaid);
    if (names.length > 0) named.push(`${what} ${names.map(logWord).join(" ")}`);
  };
  if (typeof fields.severity === "string") {
    for (const what of ["table", "column", "constraint", "position"]) add(what, fields[what]);
  }
  const meta = fieldsOf(fields.meta);
  const refused = fieldsOf(fieldsOf(meta.driverAdapterError).cause);
  const rule = fieldsOf(refused.constraint);
  add("model", meta.modelName);
  add("kind", refused.kind);
  add("database code", refused.originalCode);
  add("fields", rule.fields);
  add("constraint", rule.index);
  return named.length > 0 ? ` (${named.join(", ")})` : "";
}

/**
 * The lines of a stack that are calls. A stack begins with the message, which can hold anything, a line that
 * looks like a call too. So the message goes first. Where it is not found, because it was changed after the
 * error was made, nobody can tell the two apart and there are no calls.
 */
function callsOf({ message, stack }: Error): string {
  if (typeof stack !== "string" || typeof message !== "string") return "";
  const start = stack.indexOf(message);
  if (start < 0 || (message === "" && /^[^\n]*: /.test(stack))) return "";
  const calls = stack.indexOf("\n", start + message.length);
  return calls < 0 ? "" : stack.slice(calls + 1);
}

export type Place = { readonly at: string; readonly ours: boolean };

const IN_LIBRARY = /^ +at .*\/node_modules\/((?:@[\w.-]+\/)?[\w.-]+\/[\w./-]+:\d+:\d+)\)?$/;
// The build of the server, of the worker, and the sources where they run as they are.
const IN_OURS = /^ +at (?:.*?[/(])?((?:\.next[\w-]*|build|src|scripts|tests)\/[\w.@()[\]/-]+?:\d+:\d+)\)?$/;

/** Where a stack's calls are, nearest first: file, line and column, and nothing else of a line. */
function placesIn(calls: string): Place[] {
  return calls.split("\n").flatMap((line) => {
    const ours = !line.includes("/node_modules/");
    const at = (ours ? IN_OURS : IN_LIBRARY).exec(line)?.[1];
    return at ? [{ at, ours }] : [];
  });
}

const PLACES_SHOWN = 3;
const listed = (places: readonly Place[]) => places.slice(0, PLACES_SHOWN).map(({ at }) => at).join(" < ");

function placeText(places: readonly Place[]): string {
  const ours = places.filter((place) => place.ours);
  if (ours.length > 0) return ` at ${listed(ours)}`;
  return places.length > 0 ? ` in ${places[0].at}` : "";
}

/** The part of a library that only writes what another part of it says. */
const LOGGERS = /\/log(?:ger)?\.m?js:/;

/** Where `writer` was called from, for a library's own output: the text it wrote is found there. */
export function calledFrom(writer: (...said: never[]) => unknown): string {
  const here = new Error("here");
  Error.captureStackTrace(here, writer);
  return listed(placesIn(callsOf(here)).filter(({ at }) => !LOGGERS.test(at)));
}
