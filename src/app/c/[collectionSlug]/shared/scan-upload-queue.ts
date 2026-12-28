"use client";

import { useMemo, useSyncExternalStore } from "react";
import { SCAN_UPLOAD_KEEPALIVE_MS } from "@/lib/scan-upload-status-rules";
import {
  SheetUploadError,
  discardSheetUpload,
  finalizeSheetUpload,
  interruptSheetUploads,
  keepSheetUploadsAlive,
  openSheetUpload,
  sendSheet,
  type OpenedSheetUpload,
} from "./upload-sheet-chunks";
import { FILES_AT_ONCE } from "./upload-limits";
import { UploadProgress, type Transfer, type WholeTransfer } from "./upload-progress";

/**
 * The card scans this tab is sending (#1568) — several files chosen at once, sent **a few at a
 * time** (#3725) at their own pace while the collector does something else.
 *
 * **A module, not a component's state.** The Card scans section that started a batch is unmounted
 * the moment the collector moves to another screen, and a queue held there would stop with it — or
 * worse, carry on with nothing left to show it. Held here, it lives exactly as long as the tab: every
 * screen of the app is the same page, so moving around leaves it running, and the section reads it
 * back whenever it is drawn again. Nothing about it is the collection's, so it sits beside no
 * provider and needs none.
 *
 * **{@link FILES_AT_ONCE} files at a time, begun in the order chosen**, each a few parts at once (#3579), all
 * on the connections one page may take (`upload-limits.ts`). Each joins the server's preparation queue
 * (#1567) the moment its last piece arrives, so preparing the first overlaps sending the others.
 *
 * **Every file is opened as it is chosen, one after another in the order chosen**, and that is the order
 * the cards are numbered in, whichever file arrives first (#3724): never open them side by side. It also has
 * a file the app will not take refused on its own while the others go ahead, and the server know the whole
 * batch from the start — which is what lets it report the files a closed tab never sent. As the tab closes it says so
 * (`pagehide`, a beacon) and the browser asks first while anything is unsent (`beforeunload`); for a
 * tab that could not say so, the files it holds are kept alive once a minute and the server takes
 * silence for closure (`SCAN_UPLOAD_STALL_MS`).
 *
 * **Fronts and backs together** (#2163): a sitting scanned alternately goes up as front, back, front,
 * back — each back right behind its front, naming the front's upload, since the front has no card
 * number until the server has prepared it. The server holds the back until then.
 *
 * **Drawn by the panel of scans being added** (#2099), on every screen, not by the Card scans
 * section: the batch carries on wherever the collector goes, so its progress goes with them.
 */

export type QueuedScanState =
  /** Being described to the server, which may still refuse it. */
  | "opening"
  /** Accepted, waiting for its turn to be sent. */
  | "waiting"
  /** Its pieces are going up now. */
  | "uploading"
  /** Sending it failed part-way; *Try again* resumes from what the server already holds. */
  | "failed"
  /** The server will not take this file at all — the reason says why — and the others went ahead. */
  | "refused";

/** One file of a batch, as the panel of scans being added draws it. */
export interface QueuedScan {
  key: string;
  collectionId: string;
  purchaseId: string;
  /** The document it is being added to, as the panel names it: *Order #12*. */
  documentName: string;
  fileName: string;
  side: "front" | "back";
  batchNo: number | null;
  label: string | null;
  /** A back sent with its front (#2163): the front's upload, once the front is opened. */
  frontUploadId: string | null;
  state: QueuedScanState;
  /** How far it has got, how fast and how long still (#3725), while uploading; null otherwise. */
  transfer: Transfer | null;
  error: string | null;
}

interface Entry extends Omit<QueuedScan, "transfer"> {
  /** A back sent with its front (#2163): the front's entry, whose upload it names when opened. */
  frontKey: string | null;
  file: File;
  scanningProfileId: string | null;
  turnover: string | null;
  upload: OpenedSheetUpload | null;
}

/** A file whose last piece arrived and which is now the server's to prepare. */
export interface SentScan {
  collectionId: string;
  purchaseId: string;
  uploadId: string;
}

let entries: readonly Entry[] = [];
/**
 * How far the files on their way are, each and together, over the current round of sending: from the
 * moment a file is added to a queue with nothing left to send, until nothing is again. What *2 of 12 done*
 * counts. A file that fails or is refused leaves the round; tried again, it rejoins it.
 */
const progress = new UploadProgress(() => {
  // A new list, or nobody who reads it would look again.
  entries = [...entries];
  emit();
});
/** The file each sent upload was, so a scan the server is preparing is still named by its file. */
const sentFileNames = new Map<string, string>();
let nextKey = 0;
/** Files are opened one after another, those of the next batch after those of this one. */
let opening: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();
const sentListeners = new Set<(sent: SentScan) => void>();

function emit() {
  for (const listener of listeners) listener();
}

function patch(key: string, change: Partial<Entry>) {
  entries = entries.map((e) => (e.key === key ? { ...e, ...change } : e));
  emit();
}

/** Count files into the round of sending — a new one if nothing was still to be sent. */
function joinRound(added: readonly Entry[]) {
  progress.add(added.map(({ key, file }) => ({ key, bytes: file.size })));
}

function remove(key: string) {
  entries = entries.filter((e) => e.key !== key);
  emit();
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof SheetUploadError ? err.message : fallback;
}

/** What is still to be sent — what closing the tab would lose. A refused file was never going to be. */
function unsent(): Entry[] {
  return entries.filter((e) => e.state !== "refused");
}

interface QueueTarget {
  collectionId: string;
  purchaseId: string;
  documentName: string;
  scanningProfileId: string | null;
}

function entryOf(
  target: QueueTarget,
  file: File,
  fields: Pick<Entry, "side" | "batchNo" | "label" | "turnover" | "frontKey">
): Entry {
  return {
    key: `scan-${++nextKey}`,
    collectionId: target.collectionId,
    purchaseId: target.purchaseId,
    documentName: target.documentName,
    fileName: file.name,
    ...fields,
    frontUploadId: null,
    state: "opening",
    error: null,
    file,
    scanningProfileId: target.scanningProfileId,
    upload: null,
  };
}

/**
 * Add files to the queue, in the order given — several fronts at once, or one back.
 *
 * Each gets its own name (`labels`, one per file, worked out by the caller) and the same profile and
 * turnover. Opened one by one so the server records them in the order chosen; the first is sent the
 * moment it is accepted.
 */
export function enqueueScans(input: {
  collectionId: string;
  purchaseId: string;
  documentName: string;
  files: readonly File[];
  labels: readonly (string | null)[];
  side: "front" | "back";
  batchNo?: number;
  scanningProfileId: string | null;
  turnover: string | null;
}): void {
  addEntries(
    input.files.map((file, i) =>
      entryOf(input, file, {
        side: input.side,
        batchNo: input.batchNo ?? null,
        label: input.labels[i] ?? null,
        turnover: input.turnover,
        frontKey: null,
      })
    )
  );
}

/**
 * Add cards scanned front and back alternately (#2163), each pair as its front followed by its back,
 * so a card's two files go up one after the other and the cards are numbered in the pairs' order.
 *
 * `labels` is one per pair, for its front: the back joins the front's card and takes its name. Every
 * back carries the same `turnover`, asked once for the whole batch.
 */
export function enqueueCardPairs(input: {
  collectionId: string;
  purchaseId: string;
  documentName: string;
  pairs: readonly { front: File; back: File | null }[];
  labels: readonly (string | null)[];
  scanningProfileId: string | null;
  turnover: string | null;
}): void {
  addEntries(
    input.pairs.flatMap((pair, i) => {
      const front = entryOf(input, pair.front, {
        side: "front",
        batchNo: null,
        label: input.labels[i] ?? null,
        turnover: null,
        frontKey: null,
      });
      if (!pair.back) return [front];
      const back = entryOf(input, pair.back, {
        side: "back",
        batchNo: null,
        label: null,
        turnover: input.turnover,
        frontKey: front.key,
      });
      return [front, back];
    })
  );
}

function addEntries(added: Entry[]): void {
  if (added.length === 0) return;
  entries = [...entries, ...added];
  installPageHooks();
  joinRound(added);
  opening = opening.then(async () => {
    // The uploads opened so far, by entry — held here rather than read back from the queue, which a
    // small front may already have left by the time its back is opened.
    const opened = new Map<string, string>();
    for (const entry of added) {
      // A back opened behind its front names the front's upload (#2163). A front the server refused
      // has none, and its back has no card to join.
      const frontUploadId = entry.frontKey ? (opened.get(entry.frontKey) ?? null) : null;
      if (entry.frontKey && !frontUploadId) {
        progress.leave(entry.key);
        patch(entry.key, { state: "refused", error: "Its front was not accepted." });
        continue;
      }
      try {
        const upload = await openSheetUpload({
          collectionId: entry.collectionId,
          purchaseId: entry.purchaseId,
          file: entry.file,
          side: entry.side,
          batchNo: entry.batchNo ?? undefined,
          label: entry.label,
          scanningProfileId: entry.scanningProfileId,
          turnover: entry.turnover,
          frontUploadId,
        });
        opened.set(entry.key, upload.id);
        patch(entry.key, { state: "waiting", upload, frontUploadId });
        pump();
      } catch (err) {
        progress.leave(entry.key);
        patch(entry.key, { state: "refused", error: errorText(err, "Failed to upload the scan.") });
      }
    }
  });
}

/** Begin what is waiting, in the order chosen, as far as there is room beside the files being sent. */
function pump(): void {
  while (entries.filter((e) => e.state === "uploading").length < FILES_AT_ONCE) {
    const next = entries.find((e) => e.state === "waiting");
    if (!next?.upload) return;
    // `uploading` from here on, before anything is waited for.
    void send(next, next.upload).finally(pump);
  }
}

async function send(entry: Entry, upload: OpenedSheetUpload): Promise<void> {
  progress.begin(entry.key);
  patch(entry.key, { state: "uploading", error: null });
  try {
    await sendSheet({
      collectionId: entry.collectionId,
      upload,
      file: entry.file,
      onProgress: (fraction, alreadyThere) => progress.report(entry.key, fraction, alreadyThere),
      onResized: (resized) => patch(entry.key, { upload: resized }),
    });
    await finalizeSheetUpload(entry.collectionId, upload.id);
  } catch (err) {
    progress.leave(entry.key);
    patch(entry.key, { state: "failed", error: errorText(err, "Failed to upload the scan.") });
    return;
  }
  // In the server's queue now, where the panel draws it from the collection's scans being prepared.
  sentFileNames.set(upload.id, entry.fileName);
  progress.finish(entry.key);
  remove(entry.key);
  const sent = { collectionId: entry.collectionId, purchaseId: entry.purchaseId, uploadId: upload.id };
  for (const listener of sentListeners) listener(sent);
}

/** Send a failed file again, from where the server got to. It takes its turn after the files being
 * sent now, not before them. */
export function retryQueuedScan(key: string): void {
  const entry = entries.find((e) => e.key === key);
  if (!entry || entry.state !== "failed") return;
  joinRound([entry]);
  patch(key, { state: "waiting", error: null });
  pump();
}

/** Drop a file from the batch: a refusal read, or a failure not worth trying again. What the server
 * holds of it goes too. */
export async function discardQueuedScan(key: string): Promise<void> {
  const entry = entries.find((e) => e.key === key);
  if (!entry || entry.state === "uploading" || entry.state === "opening") return;
  remove(key);
  if (entry.upload) {
    await discardSheetUpload(entry.collectionId, entry.upload.id).catch(() => {});
  }
}

// ── The tab around it ─────────────────────────────────────────────────────────────────────────

let hooksInstalled = false;

/** Installed with the first file and left in place: each one is a no-op while nothing is unsent. */
function installPageHooks() {
  if (hooksInstalled || typeof window === "undefined") return;
  hooksInstalled = true;

  // The browser's own *Leave site?* while something is unsent. It cannot say what — browsers show
  // their own words — but it is asked at the one moment the batch can still be saved.
  window.addEventListener("beforeunload", (e) => {
    if (unsent().length === 0) return;
    e.preventDefault();
    // Older browsers ask only when this is set.
    e.returnValue = "";
  });

  // The tab is going: stop what it opened and did not finish, so the purchase says which files were
  // never sent the next time it is opened, and the half-sent one's parts are not kept.
  window.addEventListener("pagehide", (e) => {
    if (e.persisted) return;
    for (const [collectionId, ids] of uploadIdsByCollection(unsent())) {
      interruptSheetUploads(collectionId, ids);
    }
  });

  // A file waiting behind a 200 MB card sends nothing for a long time, and would otherwise look
  // like one whose tab closed. So would the one being sent, where a piece takes minutes.
  window.setInterval(() => {
    for (const [collectionId, ids] of uploadIdsByCollection(unsent())) {
      void keepSheetUploadsAlive(collectionId, ids);
    }
  }, SCAN_UPLOAD_KEEPALIVE_MS);
}

function uploadIdsByCollection(list: readonly Entry[]): Map<string, string[]> {
  const byCollection = new Map<string, string[]>();
  for (const e of list) {
    if (!e.upload) continue;
    const ids = byCollection.get(e.collectionId) ?? [];
    ids.push(e.upload.id);
    byCollection.set(e.collectionId, ids);
  }
  return byCollection;
}

// ── Reading it ────────────────────────────────────────────────────────────────────────────────

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const NONE: readonly Entry[] = [];

function useEntries(): readonly Entry[] {
  return useSyncExternalStore(
    subscribe,
    () => entries,
    () => NONE
  );
}

/** The files of one order this tab is sending or has failed to send, in the order they were chosen. */
export function useQueuedScans(collectionId: string, purchaseId: string): QueuedScan[] {
  const all = useEntries();
  return useMemo(
    () =>
      all
        .filter((e) => e.collectionId === collectionId && e.purchaseId === purchaseId)
        .map(toScan),
    [all, collectionId, purchaseId]
  );
}

/** Every file of the collection this tab is sending or has failed to send — the panel's (#2099). */
export function useCollectionQueuedScans(collectionId: string): QueuedScan[] {
  const all = useEntries();
  return useMemo(
    () => all.filter((e) => e.collectionId === collectionId).map(toScan),
    [all, collectionId]
  );
}

const NO_ROUND: WholeTransfer = { files: 0, sent: 0, fraction: 0, bytesPerSecond: null, secondsLeft: null };

/** The current round of sending as a whole: *2 of 12 done*, its speed and the time left. */
export function useUploadRound(): WholeTransfer {
  return useSyncExternalStore(
    subscribe,
    () => progress.whole,
    () => NO_ROUND
  );
}

/** The file a sent upload was, if this tab sent it. */
export function sentScanFileName(uploadId: string): string | null {
  return sentFileNames.get(uploadId) ?? null;
}

/** An entry as the screen sees it — without the file and the upload it is sending. */
function toScan(e: Entry): QueuedScan {
  return {
    key: e.key,
    collectionId: e.collectionId,
    purchaseId: e.purchaseId,
    documentName: e.documentName,
    fileName: e.fileName,
    side: e.side,
    batchNo: e.batchNo,
    label: e.label,
    frontUploadId: e.frontUploadId,
    state: e.state,
    transfer: progress.file(e.key),
    error: e.error,
  };
}

/** Be told each time a file's last piece has arrived and it is the server's to prepare. */
export function onScanSent(listener: (sent: SentScan) => void): () => void {
  sentListeners.add(listener);
  return () => sentListeners.delete(listener);
}
