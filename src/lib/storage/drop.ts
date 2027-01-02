import { logWarning } from "../platform/server-log";
import { getStorage, variantKey } from "./index";

// Deleting files nothing points at any more (#3799). Every function here is best-effort: the delete of
// the rows has already gone through, so a file the storage does not give up is left where it is and said
// in the log by its key, and the caller carries on.

async function attempt(backend: string, key: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (err) {
    logWarning(`[storage] could not delete ${key} from ${backend}, so it stays there`, err);
  }
}

/** Delete these files. One that is not there is no failure. */
export async function dropFiles(backend: string, keys: readonly string[]): Promise<void> {
  await Promise.all(keys.map((key) => attempt(backend, key, async () => getStorage(backend).delete(key))));
}

/** Delete both files of a photo, by the prefix its row keeps. */
export async function dropPhotoFiles(backend: string, storageKey: string, mime: string): Promise<void> {
  await dropFiles(backend, [variantKey(storageKey, "full", mime), variantKey(storageKey, "thumb", mime)]);
}

/** Delete every file under a prefix. */
export async function dropFolder(backend: string, prefix: string): Promise<void> {
  await attempt(backend, `${prefix}/`, async () => getStorage(backend).deletePrefix(prefix));
}
