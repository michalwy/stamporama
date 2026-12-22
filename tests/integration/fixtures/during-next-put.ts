import { getActiveStorage } from "../../../src/lib/storage";

/**
 * Run `step` in the middle of a job that writes to storage: just before its next object is written.
 * What a stalled process meets when it wakes up is arranged there (#3450): the job was claimed long
 * ago, and another process has the row by now. Returns a function that says whether it happened.
 */
export function duringNextPut(step: () => Promise<void>): () => boolean {
  const storage = getActiveStorage();
  const put = storage.put;
  let met = false;
  storage.put = async (...args: Parameters<typeof put>) => {
    storage.put = put;
    met = true;
    await step();
    return put.apply(storage, args);
  };
  return () => met;
}
