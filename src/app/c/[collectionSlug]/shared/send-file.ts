import type { OtherWay } from "@/lib/browser-uploads";
import type { FilePlan } from "@/lib/file-uploads";
import { PICTURE_HEAD_BYTES, pictureMimeOf } from "@/lib/photos/picture-mime";
import { onConnection } from "./upload-limits";
import type { OnProgress } from "./upload-progress";

/**
 * Send a file to storage by itself, in parts (#3579). Where a part goes is what the server says of it: an
 * address of the storage, or one of the app, and nothing here knows which.
 *
 * **What is missing is asked, never kept here.** Before the first part, after one that failed, and when a
 * file is sent again, the server says which parts are not there yet, each with an address that works from
 * then on. So a part that arrived is not sent twice, and an upload that stopped goes on from where it was.
 *
 * **Any part that fails is asked about again and sent to a new address.** Why it failed is not to be learnt:
 * a browser may hear nothing but "failed" of an address that is no longer good.
 *
 * **A way that passes nothing is changed** (#3592): a proxy may refuse the size of a part, and a bucket may
 * not allow this page's address. So until one part has got through, the first is sent alone, and when it
 * fails the server is asked for another way, which later files of this page then take from the start.
 *
 * **Other files may be on their way beside it** (#3725), so each part waits for one of the page's connections
 * (`upload-limits.ts`), and what another file has learnt of the way counts for this one.
 */

const PARTS_AT_ONCE = 3;
/** How often a part is sent: over about a minute, so that a line that comes back is still used. */
const ATTEMPTS = 8;
/** The same for the first part of a page, before its way is taken for closed. */
const FIRST_ATTEMPTS = 3;
const waitBefore = (attempt: number) => Math.min(500 * 2 ** (attempt - 1), 15_000);
/** A part of which nothing more has gone up for this long is given up and sent again. */
const STALLED_AFTER_MS = 60_000;

const DROPPED = "The connection dropped during the upload. Please try again.";

/** Said to the person as it is. */
export class SendFileError extends Error {}

/** A part got through on this page, so its way is open. */
let wayIsOpen = false;
/** It did not, and another way was found. */
let takeOtherWay = false;

/** What a file is by its first bytes, whatever its name says; null when it is no picture the app takes. */
export async function pictureTypeOf(file: File): Promise<string | null> {
  const head = await file.slice(0, PICTURE_HEAD_BYTES).arrayBuffer().catch(() => {
    throw new SendFileError("The file could not be read.");
  });
  return pictureMimeOf(new Uint8Array(head));
}

export type Sent = { done: true } | { done: false; scan: Extract<OtherWay, { through: "app" }>["scan"] };

/**
 * Send everything of `file` that is missing. `done: false` when it has to go through the app instead.
 * `onProgress` is told how much of it is there, first of all what was there before.
 */
export async function sendFile(input: {
  collectionId: string;
  uploadId: string;
  file: File;
  onProgress?: OnProgress;
}): Promise<Sent> {
  const { file, onProgress } = input;
  const base = `/api/collections/${input.collectionId}/uploads/${input.uploadId}`;
  const askPlan = () => ask<FilePlan>(`${base}/addresses`);
  const askOtherWay = () => ask<OtherWay>(`${base}/another-way`);

  let plan = await askPlan();
  if (takeOtherWay) {
    const other = await askOtherWay();
    if ("through" in other) return { done: false, scan: other.scan };
    plan = other.plan;
  }

  const blobOf = (part: number) => file.slice((part - 1) * plan.partBytes, Math.min(part * plan.partBytes, file.size));
  /** Bytes gone up of the parts on their way. */
  const going = new Map<number, number>();
  let missing = new Map<number, string>();
  const take = (next: FilePlan) => {
    plan = next;
    missing = new Map(next.missing.map(({ part, url }) => [part, url]));
    tell(true);
  };
  const tell = (alreadyThere = false) => {
    let left = 0;
    for (const part of missing.keys()) left += blobOf(part).size - (going.get(part) ?? 0);
    onProgress?.(file.size > 0 ? 1 - left / file.size : 1, alreadyThere);
  };

  /** One question for all the parts that failed together. */
  let asking: Promise<void> | null = null;
  const askAgain = () => (asking ??= askPlan().then(take).finally(() => (asking = null)));

  /** True once the part is there; false when it never got through. */
  async function send(part: number, attempts: number): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      const answer = await onConnection(async () => {
        // Read once it is its turn: the addresses may have been asked for again meanwhile.
        const url = missing.get(part);
        if (url === undefined) return "stored";
        return put(url, blobOf(part), (loaded) => {
          going.set(part, loaded);
          tell();
        });
      });
      going.delete(part);
      if (answer === "stored") {
        missing.delete(part);
        tell();
        return true;
      }
      tell();
      if (attempt >= attempts || (answer === "too large" && !wayIsOpen)) return false;
      await new Promise((resolve) => setTimeout(resolve, waitBefore(attempt)));
      // A server that cannot be reached now is asked again with the next attempt.
      await askAgain().catch((err) => {
        if (err instanceof Refused) throw err;
      });
    }
  }

  take(plan);
  let mayChange = true;
  while (missing.size > 0 && !wayIsOpen) {
    const [first] = missing.keys();
    if (await send(first, mayChange ? FIRST_ATTEMPTS : ATTEMPTS)) {
      wayIsOpen = true;
      break;
    }
    // Another file's part got through meanwhile, so this one only had bad luck.
    if (wayIsOpen) break;
    if (!mayChange) throw new SendFileError(DROPPED);
    mayChange = false;
    const before = plan.partBytes;
    const other = await askOtherWay();
    if ("through" in other) {
      takeOtherWay = true;
      return { done: false, scan: other.scan };
    }
    if (other.plan.partBytes < Math.min(before, file.size)) takeOtherWay = true;
    take(other.plan);
  }

  const taken = new Set<number>();
  let failed = false;
  const lane = async () => {
    while (!failed) {
      const next = [...missing.keys()].find((part) => !taken.has(part));
      if (next === undefined) return;
      taken.add(next);
      if (!(await send(next, ATTEMPTS))) failed = true;
    }
  };
  try {
    await Promise.all(Array.from({ length: PARTS_AT_ONCE }, lane));
  } catch (err) {
    failed = true;
    throw err;
  }
  if (failed) throw new SendFileError(DROPPED);
  return { done: true };
}

/** An answer of the server that asking again would not change. */
export class Refused extends SendFileError {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

/** Ask the server something about an upload, and again where it cannot be reached. */
export async function ask<T>(url: string, body?: object): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    }).catch(() => null);
    if (res?.ok) return (await res.json()) as T;
    if (res && res.status < 500) {
      const { error } = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Refused(error ?? "Upload failed.", res.status);
    }
    if (attempt >= FIRST_ATTEMPTS) throw new SendFileError(DROPPED);
    await new Promise((resolve) => setTimeout(resolve, waitBefore(attempt)));
  }
}

/** By `XMLHttpRequest`, not `fetch`: only that says how far an upload has got. */
function put(url: string, body: Blob, onSent: (bytes: number) => void): Promise<"stored" | "too large" | "failed"> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    let watch: ReturnType<typeof setTimeout> | undefined;
    const alive = () => {
      clearTimeout(watch);
      watch = setTimeout(() => xhr.abort(), STALLED_AFTER_MS);
    };
    xhr.open("PUT", url);
    // Never left to the browser: without one, a large part does not reach the app whole (`proxy.ts`).
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.upload.addEventListener("progress", (event) => {
      alive();
      onSent(Math.min(event.loaded, body.size));
    });
    xhr.addEventListener("loadend", () => {
      clearTimeout(watch);
      resolve(xhr.status >= 200 && xhr.status < 300 ? "stored" : xhr.status === 413 ? "too large" : "failed");
    });
    // Not watched before its first byte goes: a browser keeps requests back while others are on their way.
    xhr.send(body);
  });
}
