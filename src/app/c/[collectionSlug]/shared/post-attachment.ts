import { onConnection } from "./upload-limits";
import type { OnProgress } from "./upload-progress";

/**
 * Send one file kept beside a record, a sale's or a conversation entry's, as the form their routes take; the
 * route checks it again and says why it refuses one.
 *
 * `chosenAt` is when it was chosen, in milliseconds. Several go up at once (#3725) and are listed by when they
 * were added, so each says its place, or a small file would be listed before a large one chosen first.
 *
 * By `XMLHttpRequest`, not `fetch`: only that says how far an upload has got.
 */
export function postAttachment(
  url: string,
  file: File,
  { chosenAt, onProgress, failed }: { chosenAt: number; onProgress: OnProgress; failed: string }
): Promise<void> {
  const form = new FormData();
  form.append("file", file);
  form.append("chosenAt", String(chosenAt));
  return onConnection(
    () =>
      new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", url);
        xhr.upload.addEventListener("progress", (event) => {
          if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
        });
        xhr.addEventListener("loadend", () => {
          if (xhr.status >= 200 && xhr.status < 300) return resolve();
          let said: string | undefined;
          try {
            said = JSON.parse(xhr.responseText).error;
          } catch {
            // What a proxy said in the app's place.
          }
          reject(new Error(said ?? failed));
        });
        xhr.send(form);
      })
  );
}
