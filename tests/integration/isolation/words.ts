// Everything an answer says, as one text to search (#3461).
import type { JournalEntry } from "./database";

const AsyncFunction = (async () => {}).constructor;

interface Element {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
}

const isElement = (value: object): value is Element => "$$typeof" in value && "props" in value;

/**
 * Whatever a call answered with, written out: a response with its status, headers and body; a page
 * with what it hands to each component, its server components run; any other value with every key and
 * text in it. A file that is not text is only named, as `binary <status>`.
 */
export async function wordsOf(value: unknown): Promise<string> {
  const words: string[] = [];
  await write(value, words, new Set(), 0);
  return words.join(" ");
}

async function write(value: unknown, words: string[], seen: Set<object>, depth: number): Promise<void> {
  if (value === null || value === undefined) return;
  if (typeof value === "string") {
    words.push(value);
    return;
  }
  if (typeof value !== "object") {
    if (typeof value !== "function" && typeof value !== "symbol") words.push(String(value));
    return;
  }
  if (seen.has(value) || depth > 200) return;
  seen.add(value);
  if (value instanceof Response) {
    words.push(await readResponse(value));
    return;
  }
  if (value instanceof Promise) {
    await write(await value.catch((error: unknown) => error), words, seen, depth + 1);
    return;
  }
  if (value instanceof Date) {
    words.push(Number.isNaN(value.getTime()) ? "" : value.toISOString());
    return;
  }
  if (value instanceof Uint8Array) {
    words.push(Buffer.from(value).toString("latin1"));
    return;
  }
  if (value instanceof Error) words.push(value.name, value.message);
  if (value instanceof Map || value instanceof Set) {
    for (const entry of value) await write(entry, words, seen, depth + 1);
    return;
  }
  if (isElement(value)) {
    await write(value.props, words, seen, depth + 1);
    if (typeof value.type === "function") await write(await runComponent(value), words, seen, depth + 1);
    return;
  }
  if ("toJSON" in value && typeof value.toJSON === "function") {
    await write(value.toJSON(), words, seen, depth + 1);
    return;
  }
  for (const [key, held] of Object.entries(value)) {
    if (!Array.isArray(value)) words.push(key);
    await write(held, words, seen, depth + 1);
  }
}

/**
 * What a component draws, for one that runs on the server. One that needs a browser throws for want
 * of a renderer, and what it was handed has been read already.
 */
async function runComponent(element: Element): Promise<unknown> {
  const component = element.type as (props: unknown) => unknown;
  if (component.prototype?.isReactComponent) return null;
  if (component instanceof AsyncFunction) return component(element.props);
  try {
    return component(element.props);
  } catch {
    return null;
  }
}

const TEXT = /^(text\/|application\/(json|problem\+json|x-ndjson|jsonl|javascript)|image\/svg)/;

async function readResponse(response: Response): Promise<string> {
  const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).join(" ");
  const type = response.headers.get("content-type") ?? "";
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 0 && type !== "" && !TEXT.test(type)) return `binary ${response.status} ${headers} ${bytes.toString("latin1")}`;
  return `${response.status} ${headers} ${bytes.toString("utf8")}`;
}

/** Whether a written row names anything of the world with this mark. */
export const mentions = (entry: JournalEntry, mark: string): boolean =>
  [entry.before, entry.after].some((row) => row !== null && row.toLowerCase().includes(mark));
