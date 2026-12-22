import type { StagedUpload } from "@/lib/photos";
import type { PictureJobAnswer } from "@/lib/picture-jobs";
import { settledPictureJob } from "./picture-job";

const FAILED = "Upload failed.";

/**
 * Upload one photo (#112): the file goes up as it is, and the server makes the photo of it in the
 * background (#3577). Its id is what a save then names. `onProgress` is told how much of the file has gone
 * up, from 0 to 1. Throws with a sentence to show.
 */
export async function stagePhoto(
  collectionId: string,
  file: File,
  onProgress?: (fraction: number) => void
): Promise<StagedUpload> {
  const answer = await settledPictureJob(collectionId, send(collectionId, file, onProgress));
  if (answer.status === "error") throw new Error(answer.message);
  return answer.result;
}

/** By `XMLHttpRequest`, not `fetch`: only that says how far an upload has got. */
function send(
  collectionId: string,
  file: File,
  onProgress?: (fraction: number) => void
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
