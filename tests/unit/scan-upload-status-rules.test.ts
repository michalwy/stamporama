import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SWEEPABLE_SCAN_UPLOAD_STATUSES,
  asScanUploadStatus,
  canDiscardScanUpload,
  canRetryScanUpload,
  isScanUploadPending,
  scanUploadStatusText,
  isScanUploadShown,
  newlyDoneUploads,
  newlyPreparedSheets,
  queueAhead,
  scanCardTitle,
  scanPanelOrder,
  scanProgressSummary,
} from "../../src/lib/scan-upload-status-rules";

describe("scan upload status rules (#1567)", () => {
  it("keeps the report of an interrupted upload until it is dismissed (#1568)", () => {
    assert.ok(!SWEEPABLE_SCAN_UPLOAD_STATUSES.includes("interrupted"));
    assert.equal(isScanUploadShown("interrupted"), true);
    assert.equal(isScanUploadPending("interrupted"), false);
    assert.equal(canDiscardScanUpload("interrupted"), true);
    assert.equal(canRetryScanUpload("interrupted"), false);
    assert.match(scanUploadStatusText("interrupted"), /not uploaded/i);
  });

  it("never lets the sweep take a scan whose bytes are all in and not yet a card", () => {
    assert.ok(!SWEEPABLE_SCAN_UPLOAD_STATUSES.includes("queued"));
    assert.ok(!SWEEPABLE_SCAN_UPLOAD_STATUSES.includes("preparing"));
    assert.ok(SWEEPABLE_SCAN_UPLOAD_STATUSES.includes("uploading"));
    assert.ok(SWEEPABLE_SCAN_UPLOAD_STATUSES.includes("failed"));
  });

  it("discards only what the worker is not holding and what is not a card yet", () => {
    assert.equal(canDiscardScanUpload("uploading"), true);
    assert.equal(canDiscardScanUpload("queued"), true);
    assert.equal(canDiscardScanUpload("failed"), true);
    assert.equal(canDiscardScanUpload("preparing"), false);
    assert.equal(canDiscardScanUpload("done"), false);
  });

  it("retries only a failure", () => {
    assert.deepEqual(
      (["uploading", "queued", "preparing", "done", "failed"] as const).filter(canRetryScanUpload),
      ["failed"]
    );
  });

  it("keeps asking while a scan waits or is prepared, and draws a card for those and failures", () => {
    assert.equal(isScanUploadPending("queued"), true);
    assert.equal(isScanUploadPending("preparing"), true);
    assert.equal(isScanUploadPending("failed"), false);
    assert.equal(isScanUploadShown("failed"), true);
    assert.equal(isScanUploadShown("done"), false);
    assert.equal(isScanUploadShown("uploading"), false);
  });

  it("reads an unknown stored status as still arriving", () => {
    assert.equal(asScanUploadStatus("preparing"), "preparing");
    assert.equal(asScanUploadStatus("something-new"), "uploading");
  });

  it("counts the scan being prepared and every earlier one as ahead", () => {
    const ahead = queueAhead([
      { id: "c", status: "queued", queuedAt: new Date("2026-10-03T10:02:00Z") },
      { id: "p", status: "preparing", queuedAt: new Date("2026-10-03T10:00:00Z") },
      { id: "a", status: "queued", queuedAt: "2026-10-03T10:01:00Z" },
    ]);
    assert.equal(ahead.get("a"), 1);
    assert.equal(ahead.get("c"), 2);
    assert.equal(ahead.has("p"), false);
    assert.equal(queueAhead([{ id: "x", status: "queued", queuedAt: null }]).get("x"), 0);
  });

  it("opens the editor only on scans the page watched being prepared", () => {
    const uploads = [
      { id: "watched", status: "done" as const, sheetId: "s1" },
      { id: "ready-before", status: "done" as const, sheetId: "s2" },
      { id: "still", status: "preparing" as const, sheetId: null },
      { id: "broke", status: "failed" as const, sheetId: null },
    ];
    assert.deepEqual(newlyPreparedSheets(new Set(["watched", "still", "broke"]), uploads), ["s1"]);
    assert.deepEqual(newlyPreparedSheets(new Set(), uploads), []);
  });

  it("opens no editor on a scan added with Commit detected cuts on, but still reports it done (#2164)", () => {
    const uploads = [
      { id: "editor", status: "done" as const, sheetId: "s1" },
      { id: "quick", status: "done" as const, sheetId: "s2", commitDetectedCut: true },
      { id: "cutting", status: "preparing" as const, sheetId: "s3", commitDetectedCut: true },
    ];
    const watched = new Set(["editor", "quick", "cutting"]);
    assert.deepEqual(newlyPreparedSheets(watched, uploads), ["s1"]);
    // Still being cut names its sheet, and is not done until the cut is.
    assert.deepEqual(
      newlyDoneUploads(watched, uploads).map((u) => u.id),
      ["editor", "quick"]
    );
  });
});

describe("the panel of scans being added (#2099)", () => {
  it("calls a scan by its card: a back by its batch, a front by its name", () => {
    assert.equal(scanCardTitle({ side: "back", batchNo: 4, label: "Klaser" }), "Back of batch 4");
    assert.equal(scanCardTitle({ side: "front", batchNo: 4, label: "Klaser" }), "New card · Klaser");
    // A back sent with its front (#2163) has no batch until the front is a card.
    assert.equal(scanCardTitle({ side: "back", batchNo: null, label: null }), "Back of a new card");
    assert.equal(scanCardTitle({ side: "front", batchNo: null, label: null }), "New card");
  });

  it("keeps what is in progress at the top and what is uploaded at the bottom (#3626)", () => {
    const rows = [
      { id: "sent-1", state: "queued" },
      { id: "sent-2", state: "queued" },
      { id: "prepared-now", state: "preparing" },
      { id: "refused", state: "refused" },
      { id: "waits-1", state: "waiting" },
      { id: "failed", state: "failed" },
      { id: "going-up", state: "uploading" },
      { id: "opens", state: "opening" },
      { id: "waits-2", state: "waiting" },
    ] as const;
    const given = rows.map((r) => r.id);
    assert.deepEqual(
      scanPanelOrder(rows).map((r) => r.id),
      ["prepared-now", "going-up", "refused", "failed", "waits-1", "opens", "waits-2", "sent-1", "sent-2"]
    );
    // The list handed in is the queue's and is not reordered.
    assert.deepEqual(rows.map((r) => r.id), given);
  });

  it("folds to one line, each part only when it counts", () => {
    assert.equal(
      scanProgressSummary({
        uploading: { done: 2, of: 12 },
        waiting: 9,
        notUploaded: 0,
        preparing: 1,
      }),
      "Uploading, 2 of 12 done · Preparing 1"
    );
    assert.equal(
      scanProgressSummary({ uploading: { done: 0, of: 1 }, waiting: 0, notUploaded: 0, preparing: 0 }),
      "Uploading"
    );
    assert.equal(
      scanProgressSummary({ uploading: null, waiting: 0, notUploaded: 0, preparing: 2 }),
      "Preparing 2"
    );
    assert.equal(
      scanProgressSummary({ uploading: null, waiting: 2, notUploaded: 1, preparing: 0 }),
      "Waiting to upload 2 · 1 not uploaded"
    );
  });
});
