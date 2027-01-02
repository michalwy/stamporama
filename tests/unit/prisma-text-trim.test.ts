import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { trimWriteArgs, WRITING_OPERATIONS } from "@/lib/prisma-text-trim";
import { readPrismaSchema } from "../fixtures/prisma-schema";

describe("trimWriteArgs", () => {
  it("trims a create's columns", () => {
    assert.deepEqual(trimWriteArgs({ data: { name: "  Poland  ", note: "x " } }), {
      data: { name: "Poland", note: "x" },
    });
  });

  it("trims each row of a createMany", () => {
    assert.deepEqual(trimWriteArgs({ data: [{ name: " a " }, { name: "b" }] }), {
      data: [{ name: "a" }, { name: "b" }],
    });
  });

  it("trims an upsert's create and update alike", () => {
    assert.deepEqual(
      trimWriteArgs({ where: { id: " keep " }, create: { name: " a " }, update: { name: " b " } }),
      { where: { id: " keep " }, create: { name: "a" }, update: { name: "b" } }
    );
  });

  it("leaves every read-side argument alone", () => {
    const args = {
      where: { name: "  spaced  " },
      select: { name: true },
      orderBy: { name: "asc" },
      cursor: { id: " x " },
      data: { name: " y " },
    };
    const out = trimWriteArgs(args) as typeof args;
    assert.deepEqual(out.where, { name: "  spaced  " });
    assert.deepEqual(out.cursor, { id: " x " });
    assert.deepEqual(out.data, { name: "y" });
  });

  it("walks into a nested create, and into a list of them", () => {
    assert.deepEqual(
      trimWriteArgs({
        data: {
          name: " parent ",
          translations: { create: [{ value: " one " }, { value: " two " }] },
          profile: { create: { bio: " b " } },
        },
      }),
      {
        data: {
          name: "parent",
          translations: { create: [{ value: "one" }, { value: "two" }] },
          profile: { create: { bio: "b" } },
        },
      }
    );
  });

  it("walks into a to-many update's data, and into connectOrCreate's create", () => {
    assert.deepEqual(
      trimWriteArgs({
        data: {
          lines: { update: { where: { id: " x " }, data: { note: " n " } } },
          tag: { connectOrCreate: { where: { name: " t " }, create: { name: " t " } } },
        },
      }),
      {
        data: {
          lines: { update: { where: { id: " x " }, data: { note: "n" } } },
          tag: { connectOrCreate: { where: { name: " t " }, create: { name: "t" } } },
        },
      }
    );
  });

  it("trims the long form of writing a scalar", () => {
    assert.deepEqual(trimWriteArgs({ data: { name: { set: " a " } } }), {
      data: { name: { set: "a" } },
    });
  });

  it("does not reach inside a Json column's value", () => {
    // `AlbumPrintedPage.snapshot` is compared against a freshly computed one by
    // `album-divergence.ts`; a string trimmed here would report the card as diverged forever.
    const snapshot = { boxes: [{ text: "  wrapped line  " }], preset: { name: " p " } };
    const out = trimWriteArgs({ data: { snapshot, printedAt: new Date(0) } }) as {
      data: { snapshot: unknown };
    };
    assert.deepEqual(out.data.snapshot, snapshot);
  });

  it("leaves a Decimal, a Date and a Buffer by reference", () => {
    const date = new Date(0);
    const bytes = Buffer.from("x");
    const out = trimWriteArgs({ data: { at: date, bytes, name: " n " } }) as {
      data: { at: Date; bytes: Buffer };
    };
    assert.equal(out.data.at, date);
    assert.equal(out.data.bytes, bytes);
  });

  it("gives back the very object it was handed when nothing needed trimming", () => {
    const args = { data: { name: "Poland" } };
    assert.equal(trimWriteArgs(args), args);
  });

  it("turns a value of nothing but whitespace into the empty string, and no further", () => {
    // `''` is a statement of its own for `CollectionAreaVendor.areaPrefix` (`area-prefix.ts`);
    // the rule stops at making *typed spaces* and *empty* the same thing.
    assert.deepEqual(trimWriteArgs({ data: { areaPrefix: "   " } }), {
      data: { areaPrefix: "" },
    });
  });

  it("names every operation that writes", () => {
    for (const op of ["create", "createMany", "update", "updateMany", "upsert"]) {
      assert.ok(WRITING_OPERATIONS.has(op), `${op} writes`);
    }
    for (const op of ["findMany", "findUnique", "count", "aggregate", "delete", "deleteMany"]) {
      assert.ok(!WRITING_OPERATIONS.has(op), `${op} carries nothing typed`);
    }
  });
});

describe("the schema this rule was reasoned about", () => {
  const schema = readPrismaSchema();

  it("still holds exactly the Json columns the rule steps around", () => {
    // Each of these holds an object of the app's own making rather than typed prose, which is why
    // `trimWriteArgs` descends only through Prisma's own write operators. A new one means reading
    // `prisma-text-trim.ts` again and deciding whether that is still true of it.
    const found = [...schema.matchAll(/^\s+(\w+)\s+Json\??/gm)].map((m) => m[1]).sort();
    // `drawing` twice: a corner ornament's outlines (#1427) and a free page picture's (#1429), both
    // read by `album-ornament-svg.ts` into numbers and `#rrggbb` colours.
    // `facebookPostSnapshot`: a published Facebook post's template and figures (#1800), which must
    // come back byte for byte as they were posted — so it is left alone like the others.
    // `colnectMarketRead`: the last Colnect market read (#2454), figures and grades plus the sellers'
    // notes — which `parseColnectMarketReadInput` has already collapsed and trimmed before it is kept.
    // `view`, `refs` and `labels`: a list's filter preset (#2487). `view` is the list's address and
    // stored preferences, which must come back exactly as captured — a search phrase included — and
    // its keys (`params`, `stored`, `local`) are no operator's; `refs` maps view parameters to record
    // kinds and `labels` `kind:id` to the record's name, which the database had already trimmed.
    // `definition`: a pricing strategy's decision tree (#2951). `parsePricingStrategy` rebuilds it
    // from closed vocabularies, ids and figures before it is kept, so it holds no typed prose — the
    // strategy's name is its own column — and its keys (`v`, `root`) are no operator's.
    // `conversation` and `response`: a batched tile read's kept conversation and last answer from the
    // provider (#3271), which must go back to the provider exactly as they came; their top-level keys
    // (`messages`, `seen`, `viewed`, `ruledOut`; a Message's `id`, `content`, `usage`…) are no operator's.
    // `front`, `frontSecond`, `back` and `backSecond`: what the AI saw on a scan tile's side (#3425),
    // built by `sideReadsOf` from closed vocabularies and a few words it already trimmed; their
    // top-level keys (`model`, `at`, `picture`, `traits`, `overprint`) are no operator's.
    // `picture`: what the background jobs do now (#3636), names of jobs, classes and times out of the app's own
    // code. It is written with `$executeRaw`, which this rule never sees, and its keys (`running`, `queues`)
    // are no operator's.
    // `frontPerforation`: what a scan tile's four sides read (#3805), figures and two fixed words out of
    // `storedPerforation`; its keys (`dpi`, `sides`, `corners`) are no operator's.
    assert.deepEqual(found, [
      "allegroCategoryParameters",
      "back",
      "backSecond",
      "colnectMarketRead",
      "conversation",
      "definition",
      "drawing",
      "drawing",
      "facebookPostSnapshot",
      "front",
      "frontPerforation",
      "frontSecond",
      "input",
      "labels",
      "picture",
      "rates",
      "refs",
      "response",
      "result",
      "snapshot",
      "value",
      "view",
    ]);
  });

  it("has no column named like a Prisma write operator", () => {
    // The operator test is what tells an instruction from a `Json` value. A column called `data` or
    // `where` would make a single-column write look like an instruction and be walked as one.
    const operators =
      "create|createMany|connectOrCreate|connect|disconnect|delete|deleteMany|update|" +
      "updateMany|upsert|set|push|increment|decrement|multiply|divide|where|data|skipDuplicates";
    const clashes = [...schema.matchAll(new RegExp(`^\\s+(${operators})\\s+\\S`, "gm"))].map(
      (m) => m[1]
    );
    assert.deepEqual(clashes, []);
  });

  it("holds no String[] column that could carry prose", () => {
    // An array under a column's name is left alone, because it is either a `Json` array or one of
    // these. All of them hold ids, which have no whitespace to remove — and `apiReviewFields` (three
    // times: an auction sale's and a lot's, #1626, and a copy's, #2551) holds field keys the code
    // writes, never typed text.
    // `anchorMarkets` (#1634) holds two-letter country codes, normalised by the domain on write.
    // `customSettings` (#1661) holds a Facebook group's setting keys, filtered to the known ones.
    // `issueFormatIds` (a lot-builder preset's, #2440) holds ids, and the literal `stamp` the code writes.
    // `apiReviewActions` (a sale's, #1948) is the one that is prose — but prose the code words
    // (`saleLineAddedAction`), never text typed into a field, so it has no edges to trim either.
    // `redirectUris` (an OAuth client's, #2715) holds addresses an app registered, each refused by
    // `isAcceptableRedirectUri` if it carries any whitespace at all.
    // `collectionIds` (an OAuth authorization code's, #2728) holds the ids of the collections the
    // collector ticked, each checked against the account's own before it is stored.
    // `suggestedStampIds` (a tile's AI read, #3181) holds the ids of the stamps the read suggested,
    // each one checked against the refs the model was shown before it is stored; a batched read's
    // (#3271) the same, checked the same way.
    // `aiFilledFields` (a stamp's, #3265) holds the field keys an accepted AI proposal wrote — one of
    // four the code writes, never typed text.
    // `dismissed` (a tile's condition read, #3425) holds the trait keys the collector said *Mark is
    // right* for — one of five the code writes.
    // `requestIds` (an AI batch's) and `stampIds` (a catalogue fill's, both #3452) hold the ids of this
    // app's own rows.
    // `stagedIds` (a deleted collection's, #3485) holds the ids of its uploads that nobody had saved, and
    // `folders` (a deleted feedback report's, #3652) where its pictures are in the storage.
    const found = [...schema.matchAll(/^\s+(\w+)\s+String\[\]/gm)].map((m) => m[1]).sort();
    assert.deepEqual(found, [
      "aiFilledFields",
      "anchorMarkets",
      "apiReviewActions",
      "apiReviewFields",
      "apiReviewFields",
      "apiReviewFields",
      "collectionIds",
      "conditionIds",
      "customSettings",
      "dismissed",
      "folders",
      "formatIds",
      "issueFormatIds",
      "itemIds",
      "photoPlanOrder",
      "photoPlanUnpublished",
      "redirectUris",
      "requestIds",
      "setIds",
      "stagedIds",
      "stampIds",
      "suggestedStampIds",
      "suggestedStampIds",
    ]);
  });
});
