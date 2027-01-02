import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CHALLENGE_PAUSE_MS,
  colnectPictureUrl,
  createColnectPhotoReads,
  parseColnectVariants,
  type ColnectPhotoAnswer,
  type ColnectVariants,
} from "@/app/c/[collectionSlug]/shared/colnect-photo-reads";

// #3788: every read is a visit to Colnect, so what is under test is when one is made.

const PICTURE = "https://i.colnect.net/f/5914/599/Eagle.jpg";
const VARIANTS: ColnectVariants = { state: "read", variants: true, minorVariants: 17, minorVariantOf: null };

function setup() {
  const asked: string[] = [];
  let answerCurrent: (a: ColnectPhotoAnswer) => void = () => {};
  let clock = 0;
  const reads = createColnectPhotoReads({
    ask: (id) => {
      asked.push(id);
      return new Promise((resolve) => (answerCurrent = resolve));
    },
    now: () => clock,
  });
  return {
    reads,
    asked,
    tick: (ms: number) => (clock += ms),
    answer: async (a: ColnectPhotoAnswer) => {
      answerCurrent(a);
      for (let i = 0; i < 10; i++) await Promise.resolve();
    },
  };
}

describe("createColnectPhotoReads (#3788)", () => {
  it("asks once for a stamp, however often its link is looked at", async () => {
    const { reads, asked, answer } = setup();
    const leave = reads.look("1");
    assert.deepEqual(reads.view("1"), { state: "waiting" });
    await answer({ state: "done", imageUrl: PICTURE, variants: VARIANTS });
    assert.deepEqual(reads.view("1"), { state: "photo", imageUrl: PICTURE, variants: VARIANTS });
    leave();
    reads.look("1")();
    assert.deepEqual(asked, ["1"]);
  });

  it("keeps 'no picture' as an answer too", async () => {
    const { reads, asked, answer } = setup();
    reads.look("1")();
    await answer({ state: "done", imageUrl: null, variants: VARIANTS });
    reads.look("1");
    assert.deepEqual(reads.view("1"), { state: "none", variants: VARIANTS });
    assert.deepEqual(asked, ["1"]);
  });

  it("keeps a picture that arrives after the pointer has left", async () => {
    const { reads, asked, answer } = setup();
    reads.look("1")();
    await answer({ state: "done", imageUrl: PICTURE, variants: VARIANTS });
    reads.look("1");
    assert.equal(reads.view("1").state, "photo");
    assert.deepEqual(asked, ["1"]);
  });

  it("never reads two at once, and of the links passed meanwhile reads only the one still looked at", async () => {
    const { reads, asked, answer } = setup();
    reads.look("1")();
    reads.look("2")();
    reads.look("3");
    assert.deepEqual(asked, ["1"]);
    await answer({ state: "done", imageUrl: PICTURE, variants: VARIANTS });
    assert.deepEqual(asked, ["1", "3"]);
  });

  it("still reads a pinned stamp after another one has been looked at and left (#3818)", async () => {
    const { reads, asked, answer } = setup();
    reads.look("1")();
    reads.look("pinned");
    const leave = reads.look("2");
    leave();
    await answer({ state: "done", imageUrl: PICTURE, variants: VARIANTS });
    assert.deepEqual(asked, ["1", "pinned"]);
  });

  it("asks once for a stamp both pinned and under the pointer, and a leaving pointer does not take the pin's read with it", async () => {
    const { reads, asked, answer } = setup();
    reads.look("1")();
    reads.look("2");
    reads.look("2")();
    await answer({ state: "done", imageUrl: PICTURE, variants: VARIANTS });
    await answer({ state: "done", imageUrl: PICTURE, variants: VARIANTS });
    assert.deepEqual(asked, ["1", "2"]);
    assert.equal(reads.view("2").state, "photo");
  });

  it("goes on to the pinned stamp after the one under the pointer could not be read", async () => {
    const { reads, asked, answer } = setup();
    reads.look("1")();
    reads.look("pinned");
    reads.look("2");
    await answer({ state: "done", imageUrl: PICTURE, variants: VARIANTS });
    await answer({ state: "error", message: "HTTP 500" });
    assert.deepEqual(asked, ["1", "2", "pinned"]);
    assert.equal(reads.view("2").state, "error");
  });

  it("reads nothing more when the pointer has left every link", async () => {
    const { reads, asked, answer } = setup();
    reads.look("1")();
    reads.look("2")();
    await answer({ state: "done", imageUrl: PICTURE, variants: VARIANTS });
    assert.deepEqual(asked, ["1"]);
  });

  it("asks again after an error only on a new look", async () => {
    const { reads, asked, answer } = setup();
    const leave = reads.look("1");
    await answer({ state: "error", message: "HTTP 500" });
    assert.deepEqual(reads.view("1"), { state: "error", message: "HTTP 500" });
    assert.deepEqual(asked, ["1"]);
    leave();
    reads.look("1");
    assert.deepEqual(reads.view("1"), { state: "waiting" });
    assert.deepEqual(asked, ["1", "1"]);
  });

  it("stops asking once challenged, for every stamp, and says so", async () => {
    const { reads, asked, answer, tick } = setup();
    reads.look("1")();
    await answer({ state: "challenged" });
    reads.look("2")();
    assert.deepEqual(reads.view("2"), { state: "challenged" });
    tick(CHALLENGE_PAUSE_MS - 1);
    reads.look("1")();
    assert.deepEqual(asked, ["1"]);
    tick(1);
    reads.look("2");
    assert.deepEqual(asked, ["1", "2"]);
  });

  it("does not go on to the link being looked at when the read before it was challenged", async () => {
    const { reads, asked, answer } = setup();
    reads.look("1")();
    reads.look("2");
    await answer({ state: "challenged" });
    assert.deepEqual(asked, ["1"]);
    assert.deepEqual(reads.view("2"), { state: "challenged" });
  });

  it("asks again once the collector has opened Colnect from a link", async () => {
    const { reads, asked, answer } = setup();
    reads.look("1")();
    await answer({ state: "challenged" });
    reads.openedColnect();
    reads.look("1");
    assert.deepEqual(asked, ["1", "1"]);
  });

  it("shows a stamp read earlier while stopped", async () => {
    const { reads, answer } = setup();
    reads.look("1")();
    await answer({ state: "done", imageUrl: PICTURE, variants: VARIANTS });
    reads.look("2")();
    await answer({ state: "challenged" });
    reads.look("1");
    assert.equal(reads.view("1").state, "photo");
  });
});

describe("colnectPictureUrl (#3788)", () => {
  it("takes Colnect's own picture server over https, and nothing else", () => {
    assert.equal(colnectPictureUrl(PICTURE), PICTURE);
    for (const raw of [null, "", "x", "http://i.colnect.net/a.jpg", "https://example.com/a.jpg", "https://colnect.net.example.com/a.jpg", "javascript:alert(1)"]) {
      assert.equal(colnectPictureUrl(raw), null, String(raw));
    }
  });
});

describe("parseColnectVariants (#3812)", () => {
  it("reads what the Assistant wrote", () => {
    assert.deepEqual(parseColnectVariants('{"variants":true,"minorVariants":17,"minorVariantOf":null}'), VARIANTS);
    assert.deepEqual(parseColnectVariants('{"variants":false,"minorVariants":0,"minorVariantOf":"136748"}'), {
      state: "read",
      variants: false,
      minorVariants: 0,
      minorVariantOf: "136748",
    });
  });

  it("knows an Assistant that writes nothing of them from a page that could not be read", () => {
    assert.deepEqual(parseColnectVariants(null), { state: "outdated" });
    assert.deepEqual(parseColnectVariants("null"), { state: "unread" });
  });

  it("never makes 'no variants' out of something that is not the contract", () => {
    for (const raw of ["", "{", "{}", "[]", '{"variants":false}', '{"variants":false,"minorVariants":-1,"minorVariantOf":null}', '{"variants":false,"minorVariants":0,"minorVariantOf":"x"}']) {
      assert.deepEqual(parseColnectVariants(raw), { state: "unread" }, raw);
    }
  });
});
