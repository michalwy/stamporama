// Node.js-only instrumentation body, split out of `instrumentation.ts`. The entry imports this
// lazily behind a positive `process.env.NEXT_RUNTIME === "nodejs"` guard, which the bundler
// statically eliminates when compiling the entry for the Edge runtime — so this module (and the
// server-only deps it reaches: Prisma, fs, and the GCS SDK, which `require`s node's `stream`) is
// never pulled into the Edge bundle. A `!== "nodejs"` early-return inside the entry did NOT
// achieve that elimination, which is why webpack failed to resolve `stream` for the Edge target.
//
// Starts the in-process background work, both reusing the app's existing DB + storage clients so
// there is no separate compose service:
//
//   - the orphan-GC sweep for abandoned photo staging uploads (#112) — an hourly, idempotent
//     `DELETE ... WHERE createdAt < cutoff` plus best-effort byte deletion. Since #590 it takes the
//     chunked card-scan uploads that never finished in the same pass, on the same TTL: they are the
//     same class of bytes and answering for them separately would be a second mechanism;
//   - the offer photo generation worker (#311) — drains the render queue one job at a time and
//     requeues anything a previous process left mid-render;
//   - the closed-offer photo purge (#512) — an hourly pass deleting the generated images of listings
//     whose sale was delivered (#2457), or that were withdrawn, longer ago than the grace period. Its own timer rather than a
//     branch of the sweep above: they answer to different TTLs, and either can be switched off
//     without the other noticing;
//   - the retained-scan sweep (#578) — an hourly pass deleting the card scans of batches finished
//     with longer than the collection's own period. Ships **off**: a scan is a source, not output,
//     so nothing is swept until a collector asks for it;
//   - the departed-copy photo reduction (#2547) — an hourly pass replacing the full-resolution photos
//     of a copy that left longer ago than its collection's period (90 days by default) with a
//     smaller one;
//   - the share link visit sweep (#2557) — an hourly pass removing the visits of share links older
//     than 90 days, since an IP address is a buyer's personal data, and then the links that have
//     ended with nothing left to show;
//   - the storage cache sweep (#591) — an hourly pass over the local cache of remote objects. The
//     cap itself is kept on every populating write, not here: an hourly-only pass would leave disk
//     bounded by how much was written in an hour, which for card scans is the whole problem. This
//     pass exists for the drift the design allows — a row whose file has gone, a file no row
//     claims — and it is a no-op on the filesystem backend, where there is no cache at all;
//   - the Allegro sold-listing sync (#467) — a quarter-hourly pass over every connected collection,
//     which is what makes the worklist a list that fills itself rather than one that has to be
//     asked for;
//   - the Delcampe category refresh (#609) — a daily walk of Delcampe's published category list, so
//     an upload row's `category_id` reaches the collector with a name on it. It reads somebody
//     else's site, so it is careful about it: nothing at all unless a collection has named a
//     Delcampe platform, nothing while the snapshot is under twenty hours old, sequential and spaced
//     requests, and a rate-limit refusal ends the pass rather than being retried through;
//   - the Allegro event poll (#481) — a two-minute poll over both of Allegro's event streams, which
//     is what makes a bid on one of your auctions, and an order landing, visible within minutes.
//     Its own timer rather than a faster sync: it reads what *changed* and so costs two requests
//     when nothing did, where a sync re-reads the whole account.
//   - the daily value snapshots (#652) — an hourly pass recording each collection's value for the
//     day, one row per collection and per area, updated rather than appended on a later pass. The
//     one figure the Overview cannot compute after the fact, so it is written down as it happens.
//   - the mail worker (#1372) — sends queued mail through the provider the instance was deployed
//     with, and brings a failed message back round on its retry schedule. Does nothing on an
//     instance with no provider.
//   - the morning auction reminder (#1373) — a five-minute pass that, once the collector's chosen
//     hour has come in their own zone, queues the day's email of watched lots ending that day. Once
//     a day per collection by a claim on the collection row, so a restart after the hour sends a
//     missed reminder and never a second one. Does nothing on an instance with no provider.
//   - the card scan preparation worker (#1567) — prepares uploaded card scans one at a time, in the
//     order their last piece arrived, and requeues one a previous process left mid-preparation.
//     Preparing a large card used to happen inside the request that finished the upload and
//     outlived the proxy's timeout.
//   - the Facebook post freeze (#1800) — once, at boot: every Facebook offer that has gone up and
//     carries no snapshot of its post text is frozen with the text it shows now. Those are the offers
//     already up when #1800 landed — the text needs the display title and catalogue numbers, which a
//     SQL migration cannot build — and, being idempotent, it costs one query on every later boot.
//   - the Facebook post-of-one titles (#2068) — once, at boot: every untitled post holding one offer
//     takes that offer's title, as a post of one now does when it goes up. The display title is
//     built in TypeScript, so the same reasoning as the freeze; one query on every later boot.
//   - the scan perceptual hashes (#3273) — once, at boot, in the background: every scan sheet and
//     every tile still holding its own front picture that has no hash yet is hashed from its stored
//     picture, which a SQL migration cannot read. One picture at a time; a few queries on later boots.
//   - the recorded piece values (#2359) — once, at boot: every value recorded on a piece (#747) moves
//     onto its amount modifier, so the piece keeps its value now that a method computes it. The method
//     reads the catalogue in TypeScript, so the same reasoning; one query on every later boot.

import { raiseDefaultMaxListeners } from "@/lib/max-listeners-rules";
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
import { startOfferPhotoWorker } from "@/lib/offer-photo-worker";
import { sweepShareLinkVisits } from "@/lib/share-link-visits";
import { describeMailConfig, readMailConfig } from "@/lib/mail/config";
import { startMailWorker } from "@/lib/mail/worker";
import { startScanUploadWorker } from "@/lib/scan-upload-worker";
import { startAiSuggestionWorker } from "@/lib/ai-suggestions/worker";
import { logStorageStartup, sweepStorageCache } from "@/lib/storage";
import { pollAllAllegroEvents, syncAllAllegroCollections } from "@/lib/allegro-sync";
import {
  describeDelcampeCatalogChanges,
  refreshDelcampeCategoriesIfStale,
} from "@/lib/delcampe-category-catalog";
import { EVENT_POLL_INTERVAL_MS, SYNC_INTERVAL_MS } from "@/lib/allegro-sync-rules";
import { startValueSnapshotSweep } from "@/lib/value-snapshot-sweep";
import { startAuctionReminderSweep } from "@/lib/auction-reminder-sweep";
import { freezeUnfrozenFacebookPosts } from "@/lib/facebook-auctions";
import { syncFollowingPostTitles } from "@/lib/offers";
import { convertRecordedPieceValues } from "@/lib/piece-value-conversion";
import { backfillScanHashes } from "@/lib/scan-hash-backfill";

const SWEEP_INTERVAL_MS = 60 * 60 * 1000; // hourly
const DELCAMPE_CATEGORY_INTERVAL_MS = 24 * 60 * 60 * 1000; // daily

let started = false;

export async function start(): Promise<void> {
  if (started) return;
  started = true;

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

  // Before anything else can be edited: an offer already up keeps the text it shows now (#1800).
  try {
    const frozen = await freezeUnfrozenFacebookPosts();
    if (frozen > 0) console.log(`[facebook] froze the post text of ${frozen} offer(s) already up`);
  } catch (err) {
    console.error("[facebook] freezing posted offers' text failed", err);
  }
  // A post of one follows its offer's title (#2116): those the migration made, and any title that
  // moved out of sight — a derived label over an area renamed — are brought back in step.
  try {
    const titled = await syncFollowingPostTitles();
    if (titled > 0) console.log(`[facebook] brought ${titled} post(s) of one offer in step with the offer's title`);
  } catch (err) {
    console.error("[facebook] titling posts of one offer failed", err);
  }

  // A piece's recorded value (#747) moves onto its amount modifier now that its method values it
  // (#2359), so no piece is worth a different figure on the day.
  try {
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
  } catch (err) {
    console.error("[valuation] moving recorded piece values onto modifiers failed", err);
  }

  // Perceptual hashes for the scans and tiles from before #3273. Not awaited: it reads pictures, and
  // boot does not wait for that; a duplicate warning or a *looks like* hint is simply absent meanwhile.
  void backfillScanHashes()
    .then(({ sheets, tiles, unreadable }) => {
      if (sheets + tiles + unreadable > 0) {
        console.log(
          `[scan-hashes] hashed ${sheets} scan(s) and ${tiles} tile(s); ${unreadable} picture(s) could not be read`
        );
      }
    })
    .catch((err) => console.error("[scan-hashes] backfilling perceptual hashes failed", err));

  // Abandoned staging, both kinds, in one pass on one TTL: a dropped-but-unsaved photo (#112) and a
  // card scan that stopped arriving halfway through (#590) are the same class of thing — bytes the
  // collector has not committed to anything — so `STAMPORAMA_PHOTO_UPLOAD_TTL_HOURS` answers for
  // both rather than a second variable saying the same thing about the same bytes.
  const sweep = async () => {
    try {
      const swept = await gcStaleUploads();
      if (swept > 0) {
        console.log(`[photo-gc] swept ${swept} stale staging upload(s)`);
      }
    } catch (err) {
      console.error("[photo-gc] sweep failed", err);
    }
    try {
      const scans = await gcStaleScanUploads();
      if (scans.uploads > 0) {
        console.log(
          `[photo-gc] swept ${scans.uploads} abandoned card scan upload(s), ` +
            `freeing ${formatBytes(scans.bytes)}`
        );
      }
    } catch (err) {
      console.error("[photo-gc] scan upload sweep failed", err);
    }
  };

  // Run once shortly after boot, then hourly. `unref` so the timer never keeps the process
  // alive on its own (e.g. during graceful shutdown).
  const initial = setTimeout(sweep, 30_000);
  const interval = setInterval(sweep, SWEEP_INTERVAL_MS);
  initial.unref?.();
  interval.unref?.();

  // The closed-offer photo purge (#512). Same shape and the same hourly cadence as the sweep above,
  // offset from it so a boot does not run both at once. A generated image is the one photo the app
  // can always make again, so a listing that has been over for a week keeps its plan and loses only
  // its bytes; Regenerate brings them back.
  const purge = async () => {
    try {
      const freed = await purgeClosedOfferPhotos();
      if (freed.offers > 0) {
        console.log(
          `[offer-photos] purged ${freed.photos} generated image(s) from ${freed.offers} closed ` +
            `offer(s), freeing ${formatBytes(freed.bytes)}`
        );
      }
    } catch (err) {
      console.error("[offer-photos] closed-offer purge failed", err);
    }
  };

  // Said once at boot, whatever the setting is — including `off`, which is the one an operator most
  // wants confirmed. A scheduled deletion that only announces itself the first time it deletes
  // something is a scheduled deletion nobody knew was configured.
  //
  // Since #577 this can only honestly state the **instance default**, because a collection may set
  // its own period and the sweep resolves one per collection. So it says exactly that, rather than
  // printing a line per collection at boot: the collections are read on every pass and the log
  // would go stale the moment one was added or changed, while what an operator is checking here is
  // the answer their own environment variable gives.
  console.log(
    `[offer-photos] closed-offer purge, instance default: ` +
      `${describeClosedOfferPhotoTtl(instanceClosedOfferPhotoTtlMs())} — ` +
      `collections may set their own period in Settings`
  );

  const purgeInitial = setTimeout(purge, 45_000);
  const purgeInterval = setInterval(purge, SWEEP_INTERVAL_MS);
  purgeInitial.unref?.();
  purgeInterval.unref?.();

  // The retained-scan sweep (#578). The same shape again, offset once more so a boot does not run
  // three sweeps at once. Unlike the two above it deletes a **source**: a stockbook cannot be
  // re-scanned once it has been broken up, which is why it does nothing at all unless a collection
  // or this instance has asked for it, and why the sheet's row survives with its bytes gone so a
  // re-cut refuses in words rather than failing on a missing file.
  const sweepScans = async () => {
    try {
      const freed = await purgeFinishedScanSheets();
      if (freed.sheets > 0) {
        console.log(
          `[scan-sheets] purged ${freed.sheets} retained scan(s) from finished batches, ` +
            `freeing ${formatBytes(freed.bytes)}`
        );
      }
    } catch (err) {
      console.error("[scan-sheets] retention sweep failed", err);
    }
  };

  // Said at boot like the purge above, and for a stronger reason: this is the one sweep that can
  // delete bytes nothing could ever make again, so an operator must be able to read off the logs
  // that it is switched off — or, if it is not, after how long.
  console.log(
    `[scan-sheets] retained-scan sweep, instance default: ` +
      `${describeScanSheetTtl(instanceScanSheetTtlMs())} — ` +
      `collections may set their own period in Settings`
  );

  const scanInitial = setTimeout(sweepScans, 90_000);
  const scanInterval = setInterval(sweepScans, SWEEP_INTERVAL_MS);
  scanInitial.unref?.();
  scanInterval.unref?.();

  // The departed-copy photo reduction (#2547). The same shape again, offset once more. It replaces
  // the full-resolution photos of a copy that left — sold, given away in a trade, or marked no longer
  // held — longer ago than its collection's period with a smaller one, keeping the thumbnail. On by
  // default (90 days): the collector asked for it, which is what lets these source bytes go.
  const reduceCopyPhotos = async () => {
    try {
      const reduced = await reduceDepartedCopyPhotos();
      if (reduced.photos > 0) {
        console.log(
          `[copy-photos] reduced ${reduced.photos} photo(s) of ${reduced.copies} copy(ies) that have left, ` +
            `freeing ${formatBytes(reduced.bytes)}`
        );
      }
    } catch (err) {
      console.error("[copy-photos] departed-copy reduction failed", err);
    }
  };

  console.log(
    `[copy-photos] departed-copy photo reduction, instance default: ` +
      `${describeDepartedCopyPhotoTtl(instanceDepartedCopyPhotoTtlMs())} — ` +
      `collections may set their own period in Settings`
  );

  const reduceInitial = setTimeout(reduceCopyPhotos, 105_000);
  const reduceInterval = setInterval(reduceCopyPhotos, SWEEP_INTERVAL_MS);
  reduceInitial.unref?.();
  reduceInterval.unref?.();

  // The share link visit sweep (#2557). Visits are the collector's record but a buyer's personal
  // data, and the issue that asked for them settled 90 days — the *unless the collector asks
  // otherwise* of the rule that only generated bytes are deleted on a schedule.
  const sweepVisits = async () => {
    try {
      const swept = await sweepShareLinkVisits();
      if (swept.visits > 0 || swept.links > 0) {
        console.log(`[share-link] removed ${swept.visits} visit(s) past 90 days and ${swept.links} ended link(s)`);
      }
    } catch (err) {
      console.error("[share-link] visit sweep failed", err);
    }
  };
  const visitsInitial = setTimeout(sweepVisits, 110_000);
  const visitsInterval = setInterval(sweepVisits, SWEEP_INTERVAL_MS);
  visitsInitial.unref?.();
  visitsInterval.unref?.();

  // The storage cache sweep (#591). Offset again so a boot does not run four passes at once. It
  // deletes nothing of the collector's: every object it touches is a copy of something that still
  // exists on the remote backend, which is what makes emptying the cache safe by construction and
  // this the one sweep that never needs a retention period to authorise it.
  const sweepCache = async () => {
    try {
      const freed = await sweepStorageCache();
      if (freed.files > 0) {
        console.log(
          `[storage-cache] swept ${freed.files} cached object(s), freeing ${formatBytes(freed.bytes)}`
        );
      }
    } catch (err) {
      console.error("[storage-cache] sweep failed", err);
    }
  };

  const cacheInitial = setTimeout(sweepCache, 120_000);
  const cacheInterval = setInterval(sweepCache, SWEEP_INTERVAL_MS);
  cacheInitial.unref?.();
  cacheInterval.unref?.();

  // The Allegro sold-listing sync (#467). Same shape as the sweep above: once shortly after boot,
  // then on its own interval, `unref`'d so it never holds the process up. A pass that throws is
  // logged and nothing more — the failure is already latched onto the collection's own sync state,
  // which is where the worklist reads it from and says so on screen.
  const allegro = async () => {
    try {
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
    } catch (err) {
      console.error("[allegro-sync] pass failed", err);
    }
  };

  const allegroInitial = setTimeout(allegro, 60_000);
  const allegroInterval = setInterval(allegro, SYNC_INTERVAL_MS);
  allegroInitial.unref?.();
  allegroInterval.unref?.();

  // The Allegro event poll (#481). Quiet by design: it logs only when something actually moved, so
  // a poll that read two empty event pages leaves no trace at all — at thirty polls an hour,
  // anything else would bury the lines that matter.
  const events = async () => {
    try {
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
    } catch (err) {
      console.error("[allegro-events] poll failed", err);
    }
  };

  // Offset from the sync's own first run so a boot does not fire both at once.
  const eventsInitial = setTimeout(events, 90_000);
  const eventsInterval = setInterval(events, EVENT_POLL_INTERVAL_MS);
  eventsInitial.unref?.();
  eventsInterval.unref?.();

  // Delcampe's published category list (#609). Daily rather than hourly because the tree changes a
  // handful of times a year, and the pass is a walk of a few hundred pages of somebody else's site —
  // `refreshDelcampeCategoriesIfStale` is what makes that safe to schedule: it declines on an
  // instance with no Delcampe platform, and declines again while the snapshot is under twenty hours
  // old, so a dev server restarting every few minutes never crawls.
  //
  // **Every tick says something**, which is where this one departs from the quiet sweeps above. Those
  // stay silent when nothing moved because they fire hourly and speak for themselves; this fires
  // daily against somebody else's site, and "the nightly read is not running at all" and "it ran and
  // Delcampe had not changed anything" are opposite problems that a silent pass renders identical.
  // So a skip states its reason and a run states what it changed.
  //
  // The changes are **counts only**: how many categories arrived, went, and moved. Naming them would
  // be a line nobody reads on an ordinary night and an unreadable one on the night Delcampe
  // restructures a continent.
  //
  // A pass that stops short is **not** an error and is not logged as one: Delcampe asking us to slow
  // down is an answer, what was already read is kept, and tomorrow's pass starts again.
  const delcampeCategories = async () => {
    try {
      const tick = await refreshDelcampeCategoriesIfStale();
      if (tick.status === "skipped") {
        console.log(`[delcampe-categories] skipped — ${tick.reason}`);
        return;
      }
      console.log(
        `[delcampe-categories] read ${tick.read} categor(ies) from ${tick.pagesRead} page(s): ` +
          describeDelcampeCatalogChanges(tick.changes) +
          (tick.complete
            ? ""
            : ` — stopped short, nothing deleted: ${tick.message ?? "unknown reason"}`)
      );
    } catch (err) {
      console.error("[delcampe-categories] refresh failed", err);
    }
  };

  // Offset past every sweep above, and past the Allegro passes: a boot should not spend its first
  // two minutes on background reads of other people's servers.
  const delcampeInitial = setTimeout(delcampeCategories, 150_000);
  const delcampeInterval = setInterval(delcampeCategories, DELCAMPE_CATEGORY_INTERVAL_MS);
  delcampeInitial.unref?.();
  delcampeInterval.unref?.();

  // The daily value snapshots (#652). Its timers and its in-flight flag live on `globalThis` inside
  // the module, so a hot reload re-running boot cannot stack a second interval.
  startValueSnapshotSweep();

  // The morning auction reminder (#1373). Its timers and in-flight flag live on `globalThis` inside
  // the module, like the snapshot sweep's.
  startAuctionReminderSweep();

  // Offer photo generation (#311). Starting it here is what makes Generate a background job: the
  // action only enqueues, and this worker renders. Never lets a startup failure abort boot.
  await startOfferPhotoWorker().catch((err) => {
    console.error("[offer-photos] worker failed to start", err);
  });

  // Mail to the collector (#1372): sends what features queue and brings failures back round.
  await startMailWorker().catch((err) => {
    console.error("[mail] worker failed to start", err);
  });

  // Card scan preparation (#1567): finalizing an upload only queues the scan, and this prepares it.
  await startScanUploadWorker().catch((err) => {
    console.error("[scan-uploads] worker failed to start", err);
  });

  // AI suggestions for card-scan tiles (#3181): a cut only queues the tiles, and this reads them.
  await startAiSuggestionWorker().catch((err) => {
    console.error("[ai-suggestions] worker failed to start", err);
  });
}
