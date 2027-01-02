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
  backgroundJobsSetting,
  bootJob,
  periodicJob,
  setJobRunRecorder,
  startBackgroundJobs,
  stopBackgroundJobs,
  type BackgroundJob,
  type BootJob,
  type PeriodicJob,
} from "@/lib/platform/jobs";
import { LoggableError } from "@/lib/platform/error-text";
import { isReady, sayDatabaseConnection } from "@/lib/platform/health";
import { backgroundWorkLease } from "@/lib/platform/leases";
import { whenDue } from "@/lib/platform/when-due";
import { databaseWakeups } from "@/lib/platform/wakeups";
import { sayNothingRuns, sayQueues, sayRunning } from "@/lib/platform/jobs-now";
import { JOBS_NOW_EVERY_MS } from "@/lib/platform/jobs-now-rules";
import { pruneJobTiming, recordEventLoopReading, recordJobRun } from "@/lib/platform/job-runs";
import { STOP_JOBS_WITHIN_MS, stopBeforeExit } from "@/lib/platform/shutdown";
import { takeEventLoopReading } from "@/lib/platform/event-loop";
import { EVENT_LOOP_SAMPLE_EVERY_MS, JOB_TIMING_RETENTION_DAYS, QUEUE_SAMPLE_EVERY_MS } from "@/lib/platform/job-timing-rules";
import { gcStaleUploads } from "@/lib/photos";
import { sweepPictureJobs } from "@/lib/picture-jobs";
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
import { deleteWhatIsDue } from "@/lib/admin-due-deletion";
import { RESTORABLE_DAYS } from "@/lib/shell/closing-rules";
import { sweepShareLinkVisits } from "@/lib/share-link-visits";
import { clientLinksProblem } from "@/lib/client-links-setting";
import { markDeliveredFixes, purgeClosedFeedbackPictures } from "@/lib/feedback";
import { CLOSED_FEEDBACK_PICTURE_DAYS } from "@/lib/feedback-attachment-rules";
import { feedbackNewsKeeper } from "@/lib/feedback-news";
import { feedbackNewsSweep } from "@/lib/feedback-news-sweep";
import { MAIL_ATTEMPT_RETENTION_DAYS } from "@/lib/mail/attempt-rules";
import { pruneMailAttempts } from "@/lib/mail/attempts";
import { describeMailConfig, readMailConfig } from "@/lib/mail/config";
import { setMailKeeper } from "@/lib/mail/keepers";
import { logStorageStartup, sweepStorageCache } from "@/lib/storage";
import { allegroEventPoll, allegroLeftovers, allegroSync } from "@/lib/allegro-passes";
import { describeDelcampeRefresh, refreshDelcampeCategoriesIfStale } from "@/lib/delcampe-category-catalog";
import { QUEUE_WORKERS, sampleQueues } from "@/lib/queue-workers";
import { valueSnapshotSweep } from "@/lib/value-snapshot-sweep";
import { auctionReminderSweep } from "@/lib/auction-reminder-sweep";
import { freezeUnfrozenFacebookPosts } from "@/lib/facebook-auctions";
import { syncEveryFollowingPostTitle } from "@/lib/offers/one-lot-post";
import { convertRecordedPieceValues } from "@/lib/piece-value-conversion";
import { backfillScanHashes } from "@/lib/scan-hash-backfill";
import { backfillTilePerforations } from "@/lib/scan-perforation-backfill";
import { logError, logInfo, logWarning } from "./lib/platform/server-log";

const HOURLY_MS = 60 * 60 * 1000;
const DAILY_MS = 24 * 60 * 60 * 1000;

// The retention sweeps announce their **instance default** once at start, whatever it is —
// including `off`, the one an operator most wants confirmed: a scheduled deletion that only announces
// itself the first time it deletes something is a scheduled deletion nobody knew was configured.
// Since #577 a collection may set its own period and a sweep resolves one per collection, so the
// line says exactly that rather than one line per collection that would go stale.
const PER_COLLECTION = "collections may set their own period in Settings";

/** The feedback reports whose fix the running build has (#3639). Its sender reads "Fix ready" until then. */
async function markFixesDelivered(): Promise<void> {
  const done = await markDeliveredFixes();
  if (done > 0) logInfo(`[feedback] ${done} resolved report(s) are done: this version has their fix`);
}

/** Everything but the queues, which are a list of their own: whatever counts them goes through that one. */
const PASSES: readonly (BootJob | PeriodicJob)[] = [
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
    class: "background",
    failure: "freezing posted offers' text failed",
    wait: true,
    async run() {
      const frozen = await freezeUnfrozenFacebookPosts();
      if (frozen > 0) logInfo(`[facebook] froze the post text of ${frozen} offer(s) already up`);
    },
  }),

  // The Facebook post-of-one titles (#2068, #2116): every untitled post holding one offer takes that
  // offer's title, and a title that moved out of sight — a derived label over an area renamed — is
  // brought back in step.
  bootJob({
    id: "facebook-post-titles",
    tag: "facebook",
    class: "background",
    failure: "titling posts of one offer failed",
    wait: true,
    async run() {
      const titled = await syncEveryFollowingPostTitle();
      if (titled > 0) logInfo(`[facebook] brought ${titled} post(s) of one offer in step with the offer's title`);
    },
  }),

  // The recorded piece values (#2359): every value recorded on a piece (#747) moves onto its amount
  // modifier now that its method values it, so no piece is worth a different figure on the day. The
  // method reads the catalogue in TypeScript; one query on every later start. Before the value
  // snapshots below, which would record a piece not converted yet at its method's figure.
  bootJob({
    id: "piece-value-conversion",
    tag: "valuation",
    class: "background",
    failure: "moving recorded piece values onto modifiers failed",
    wait: true,
    async run() {
      const conversion = await convertRecordedPieceValues();
      if (conversion.moved + conversion.cleared > 0) {
        logInfo(
          `[valuation] moved ${conversion.moved} recorded piece value(s) onto modifiers, cleared ${conversion.cleared} unread one(s)`
        );
      }
      for (const { collectionId, itemNos } of conversion.kept) {
        logInfo(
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
    class: "background",
    failure: "backfilling perceptual hashes failed",
    wait: false,
    async run() {
      const { sheets, tiles, unreadable } = await backfillScanHashes();
      if (sheets + tiles + unreadable > 0) {
        logInfo(
          `[scan-hashes] hashed ${sheets} scan(s) and ${tiles} tile(s); ${unreadable} picture(s) could not be read`
        );
      }
    },
  }),

  // The perforation of the open tiles that have none yet (#3805), read from their stored pictures as the
  // hashes above are. Not waited for: a tile simply says it is not measured meanwhile.
  bootJob({
    id: "tile-perforation-backfill",
    tag: "tile-perforation",
    class: "background",
    failure: "reading the tiles' perforation failed",
    wait: false,
    async run() {
      const { read, unreadable } = await backfillTilePerforations();
      if (read + unreadable > 0) {
        logInfo(`[tile-perforation] read ${read} tile(s); ${unreadable} picture(s) could not be opened`);
      }
    },
  }),

  // The fixes this build brings (#3639): a new version is there from the start of its first process, and
  // the pass below may have been made by the last one a moment ago.
  bootJob({
    id: "feedback-fixes-at-start",
    tag: "feedback",
    class: "background",
    failure: "marking the reports this version fixes failed",
    wait: false,
    run: markFixesDelivered,
  }),

  // ── Periodic ──

  // The orphan-GC sweep (#112, #590): abandoned staging, both kinds, in one pass on one TTL. A
  // dropped-but-unsaved photo and a card scan that stopped arriving halfway through are the same class
  // of thing — bytes the collector has not committed to anything — so
  // `STAMPORAMA_PHOTO_UPLOAD_TTL_HOURS` answers for both.
  periodicJob({
    id: "photo-gc",
    tag: "photo-gc",
    class: "housekeeping",
    firstRunAfterMs: 30_000,
    everyMs: HOURLY_MS,
    failure: "scan upload sweep failed",
    async run() {
      try {
        const swept = await gcStaleUploads();
        if (swept > 0) logInfo(`[photo-gc] swept ${swept} stale staging upload(s)`);
      } catch (err) {
        logError("[photo-gc] sweep failed", err);
      }
      try {
        await sweepPictureJobs();
      } catch (err) {
        logError("[photo-gc] sweep of finished picture jobs failed", err);
      }
      const scans = await gcStaleScanUploads();
      if (scans.uploads > 0) {
        logInfo(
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
    class: "housekeeping",
    firstRunAfterMs: 45_000,
    everyMs: HOURLY_MS,
    failure: "closed-offer purge failed",
    announce: () =>
      `closed-offer purge, instance default: ${describeClosedOfferPhotoTtl(instanceClosedOfferPhotoTtlMs())} — ${PER_COLLECTION}`,
    async run() {
      const freed = await purgeClosedOfferPhotos();
      if (freed.offers > 0) {
        logInfo(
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
    class: "housekeeping",
    firstRunAfterMs: 90_000,
    everyMs: HOURLY_MS,
    failure: "retention sweep failed",
    announce: () =>
      `retained-scan sweep, instance default: ${describeScanSheetTtl(instanceScanSheetTtlMs())} — ${PER_COLLECTION}`,
    async run() {
      const freed = await purgeFinishedScanSheets();
      if (freed.sheets > 0) {
        logInfo(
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
    class: "housekeeping",
    firstRunAfterMs: 105_000,
    everyMs: HOURLY_MS,
    failure: "departed-copy reduction failed",
    announce: () =>
      `departed-copy photo reduction, instance default: ${describeDepartedCopyPhotoTtl(instanceDepartedCopyPhotoTtlMs())} — ${PER_COLLECTION}`,
    async run() {
      const reduced = await reduceDepartedCopyPhotos();
      if (reduced.photos > 0) {
        logInfo(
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
    class: "housekeeping",
    firstRunAfterMs: 110_000,
    everyMs: HOURLY_MS,
    failure: "visit sweep failed",
    async run() {
      const swept = await sweepShareLinkVisits();
      if (swept.visits > 0 || swept.links > 0) {
        logInfo(`[share-link] removed ${swept.visits} visit(s) past 90 days and ${swept.links} ended link(s)`);
      }
    },
  }),

  // The same fixes again: the start's pass may have failed, or have run before a report was resolved by a
  // process of the version before.
  periodicJob({
    id: "feedback-fixes",
    tag: "feedback",
    class: "housekeeping",
    firstRunAfterMs: 120_000,
    everyMs: HOURLY_MS,
    failure: "marking the reports this version fixes failed",
    run: markFixesDelivered,
  }),

  // The closed-report picture purge (#3365): the pictures sent with a feedback report that was
  // resolved or dismissed more than 90 days ago — often a screenshot of somebody's collection or of a
  // page shared with a buyer, kept no longer than the report needs them (the owner, 2026-12-17). The
  // report stays. A constant, like the visit sweep's.
  periodicJob({
    id: "closed-feedback-pictures",
    tag: "feedback",
    class: "housekeeping",
    firstRunAfterMs: 115_000,
    everyMs: HOURLY_MS,
    failure: "closed-report picture purge failed",
    announce: () => `closed feedback reports keep their pictures for ${CLOSED_FEEDBACK_PICTURE_DAYS} days`,
    async run() {
      const purged = await purgeClosedFeedbackPictures();
      if (purged.pictures > 0) {
        logInfo(
          `[feedback] deleted ${purged.pictures} picture(s) of ${purged.reports} closed report(s), ` +
            `freeing ${formatBytes(purged.bytes)}`
        );
      }
    },
  }),

  // What was closed long enough ago is deleted for good (#3485): collections archived and accounts deleted
  // thirty days ago, collections whose deletion was asked for, and the files that an earlier run could not
  // delete. Each is said in the log by its identifier.
  periodicJob({
    id: "due-deletion",
    tag: "deletion",
    class: "background",
    firstRunAfterMs: 117_000,
    everyMs: HOURLY_MS,
    failure: "deleting what is due failed",
    announce: () => `archived collections and deleted accounts are deleted for good after ${RESTORABLE_DAYS} days`,
    async run() {
      const { left } = await deleteWhatIsDue();
      if (left.length > 0) return { failedBy: new LoggableError(`${left.length} could not be deleted yet; the log says which.`) };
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
    class: "housekeeping",
    firstRunAfterMs: 120_000,
    everyMs: HOURLY_MS,
    everyProcess: true,
    failure: "sweep failed",
    async run() {
      const freed = await sweepStorageCache();
      if (freed.files > 0) {
        logInfo(`[storage-cache] swept ${freed.files} cached object(s), freeing ${formatBytes(freed.bytes)}`);
      }
    },
  }),

  // What is read from Allegro: the sold-listing sync (#467) and the event poll (#481), each connected
  // account by itself and several side by side (#3539).
  allegroSync,
  allegroEventPoll,
  allegroLeftovers,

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
    class: "housekeeping",
    firstRunAfterMs: 150_000,
    everyMs: DAILY_MS,
    failure: "refresh failed",
    async run() {
      const tick = await refreshDelcampeCategoriesIfStale();
      if (tick.status === "skipped") {
        logInfo(`[delcampe-categories] skipped — ${tick.reason}`);
        return;
      }
      logInfo(`[delcampe-categories] ${describeDelcampeRefresh(tick)}`);
    },
  }),

  // The daily value snapshots (#652) and the morning auction reminder (#1373).
  valueSnapshotSweep,
  auctionReminderSweep,

  // The mail about an answer to somebody's report, or a report that is done (#3643).
  feedbackNewsSweep,

  // How long the event loop was blocked (#3315): the first pass starts Node's delay monitor, every
  // later one writes what the window saw and starts the next. Quiet: the figures are on the
  // administrator's panel. In every process, and the row says which: a process that only serves can
  // be blocked as well as one that works.
  periodicJob({
    id: "event-loop-sample",
    tag: "jobs",
    class: "housekeeping",
    firstRunAfterMs: 5_000,
    everyMs: EVENT_LOOP_SAMPLE_EVERY_MS,
    everyProcess: true,
    failure: "event loop sample failed",
    async run() {
      const reading = takeEventLoopReading();
      if (reading) await recordEventLoopReading(reading);
    },
  }),

  // How long the queues are (#3509): one row each, once for the installation. A run on record says that a
  // job ran, so without this a queue that nobody takes from would leave no trace as it grows.
  periodicJob({
    id: "queue-depth-sample",
    tag: "jobs",
    class: "housekeeping",
    firstRunAfterMs: 20_000,
    everyMs: QUEUE_SAMPLE_EVERY_MS,
    failure: "writing down the length of the queues failed",
    run: () => sampleQueues(),
  }),

  // Which jobs run now, which wait and in what order (#3636; ADR-0101): each process says what it has in hand,
  // and one of them reads the queues. Every ten seconds, so neither is a run on record or in the picture.
  periodicJob({
    id: "jobs-running-now",
    tag: "jobs",
    class: "housekeeping",
    firstRunAfterMs: 2_000,
    everyMs: JOBS_NOW_EVERY_MS,
    everyProcess: true,
    unrecorded: true,
    failure: "saying which jobs run failed",
    // One that does no background work has nothing to say.
    run: async () => (backgroundJobsSetting().enabled ? sayRunning() : undefined),
  }),
  periodicJob({
    id: "jobs-waiting-now",
    tag: "jobs",
    class: "housekeeping",
    firstRunAfterMs: 3_000,
    everyMs: JOBS_NOW_EVERY_MS,
    unrecorded: true,
    failure: "saying which jobs wait failed",
    run: () => sayQueues(QUEUE_WORKERS),
  }),

  // The job timing prune (#3315): runs, event-loop samples and queue samples older than the retention
  // period, and the lines about attempts to send a mail (#3628), kept as long. Nothing else.
  periodicJob({
    id: "job-timing-cleanup",
    tag: "jobs",
    class: "housekeeping",
    firstRunAfterMs: 165_000,
    everyMs: DAILY_MS,
    failure: "job timing prune failed",
    announce: () =>
      `job timing is kept for ${JOB_TIMING_RETENTION_DAYS} days, lines about sent mail for ${MAIL_ATTEMPT_RETENTION_DAYS}`,
    async run() {
      const pruned = await pruneJobTiming();
      if (pruned.runs + pruned.samples + pruned.queueSamples > 0) {
        logInfo(
          `[jobs] pruned ${pruned.runs} job run(s), ${pruned.samples} event loop sample(s) and ` +
            `${pruned.queueSamples} queue sample(s)`
        );
      }
      const mailAttempts = await pruneMailAttempts();
      if (mailAttempts > 0) logInfo(`[jobs] pruned ${mailAttempts} line(s) about sent mail`);
    },
  }),
];

const BACKGROUND_JOBS: readonly BackgroundJob[] = [...PASSES, ...QUEUE_WORKERS];

/**
 * Start this process's background work: what a process that works does as it starts, whether it serves
 * requests too (`start`, below) or not (`worker.ts`). Whoever calls it sees to the stop.
 */
export async function startBackgroundWork(): Promise<void> {
  // Where the process-wide listener limit is raised (#1137). First, and before
  // `logStorageStartup()` below, because that probe is already the GCS download path whose nested
  // `pipeline()` calls produce the warning. The number, what it costs and when to revisit it are
  // in `max-listeners-rules.ts`; the command that moves stored files calls this too, and nothing calls `setMaxListeners`
  // on an individual emitter.
  raiseDefaultMaxListeners();

  // As whom it connects to the database, and what that means for the policies (#3475). Not waited for: the
  // database may take its time, and nothing below does.
  void sayDatabaseConnection();

  // Report the configured photo-storage backend and probe it once at boot, so a misconfigured
  // volume or bucket surfaces in the logs immediately rather than on the first upload (#138).
  await logStorageStartup();
  logInfo(`[mail] ${describeMailConfig(readMailConfig())}`);

  // Every run of every job is written down (#3315): the registry times it, this records it.
  setJobRunRecorder(recordJobRun);
  // Before the mail queue takes anything: a mail about feedback is asked about once more before it goes (#3643).
  setMailKeeper("feedback-news", feedbackNewsKeeper);
  await startBackgroundJobs(BACKGROUND_JOBS, {
    lease: backgroundWorkLease(),
    whenDue,
    // Not before the migrations of this version have run: until then the work is the old version's.
    ready: isReady,
    wakeups: databaseWakeups(),
  });
}

/** Stop it (`stopBackgroundJobs`), and say that nothing runs here any more (#3636). Never rejects. */
export async function stopBackgroundWork(limitMs: number): Promise<void> {
  await stopBackgroundJobs(limitMs);
  await sayNothingRuns().catch((err) => logWarning("[jobs] saying that nothing runs here failed; it is forgotten soon", err));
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
    stopBeforeExit("SIGTERM", () => stopBackgroundWork(STOP_JOBS_WITHIN_MS));
  }
  // Said by the process that serves the screens, which is where the links are made (#3632).
  const linksProblem = clientLinksProblem();
  if (linksProblem) logWarning(`[share-link] ${linksProblem}`);
  await startBackgroundWork();
}
