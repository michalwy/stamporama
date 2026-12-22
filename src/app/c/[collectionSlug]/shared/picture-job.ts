import type { PictureJobAnswer } from "@/lib/picture-jobs";

// Work on a picture that the server does in the background (#3577). The request that asks for it waits a
// while and nearly always brings the answer; one that takes longer is asked about until it has ended.

/** Longer than anything takes that is still being worked on. */
const GIVE_UP_AFTER_MS = 30 * 60_000;
/** A question that got no answer is asked again: the connection may be back by then. */
const TRY_AGAIN_AFTER_MS = 3_000;
const LOST = "The server cannot be reached. The work may still be going on; reload the page to see.";

export type Settled<T> = Exclude<PictureJobAnswer<T>, { status: "waiting" }>;

/** The final answer of work on a picture, however long it takes. */
export async function settledPictureJob<T>(
  collectionId: string,
  asked: PictureJobAnswer<T> | Promise<PictureJobAnswer<T>>
): Promise<Settled<T>> {
  let answer = await asked;
  const until = Date.now() + GIVE_UP_AFTER_MS;
  while (answer.status === "waiting") {
    if (Date.now() > until) return { status: "error", message: LOST };
    // The route waits by itself, so asking again at once is no hurry.
    const next = await askAgain<T>(collectionId, answer.jobId);
    if (next) answer = next;
    else await new Promise((resolve) => setTimeout(resolve, TRY_AGAIN_AFTER_MS));
  }
  return answer;
}

/** Null when nobody answered, or a proxy did. */
async function askAgain<T>(collectionId: string, jobId: string): Promise<PictureJobAnswer<T> | null> {
  try {
    const res = await fetch(`/api/collections/${collectionId}/picture-jobs/${jobId}`, { cache: "no-store" });
    if (res.status === 401 || res.status === 404) {
      return { status: "error", message: "The work on this picture is no longer there. Please try again." };
    }
    return res.ok ? ((await res.json()) as PictureJobAnswer<T>) : null;
  } catch {
    return null;
  }
}
