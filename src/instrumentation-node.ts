// Node.js-only instrumentation body, split out of `instrumentation.ts`. The entry imports this
// lazily behind a positive `process.env.NEXT_RUNTIME === "nodejs"` guard, which the bundler
// statically eliminates when compiling the entry for the Edge runtime — so this module (and the
// server-only deps it reaches: Prisma, fs, and the GCS SDK, which `require`s node's `stream`) is
// never pulled into the Edge bundle. A `!== "nodejs"` early-return inside the entry did NOT
// achieve that elimination, which is why webpack failed to resolve `stream` for the Edge target.
//
// Starts the background work: the list below is every job, each a periodic job, a queue
// worker or a boot job of the registry in `src/lib/platform/jobs.ts` (#3314; ADR-0018). The registry
// writes each shape once (timers, `unref`, hot-reload safety, no overlapping passes, `kick`) and is where
// job timing is recorded (#3315). All of it reuses the app's own database and storage clients, so one
// process is enough; the worker (`worker.ts`, #3459) runs the same list in a process that serves nothing.
//
// **Every process that works runs the whole list** (#3538; ADR-0097), and they share what is in it: a
// queued job is claimed by one of them, a pass is made by whichever asks first when it is due. They hold
// one lease together, `background-work` (`platform/leases.ts`), and start when they gain it: at once,
// unless a version that must not work beside them has it. `STAMPORAMA_BACKGROUND_JOBS=off` never asks for
// it. Two jobs are about the process and not the installation, and run in every one: they say
// `everyProcess`. Work queued in one process wakes the others with a database notification (#3454,
// `platform/wakeups.ts`).
//
// The jobs start in list order. The periodic jobs are asked for at different moments after a start, so
// that those which are due then do not all begin at once.

import { raiseDefaultMaxListeners } from "@/lib/max-listeners-rules";
import {
  bootJob,
  periodicJob,
  setJobRunRecorder,
  startBackgroundJobs,
  stopBackgroundJobs,
  type BackgroundJob,
} from "@/lib/platform/jobs";
import { isReady } from "@/lib/platform/health";
import { backgroundWorkLease } from "@/lib/platform/leases";
import { whenDue } from "@/lib/platform/when-due";
import { databaseWakeups } from "@/lib/platform/wakeups";
import { pruneJobTiming, recordEventLoopReading, recordJobRun } from "@/lib/platform/job-runs";
import { STOP_JOBS_WITHIN_MS, stopBeforeExit } from "@/lib/platform/shutdown";
import { takeEventLoopReading } from "@/lib/platform/event-loop";
import { EVENT_LOOP_SAMPLE_EVERY_MS, JOB_TIMING_RETENTION_DAYS } from "@/lib/platform/job-timing-rules";
import { gcStaleUploads } from "@/lib/photos";
import { gcStaleScanUploads } from "@/lib/scan-uploads";
import { formatBytes } from "@/lib/format-bytes";
import { describeClosedOfferPhotoTtl } from "@/lib/offer-photo-cleanup-rules";
import { instanceClosedOfferPhotoTtlMs } from "@/lib/offer-photo-retention";
import { purgeClosedOfferPhotos } from "@/lib/offer-photo-generation";
import { describeScanSheetTtl } from "@/lib/scan-sheet-cleanup-rules";
import { instanceScanSheetTtlMs } from "@/lib/scan-sheet-retention";
import { purgeFinishedScanSheets } from "@/lib/scan-sheets";
import { reduceDepartedCopyPhotos } from "@/lib/departed-copy-photos";
import { describeDepartedCopyPhotoTtl } from "@/lib/departed-copy-photo-rules";
import { instanceDepartedCopyPhotoTtlMs } from "@/lib/departed-copy-photo-retention";
import { offerPhotoWorker } from "@/lib/offer-photo-worker";
import { sweepShareLinkVisits } from "@/lib/share-link-visits";
import { purgeClosedFeedbackPictures } from "@/lib/feedback";
import { CLOSED_FEEDBACK_PICTURE_DAYS } from "@/lib/feedback-attachment-rules";
import { describeMailConfig, readMailConfig } from "@/lib/mail/config";
import { mailWorker } from "@/lib/mail/worker";
import { scanUploadWorker } from "@/lib/scan-upload-worker";
import { aiSuggestionWorker } from "@/lib/ai-suggestions/worker";
import { aiConditionWorker } from "@/lib/ai-suggestions/condition-check";
import { aiBatchWorker } from "@/lib/ai-suggestions/batch-worker";
import { catalogueFillWorker } from "@/lib/ai-suggestions/catalogue-fill";
import { photoReadWorker } from "@/lib/ai-suggestions/photo-identify";
import { logStorageStartup, sweepStorageCache } from "@/lib/storage";
import { deleteExpiredAllegroFlows } from "@/lib/allegro-pending-flows";
import { pollAllAllegroEvents, syncAllAllegroCollections } from "@/lib/allegro-sync";
import { describeDelcampeRefresh, refreshDelcampeCategoriesIfStale } from "@/lib/delcampe-category-catalog";
import { delcampeCategoryWorker } from "@/lib/delcampe-category-worker";
import { EVENT_POLL_INTERVAL_MS, SYNC_INTERVAL_MS } from "@/lib/allegro-sync-rules";
import { valueSnapshotSweep } from "@/lib/value-snapshot-sweep";
import { auctionReminderSweep } from "@/lib/auction-reminder-sweep";
import { freezeUnfrozenFacebookPosts } from "@/lib/facebook-auctions";
import { syncEveryFollowingPostTitle } from "@/lib/offers/one-lot-post";
import { convertRecordedPieceValues } from "@/lib/piece-value-conversion";
import { backfillScanHashes } from "@/lib/scan-hash-backfill";

const HOURLY_MS = 60 * 60 * 1000;
const DAILY_MS = 24 * 60 * 60 * 1000;

// The retention sweeps announce their **instance default** once at start, whatever it is —
// including `off`, the one an operator most wants confirmed: a scheduled deletion that only announces
// itself the first time it deletes something is a scheduled deletion nobody knew was configured.
// Since #577 a collection may set its own period and a sweep resolves one per collection, so the
// line says exactly that rather than one line per collection that would go stale.
const PER_COLLECTION = "collections may set their own period in Settings";

const BACKGROUND_JOBS: readonly BackgroundJob[] = [
  // ── Once, when a process begins to work ──
  //
  // Beside the requests, not before them: the server answers while these run, and another process
  // may have been serving all along. So whatever one of them fills in, the code reads correctly while
  // it is still missing. One process at a time, and each in its turn. Those that `wait` are done before
  // the jobs after them begin.

  // The Facebook post freeze (#1800): every Facebook offer that has gone up and carries no snapshot
  // of its post text is frozen with the text it shows now. The text needs the display title and
  // catalogue numbers, which a SQL migration cannot build; idempotent, one query on later starts.
  // First, so an offer already up keeps the text it shows now; until then its post is read live.
  bootJob({
    id: "facebook-post-freeze",
    tag: "facebook",
    failure: "freezing posted offers' text failed",
    wait: true,
    async run() {
      const frozen = await freezeUnfrozenFacebookPosts();
      if (frozen > 0) console.log(`[facebook] froze the post text of ${frozen} offer(s) already up`);
    },
  }),

  // The Facebook post-of-one titles (#2068, #2116): every untitled post holding one offer takes that
  // offer's title, and a title that moved out of sight — a derived label over an area renamed — is
  // brought back in step.
  bootJob({
    id: "facebook-post-titles",
    tag: "facebook",
    failure: "titling posts of one offer failed",
    wait: true,
    async run() {
      const titled = await syncEveryFollowingPostTitle();
      if (titled > 0) console.log(`[facebook] brought ${titled} post(s) of one offer in step with the offer's title`);
    },
  }),

  // The recorded piece values (#2359): every value recorded on a piece (#747) moves onto its amount
  // modifier now that its method values it, so no piece is worth a different figure on the day. The
  // method reads the catalogue in TypeScript; one query on every later start. Before the value
  // snapshots below, which would record a piece not converted yet at its method's figure.
  bootJob({
    id: "piece-value-conversion",
    tag: "valuation",
    failure: "moving recorded piece values onto modifiers failed",
    wait: true,
    async run() {
      const conversion = await convertRecordedPieceValues();
      if (conversion.moved + conversion.cleared > 0) {
        console.log(
          `[valuation] moved ${conversion.moved} recorded piece value(s) onto modifiers, cleared ${conversion.cleared} unread one(s)`
        );
      }
      for (const { collectionId, itemNos } of conversion.kept) {
        console.log(
          `[valuation] kept the recorded value of ${itemNos.length} piece(s) in collection ${collectionId} (#${itemNos.join(", #")}): the method prices nothing on them, or their currency has no rate`
        );
      }
    },
  }),

  // The scan perceptual hashes (#3273): every scan sheet and tile still holding its own front picture
  // that has no hash yet is hashed from its stored picture, which a SQL migration cannot read. Not
  // waited for: it reads pictures, one at a time, and no other job needs them; a duplicate warning
  // or a *looks like* hint is simply absent meanwhile.
  bootJob({
    id: "scan-hash-backfill",
    tag: "scan-hashes",
    failure: "backfilling perceptual hashes failed",
    wait: false,
    async run() {
      const { sheets, tiles, unreadable } = await backfillScanHashes();
      if (sheets + tiles + unreadable > 0) {
        console.log(
          `[scan-hashes] hashed ${sheets} scan(s) and ${tiles} tile(s); ${unreadable} picture(s) could not be read`
        );
      }
    },
  }),

  // ── Periodic ──

  // The orphan-GC sweep (#112, #590): abandoned staging, both kinds, in one pass on one TTL. A
  // dropped-but-unsaved photo and a card scan that stopped arriving halfway through are the same class
  // of thing — bytes the collector has not committed to anything — so
  // `STAMPORAMA_PHOTO_UPLOAD_TTL_HOURS` answers for both.
  periodicJob({
    id: "photo-gc",
    tag: "photo-gc",
    firstRunAfterMs: 30_000,
    everyMs: HOURLY_MS,
    failure: "scan upload sweep failed",
    async run() {
      try {
        const swept = await gcStaleUploads();
        if (swept > 0) console.log(`[photo-gc] swept ${swept} stale staging upload(s)`);
      } catch (err) {
        console.error("[photo-gc] sweep failed", err);
      }
      const scans = await gcStaleScanUploads();
      if (scans.uploads > 0) {
        console.log(
          `[photo-gc] swept ${scans.uploads} abandoned card scan upload(s), ` +
            `freeing ${formatBytes(scans.bytes)}`
        );
      }
    },
  }),

  // The closed-offer photo purge (#512): the generated images of listings whose sale was delivered
  // (#2457), or that were withdrawn, longer ago than the grace period. A generated image is the one
  // photo the app can always make again, so the listing keeps its plan and loses only its bytes;
  // Regenerate brings them back. Its own job rather than part of the sweep above: they answer to
  // different TTLs, and either can be switched off without the other noticing.
  periodicJob({
    id: "closed-offer-photo-purge",
    tag: "offer-photos",
    firstRunAfterMs: 45_000,
    everyMs: HOURLY_MS,
    failure: "closed-offer purge failed",
    announce: () =>
      `closed-offer purge, instance default: ${describeClosedOfferPhotoTtl(instanceClosedOfferPhotoTtlMs())} — ${PER_COLLECTION}`,
    async run() {
      const freed = await purgeClosedOfferPhotos();
      if (freed.offers > 0) {
        console.log(
          `[offer-photos] purged ${freed.photos} generated image(s) from ${freed.offers} closed ` +
            `offer(s), freeing ${formatBytes(freed.bytes)}`
        );
      }
    },
  }),

  // The retained-scan sweep (#578): the card scans of batches finished longer ago than the
  // collection's own period. It deletes a **source** — a stockbook cannot be re-scanned once broken
  // up — so it ships **off** and does nothing unless a collection or this instance asks for it, and
  // the sheet's row survives with its bytes gone so a re-cut refuses in words.
  periodicJob({
    id: "retained-scan-sweep",
    tag: "scan-sheets",
    firstRunAfterMs: 90_000,
    everyMs: HOURLY_MS,
    failure: "retention sweep failed",
    announce: () =>
      `retained-scan sweep, instance default: ${describeScanSheetTtl(instanceScanSheetTtlMs())} — ${PER_COLLECTION}`,
    async run() {
      const freed = await purgeFinishedScanSheets();
      if (freed.sheets > 0) {
        console.log(
          `[scan-sheets] purged ${freed.sheets} retained scan(s) from finished batches, ` +
            `freeing ${formatBytes(freed.bytes)}`
        );
      }
    },
  }),

  // The departed-copy photo reduction (#2547): the full-resolution photos of a copy that left — sold,
  // given away in a trade, or marked no longer held — longer ago than its collection's period are
  // replaced with a smaller one, keeping the thumbnail. On by default (90 days): the collector asked
  // for it, which is what lets these source bytes go.
  periodicJob({
    id: "departed-copy-photos",
    tag: "copy-photos",
    firstRunAfterMs: 105_000,
    everyMs: HOURLY_MS,
    failure: "departed-copy reduction failed",
    announce: () =>
      `departed-copy photo reduction, instance default: ${describeDepartedCopyPhotoTtl(instanceDepartedCopyPhotoTtlMs())} — ${PER_COLLECTION}`,
    async run() {
      const reduced = await reduceDepartedCopyPhotos();
      if (reduced.photos > 0) {
        console.log(
          `[copy-photos] reduced ${reduced.photos} photo(s) of ${reduced.copies} copy(ies) that have left, ` +
            `freeing ${formatBytes(reduced.bytes)}`
        );
      }
    },
  }),

  // The share link visit sweep (#2557): visits older than 90 days, then the links that have ended
  // with nothing left to show. A visit is the collector's record but a buyer's personal data, and
  // the issue that asked for visits settled 90 days.
  periodicJob({
    id: "share-link-visits",
    tag: "share-link",
    firstRunAfterMs: 110_000,
    everyMs: HOURLY_MS,
    failure: "visit sweep failed",
    async run() {
      const swept = await sweepShareLinkVisits();
      if (swept.visits > 0 || swept.links > 0) {
        console.log(`[share-link] removed ${swept.visits} visit(s) past 90 days and ${swept.links} ended link(s)`);
      }
    },
  }),

  // The closed-report picture purge (#3365): the pictures sent with a feedback report that was
  // resolved or dismissed more than 90 days ago — often a screenshot of somebody's collection or of a
  // page shared with a buyer, kept no longer than the report needs them (the owner, 2026-12-17). The
  // report stays. A constant, like the visit sweep's.
  periodicJob({
    id: "closed-feedback-pictures",
    tag: "feedback",
    firstRunAfterMs: 115_000,
    everyMs: HOURLY_MS,
    failure: "closed-report picture purge failed",
    announce: () => `closed feedback reports keep their pictures for ${CLOSED_FEEDBACK_PICTURE_DAYS} days`,
    async run() {
      const purged = await purgeClosedFeedbackPictures();
      if (purged.pictures > 0) {
        console.log(
          `[feedback] deleted ${purged.pictures} picture(s) of ${purged.reports} closed report(s), ` +
            `freeing ${formatBytes(purged.bytes)}`
        );
      }
    },
  }),

  // The storage cache sweep (#591): the cap once more, and what a writer that died left half written.
  // It speaks about this process's own directory (#3456). The cap is kept on every populating write.
  // It deletes nothing of the collector's (every object is a copy of one still on the remote
  // backend), and is a no-op on the filesystem backend, where there is no cache. In every process:
  // nobody else can sweep this one's directory.
  periodicJob({
    id: "storage-cache",
    tag: "storage-cache",
    firstRunAfterMs: 120_000,
    everyMs: HOURLY_MS,
    everyProcess: true,
    failure: "sweep failed",
    async run() {
      const freed = await sweepStorageCache();
      if (freed.files > 0) {
        console.log(`[storage-cache] swept ${freed.files} cached object(s), freeing ${formatBytes(freed.bytes)}`);
      }
    },
  }),

  // The Allegro sold-listing sync (#467): every connected collection, which is what makes the
  // worklist fill itself. A failed pass is already latched onto the collection's own sync state,
  // which the worklist reads and shows.
  periodicJob({
    id: "allegro-sync",
    tag: "allegro-sync",
    firstRunAfterMs: 60_000,
    everyMs: SYNC_INTERVAL_MS,
    failure: "pass failed",
    async run() {
      const results = await syncAllAllegroCollections();
      const failed = results.filter((r) => r.outcome.status === "failed");
      const written = results.reduce((sum, r) => sum + r.outcome.linesWritten, 0);
      const rematched = results.reduce((sum, r) => sum + r.outcome.rematched, 0);
      if (written > 0 || rematched > 0 || failed.length > 0) {
        console.log(
          `[allegro-sync] ${results.length} collection(s), ${written} order line(s), ` +
            `${rematched} rematched, ${failed.length} failed`
        );
      }
    },
  }),

  // The Allegro event poll (#481): both of Allegro's event streams, so a bid on one of your auctions,
  // and an order landing, show within minutes. Its own job rather than a faster sync: it reads what
  // *changed*, two requests when nothing did. Quiet unless something moved — at thirty polls an hour,
  // anything else would bury the lines that matter.
  periodicJob({
    id: "allegro-events",
    tag: "allegro-events",
    firstRunAfterMs: 90_000,
    everyMs: EVENT_POLL_INTERVAL_MS,
    failure: "poll failed",
    async run() {
      // Connections somebody began and never finished (#3451): they live ten minutes, so they go here,
      // with the pass that comes round every couple of minutes anyway.
      await deleteExpiredAllegroFlows();
      const results = await pollAllAllegroEvents();
      const failed = results.filter((r) => r.outcome.status === "failed");
      const flagged = results.reduce((sum, r) => sum + r.outcome.biddingFlagged, 0);
      const refreshed = results.reduce((sum, r) => sum + r.outcome.bidsRefreshed, 0);
      const written = results.reduce((sum, r) => sum + r.outcome.linesWritten, 0);
      if (flagged > 0 || refreshed > 0 || written > 0 || failed.length > 0) {
        console.log(
          `[allegro-events] ${flagged} auction(s) marked in bidding, ` +
            `${refreshed} bid(s) refreshed, ${written} order line(s), ${failed.length} failed`
        );
      }
    },
  }),

  // Delcampe's published category list (#609): a daily walk of somebody else's site, so it is careful
  // — `refreshDelcampeCategoriesIfStale` declines with no Delcampe platform and while the snapshot is
  // under twenty hours old, so a dev server restarting every few minutes never crawls. **Every tick
  // says something**: "not running at all" and "ran, nothing changed" are opposite problems a silent
  // pass renders identical. Changes are counts only. A pass that stops short (Delcampe asking us to
  // slow down) is an answer, not an error: what was read is kept, and tomorrow's pass starts again.
  // Its first run comes after every sweep and Allegro pass above.
  periodicJob({
    id: "delcampe-categories",
    tag: "delcampe-categories",
    firstRunAfterMs: 150_000,
    everyMs: DAILY_MS,
    failure: "refresh failed",
    async run() {
      const tick = await refreshDelcampeCategoriesIfStale();
      if (tick.status === "skipped") {
        console.log(`[delcampe-categories] skipped — ${tick.reason}`);
        return;
      }
      console.log(`[delcampe-categories] ${describeDelcampeRefresh(tick)}`);
    },
  }),
  // The same walk when *Read it now* asks for it (#3453). One runs at a time, whoever begins it.
  delcampeCategoryWorker,

  // The daily value snapshots (#652) and the morning auction reminder (#1373).
  valueSnapshotSweep,
  auctionReminderSweep,

  // How long the event loop was blocked (#3315): the first pass starts Node's delay monitor, every
  // later one writes what the window saw and starts the next. Quiet: the figures are on the
  // administrator's panel. In every process, and the row says which: a process that only serves can
  // be blocked as well as one that works.
  periodicJob({
    id: "event-loop-sample",
    tag: "jobs",
    firstRunAfterMs: 5_000,
    everyMs: EVENT_LOOP_SAMPLE_EVERY_MS,
    everyProcess: true,
    failure: "event loop sample failed",
    async run() {
      const reading = takeEventLoopReading();
      if (reading) await recordEventLoopReading(reading);
    },
  }),

  // The job timing prune (#3315): runs and event-loop samples older than the retention period, and
  // nothing else.
  periodicJob({
    id: "job-timing-cleanup",
    tag: "jobs",
    firstRunAfterMs: 165_000,
    everyMs: DAILY_MS,
    failure: "job timing prune failed",
    announce: () => `job timing is kept for ${JOB_TIMING_RETENTION_DAYS} days`,
    async run() {
      const pruned = await pruneJobTiming();
      if (pruned.runs + pruned.samples > 0) {
        console.log(`[jobs] pruned ${pruned.runs} job run(s) and ${pruned.samples} event loop sample(s)`);
      }
    },
  }),

  // ── Queue workers ──

  // Offer photo generation (#311), then the Facebook lot photos behind it (#1861): Generate only
  // enqueues, and this renders. One at a time.
  offerPhotoWorker,
  // Mail to the collector (#1372): sends what features queue and brings failures back round.
  mailWorker,
  // Card scan preparation (#1567): finalizing an upload only queues the scan, and this prepares it.
  scanUploadWorker,
  // AI suggestions for card-scan tiles (#3181): a cut only queues the tiles, and this reads them.
  aiSuggestionWorker,
  // The condition mark check (#3425): what is seen on a tile, read after its cut and kept.
  aiConditionWorker,
  // AI work a press starts (#3452), so that no request does it in its own process: a photo taken on the
  // phone read, a catalogue fill prepared and sent, and what goes through the provider's Batch API sent,
  // looked for when its sending was cut off, and collected.
  photoReadWorker,
  catalogueFillWorker,
  aiBatchWorker,
];

/**
 * Start this process's background work: what a process that works does as it starts, whether it serves
 * requests too (`start`, below) or not (`worker.ts`). Whoever calls it sees to the stop.
 */
export async function startBackgroundWork(): Promise<void> {
  // The one place the process-wide listener limit is raised (#1137). First, and before
  // `logStorageStartup()` below, because that probe is already the GCS download path whose nested
  // `pipeline()` calls produce the warning. The number, what it costs and when to revisit it are
  // in `max-listeners-rules.ts`; nothing else here calls this, and nothing calls `setMaxListeners`
  // on an individual emitter.
  raiseDefaultMaxListeners();

  // Report the configured photo-storage backend and probe it once at boot, so a misconfigured
  // volume or bucket surfaces in the logs immediately rather than on the first upload (#138).
  await logStorageStartup();
  console.log(`[mail] ${describeMailConfig(readMailConfig())}`);

  // Every run of every job is written down (#3315): the registry times it, this records it.
  setJobRunRecorder(recordJobRun);
  await startBackgroundJobs(BACKGROUND_JOBS, {
    lease: backgroundWorkLease(),
    whenDue,
    // Not before the migrations of this version have run: until then the work is the old version's.
    ready: isReady,
    wakeups: databaseWakeups(),
  });
}

let started = false;

/** What Next.js runs as the server starts (`instrumentation.ts`). */
export async function start(): Promise<void> {
  if (started) return;
  started = true;

  // A stop gives the jobs in hand a moment, puts the rest back in their queues (#3447) and gives the
  // lease back. Not under `next dev`, which stops and starts its server over and over: there the lease
  // ends by itself, so a restarted dev server begins its background work up to 30 seconds later.
  if (process.env.NODE_ENV === "production") {
    stopBeforeExit("SIGTERM", () => stopBackgroundJobs(STOP_JOBS_WITHIN_MS));
  }
  await startBackgroundWork();
}
