import { logError, takeOverConsole } from "../../../src/lib/platform/server-log";
import { prisma } from "../owner-db";
import { FAILURES, type FailureName } from "./loud-failures";

// A process of the app in which nobody catches an error, for `server-log.test.ts`.

takeOverConsole();

process.on("unhandledRejection", (error) => {
  // As the worker's own handler does it (`src/worker.ts`).
  logError("[worker] unhandled rejection", error);
  // As Next.js prints one.
  console.error("⨯", "unhandledRejection:", error);
  console.error(error);
  process.exit(1);
});

const [name, collectionId] = process.argv.slice(2);
// Prisma asks nothing of the database until somebody waits for the answer.
void (async () => await FAILURES[name as FailureName](prisma, collectionId))();
