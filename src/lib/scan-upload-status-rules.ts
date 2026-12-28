/**
 * Where a card scan is once it has been sent (#1567) — the pure half of the background preparation,
 * shared by the server (what may be swept, discarded, retried) and the Card scans section (what a
 * card says, and when the cut editor opens on its own).
 *
 * `uploading` → `queued` → `preparing` → `done` | `failed`, and `uploading` → `interrupted` when the
 * page sending it was closed before its last piece arrived (#1568). `preparing` → `duplicate` holds
 * a front that looks like a scan already uploaded (#3273), until *Upload anyway* queues it again or
 * it is discarded. Preparing — joining the parts, decoding
 * a ~140 Mpx card and writing the `view` — used to run inside the request that finished the upload,
 * and a large card outlived the proxy in front of the app (Cloudflare's 524 at about 100 s). It runs
 * in the background now, and the page reads this state instead of waiting.
 */

export const SCAN_UPLOAD_STATUSES = [
  "uploading",
  "queued",
  "preparing",
  "done",
  "failed",
  "interrupted",
  "duplicate",
] as const;
export type ScanUploadStatus = (typeof SCAN_UPLOAD_STATUSES)[number];

export function isScanUploadStatus(value: string): value is ScanUploadStatus {
  return (SCAN_UPLOAD_STATUSES as readonly string[]).includes(value);
}

/** A stored status, read tolerantly: anything this build did not write is treated as still
 * arriving, which is the one state that promises nothing. */
export function asScanUploadStatus(value: string): ScanUploadStatus {
  return isScanUploadStatus(value) ? value : "uploading";
}

/**
 * What the abandoned-upload sweep may take, on the staging TTL.
 *
 * **Never a scan in the queue or being prepared**: once its last piece has arrived the scan is safe,
 * however long the queue or a server's downtime keeps it there — a restart resumes it rather than
 * the sweep deleting it. A failed one is staging again (nobody retried it, so it goes the way an
 * unfinished upload does), and a done one is only the note that let an open page find its sheet.
 *
 * **Nor an interrupted one** (#1568): it holds no bytes — its parts went when it was stopped — and it
 * is the report that tells the collector which files the closed page never sent. It stays until they
 * have read it and dismissed it, however long it is before the purchase is next opened.
 */
export const SWEEPABLE_SCAN_UPLOAD_STATUSES: readonly ScanUploadStatus[] = [
  "uploading",
  "failed",
  "done",
  // A held lookalike nobody answered (#3273) holds its parts like a failed one, and goes the same way.
  "duplicate",
];

/** Whether the collector may throw this upload away. Not while it is being prepared — the worker
 * holds its files — and not once done, when the card itself is what is deleted. */
export function canDiscardScanUpload(status: ScanUploadStatus): boolean {
  return (
    status === "uploading" ||
    status === "queued" ||
    status === "failed" ||
    status === "interrupted" ||
    status === "duplicate"
  );
}

/** Only a scan held as a lookalike (#3273) is uploaded anyway. */
export function canUploadDuplicateAnyway(status: ScanUploadStatus): boolean {
  return status === "duplicate";
}

/** Only a failed preparation is retried; its parts are kept for exactly this. */
export function canRetryScanUpload(status: ScanUploadStatus): boolean {
  return status === "failed";
}

/** Sent or being sent and not yet a card, failed or closed — what a back sent with its front waits
 * on (#2163) before it is prepared. A front held as a lookalike (#3273) is still on its way: its
 * back waits for *Upload anyway* or *Discard* rather than failing for want of a card. */
export const SCAN_UPLOAD_ON_ITS_WAY: readonly ScanUploadStatus[] = [
  "uploading",
  "queued",
  "preparing",
  "duplicate",
];

export function isScanUploadOnItsWay(status: ScanUploadStatus): boolean {
  return SCAN_UPLOAD_ON_ITS_WAY.includes(status);
}

/** Still on its way to being a card — the states the section keeps asking about. */
export function isScanUploadPending(status: ScanUploadStatus): boolean {
  return status === "queued" || status === "preparing";
}

/** What the section draws a card for while there is no batch yet. `uploading` is drawn from the
 * sending page's own queue (#1568), which alone knows how far it has got, and `done` is the batch
 * itself. */
export function isScanUploadShown(status: ScanUploadStatus): boolean {
  return (
    status === "queued" ||
    status === "preparing" ||
    status === "failed" ||
    status === "interrupted" ||
    status === "duplicate"
  );
}

/** What a card being prepared says it is doing. */
export function scanUploadStatusText(status: ScanUploadStatus): string {
  switch (status) {
    case "queued":
      return "Waiting its turn to be prepared";
    case "preparing":
      return "Preparing the scan…";
    case "failed":
      return "Could not be prepared";
    case "done":
      return "Ready to cut";
    case "uploading":
      return "Uploading the scan…";
    case "interrupted":
      return "Not uploaded — the page was closed before it was sent";
    case "duplicate":
      return "Looks like a scan already uploaded";
  }
}

/**
 * How long an upload may sit without a sign of life before it is taken for one whose page was closed
 * (#1568). A page sending a batch says it is alive every {@link SCAN_UPLOAD_KEEPALIVE_MS} for the
 * files still waiting their turn — which, behind a 200 MB card, can be a long wait — and a file being
 * sent bumps its row with every piece. A closed page usually says so itself as it goes; this is the
 * answer for one that could not (a crash, a machine put to sleep), measured generously against the
 * once-a-minute a browser allows a tab in the background.
 */
export const SCAN_UPLOAD_STALL_MS = 5 * 60_000;

/** How often a page with files still to send says it is still there (#1568). */
export const SCAN_UPLOAD_KEEPALIVE_MS = 60_000;

/** One upload as the section sees it. */
export interface ScanUploadState {
  id: string;
  status: ScanUploadStatus;
  sheetId: string | null;
  /** Added with *Commit detected cuts* on (#2164): the preparation cuts it, so no editor opens. */
  commitDetectedCut?: boolean;
}

/**
 * The uploads this page watched being prepared that have just become cards — the ones whose cut
 * editor opens on their own.
 *
 * Only those the page **saw** queued or preparing: a scan that was ready before the page was opened
 * waits as a card with *Review the front cut* and is reported in the notifications, rather than
 * throwing an editor over whatever the collector came to the page to do.
 *
 * **Never a scan added with *Commit detected cuts* on** (#2164): the preparation has already cut it
 * from its detected boxes, and one it found nothing on waits for its cut as a card.
 */
export function newlyPreparedSheets(
  watched: ReadonlySet<string>,
  uploads: readonly ScanUploadState[]
): string[] {
  return newlyDoneUploads(watched, uploads)
    .filter((u) => !u.commitDetectedCut)
    .map((u) => u.sheetId as string);
}

/** The uploads this page watched that have just become cards, whichever way they were cut — what
 * tells the page to read the order again when a scan was cut in the background (#2164). */
export function newlyDoneUploads<T extends ScanUploadState>(
  watched: ReadonlySet<string>,
  uploads: readonly T[]
): T[] {
  return uploads.filter((u) => watched.has(u.id) && u.status === "done" && u.sheetId != null);
}

/** A scan on its way to being a card, as the Card scans section draws it (#1567). */
export interface ScanUploadCard extends ScanUploadState {
  side: "front" | "back";
  batchNo: number | null;
  label: string | null;
  /** Why the preparation failed, while `failed`. */
  error: string | null;
  /** While `duplicate` (#3273): the scan this one looks like — where it went and when — or null if
   * that batch has since been deleted. */
  duplicateOf?: ScanDuplicateOf | null;
  /** How many of the collection's scans will be prepared before this one, while it waits its turn; null
   * otherwise. */
  ahead: number | null;
}

/** The scan already uploaded that a held one looks like (#3273), as its card names it. */
export interface ScanDuplicateOf {
  purchaseId: string;
  /** The order's reference as the app writes it (`P-0012`, an opening balance's own). */
  documentRef: string;
  /** Whether that scan is on this same order. */
  sameOrder: boolean;
  batchNo: number;
  label: string | null;
  /** When that scan was uploaded, as an ISO string. */
  uploadedAt: string;
}

/** What a held lookalike's card says about it (#3273): *Looks like batch 3 · Klaser 1 of this
 * order, uploaded 12 Dec 2026* — the date as the caller formats it. */
export function duplicateOfText(d: ScanDuplicateOf | null | undefined, uploadedOn: string): string {
  if (!d) return "It looked like a scan uploaded before, which has since been deleted.";
  const batch = `batch ${d.batchNo}${d.label ? ` · ${d.label}` : ""}`;
  const where = d.sameOrder ? "of this order" : `of ${d.documentRef}`;
  return `Looks like ${batch} ${where}, uploaded ${uploadedOn}.`;
}

/**
 * How many scans are before each waiting one in its collection's queue: those being prepared, then
 * every scan that joined the queue earlier. The collection's and not the order's, because a collection's
 * scans are taken in one line; and not the installation's, because another person's are not
 * before it (#3535): people take turns, and with several workers they do not wait for each other.
 */
export function queueAhead(
  queue: readonly { id: string; status: ScanUploadStatus; queuedAt: Date | string | null }[]
): Map<string, number> {
  const preparing = queue.filter((q) => q.status === "preparing").length;
  const waiting = queue
    .filter((q) => q.status === "queued")
    .map((q) => ({ id: q.id, at: q.queuedAt == null ? 0 : new Date(q.queuedAt).getTime() }))
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return new Map(waiting.map((q, i) => [q.id, preparing + i]));
}

/** What a scan on its way to being a card is called, wherever it is listed — the panel of scans being
 * added (#2099), the section's failed card, the notification centre. */
export function scanCardTitle(scan: {
  side: string;
  batchNo: number | null;
  label: string | null;
}): string {
  if (scan.side === "back" && scan.batchNo != null) return `Back of batch ${scan.batchNo}`;
  // A back sent with its front (#2163) has a batch only once the front is a card.
  if (scan.side === "back") return "Back of a new card";
  return scan.label ? `New card · ${scan.label}` : "New card";
}

/** Where a row of the panel of scans being added is: a file the tab is sending, or a scan in the
 * server's hands. */
export type ScanPanelRowState =
  | "opening"
  | "waiting"
  | "uploading"
  | "failed"
  | "refused"
  | "queued"
  | "preparing";

/** The panel's groups from the top (#3626): what is being worked on, what needs the collector, what is
 * still to upload, and what is uploaded and only waits its turn to be prepared. */
const SCAN_PANEL_RANK: Record<ScanPanelRowState, number> = {
  uploading: 0,
  preparing: 0,
  failed: 1,
  refused: 1,
  opening: 2,
  waiting: 2,
  queued: 3,
};

/** The panel's rows as it lists them (#3626): by group, each group in the order given. For the screen
 * only — the order the scans are sent and prepared in is the queues' own. */
export function scanPanelOrder<T extends { state: ScanPanelRowState }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => SCAN_PANEL_RANK[a.state] - SCAN_PANEL_RANK[b.state]);
}

/** What the panel of scans being added says when it is folded (#2099). */
export interface ScanProgressCounts {
  /** How many files of this round of sending are in, of how many. Null while nothing is going up.
   * Several go up at once (#3725), so none of them is *the third of twelve*. */
  uploading: { done: number; of: number } | null;
  /** Files still waiting their turn to be sent, while none is going up. */
  waiting: number;
  /** Files whose sending failed or was refused, waiting for *Try again*, *Discard* or *Dismiss*. */
  notUploaded: number;
  /** Scans in the server's hands: waiting their turn to be prepared, or being prepared. */
  preparing: number;
}

/** The panel's one folded line: *Uploading, 2 of 12 done · Preparing 1*. Each part only when it counts. */
export function scanProgressSummary(c: ScanProgressCounts): string {
  const parts: string[] = [];
  if (c.uploading) {
    const { done, of } = c.uploading;
    parts.push(of > 1 ? `Uploading, ${done} of ${of} done` : "Uploading");
  } else if (c.waiting > 0) parts.push(`Waiting to upload ${c.waiting}`);
  if (c.preparing > 0) parts.push(`Preparing ${c.preparing}`);
  if (c.notUploaded > 0) parts.push(`${c.notUploaded} not uploaded`);
  return parts.join(" · ");
}
