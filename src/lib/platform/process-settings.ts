// Numbers one process of an installation is set up with (#3459; ADR-0094 decision 12). They are the
// operator's, from the environment, and one that cannot be used is answered with one that can and a line
// in the log: a typo must not keep the app from starting.
//
// Pure on purpose, and imports only the log: `db.ts` reads the first before there is anything else.

import { logWarning } from "./server-log";

type Env = Readonly<Record<string, string | undefined>>;

function wholeNumber<Fallback extends number | null>(
  env: Env,
  name: string,
  fallback: Fallback,
  least: number,
  most: number
): number | Fallback {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (value >= least && value <= most) return value;
  logWarning(`[settings] ${name}=${raw} is not a whole number from ${least} to ${most}; using ${fallback ?? "none"}`);
  return fallback;
}

/** `pg`'s own default, which is what every version before the setting used. */
export const DEFAULT_DATABASE_POOL_SIZE = 10;

/**
 * How many connections to the database this process may have open at once. At least two: an operation
 * that reads on a second connection while its transaction holds the first would, with one, wait for
 * itself until the transaction's time is up. No operation is known to (#3460); a new one might.
 */
export function databasePoolSize(env: Env = process.env): number {
  return wholeNumber(env, "STAMPORAMA_DATABASE_POOL_SIZE", DEFAULT_DATABASE_POOL_SIZE, 2, 1000);
}

/** Not the server's 3000: the two may share an environment, or an address. */
export const DEFAULT_WORKER_PORT = 3001;

/** The port the worker answers its health addresses on; 0 is any free one, for a test. */
export function workerPort(env: Env = process.env): number {
  return wholeNumber(env, "STAMPORAMA_WORKER_PORT", DEFAULT_WORKER_PORT, 0, 65_535);
}

/** The port the process that serves the app answers `/metrics` on (#3695), or none, which is the default. 0 is any
 *  free one, for a test. The worker has its own and does not read this. */
export function metricsPort(env: Env = process.env): number | null {
  return wholeNumber(env, "STAMPORAMA_METRICS_PORT", null, 0, 65_535);
}
