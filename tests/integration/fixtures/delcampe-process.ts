import { refreshDelcampeCategories } from "../../../src/lib/delcampe-category-catalog";
import { askForDelcampePass } from "../../../src/lib/delcampe-category-pass";
import { delcampeCategoryWorker } from "../../../src/lib/delcampe-category-worker";
import { startBackgroundJobs } from "../../../src/lib/platform/jobs";
import { backgroundWorkLeases } from "../../../src/lib/platform/leases";
import { databaseWakeups } from "../../../src/lib/platform/wakeups";
import { categoryPages } from "./delcampe-pages";

// One process of an installation that lists on Delcampe (#3453), as `delcampe-category-pass.test.ts`
// starts it: the app's own worker for *Read it now*, with a Delcampe of a few pages in place of the
// real one. Told to `ask`, it does what the button does; told to `refresh`, what the daily pass and the
// command do.

export type DelcampeProcessOptions = { lease: string; channel: string };

export type DelcampeProcessEvent =
  | { event: "ready" }
  | { event: "asked" }
  | { event: "page"; path: string }
  | { event: "refreshed"; read: number | null };

const { lease, channel } = JSON.parse(process.argv[2]) as DelcampeProcessOptions;
const say = (event: DelcampeProcessEvent): void => void process.send?.(event);

globalThis.fetch = async (input) => {
  const path = new URL(String(input)).pathname;
  say({ event: "page", path });
  return new Response(categoryPages[path]);
};

process.on("message", async (what) => {
  if (what === "ask") {
    await askForDelcampePass();
    say({ event: "asked" });
  } else {
    const result = await refreshDelcampeCategories();
    say({ event: "refreshed", read: result && result.read });
  }
});
// The test is gone, and nobody would stop this process any more.
process.once("disconnect", () => process.exit(0));

void startBackgroundJobs([delcampeCategoryWorker], {
  ...backgroundWorkLeases(lease),
  wakeups: databaseWakeups({ channel }),
}).then(() => say({ event: "ready" }));
