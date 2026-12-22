import { Client } from "pg";

/** How long `pnpm migrate` waits for a database that does not answer yet. */
export const DATABASE_WITHIN_MS = 60_000;

/** A server that is not there yet, or is there and still starting (`57P03`). Anything else, a refused
 * password or a database that does not exist, is an answer: Prisma's to report, or to create. */
const NOT_YET = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "57P03",
]);

/** Why the database is not reachable yet, or null when the failure says something else. */
export function notYetReachable(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const code = "code" in error && typeof error.code === "string" ? error.code : null;
  if (code) return NOT_YET.has(code) ? code : null;
  // `pg`'s own connection timeout has no code.
  return /timeout expired/i.test(error.message) ? "ETIMEDOUT" : null;
}

async function connectOnce(url: string): Promise<void> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5_000 });
  // A connection lost while it is being closed is no news here.
  client.on("error", () => {});
  try {
    await client.connect();
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * Waits until the database answers, and returns why it did not when the time is over.
 *
 * The start command used to migrate, and a container that failed was started again until the database
 * was there. A step that runs once has to do that waiting itself, or a host that starts both at the
 * same moment ends with no app.
 */
export async function waitForDatabase(
  url: string,
  {
    withinMs = DATABASE_WITHIN_MS,
    everyMs = 1_000,
    connect = connectOnce,
    onWaiting = () => {},
  }: {
    withinMs?: number;
    everyMs?: number;
    connect?: (url: string) => Promise<void>;
    onWaiting?: (reason: string) => void;
  } = {},
): Promise<string | null> {
  const until = Date.now() + withinMs;
  for (let first = true; ; first = false) {
    const reason = await connect(url).then(
      () => null,
      (error: unknown) => notYetReachable(error),
    );
    if (reason === null) return null;
    if (first) onWaiting(reason);
    if (Date.now() + everyMs > until) return reason;
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
}
