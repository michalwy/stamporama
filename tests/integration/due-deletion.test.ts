import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import sharp from "sharp";
import { installBucket } from "./fixtures/shared-bucket";
import { until } from "./fixtures/background-workers";
import { createIsolationDatabase, type IsolationDatabase } from "./isolation/database";
import { OWNER_VARIABLE } from "./isolation/owner-variable";
import { addPeople, fillWorld, type World } from "./isolation/world";

// What is deleted for good, and when (#3485, ADR-0098): never too early, never too much and never too
// little. In a database of this file's own, because it is asked of every table there is. Two people have
// three collections each, filled in every table, with files on both storages and beside them.

const ROOT = mkdtempSync(path.join(tmpdir(), "stamporama-due-deletion-"));
const DISK = path.join(ROOT, "disk");
const BUCKET = path.join(ROOT, "bucket");

const ANN = "person-ann";
const BOB = "person-bob";
const world = (userId: string, mark: string): World => ({ mark, userId, id: (row) => `${mark}-${row}` });
const anns = [world(ANN, "annsalphaone"), world(ANN, "annsbravotwo"), world(ANN, "annscharlie3")] as const;
const bobs = [world(BOB, "bobsdeltaone"), world(BOB, "bobsechotwo2"), world(BOB, "bobsfoxtrot3")] as const;
const ALL = [...anns, ...bobs];
const idOf = (one: World) => one.id("collection");

let database: IsolationDatabase;
let bucket: ReturnType<typeof installBucket>;
let closing: typeof import("../../src/lib/shell/closing");
let deleteWhatIsDue: typeof import("../../src/lib/admin-due-deletion").deleteWhatIsDue;
let panel: typeof import("../../src/lib/admin");
let stageUpload: typeof import("../../src/lib/photos").stageUpload;
let deleteReport: typeof import("../../src/lib/feedback-deletion").deleteFeedbackReportAsAdmin;
let sendReport: typeof import("../../src/lib/feedback").createFeedbackReport;
let disk: import("../../src/lib/storage").Storage;
const said: string[] = [];

const sql = async <Row extends object = Record<string, unknown>>(text: string, ...values: unknown[]) =>
  (await database.client.query<Row>(text, values)).rows;

/** Where a collection has files: its own on both storages, and what nobody has saved yet, which is under the
 *  identifier of the upload. */
const filesOf = (one: World) => [
  ...[DISK, BUCKET].flatMap((root) => {
    const at = root === DISK ? path.join(root, "photos") : root;
    return [
      path.join(at, idOf(one), one.id("photo"), "full.jpg"),
      path.join(at, idOf(one), "slip.pdf"),
      path.join(at, "staging", one.id("scan_upload"), "part-000000"),
      path.join(at, "staging", one.id("photo_upload"), "full.jpg"),
    ];
  }),
  path.join(DISK, "scan-uploads", one.id("scan_upload"), "part-000001"),
];

/** The picture of the report that this collection's owner sent about it, on both storages. It is the person's
 *  and not the collection's (#3652). */
const picturesOf = (one: World) =>
  [path.join(DISK, "photos"), BUCKET].map((at) => path.join(at, "feedback", one.id("feedback_attachment"), "original.png"));
const reportOf = (one: World) => one.id("feedback_report");
const allFiles = () => ALL.flatMap((one) => [...filesOf(one), ...picturesOf(one)]).sort();

async function writeFiles(): Promise<void> {
  await rm(DISK, { recursive: true, force: true });
  await rm(BUCKET, { recursive: true, force: true });
  for (const file of allFiles()) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, file);
  }
}

async function files(): Promise<string[]> {
  const entries = await readdir(ROOT, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile() && !entry.parentPath.includes("cache")).map((entry) => path.join(entry.parentPath, entry.name)).sort();
}

/** Every row of every table, as text. */
async function everyRow(): Promise<string[]> {
  const tables = await sql<{ name: string }>(
    `select relname as name from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace and relname <> '_prisma_migrations' order by 1`
  );
  const rows: string[] = [];
  for (const { name } of tables) {
    for (const { row } of await sql<{ row: string }>(`select t::text as row from public."${name}" t`)) rows.push(`${name} ${row}`);
  }
  return rows.sort();
}

/** What there is of each of these: rows, and files. */
const partsOf = (rows: readonly string[], ones: readonly World[]) =>
  ones.map((one) => ({ of: one.mark, rows: rows.filter((row) => row.includes(one.mark)) }));

const archive = (one: World, since: string) => sql(`update "collection" set "archivedAt" = ${since} where id = $1`, idOf(one));
const deleteAccount = (userId: string, since: string) => sql(`update "user" set "deletedAt" = ${since} where id = $1`, userId);
/** The half hour in which something under way may still write is over. */
const later = async () => {
  for (const table of ["deleted_collection_files", "deleted_feedback_files"]) {
    await sql(`update "${table}" set "rowsDeletedAt" = "rowsDeletedAt" - interval '31 minutes'`);
  }
};

const JUST_NOT = "now() - interval '720 hours' + interval '30 seconds'";
const JUST = "now() - interval '720 hours'";
const NOTHING = { accounts: [], collections: [], files: [], left: [] };

/** What names a collection and is not a part of it, so the panel's deletion leaves it too: what somebody
 *  reported to whoever runs the installation, and the connected apps. Both are their person's and go with the
 *  account. */
const NO_PART_OF_IT = /^(feedback_report|feedback_attachment|feedback_comment|oauth_grant) /;

/** That `gone` left nothing behind, and that of everybody else each row and each file is as it was. */
async function assertOnlyGone(gone: readonly World[], before: readonly string[]): Promise<void> {
  const rows = await everyRow();
  const others = ALL.filter((one) => !gone.includes(one));
  assert.deepEqual(partsOf(rows, others), partsOf(before, others));
  const people = (await sql<{ id: string }>(`select id from "user"`)).map(({ id }) => id);
  const personStays = (one: World) => people.includes(one.userId);
  for (const one of gone) {
    const left = rows.filter((row) => row.includes(one.mark) && !(personStays(one) && NO_PART_OF_IT.test(row)));
    assert.deepEqual(left, [], one.mark);
    const reports = (all: readonly string[]) => all.filter((row) => row.startsWith("feedback_") && row.includes(one.mark)).length;
    assert.equal(reports(rows), personStays(one) ? reports(before) : 0, "a report goes with its sender and not with its collection");
  }
  assert.deepEqual(await files(), [...others.flatMap(filesOf), ...ALL.filter(personStays).flatMap(picturesOf)].sort());
}

before(async () => {
  process.env.STAMPORAMA_DATA_DIR = DISK;
  process.env.STAMPORAMA_STORAGE_BACKEND = "gcs";
  bucket = installBucket(BUCKET);
  database = await createIsolationDatabase("due_deletion");
  await addPeople(database.client, [ANN, BOB]);
  for (const one of ALL) await fillWorld(database.client, one);
  // Identifiers of this file's rows are whole ones; the second rows of a kind have a dot in theirs.
  await sql(`delete from "scan_upload" where id like '%.%'`);
  await sql(`delete from "photo_upload" where id like '%.%'`);
  await database.forget();
  let storage: typeof import("../../src/lib/storage");
  [closing, { deleteWhatIsDue }, storage, panel, { stageUpload }, { deleteFeedbackReportAsAdmin: deleteReport }, { createFeedbackReport: sendReport }] = await Promise.all([
    import("../../src/lib/shell/closing"),
    import("../../src/lib/admin-due-deletion"),
    import("../../src/lib/storage"),
    import("../../src/lib/admin"),
    import("../../src/lib/photos"),
    import("../../src/lib/feedback-deletion"),
    import("../../src/lib/feedback"),
  ]);
  disk = storage.getStorage("filesystem");
  console.log = (...words: unknown[]) => void said.push(words.join(" "));
  console.error = (...words: unknown[]) => void said.push(words.join(" "));
  await writeFiles();
});

afterEach(async () => {
  bucket.refusesToDelete = false;
  said.length = 0;
  await database.undo();
  await writeFiles();
});

after(async () => {
  const { prisma } = await import("../../src/lib/db");
  await prisma.$disconnect();
  await database.drop();
  await rm(ROOT, { recursive: true, force: true });
});

describe("too early", () => {
  it("is anything a moment before its thirty days, anything restored, and anything marked in the future", async () => {
    const before = await everyRow();
    assert.deepEqual(await deleteWhatIsDue(), NOTHING, "nothing is marked");

    await archive(anns[0], JUST_NOT);
    await archive(anns[1], "now() + interval '1 day'");
    await sql(`update "collection" set "deletionRequestedAt" = now() + interval '1 day' where id = $1`, idOf(anns[2]));
    await deleteAccount(BOB, JUST_NOT);
    assert.deepEqual(await deleteWhatIsDue(), NOTHING);
    await deleteAccount(BOB, "now() + interval '1 day'");
    assert.deepEqual(await deleteWhatIsDue(), NOTHING);

    for (const one of anns) await archive(one, JUST);
    await sql(`update "collection" set "deletionRequestedAt" = null`);
    await deleteAccount(BOB, JUST);
    for (const one of anns) assert.equal(await closing.restoreCollection(ANN, idOf(one)), true);
    assert.equal(await closing.restoreAccount(BOB), true);
    assert.deepEqual(await deleteWhatIsDue(), NOTHING);

    assert.deepEqual(await everyRow(), before);
    assert.deepEqual(await files(), allFiles());
  });

  it("is not a collection whose deletion was asked for: that is due at once", async () => {
    const before = await everyRow();
    await closing.requestCollectionDeletion(BOB, idOf(bobs[1]));
    assert.deepEqual((await deleteWhatIsDue()).collections, [idOf(bobs[1])]);
    await later();
    assert.deepEqual(await deleteWhatIsDue(), { ...NOTHING, files: [idOf(bobs[1])] });
    await assertOnlyGone([bobs[1]], before);
  });

  /** Both wait for the same row, `first` in front, and then it is let go. */
  async function atOnce<A, B>(table: "collection" | "user", id: string, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
    const holder = new Client({ connectionString: process.env[OWNER_VARIABLE] ?? process.env.DATABASE_URL });
    await holder.connect();
    const waiting = async () =>
      Number((await sql(`select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`))[0]!.count);
    try {
      await holder.query("begin");
      await holder.query(`select 1 from "${table}" where id = $1 for update`, [id]);
      const one = first();
      await until("the first waits", async () => (await waiting()) === 1);
      const two = second();
      await until("the second waits behind it", async () => (await waiting()) === 2);
      await holder.query("commit");
      return await Promise.all([one, two]);
    } finally {
      await holder.end();
    }
  }

  it("is a restored one also when its deletion begins at the same moment, and the other way round", async () => {
    const before = await everyRow();
    const [one] = anns;
    const restoring = () => closing.restoreCollection(ANN, idOf(one));

    await archive(one, JUST);
    assert.deepEqual(await atOnce("collection", idOf(one), restoring, deleteWhatIsDue), [true, NOTHING]);
    assert.deepEqual(await everyRow(), before);

    await archive(one, JUST);
    const [deleted, restored] = await atOnce("collection", idOf(one), deleteWhatIsDue, restoring);
    assert.deepEqual([deleted.collections, restored], [[idOf(one)], false]);
    await later();
    await deleteWhatIsDue();
    await assertOnlyGone([one], before);
  });

  it("is a restored account also when its deletion begins at the same moment, and the other way round", async () => {
    const before = await everyRow();
    const restoring = () => closing.restoreAccount(BOB);

    await deleteAccount(BOB, JUST);
    assert.deepEqual(await atOnce("user", BOB, restoring, deleteWhatIsDue), [true, NOTHING]);
    assert.deepEqual(await everyRow(), before);

    await deleteAccount(BOB, JUST);
    const [deleted, restored] = await atOnce("user", BOB, deleteWhatIsDue, restoring);
    assert.deepEqual([deleted.accounts, restored], [[BOB], false]);
    await later();
    await deleteWhatIsDue();
    await assertOnlyGone(bobs, before);
  });
});

describe("too much", () => {
  it("is a row or a file of another collection, the same person's or not", async () => {
    const before = await everyRow();
    await archive(anns[1], JUST);
    assert.deepEqual((await deleteWhatIsDue()).collections, [idOf(anns[1])]);
    await later();
    assert.deepEqual(await deleteWhatIsDue(), { ...NOTHING, files: [idOf(anns[1])] });
    await assertOnlyGone([anns[1]], before);
    assert.ok(said.includes(`[deletion] deleted collection ${idOf(anns[1])}`), said.join("\n"));
  });

  it("is a row or a file of another account", async () => {
    const before = await everyRow();
    await deleteAccount(ANN, JUST);
    const run = await deleteWhatIsDue();
    assert.deepEqual([run.accounts, run.collections, run.left], [[ANN], anns.map(idOf), []]);
    await later();
    assert.deepEqual((await deleteWhatIsDue()).files.sort(), [...anns.map(idOf), ...anns.map(reportOf)].sort());
    await assertOnlyGone(anns, before);
    assert.deepEqual((await everyRow()).filter((row) => row.includes(ANN)), []);
    assert.ok(said.includes(`[deletion] deleted account ${ANN}`), said.join("\n"));
  });

  it("is any file of a collection that is there, whatever the table says", async () => {
    await sql(`insert into "deleted_collection_files" ("collectionId", "rowsDeletedAt") values ($1, now() - interval '1 day')`, idOf(bobs[0]));
    const run = await deleteWhatIsDue();
    assert.deepEqual(run, { ...NOTHING, left: [idOf(bobs[0])] });
    assert.deepEqual(await files(), allFiles());
    assert.equal((await sql(`select 1 from "deleted_collection_files"`)).length, 1);
  });

  it("is what an empty or a shortened identifier could stand for", async () => {
    const whole = idOf(bobs[0]);
    for (const [id, staged] of [
      ["", []],
      [" ", []],
      [".", []],
      ["bobs", []],
      [`${whole}/..`, []],
      [`${"no-such-collection"}-1`, [""]],
      [`${"no-such-collection"}-2`, ["bobs"]],
      // Long enough, and still nobody's: only what is under exactly this name would go.
      [whole.slice(0, -1), [bobs[0].id("scan_upload").slice(0, -1)]],
    ] as const) {
      await sql(`insert into "deleted_collection_files" ("collectionId", "stagedIds", "rowsDeletedAt") values ($1, $2, now() - interval '1 day')`, id, staged);
    }
    const run = await deleteWhatIsDue();
    assert.deepEqual(run.files, [whole.slice(0, -1)]);
    assert.equal(run.left.length, 7);
    assert.deepEqual(await files(), allFiles());
  });
});

describe("too little", () => {
  it("is a file left on a storage that failed: the next run deletes it", async () => {
    const before = await everyRow();
    await archive(anns[2], JUST);
    bucket.refusesToDelete = true;
    const id = idOf(anns[2]);
    assert.deepEqual(await deleteWhatIsDue(), { ...NOTHING, collections: [id], left: [id] });
    const itsOwn = (await files()).filter((file) => file.includes(anns[2].mark) && !picturesOf(anns[2]).includes(file));
    assert.deepEqual(itsOwn, filesOf(anns[2]).filter((file) => file.startsWith(BUCKET)).sort());
    assert.ok(said.some((line) => line.includes(`the files of collection ${id} could not be deleted`)), said.join("\n"));

    // However long it takes, it is not forgotten.
    await later();
    assert.deepEqual(await deleteWhatIsDue(), { ...NOTHING, left: [id] });
    bucket.refusesToDelete = false;
    assert.deepEqual(await deleteWhatIsDue(), { ...NOTHING, files: [id] });
    await assertOnlyGone([anns[2]], before);
  });

  it("is a file on a storage that says it has deleted it and has not", async () => {
    await archive(anns[2], JUST);
    const { deletePrefix } = disk;
    disk.deletePrefix = async () => {};
    try {
      await deleteWhatIsDue();
      await later();
      assert.deepEqual((await deleteWhatIsDue()).left, [idOf(anns[2])]);
    } finally {
      disk.deletePrefix = deletePrefix;
    }
    assert.deepEqual((await deleteWhatIsDue()).files, [idOf(anns[2])]);
  });

  it("is what remains when a run is stopped after its start, or after the rows and before the files", async () => {
    const before = await everyRow();
    // Stopped after the start: nothing is restored any more, and the next run goes on.
    await archive(anns[0], JUST);
    await sql(`update "collection" set "deletionStartedAt" = now() where id = $1`, idOf(anns[0]));
    await deleteAccount(BOB, JUST);
    await sql(`update "user" set "deletionStartedAt" = now() where id = $1`, BOB);
    assert.equal(await closing.restoreCollection(ANN, idOf(anns[0])), false);
    assert.equal(await closing.restoreCollection(BOB, idOf(bobs[0])), false);
    assert.equal(await closing.restoreAccount(BOB), false);

    // And stopped before any file is gone.
    const { deletePrefix } = disk;
    disk.deletePrefix = async () => {
      throw new Error("stopped");
    };
    bucket.refusesToDelete = true;
    const gone = [anns[0], ...bobs];
    try {
      const run = await deleteWhatIsDue();
      assert.deepEqual([run.accounts, run.collections.sort(), run.files], [[BOB], gone.map(idOf).sort(), []]);
    } finally {
      disk.deletePrefix = deletePrefix;
      bucket.refusesToDelete = false;
    }
    assert.deepEqual((await files()).length, allFiles().length - gone.length, "only the parts beside the storages");
    await later();
    assert.deepEqual((await deleteWhatIsDue()).files.sort(), [...gone.map(idOf), ...bobs.map(reportOf)].sort());
    await assertOnlyGone(gone, before);
  });

  it("is a file that something under way wrote after the others were deleted", async () => {
    const before = await everyRow();
    await archive(anns[0], JUST);
    await deleteWhatIsDue();
    const [late] = filesOf(anns[0]);
    await mkdir(path.dirname(late!), { recursive: true });
    await writeFile(late!, "late");
    await later();
    await deleteWhatIsDue();
    await assertOnlyGone([anns[0]], before);
  });

  it("is everybody else's when one cannot be deleted, and that one is finished later", async () => {
    const before = await everyRow();
    await database.client.query(`
      create function isolation.refuse() returns trigger language plpgsql as $$ begin raise exception 'not this one'; end $$;
      create trigger refuse_one before delete on "collection" for each row when (old.id = '${idOf(anns[1])}') execute function isolation.refuse()`);
    try {
      await deleteAccount(ANN, JUST);
      await archive(bobs[2], JUST);
      const run = await deleteWhatIsDue();
      assert.deepEqual(run.accounts, [], "the account waits for its collection");
      assert.deepEqual(run.collections, [idOf(anns[0]), idOf(anns[2]), idOf(bobs[2])]);
      assert.deepEqual(run.left, [idOf(anns[1]), ANN]);
      const rows = await everyRow();
      const whole = (all: readonly string[]) => partsOf(all, [anns[1]])[0]!.rows.length;
      assert.equal(whole(rows), whole(before), "none of its rows is gone");
      const reports = (all: readonly string[]) => all.filter((row) => row.startsWith("feedback_") && row.includes(ANN)).length;
      assert.equal(reports(rows), reports(before), "its reports wait with the account");
      assert.ok(reports(before) > 0);
    } finally {
      await database.client.query(`drop trigger refuse_one on "collection"; drop function isolation.refuse()`);
    }
    await later();
    const run = await deleteWhatIsDue();
    assert.deepEqual([run.accounts, run.collections, run.left], [[ANN], [idOf(anns[1])], []]);
    await later();
    await deleteWhatIsDue();
    await assertOnlyGone([...anns, bobs[2]], before);
  });
});

// The administrator deletes at once and waits for no date. What it leaves, or what comes later, is this
// job's all the same (#3571).
describe("what the administrator deletes from the panel", () => {
  before(() => {
    process.env.ADMIN_EMAILS = `${BOB}@example.com`;
  });
  after(() => {
    delete process.env.ADMIN_EMAILS;
  });

  const unsavedPhotosOf = async (ones: readonly World[]) =>
    (await sql(`select id from "photo_upload" where "collectionId" = any($1)`, ones.map(idOf))).length;

  it("is gone at once with what nobody had saved, and with nothing of anybody else", async () => {
    const before = await everyRow();
    assert.ok((await unsavedPhotosOf([anns[0]])) > 0);
    assert.deepEqual(await panel.deleteCollectionAsAdmin(BOB, idOf(anns[0])), { collections: 1, bytesDeleted: true });
    assert.equal(await unsavedPhotosOf([anns[0]]), 0);
    assert.deepEqual(await files(), allFiles().filter((file) => !filesOf(anns[0]).includes(file)));

    await later();
    assert.deepEqual(await deleteWhatIsDue(), { ...NOTHING, files: [idOf(anns[0])] });
    await assertOnlyGone([anns[0]], before);
  });

  it("is so for an account and each of its collections", async () => {
    const before = await everyRow();
    assert.deepEqual(await panel.deleteAccountAsAdmin(BOB, ANN), { collections: anns.length, bytesDeleted: true });
    assert.equal(await unsavedPhotosOf(anns), 0);
    assert.deepEqual(await files(), bobs.flatMap((one) => [...filesOf(one), ...picturesOf(one)]).sort());

    await later();
    assert.deepEqual((await deleteWhatIsDue()).files.sort(), [...anns.map(idOf), ...anns.map(reportOf)].sort());
    await assertOnlyGone(anns, before);
  });

  it("is finished by the next run when a storage failed", async () => {
    const before = await everyRow();
    bucket.refusesToDelete = true;
    assert.deepEqual(await panel.deleteCollectionAsAdmin(BOB, idOf(anns[1])), { collections: 1, bytesDeleted: false });
    assert.ok((await files()).some((file) => file.includes(anns[1].id("photo_upload"))));
    bucket.refusesToDelete = false;

    await later();
    assert.deepEqual(await deleteWhatIsDue(), { ...NOTHING, files: [idOf(anns[1])] });
    await assertOnlyGone([anns[1]], before);
  });

  it("takes along the photo that somebody was just dropping", async () => {
    const before = await everyRow();
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: "white" } }).png().toBuffer();
    bucket.beforeNextPut = async () => void (await panel.deleteCollectionAsAdmin(BOB, idOf(anns[0])));
    const { id } = await stageUpload(ANN, idOf(anns[0]), { bytes, mime: "image/png" });
    assert.equal(await unsavedPhotosOf([anns[0]]), 1);
    assert.ok((await files()).some((file) => file.includes(id)));

    await later();
    assert.deepEqual(await deleteWhatIsDue(), { ...NOTHING, files: [idOf(anns[0])] });
    await assertOnlyGone([anns[0]], before);
  });

  it("is an account's pictures too when a storage failed: the next run finishes", async () => {
    const before = await everyRow();
    bucket.refusesToDelete = true;
    assert.deepEqual(await panel.deleteAccountAsAdmin(BOB, ANN), { collections: anns.length, bytesDeleted: false });
    assert.ok((await files()).some((file) => anns.flatMap(picturesOf).includes(file)));
    bucket.refusesToDelete = false;

    await later();
    await deleteWhatIsDue();
    await assertOnlyGone(anns, before);
  });

  const REPORT = {
    kind: "problem", message: "just sent", contact: null, route: "/collections", collectionSlug: null, sharedPage: null,
    userAgent: null, viewport: null, language: null, timeZone: null, theme: null, recentErrors: null,
  } as const;

  it("lets no report through that is sent while the account is deleted", async () => {
    const before = await everyRow();
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: "white" } }).png().toBuffer();
    bucket.beforeNextPut = async () => void (await panel.deleteAccountAsAdmin(BOB, ANN));
    await assert.rejects(sendReport({ userId: ANN }, { ...REPORT }, [{ name: "a.png", bytes }]));
    await later();
    await deleteWhatIsDue();
    await assertOnlyGone(anns, before);
  });

  it("waits for a report that is just being stored, and takes it along", async () => {
    const writer = new Client({ connectionString: process.env[OWNER_VARIABLE] ?? process.env.DATABASE_URL });
    await writer.connect();
    try {
      await writer.query("begin");
      await writer.query(
        `insert into "feedback_report" ("id", "updatedAt", "source", "kind", "message", "route", "appVersion", "userId") values ('late-report', now(), 'app', 'idea', 'late', '/', '1', $1)`,
        [ANN]
      );
      const deletion = panel.deleteAccountAsAdmin(BOB, ANN);
      await until("the deletion waits", async () =>
        Number((await sql(`select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`))[0]!.count) === 1
      );
      await writer.query("commit");
      await deletion;
    } finally {
      await writer.end();
    }
    assert.deepEqual(await sql(`select 1 from "feedback_report" where id = 'late-report'`), []);
  });

  it("is one report with its conversation and its pictures, and nothing else", async () => {
    const before = await everyRow();
    const id = reportOf(anns[0]);
    await assert.rejects(deleteReport(ANN, id), /administrator/i);
    assert.deepEqual(await everyRow(), before);

    const ofIt = (row: string) => /^feedback_/.test(row) && row.includes(anns[0].mark);
    assert.equal(before.filter(ofIt).length, 3, "a report, an entry and a picture");
    assert.deepEqual(await deleteReport(BOB, id), { bytesDeleted: true });
    const noted = (row: string) => row.startsWith("deleted_feedback_files ");
    assert.deepEqual((await everyRow()).filter((row) => !noted(row)), before.filter((row) => !ofIt(row)));
    assert.deepEqual(await files(), allFiles().filter((file) => !picturesOf(anns[0]).includes(file)));
    await assert.rejects(deleteReport(BOB, id), /no longer exists/);

    // Whatever was on its way to a storage meanwhile goes with the next run.
    const [late] = picturesOf(anns[0]);
    await mkdir(path.dirname(late!), { recursive: true });
    await writeFile(late!, "late");
    await later();
    assert.deepEqual(await deleteWhatIsDue(), { ...NOTHING, files: [id] });
    assert.deepEqual(await everyRow(), before.filter((row) => !ofIt(row)));
    assert.deepEqual(await files(), allFiles().filter((file) => !picturesOf(anns[0]).includes(file)));
  });

  it("is one report whose storage failed, once it answers again", async () => {
    const id = reportOf(anns[1]);
    bucket.refusesToDelete = true;
    assert.deepEqual(await deleteReport(BOB, id), { bytesDeleted: false });
    await later();
    assert.deepEqual(await deleteWhatIsDue(), { ...NOTHING, left: [id] });
    bucket.refusesToDelete = false;
    assert.deepEqual(await deleteWhatIsDue(), { ...NOTHING, files: [id] });
    assert.deepEqual(await files(), allFiles().filter((file) => !picturesOf(anns[1]).includes(file)));
  });

  it("is no picture of a report that is there, and none that an address cut short could stand for", async () => {
    const folder = `feedback/${bobs[0].id("feedback_attachment")}`;
    const wrong = { "report-gone-1": "feedback", "report-gone-2": "feedback/", "report-gone-3": "feedback/bobs", "report-gone-4": `${folder}/..`, "report-gone-5": idOf(bobs[0]), "report-gone-6": "" };
    for (const [id, at] of [[reportOf(bobs[0]), folder], ...Object.entries(wrong)]) {
      await sql(`insert into "deleted_feedback_files" ("feedbackReportId", "folders", "rowsDeletedAt") values ($1, $2, now() - interval '1 day')`, id, [at]);
    }
    assert.deepEqual((await deleteWhatIsDue()).files, []);
    assert.deepEqual(await files(), allFiles());
  });
});
