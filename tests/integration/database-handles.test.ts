import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { MailProvider } from "../../src/lib/mail/provider";
import { createMigratedDatabase, type MigratedDatabase } from "./isolation/restricted-role";
import { addPeople, fillWorld, secretOf, sha256, worldOf, OTHER_MARK, OWN_MARK } from "./isolation/world";

// **The handles, and the code that has been moved to them, on a connection the policies bind** (#3462,
// ADR-0095 decision 5). The rest of the suite runs as the owner of the tables, whom no policy binds,
// so it would not notice code that forgot to say whom it acts for. Here the app's own client connects
// as the restricted role: what is not said is not there.
//
// The database was made by `pnpm migrate` for an account that is no superuser, and nobody but the two
// accounts may connect to it (`isolation/restricted-role.ts`).

const own = worldOf(OWN_MARK);
const other = worldOf(OTHER_MARK);
const mine = own.id("collection");
const theirs = other.id("collection");

let database: MigratedDatabase;
let db: typeof import("./owner-db");
let handles: typeof import("../../src/lib/db-handles");

/** A value as the superuser reads it: whatever a handle did or did not do. */
async function value<T>(sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await database.client.query(sql, params);
  return Object.values(rows[0])[0] as T;
}

const blocked = /row-level security policy/;

before(async () => {
  database = await createMigratedDatabase("handles");
  await addPeople(database.client, [own.userId, other.userId]);
  for (const world of [own, other]) await fillWorld(database.client, world);
  process.env.DATABASE_URL = database.installationUrl;
  process.env.STAMPORAMA_BACKGROUND_JOBS = "off";
  db = await import("./owner-db");
  handles = await import("../../src/lib/db-handles");
});

after(async () => {
  await db?.prisma.$disconnect();
  await database?.drop();
});

describe("the restricted role", () => {
  it("reads and writes rows, and nothing beyond", async () => {
    const { prisma } = db;
    assert.equal(await prisma.user.count(), 2, "the installation's own tables have no policy");
    for (const statement of [
      `truncate "lease"`,
      `drop table "lease"`,
      `alter table "collection" disable row level security`,
      `create table made_up (id int)`,
      `delete from "_prisma_migrations"`,
    ]) {
      await assert.rejects(prisma.$executeRawUnsafe(statement), /permission denied|must be owner/, statement);
    }
  });

  it("is what the app needs to be ready and to share the background work", async () => {
    const { checkReadiness } = await import("../../src/lib/platform/health");
    assert.deepEqual(await checkReadiness(), { ready: true });

    const { backgroundWorkLease, leaseStore } = await import("../../src/lib/platform/leases");
    const shared = backgroundWorkLease("made-up-together");
    const joined = await shared.take();
    assert.ok("term" in joined);
    assert.equal(await shared.renew(joined.term), true);
    await shared.giveBack(joined.term);

    const lease = leaseStore("made-up", { holder: "one" });
    const taken = await lease.take();
    assert.ok("term" in taken);
    assert.equal(await lease.renew(taken.term), true);
    assert.ok("heldForMs" in (await leaseStore("made-up", { holder: "two" }).take()));
    await lease.giveBack(taken.term);

    const { databaseWakeups } = await import("../../src/lib/platform/wakeups");
    const wakeups = databaseWakeups({ channel: "made_up" });
    let stop = () => {};
    const heard = await new Promise<string>((resolve) => {
      stop = wakeups.listen((queue) => {
        // `null` is "listening now": whatever was queued before is looked for.
        if (queue === null) void wakeups.send("a queue");
        else resolve(queue);
      });
    });
    stop();
    assert.equal(heard, "a queue");
  });
});

describe("the handles", () => {
  it("reach nothing without one", async () => {
    const { prisma } = db;
    assert.equal(await prisma.collection.count(), 0);
    assert.equal((await prisma.listPreset.updateMany({ data: { name: "x" } })).count, 0);
    assert.equal((await prisma.mailMessage.deleteMany()).count, 0);
    await assert.rejects(prisma.listPreset.create({ data: { collectionId: mine, list: "stamps", name: "x", view: {}, refs: [], labels: {} } }), blocked);
  });

  it("act for one collection", async () => {
    const scoped = handles.collectionDb(mine);
    assert.deepEqual(await scoped.collection.findMany({ select: { id: true } }), [{ id: mine }]);
    assert.equal(await scoped.sidebarPin.count({ where: { collectionId: theirs } }), 0);
    assert.equal((await scoped.sidebarPin.updateMany({ where: { collectionId: theirs }, data: { label: "x" } })).count, 0);
    assert.equal((await scoped.mailMessage.deleteMany({ where: { collectionId: theirs } })).count, 0);
    await assert.rejects(scoped.collection.update({ where: { id: theirs }, data: { name: "x" } }), { code: "P2025" });
    await assert.rejects(scoped.sidebarPin.create({ data: { collectionId: theirs, kind: "screen", target: "x", href: "/", position: 9 } }), blocked);
    await assert.rejects(scoped.listPreset.updateMany({ data: { collectionId: theirs } }), blocked);
    const [{ count }] = await scoped.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS "count" FROM "mail_message" WHERE "collectionId" = ${theirs}`;
    assert.equal(count, 0);
    // Of a table where both collections have rows, only its own.
    const usage = await scoped.aiUsage.groupBy({ by: ["collectionId"] });
    assert.deepEqual(usage.map((row) => row.collectionId), [mine]);
    assert.notEqual(await value("select count(*)::int from ai_usage where \"collectionId\" = $1", [theirs]), 0);
  });

  it("run several operations as one", async () => {
    const scoped = handles.collectionDb(mine);
    const before = await value("select name from collection where id = $1", [mine]);
    await assert.rejects(
      scoped.$transaction(async (tx) => {
        await tx.collection.update({ where: { id: mine }, data: { name: "undone" } });
        assert.equal((await tx.collection.findUniqueOrThrow({ where: { id: mine } })).name, "undone");
        assert.equal(await tx.collection.count(), 1);
        throw new Error("on purpose");
      }),
      /on purpose/
    );
    assert.equal(await value("select name from collection where id = $1", [mine]), before);
  });

  it("trim typed text as `prisma` does", async () => {
    const scoped = handles.collectionDb(mine);
    const data = { collectionId: mine, list: "stamps", view: {}, refs: [], labels: {} };
    const { id } = await scoped.listPreset.create({ data: { ...data, name: "  Alone  " } });
    assert.equal(await value("select name from list_preset where id = $1", [id]), "Alone");
    await scoped.$transaction((tx) => tx.listPreset.update({ where: { id }, data: { name: "  Together  " } }));
    assert.equal(await value("select name from list_preset where id = $1", [id]), "Together");
    await scoped.listPreset.delete({ where: { id } });
  });

  it("compare two columns of a row", async () => {
    const lots = handles.collectionDb(mine).auctionLot;
    const all = await lots.findMany({ select: { id: true, auctionSaleId: true } });
    assert.ok(all.length > 0);
    assert.equal(await lots.count({ where: { id: { equals: lots.fields.id } } }), all.length);
    assert.equal(await lots.count({ where: { id: { equals: lots.fields.auctionSaleId } } }), 0);
  });

  // Prisma joins the `findUnique` calls of one moment into one statement, whoever made them.
  it("answer each caller for its own collection when they ask at the same moment", async () => {
    const ask = async (scope: string, id: string) =>
      (await handles.collectionDb(scope).collection.findUnique({ where: { id }, select: { id: true } }))?.id ?? null;
    const asked = Array.from({ length: 12 }, () => [ask(mine, mine), ask(theirs, theirs), ask(mine, theirs), ask(theirs, mine)]).flat();
    const answers = await Promise.all(asked);
    answers.forEach((answer, i) => assert.equal(answer, [mine, theirs, null, null][i % 4], `answer ${i}`));
  });

  it("leave nothing on the connection for whoever gets it next", async () => {
    await Promise.all(Array.from({ length: 20 }, () => handles.collectionDb(mine).collection.count()));
    await assert.rejects(handles.collectionDb(mine).$queryRawUnsafe("select no_such_column"));
    const settings = await Promise.all(
      Array.from({ length: 20 }, () => db.prisma.$queryRaw<{ left: string | null }[]>`SELECT current_setting('stamporama.collection_id', true) AS "left"`)
    );
    assert.deepEqual(settings.flat().filter(({ left }) => left), []);
    assert.equal(await db.prisma.collection.count(), 0);
  });

  it("do not have PostgreSQL compile their queries, and leave that to the server for the rest", async () => {
    const jit = `select current_setting('jit') as now, reset_val as "ofTheServer" from pg_settings where name = 'jit'`;
    type Jit = { now: string; ofTheServer: string }[];
    assert.equal((await handles.collectionDb(mine).$queryRawUnsafe<Jit>(jit))[0].now, "off");
    await handles.collectionDb(mine).$transaction(async (tx) => assert.equal((await tx.$queryRawUnsafe<Jit>(jit))[0].now, "off"));
    const [{ now, ofTheServer }] = await db.prisma.$queryRawUnsafe<Jit>(jit);
    assert.equal(now, ofTheServer);
  });

  it("read one person's own collections, and write nothing", async () => {
    const person = handles.personDb(own.userId);
    assert.deepEqual(await person.collection.findMany({ select: { id: true } }), [{ id: mine }]);
    assert.equal(await person.collection.findUnique({ where: { id: theirs } }), null);
    // @ts-expect-error -- a way through only reads
    assert.equal((await person.collection.updateMany({ data: { name: "x" } })).count, 0);
    // @ts-expect-error -- and only what its policies show
    assert.equal(await person.sidebarPin.count(), 0);
  });

  it("read the reports a person has sent about the app, and remove none (#3638)", async () => {
    const person = handles.personDb(own.userId);
    const reports = await person.feedbackReport.findMany({ include: { attachments: true } });
    assert.deepEqual(reports.map(({ userId }) => userId), [own.userId]);
    assert.equal(reports[0].attachments.length, 1);
    assert.equal(await person.feedbackAttachment.count(), 1);
    assert.equal(await value("select count(*)::int from feedback_report"), 2);
    // @ts-expect-error -- a report is never removed here
    assert.equal((await person.feedbackReport.deleteMany()).count, 0);
  });

  it("add to the conversation about a person's own reports, in their own name (#3639)", async () => {
    const person = handles.personDb(own.userId);
    const [report] = await person.feedbackReport.findMany({ select: { id: true } });
    const other = await value<string>("select id from feedback_report where \"userId\" <> $1", [own.userId]);
    const added = (feedbackReportId: string, author: string) =>
      person.feedbackComment.createMany({ data: { feedbackReportId, author, message: "Added" } });

    assert.equal(await person.feedbackComment.count(), 1);
    await added(report.id, "reporter");
    assert.equal(await person.feedbackComment.count(), 2);
    await assert.rejects(added(report.id, "support"), /row-level security/, "as the administration");
    await assert.rejects(added(other, "reporter"), /row-level security/, "about somebody else's report");
    assert.equal(await value("select count(*)::int from feedback_comment"), 3);
    // @ts-expect-error -- what was written stays
    assert.equal((await person.feedbackComment.updateMany({ data: { message: "x" } })).count, 0);
    // @ts-expect-error -- and is not removed
    assert.equal((await person.feedbackComment.deleteMany()).count, 0);

    // What an answer does to the report, and to theirs alone.
    assert.equal((await person.feedbackReport.updateMany({ data: { status: "triaged" } })).count, 1);
    assert.equal(await value("select status from feedback_report where id = $1", [other]), "new");
    await assert.rejects(person.feedbackReport.updateMany({ data: { userId: null } }), /row-level security/, "given away");
  });

  it("read across collections for a named task, and write nothing", async () => {
    const both = [theirs, mine];
    const work = handles.instanceTaskDb("background_work");
    const ids = async (rows: Promise<{ id: string }[]>) => (await rows).map(({ id }) => id).sort();
    assert.deepEqual(await ids(work.collection.findMany({ select: { id: true } })), both);
    assert.equal(await work.mailMessage.count(), await value("select count(*)::int from mail_message"));
    // A run of the photo queue says which collection to make the photos for (#3468).
    const runs = await work.offerPhotoGeneration.findMany({ select: { collectionId: true } });
    assert.equal(runs.length, await value("select count(*)::int from offer_photo_generation"));
    assert.deepEqual([...new Set(runs.map((run) => run.collectionId))].sort(), both);
    assert.deepEqual(await ids(handles.instanceTaskDb("administration").collection.findMany({ select: { id: true } })), both);
    // @ts-expect-error -- the administrator's lists have no mail in them
    assert.equal(await handles.instanceTaskDb("administration").mailMessage.count(), 0);
    // @ts-expect-error -- the work itself is done acting for its collection
    assert.equal((await work.mailMessage.deleteMany()).count, 0);
    // @ts-expect-error -- not a task
    assert.equal(await handles.instanceTaskDb("anything").collection.count(), 0);
  });

  it("read the one row that belongs to a secret, which says the collection, and write nothing", async () => {
    const hash = sha256(secretOf(own, "specification"));
    const link = handles.credentialDb(hash);
    const read = { select: { collectionId: true, offerId: true } } as const;
    assert.deepEqual(await link.offerSpecificationShareToken.findMany(read), [{ collectionId: mine, offerId: own.id("offer.preparing") }]);
    // A buyer's links of a sale and a proposal, and the record of a link, which a replaced one leaves (#3469); a
    // trading partner's (#3470).
    const sale = handles.credentialDb(sha256(secretOf(own, "sale")));
    assert.deepEqual(await sale.saleShareToken.findMany({ select: { collectionId: true, saleId: true } }), [{ collectionId: mine, saleId: own.id("sale") }]);
    assert.equal(await sale.proposalShareToken.count(), 0);
    const proposal = handles.credentialDb(sha256(secretOf(own, "proposal")));
    assert.deepEqual(await proposal.proposalShareToken.findMany({ select: { collectionId: true, proposalId: true } }), [{ collectionId: mine, proposalId: own.id("proposal") }]);
    assert.equal(await proposal.saleShareToken.count(), 0);
    const trade = handles.credentialDb(sha256(secretOf(own, "trade")));
    assert.deepEqual(await trade.tradeShareToken.findMany({ select: { collectionId: true, tradeId: true } }), [{ collectionId: mine, tradeId: own.id("trade") }]);
    const recorded = await value(`select "tokenHash" from share_link where "collectionId" = '${mine}' limit 1`);
    assert.deepEqual(await handles.credentialDb(recorded as string).shareLink.findMany({ select: { collectionId: true } }), [{ collectionId: mine }]);
    const theirHash = sha256(secretOf(other, "specification"));
    assert.equal(await link.offerSpecificationShareToken.findUnique({ where: { tokenHash: theirHash }, ...read }), null);
    assert.equal(await handles.credentialDb("a hash").offerSpecificationShareToken.count(), 0);
    // @ts-expect-error -- what the link is for is read acting for its collection
    assert.equal(await link.offer.count(), 0);
    // @ts-expect-error -- a way through only reads
    assert.equal((await link.offerSpecificationShareToken.deleteMany()).count, 0);
  });

  it("refuse what would act for nobody, or not in one transaction", async () => {
    assert.throws(() => handles.collectionDb(""), /needs a value/);
    assert.throws(() => handles.personDb(""), /needs a value/);
    // @ts-expect-error -- a list of queries is made before the transaction it should run in
    assert.throws(() => handles.collectionDb(mine).$transaction([]), /takes a function/);
    assert.equal(typeof (await handles.collectionDb(mine)).collection.count, "function", "an async function may return a handle");
  });
});

describe("the code that says whom it acts for", () => {
  it("finds and makes a person's collections", async () => {
    const { getCollectionBySlug, getCollectionsByOwner } = await import("../../src/lib/shell/collection-access");
    const { createCollection } = await import("../../src/lib/shell/collection-setup");
    assert.deepEqual((await getCollectionsByOwner(own.userId)).map(({ id }) => id), [mine]);
    assert.equal((await getCollectionBySlug(own.userId, `${own.mark}-slug`))?.id, mine);
    assert.equal(await getCollectionBySlug(own.userId, `${other.mark}-slug`), null);

    const made = await createCollection(own.userId, " A second one ", "EUR");
    assert.equal(made.name, "A second one");
    assert.equal((await getCollectionBySlug(own.userId, made.slug))?.id, made.id);
    // The trigger that numbers a stamp counts on in the collection's row.
    const numbers: number[] = [];
    for (const name of ["First", "Second"]) {
      const stamp = await handles.collectionDb(made.id).stamp.create({ data: { collectionId: made.id, name }, select: { stampNo: true } });
      numbers.push(stamp.stampNo);
    }
    assert.deepEqual(numbers, [1, 2]);
    assert.equal(await value(`select "nextStampNo" from collection where id = $1`, [made.id]), 3);
  });

  // A collection of their own is what lets a person of an external provider in (#3479, ADR-0096): not
  // seeing it would refuse everybody.
  it("knows at sign-in that a person has a collection here", async () => {
    const { checkAdmission } = await import("../../src/lib/auth-admission");
    const { EXTERNAL_PROVIDER_ID, externalAccountKey } = await import("../../src/lib/auth-source");
    const arrival = { issuer: "https://accounts.example.test", subject: "42", email: "42@example.com", emailVerified: true };
    const now = { createdAt: new Date(), updatedAt: new Date() };
    const newcomer = await db.prisma.user.create({
      data: { id: "without-one", name: "Without one", email: arrival.email, emailVerified: true, ...now },
    });
    const account = await db.prisma.account.create({
      data: {
        id: "arrival",
        providerId: EXTERNAL_PROVIDER_ID,
        accountId: externalAccountKey(arrival.issuer, arrival.subject),
        userId: own.userId,
        ...now,
      },
    });
    const noGrant = async () => null;
    assert.equal((await checkAdmission(arrival, noGrant)).admission.admitted, true);
    await db.prisma.account.update({ where: { id: account.id }, data: { userId: newcomer.id } });
    assert.deepEqual((await checkAdmission(arrival, noGrant)).admission, { admitted: false, reason: "no-collection" });
    await db.prisma.user.delete({ where: { id: newcomer.id } });
  });

  it("finds the collections a provider's access token reaches", async (t) => {
    const { OidcProvider } = await import("./fixtures/oidc-provider");
    const { personOfToken } = await import("../../src/lib/auth-tokens");
    const { EXTERNAL_PROVIDER_ID, externalAccountKey } = await import("../../src/lib/auth-source");
    const issuing = new OidcProvider();
    await issuing.start();
    t.after(() => issuing.stop());
    const { issuer, clientId, clientSecret } = issuing;
    const publicUrl = "https://stamps.example.test";
    const provider = { issuer, clientId, clientSecret, publicUrl, accountUrl: issuer, newCollectionUrl: null, collectionsUrl: null, apiAudience: null };
    const now = { createdAt: new Date(), updatedAt: new Date() };
    await db.prisma.account.create({
      data: { id: "token", providerId: EXTERNAL_PROVIDER_ID, accountId: externalAccountKey(issuer, "43"), userId: own.userId, ...now },
    });
    const iat = Math.floor(Date.now() / 1000);
    const token = await issuing.sign("at+jwt", {
      iss: issuer,
      aud: `${publicUrl}/api/mcp`,
      sub: "43",
      iat,
      exp: iat + 60,
      stamporama_collections: "*",
      stamporama_access: "read-only",
    });
    const person = await personOfToken(provider, token, "mcp");
    assert.equal(person?.userId, own.userId);
    assert.ok(person.collections.some(({ id }) => id === mine));
    assert.ok(person.collections.every(({ id }) => id !== theirs));
  });

  it("keeps a collection's pins, presets and chosen areas", async () => {
    const pins = await import("../../src/lib/sidebar-pins");
    const presets = await import("../../src/lib/list-presets");
    const areas = await import("../../src/lib/overview-areas");

    const pinned = await pins.listSidebarPins(own.userId, mine);
    assert.equal(pinned.length, 2);
    await pins.reorderSidebarPins(own.userId, mine, pinned.map(({ id }) => id).reverse());
    assert.deepEqual((await pins.listSidebarPins(own.userId, mine)).map(({ id }) => id), pinned.map(({ id }) => id).reverse());
    await assert.rejects(pins.listSidebarPins(own.userId, theirs));

    const { id } = await presets.createListPreset(own.userId, mine, "stamps", { name: "Mine", view: {}, refs: [] });
    await presets.renameListPreset(own.userId, mine, id, "Renamed");
    assert.ok((await presets.listListPresets(own.userId, mine, "stamps")).some((preset) => preset.name === "Renamed"));
    await presets.deleteListPreset(own.userId, mine, id);
    await assert.rejects(presets.deleteListPreset(own.userId, mine, other.id("list_preset")), /not found/);
    assert.equal(await value("select count(*)::int from list_preset where id = $1", [other.id("list_preset")]), 1);

    const area = own.id("collection_area");
    assert.deepEqual(await areas.saveOverviewAreaIds(own.userId, mine, [area]), [area]);
    assert.deepEqual(await areas.getOverviewAreaIds(own.userId, mine), [area]);
  });

  it("sends queued mail of every collection, each for its own", async () => {
    Object.assign(process.env, { STAMPORAMA_MAIL_PROVIDER: "resend", STAMPORAMA_RESEND_API_KEY: "re_test", STAMPORAMA_RESEND_FROM: "stamps@example.com" });
    const mail = await import("../../src/lib/mail/messages");
    await database.client.query("delete from mail_message");
    for (const collectionId of [mine, theirs]) await mail.enqueueMail(collectionId, { type: "auction-reminder", subject: "Subject", text: "Text" });
    const sent: string[] = [];
    const provider: MailProvider = {
      label: "Fake",
      from: "stamps@example.com",
      async send({ to }) {
        sent.push(to);
        return { id: `sent-${sent.length}` };
      },
    };
    const { mailQueue } = await import("../../src/lib/mail/worker");
    const { putJobsBack, takeJob } = await import("./fixtures/queue-by-hand");
    assert.ok(await takeJob(mailQueue, mine));
    assert.equal(await putJobsBack(mailQueue, {}), 1, "one left behind by a process that stopped");
    for (const { collectionId } of await mailQueue.waiting({})) {
      const next = await takeJob(mailQueue, collectionId);
      assert.ok(next);
      assert.equal(await mail.attemptMail(next, provider), "sent");
    }
    assert.deepEqual(sent.sort(), [other, own].map(({ userId }) => `${userId}@example.com`));

    const failed = await mail.enqueueMail(mine, { type: "auction-reminder", subject: "Subject", text: "Text" });
    await database.client.query(`update mail_message set status = 'failed', "failedAt" = now() where id = $1`, [failed]);
    assert.equal((await mail.getMailSettings(own.userId, mine)).unseenFailures, 1);
    assert.equal((await mail.unseenFailedMail(own.userId, mine, 5)).total, 1);
    assert.equal(await mail.markFailedMailSeen(other.userId, theirs), 0);
    assert.equal(await mail.markFailedMailSeen(own.userId, mine), 1);
    await assert.rejects(mail.getMailSettings(own.userId, theirs), /not found/);
  });

  it("goes past a collection that is closed while a pass over all of them is under way (#3716)", async (t) => {
    const prisma = (await import("../../src/lib/db")).clientAt(database.url);
    t.after(() => prisma.$disconnect());
    const pair = ["passed-one", "passed-two"];
    for (const id of pair) {
      await prisma.collection.create({ data: { id, slug: id, name: id, baseCurrency: "EUR", ownerId: own.userId } });
      const upload = { collectionId: id, storageBackend: "filesystem", mime: "image/png", width: 1, height: 1, sizeBytes: 1 };
      await prisma.photoUpload.create({ data: { ...upload, storageKey: `staging/${id}`, createdAt: new Date(0) } });
    }
    const left = async () => (await prisma.photoUpload.findMany({ where: { collectionId: { in: pair } } })).map((row) => row.collectionId);

    const { getStorage } = await import("../../src/lib/storage");
    const { gcStaleUploads } = await import("../../src/lib/photos");
    // The pass has its list by the time it deletes a file, so whichever of the two comes second is closed by then.
    let second: string | undefined;
    t.mock.method(getStorage("filesystem"), "delete", async (key: string) => {
      const first = pair.find((id) => key.includes(id));
      if (!first || second) return;
      second = pair.find((id) => id !== first)!;
      await prisma.collection.update({ where: { id: second }, data: { archivedAt: new Date() } });
    });
    await gcStaleUploads();
    assert.ok(second);
    assert.deepEqual(await left(), [second], "nobody acts for the closed one");

    // The sweep of card scans goes over all of them too; the other files sweep their own collection only.
    const { gcStaleScanUploads } = await import("../../src/lib/scan-uploads");
    const scans = { id: { in: [own, other].map((world) => world.id("scan_upload.received")) } };
    assert.equal((await prisma.scanUpload.updateMany({ where: scans, data: { updatedAt: new Date(0) } })).count, 2);
    await gcStaleScanUploads();
    assert.equal(await prisma.scanUpload.count({ where: scans }), 0);

    const seen: string[] = [];
    await handles.forEachNotClosed([mine, second, theirs], async (id) => {
      await handles.collectionDb(id).collection.findUniqueOrThrow({ where: { id } });
      seen.push(id);
    });
    assert.deepEqual(seen, [mine, theirs]);
    await assert.rejects(
      handles.forEachNotClosed([mine, theirs], async (id) => {
        throw new Error(`Not ${id}`);
      }),
      new RegExp(`Not ${mine}`),
      "any other error ends it"
    );
    await prisma.collection.deleteMany({ where: { id: { in: pair } } });
  });

  // The lists, the search and the overview act for their collection too, but ask modules that still
  // wait for the rest, and those say nothing yet: each is tried here once its module has been moved.
  it("finds what a short number names", async () => {
    const { resolveQuickJump } = await import("../../src/lib/quick-jump-server");
    const itemNo = await value<number>(`select "itemNo" from item where id = $1`, [own.id("item")]);
    assert.ok(await resolveQuickJump(own.userId, mine, { entity: "item", no: itemNo }));
    assert.equal(await resolveQuickJump(own.userId, theirs, { entity: "item", no: itemNo }), null);
  });
});
