import "server-only";
import { Client } from "pg";
import { databaseConnection, prisma } from "../db";
import type { Wakeups } from "./jobs";
import { logInfo, logWarning } from "./server-log";

// How a process that queued work wakes those that do it (#3454; ADR-0094 decision 7): a PostgreSQL
// notification that carries the queue's id and nothing else. The queue is still the table, and the
// workers' poll is still what guarantees that the work is found, so everything here may fail.
//
// Sending takes the app's own connections. Listening needs one that stays open, outside Prisma's pool,
// and every process that shares the background work opens one (#3533). A connection pooler that hands a
// connection to somebody else after each transaction drops the notifications: the work then waits for
// the poll, a few seconds, and nothing else changes.

const CHANNEL = "stamporama_queue";

/** How soon a listening connection that broke is opened again. */
const REOPEN_AFTER_MS = 2_000;
/** How often it is asked whether it still answers: one that died without a word looks like silence. */
const CHECK_EVERY_MS = 30_000;
/** How long opening it, or one answer on it, may take. */
const ANSWER_WITHIN_MS = 10_000;

export function databaseWakeups({
  channel = CHANNEL,
  url,
  checkEveryMs = CHECK_EVERY_MS,
  answerWithinMs = ANSWER_WITHIN_MS,
}: { channel?: string; url?: string; checkEveryMs?: number; answerWithinMs?: number } = {}): Wakeups {
  return {
    async send(queue) {
      await prisma.$executeRaw`SELECT pg_notify(${channel}, ${queue})`;
    },

    listen(woken) {
      let stopped = false;
      let wake = () => {};
      /** Said once, not every two seconds for as long as it lasts. */
      let saidTrouble = false;

      const pause = (ms: number) =>
        new Promise<void>((resolve) => {
          if (stopped) return resolve();
          const timer = setTimeout(resolve, ms);
          timer.unref();
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });

      /** Listen on one connection until it breaks, which throws, or this process stops listening. */
      const listenOn = async (client: Client): Promise<void> => {
        const broken = new Promise<Error>((resolve) => {
          client.on("error", resolve);
          client.on("end", () => resolve(new Error("the connection was closed")));
        });
        client.on("notification", ({ payload }) => {
          if (!stopped && payload) woken(payload);
        });
        await client.connect();
        await client.query(`LISTEN ${client.escapeIdentifier(channel)}`);
        if (saidTrouble) logInfo("[jobs] listening for queued work again");
        saidTrouble = false;
        // Whatever was queued while nobody listened.
        if (!stopped) woken(null);
        while (!stopped) {
          const error = await Promise.race([broken, pause(checkEveryMs)]);
          if (error) throw error;
          if (!stopped) await client.query("SELECT 1");
        }
      };

      const keepListening = async (): Promise<void> => {
        while (!stopped) {
          let client: Client | undefined;
          try {
            client = new Client({
              connectionString: url ?? (await databaseConnection()).url,
              application_name: "stamporama queue",
              connectionTimeoutMillis: answerWithinMs,
              query_timeout: answerWithinMs,
            });
            await listenOn(client);
          } catch (err) {
            if (!stopped && !saidTrouble) {
              logWarning("[jobs] listening for queued work failed; the polls find it until this works again", err);
              saidTrouble = true;
            }
          }
          void client?.end().catch(() => {});
          await pause(REOPEN_AFTER_MS);
        }
      };

      void keepListening();
      return () => {
        stopped = true;
        wake();
      };
    },
  };
}
