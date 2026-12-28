import type { StagedUpload } from "@/lib/photos";
import type { PictureJobAnswer } from "@/lib/picture-jobs";
import { settledPictureJob } from "./picture-job";
import { ask, pictureTypeOf, Refused, sendFile } from "./send-file";
import { onConnection } from "./upload-limits";
import type { OnProgress } from "./upload-progress";

const FAILED = "Upload failed.";

/** Uploads that stopped, by the file, so that the same one chosen again goes on from there (#3579). */
const stopped = new Map<string, string>();

/**
 * Upload one photo (#112): the file goes up as it is, to storage by itself where that can take it (#3579),
 * and the server makes the photo of it in the background (#3577). Its id is what a save then names.
 * `onProgress` is told how much of the file has gone up, from 0 to 1. Throws with a sentence to show.
 */
export async function stagePhoto(
  collectionId: string,
  file: File,
  onProgress?: OnProgress
): Promise<StagedUpload> {
  const sent = sendToStorage(collectionId, file, onProgress).then(
    (answer) => answer ?? onConnection(() => send(collectionId, file, onProgress))
  );
  const answer = await settledPictureJob(collectionId, sent);
  if (answer.status === "error") throw new Error(answer.message);
  return answer.result;
}

/** Null when the file has to go through the app. */
async function sendToStorage(
  collectionId: string,
  file: File,
  onProgress?: OnProgress
): Promise<PictureJobAnswer<StagedUpload> | null> {
  const mime = await pictureTypeOf(file);
  if (!mime) throw new Error("Unsupported image type. Use JPEG, PNG, or WebP.");
  const uploads = `/api/collections/${collectionId}/photos/uploads`;
  const which = [collectionId, file.name, file.size, file.lastModified].join("/");

  const goOnWith = async (uploadId: string) => {
    try {
      const sent = await sendFile({ collectionId, uploadId, file, onProgress });
      if (!sent.done) return null;
      const made = await ask<StagedUpload | { jobId: string }>(`${uploads}/${uploadId}/complete`);
      return "jobId" in made
        ? { status: "waiting" as const, jobId: made.jobId }
        : { status: "success" as const, result: made };
    } catch (err) {
      if (!(err instanceof Refused)) stopped.set(which, uploadId);
      throw err;
    }
  };

  const earlier = stopped.get(which);
  if (earlier) {
    // Taken out, so that the same file chosen twice at once is two photos.
    stopped.delete(which);
    try {
      return await goOnWith(earlier);
    } catch (err) {
      // No longer kept by the server: sent from the beginning.
      if (!(err instanceof Refused && err.status === 404)) throw err;
    }
  }
  const opened = await ask<{ id: string } | { through: "app" }>(`${uploads}/open`, { mime, totalBytes: file.size });
  return "id" in opened ? goOnWith(opened.id) : null;
}

/** Through the app, as the body of one request: where the storage takes nothing from a browser, or this
 * browser cannot reach it. */
function send(
  collectionId: string,
  file: File,
  onProgress?: OnProgress
): Promise<PictureJobAnswer<StagedUpload>> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/collections/${collectionId}/photos/uploads`);
    // Never left to the browser: without one, a large file does not reach the route whole (`proxy.ts`).
    xhr.setRequestHeader("content-type", file.type.startsWith("image/") ? file.type : "application/octet-stream");
    if (onProgress) {
      xhr.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable && event.total > 0) onProgress(Math.min(event.loaded / event.total, 1));
      });
    }
    xhr.addEventListener("load", () => {
      const body = parsed(xhr.responseText);
      if (xhr.status === 201 && body?.id) resolve({ status: "success", result: body as StagedUpload });
      else if (xhr.status === 202 && body?.jobId) resolve({ status: "waiting", jobId: body.jobId });
      else reject(new Error(body?.error ?? FAILED));
    });
    xhr.addEventListener("error", () => reject(new Error(FAILED)));
    xhr.addEventListener("abort", () => reject(new Error("Upload cancelled.")));
    xhr.send(file);
  });
}

/** What the server said, or null for what a proxy said in its place. */
function parsed(text: string): (Partial<StagedUpload> & { jobId?: string; error?: string }) | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
