import { startAllegroCodeFlow, startAllegroDeviceFlow } from "../../../src/lib/allegro-connection";
import { followGeneration } from "../../../src/lib/offer-generation-progress";
import type { GenerationStepReport } from "../../../src/lib/offer-generation-progress-rules";
import { failScanUpload, prepareScanUpload } from "../../../src/lib/scan-uploads";
import { installBucket } from "./shared-bucket";

// Another process of the app (#3451): it begins one thing, says what came of it and is gone, taking
// everything it held in memory with it. What the test can still read or finish was in the database.

export type AnotherProcessTask =
  | { do: "device-flow"; ownerId: string; collectionId: string; deviceCode: string }
  | { do: "code-flow"; ownerId: string; collectionId: string; sessionId: string }
  | { do: "generation"; ownerId: string; collectionId: string; runId: string; reports: GenerationStepReport[] }
  /** Prepare a scan claimed for it, with a data directory of its own and the bucket, if there is one. */
  | { do: "prepare-scan"; collectionId: string; uploadId: string; dataDir: string; bucket: string | null };

const task = JSON.parse(process.argv[2]) as AnotherProcessTask;

async function run(): Promise<unknown> {
  switch (task.do) {
    case "device-flow":
      // Allegro, handing out a device code.
      globalThis.fetch = async () =>
        Response.json({
          device_code: task.deviceCode,
          user_code: "ABC123XYZ",
          verification_uri: "https://allegro.pl.allegrosandbox.pl/skojarz-aplikacje",
          expires_in: 3600,
          interval: 1,
        });
      return startAllegroDeviceFlow(task.ownerId, task.collectionId);
    case "code-flow":
      return startAllegroCodeFlow(task.ownerId, task.collectionId, task.sessionId);
    case "generation": {
      const progress = followGeneration(task.ownerId, task.collectionId, task.runId);
      for (const report of task.reports) {
        progress.report(report);
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
      return null;
    }
    case "prepare-scan":
      process.env.STAMPORAMA_DATA_DIR = task.dataDir;
      process.env.STAMPORAMA_BACKGROUND_JOBS = "on";
      if (task.bucket) installBucket(task.bucket);
      try {
        return { sheetId: (await prepareScanUpload({ id: task.uploadId, collectionId: task.collectionId })).id };
      } catch (err) {
        await failScanUpload({ id: task.uploadId, collectionId: task.collectionId }, err);
        return { sheetId: null };
      }
  }
}

run().then(
  // Not `end()` and no goodbye: the process stops where it stands, as at a restart.
  (answer) => process.send?.({ answer }, () => process.exit(0)),
  (error) => {
    console.error(error);
    process.exit(1);
  }
);
