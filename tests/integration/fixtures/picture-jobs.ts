import { collectionDb } from "../../../src/lib/db-handles";
import { pictureJobQueue } from "../../../src/lib/picture-job-worker";
import type { ClaimedPictureJob } from "../../../src/lib/picture-jobs";
import type { Narrowing } from "../../../src/lib/platform/shared-queue";

/** Take a collection's next picture job, as a working process would. */
export const takePictureJob = (collectionId: string, now = new Date()): Promise<ClaimedPictureJob | null> =>
  collectionDb(collectionId).$transaction((tx) => pictureJobQueue.take(tx, collectionId, { class: "interactive", now }));

/** Do the picture jobs that wait (#3577), one after another, and answer their ids. */
export async function doPictureJobs(only: Narrowing = {}): Promise<string[]> {
  const done: string[] = [];
  for (const { collectionId } of await pictureJobQueue.waiting(only)) {
    for (let job = await takePictureJob(collectionId); job; job = await takePictureJob(collectionId)) {
      await pictureJobQueue.run(job, () => true);
      done.push(job.id);
    }
  }
  return done;
}
