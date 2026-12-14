import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  frankingOf,
  parseCandidateStampIds,
  stampPhotoTileIdOf,
  tileReidentificationFromForm,
} from "../../src/lib/tile-identify-form";
import { runCorrectionFormFields, runCorrectionOf } from "../../src/lib/issue-run";

const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [name, value] of Object.entries(fields)) fd.set(name, value);
  return fd;
};

describe("the identification's form as a correction reads it (#584, #3218)", () => {
  it("reads every answer, an empty one as cleared", () => {
    assert.deepEqual(
      tileReidentificationFromForm(
        form({
          stampId: " s1 ",
          conditionId: "mnh",
          certificateStatusId: "",
          locationId: "box",
          locationRef: "  A12 ",
          formatId: "",
          inCollection: "true",
          forSale: "false",
        })
      ),
      {
        stampId: "s1",
        candidateStampIds: null,
        conditionId: "mnh",
        certificateStatusId: null,
        locationId: "box",
        locationRef: "A12",
        formatId: null,
        inCollection: true,
        forSale: false,
        // A flag the form does not carry is off.
        forTrade: false,
        stamps: undefined,
        franking: undefined,
        stampPhotoTileId: undefined,
      }
    );
  });

  it("is no correction without a stamp", () => {
    assert.equal(tileReidentificationFromForm(form({ conditionId: "mnh" })), null);
    assert.equal(tileReidentificationFromForm(form({ stampId: "  ", conditionId: "mnh" })), null);
  });

  it("reads the set, the piece's stamps, the franking and the stamp's picture", () => {
    const read = tileReidentificationFromForm(
      form({
        stampId: "s1",
        candidateStampIds: '["s1","s2"]',
        stamps: '[{"stampId":"s1","quantity":2,"formatId":"pair"},{"stampId":"s3"}]',
        franking: "philatelic_posted",
        stampPhotoTileId: "t1",
      })
    );
    assert.deepEqual(read?.candidateStampIds, ["s1", "s2"]);
    assert.deepEqual(read?.stamps, [
      { stampId: "s1", quantity: 2, formatId: "pair" },
      { stampId: "s3", quantity: 1, formatId: null },
    ]);
    assert.equal(read?.stampPhotoTileId, "t1");
    assert.equal(read?.franking, "philatelic_posted");
    // A value that is no franking is no answer, and leaves the copy's as it is.
    assert.equal(frankingOf(form({ franking: "by pigeon" })), undefined);
    assert.equal(frankingOf(form({})), undefined);
  });

  it("reads the stamp's picture in three states: left out, no, and a tile", () => {
    assert.equal(stampPhotoTileIdOf(form({})), undefined);
    assert.equal(stampPhotoTileIdOf(form({ stampPhotoTileId: "" })), null);
    assert.equal(stampPhotoTileIdOf(form({ stampPhotoTileId: " t1 " })), "t1");
  });

  it("reads a set off its field, and nothing off an unreadable one", () => {
    assert.deepEqual(parseCandidateStampIds('["a","b"]'), ["a", "b"]);
    assert.equal(parseCandidateStampIds(null), null);
    assert.equal(parseCandidateStampIds(""), null);
    assert.equal(parseCandidateStampIds("not json"), null);
    assert.equal(parseCandidateStampIds('["a",7]'), null);
    assert.equal(parseCandidateStampIds('{"0":"a"}'), null);
  });

  it("reads the run's one row exactly as the row answered it", () => {
    const answers = runCorrectionOf({
      checklistId: null,
      stampId: "s1",
      shared: {
        conditionId: "mnh",
        certificateStatusId: "",
        formatId: "pair",
        lotId: "lot-9",
        location: { locationId: "box", locationRef: "A12" },
        disposition: { inCollection: false, forSale: true, forTrade: true },
      },
      tiles: [{ tileId: "t1", stampId: "s1", overrides: { conditionId: "used" } }],
      stampPhotos: [{ stampId: "s1", tileId: null }],
      candidateStampIds: ["s1", "s2"],
    });
    assert.ok(answers);
    const fd = new FormData();
    for (const [name, value] of runCorrectionFormFields(answers)) fd.set(name, value);
    assert.deepEqual(tileReidentificationFromForm(fd), {
      ...answers,
      // A loose stamp's correction sends neither: the piece's stamps and its franking stay as they are.
      stamps: undefined,
      franking: undefined,
    });
  });
});
