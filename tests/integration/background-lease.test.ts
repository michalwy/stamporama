import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { keepLease, type LeaseKeeper, type LeaseTimes } from "../../src/lib/platform/lease-keeper";
import { backgroundWorkLease, countProcessesAtWork, leaseStore } from "../../src/lib/platform/leases";
import type { BackgroundProcessOptions } from "./fixtures/background-process";
import { cuttableDatabase, until, wait, Worker } from "./fixtures/background-workers";

// The lease of the background work (#3450, #3533; ADR-0094 decision 6, ADR-0097 decision 7) and the work
// that processes share under it (#3538), with what only a database and real processes can prove: that of
// several asking at once one gets a lease, that the ones that share the work hold theirs together and keep an
// older version out, and that a mail queue and a scheduled pass go on, each thing done once, when one of two
// processes is killed, stopped, standing still or cut off from the database. The rules in between, on a
// clock of their own, are the unit suite's (`lease-keeper.test.ts`, `background-jobs.test.ts`).

const stamp = `${Date.now()}-${process.pid}`;

/** A lease nobody else asks for. */
const leaseName = (what: string) => `test-${what}-${stamp}`;
const leaseRow = (name: string) => prisma.lease.findUniqueOrThrow({ where: { name } });

after(async () => {
  await prisma.lease.deleteMany({ where: { name: { contains: stamp } } });
});

describe("a lease in the database (#3450)", () => {
  it("goes to one of many that ask at once, and says to the rest how long it is taken for", async () => {
    const name = leaseName("race");
    const stores = Array.from({ length: 8 }, (_, i) => leaseStore(name, { holder: `h${i}`, lastsMs: 60_000 }));
    const answers = await Promise.all(stores.map((store) => store.take()));
    assert.equal(answers.filter((answer) => "term" in answer).length, 1);
    for (const answer of answers) {
      if ("heldForMs" in answer) assert.ok(Math.abs(answer.heldForMs - 60_000) < 5_000);
    }
    const winner = answers.findIndex((answer) => "term" in answer);
    assert.equal((await leaseRow(name)).holder, `h${winner}`);
  });

  it("is renewed by its holder in its term only, and only until its time is up", async () => {
    const name = leaseName("renew");
    const mine = leaseStore(name, { holder: "me", lastsMs: 400 });
    const other = leaseStore(name, { holder: "other", lastsMs: 60_000 });
    assert.deepEqual(await mine.take(), { term: 1 });
    const { endsAt } = await leaseRow(name);
    assert.equal(await mine.renew(1), true);
    assert.ok((await leaseRow(name)).endsAt > endsAt);
    assert.equal(await other.renew(1), false);
    assert.equal(await mine.renew(2), false);
    await wait(450);
    assert.equal(await mine.renew(1), false, "nobody took it meanwhile, but its time was up");
    assert.deepEqual(await other.take(), { term: 2 });
    assert.equal(await mine.renew(1), false);
  });

  it("is free the moment it is given back, by its holder in its term only", async () => {
    const name = leaseName("back");
    const mine = leaseStore(name, { holder: "me", lastsMs: 60_000 });
    const other = leaseStore(name, { holder: "other", lastsMs: 60_000 });
    await mine.take();
    await other.giveBack(1);
    await mine.giveBack(7);
    assert.ok("heldForMs" in (await other.take()));
    await mine.giveBack(1);
    assert.deepEqual(await other.take(), { term: 2 });
    await mine.giveBack(1);
    assert.equal(await other.renew(2), true, "a late word from the last holder changes nothing");
  });

  it("is its holder's to take anew without a wait, in a new term", async () => {
    const name = leaseName("anew");
    const mine = leaseStore(name, { holder: "me", lastsMs: 60_000 });
    assert.deepEqual(await mine.take(), { term: 1 });
    assert.deepEqual(await mine.take(), { term: 2 });
    assert.equal(await mine.renew(1), false);
    assert.equal(await mine.renew(2), true);
  });
});

describe("a lease that processes hold together (#3533)", () => {
  /** One process's way to the shared lease. */
  const sharing = (name: string, process: string, generation = 1, lastsMs = 60_000) =>
    backgroundWorkLease(name, { process, generation, lastsMs });
  const present = async (name: string) =>
    (await prisma.lease.findMany({ where: { name: { startsWith: `${name}/` } }, orderBy: { name: "asc" } })).map((row) =>
      row.name.slice(name.length)
    );

  it("goes to all that ask at once, in one term, each of them written down", async () => {
    const name = leaseName("together");
    const processes = Array.from({ length: 8 }, (_, i) => `p${i}`);
    const answers = await Promise.all(processes.map((process) => sharing(name, process).take()));
    assert.deepEqual(answers, processes.map(() => ({ term: 1 })));
    assert.equal((await leaseRow(name)).holder, "shared:1");
    assert.deepEqual(await present(name), processes.map((process) => `/process/${process}`));
    const renewed = await Promise.all(processes.map((process) => sharing(name, process).renew(1)));
    assert.ok(renewed.every((held) => held));
  });

  it("is another version's to wait for until the last of them gives it back, and the other way round", async () => {
    const name = leaseName("versions");
    const [a, b] = [sharing(name, "a"), sharing(name, "b")];
    const older = leaseStore(name, { holder: "a-process", lastsMs: 60_000 });
    const younger = sharing(name, "c", 2);
    await a.take();
    await b.take();
    for (const other of [older, younger]) assert.ok("heldForMs" in (await other.take()));
    await a.giveBack(1);
    assert.equal(await a.renew(1), false, "one that gave it back is not there any more");
    for (const other of [older, younger]) assert.ok("heldForMs" in (await other.take()));
    await b.giveBack(1);
    assert.deepEqual(await present(name), []);

    assert.deepEqual(await older.take(), { term: 2 });
    assert.ok("heldForMs" in (await a.take()));
    assert.deepEqual(await present(name), [], "one that waits is not there");
    await older.giveBack(2);
    assert.deepEqual(await younger.take(), { term: 3 });
    assert.ok("heldForMs" in (await a.take()));
  });

  it("is ended by the last of many that stop at once, each time", async () => {
    for (let round = 0; round < 10; round += 1) {
      const name = leaseName(`all-stop-${round}`);
      const processes = Array.from({ length: 6 }, (_, i) => sharing(name, `p${i}`));
      await Promise.all(processes.map((process) => process.take()));
      await Promise.all(processes.map((process) => process.giveBack(1)));
      assert.deepEqual(await leaseStore(name, { holder: "older" }).take(), { term: 2 });
    }
  });

  it("is not ended under one that comes as the last one goes", async () => {
    for (let round = 0; round < 20; round += 1) {
      const name = leaseName(`crossing-${round}`);
      const [goes, comes] = [sharing(name, "goes"), sharing(name, "comes")];
      await goes.take();
      const [, answer] = await Promise.all([goes.giveBack(1), comes.take()]);
      assert.ok("term" in answer);
      assert.equal(await comes.renew(answer.term), true);
      assert.ok("heldForMs" in (await leaseStore(name, { holder: "older" }).take()));
    }
  });

  it("tells how many processes are at work: those that share it, and a killed one no longer", async () => {
    const name = leaseName("counted");
    assert.equal(await countProcessesAtWork(name), 0);
    const [a, b, killed] = [sharing(name, "a"), sharing(name, "b"), sharing(name, "killed", 1, 300)];
    for (const process of [a, b, killed]) await process.take();
    assert.equal(await countProcessesAtWork(name), 3);
    await a.giveBack(1);
    await wait(350);
    assert.equal(await countProcessesAtWork(name), 1);
  });

  it("ends by itself after a kill, whatever the killed one left written", async () => {
    const name = leaseName("last-killed");
    const [killed, last] = [sharing(name, "killed", 1, 300), sharing(name, "last", 1, 300)];
    await killed.take();
    await last.take();
    await wait(200);
    assert.equal(await last.renew(1), true);
    await wait(200);
    await last.giveBack(1);
    assert.deepEqual(await leaseStore(name, { holder: "older" }).take(), { term: 2 }, "at once, by the one left");
  });
});

describe("two processes on one database (#3450)", { concurrency: 3 }, () => {
  const userId = `test-user-lease-${stamp}`;
  const workers: Worker[] = [];
  const olderOnes: LeaseKeeper[] = [];
  /** How many processes hold the shared lease. */
  const sharingOf = (lease: string) => prisma.lease.count({ where: { name: { startsWith: `${lease}/process/` } } });

  before(async () => {
    const at = new Date();
    await prisma.user.create({
      data: { id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, createdAt: at, updatedAt: at },
    });
  });

  after(async () => {
    await Promise.all([...workers.map((worker) => worker.end()), ...olderOnes.map((older) => older.stop())]);
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  /** Short enough for a test, and the rules of the real ones: renewed thrice, stopped before the end. */
  const TIMES: LeaseTimes = { lastsMs: 3_000, renewEveryMs: 800, askEveryMs: 100, stopBeforeEndMs: 700 };

  /** A collection with its own mail queue and its own lease, and processes to work it. */
  async function setUp(
    what: string,
    { times = TIMES, sendMs = 30, pass }: Partial<Pick<BackgroundProcessOptions, "times" | "sendMs" | "pass">> = {}
  ) {
    const collection = await prisma.collection.create({
      data: { slug: `lease-${what}-${stamp}`, name: what, baseCurrency: "EUR", ownerId: userId },
    });
    const collectionId = collection.id;
    const lease = leaseName(what);
    return {
      lease,
      claimOn: (id: string) => leaseRow(`job/mail-worker/${collectionId}/${id}`),
      async queue(count: number): Promise<string[]> {
        const rows = await prisma.mailMessage.createManyAndReturn({
          data: Array.from({ length: count }, (_, i) => ({ collectionId, subject: `m${i}`, text: "t" })),
          select: { id: true },
        });
        return rows.map((row) => row.id);
      },
      statuses: async () =>
        (await prisma.mailMessage.findMany({ where: { collectionId }, select: { status: true } })).map((r) => r.status),
      start(databaseUrl?: string): Worker {
        const worker = new Worker({ lease, times, collectionId, sendMs, pass }, { databaseUrl });
        workers.push(worker);
        return worker;
      },
    };
  }
  type Setup = Awaited<ReturnType<typeof setUp>>;

  /** Start two, the second once the first works. */
  async function startTwo(setup: Setup, firstDatabaseUrl?: string): Promise<[Worker, Worker]> {
    const first = setup.start(firstDatabaseUrl);
    await until("the first process works", () => first.has("works"));
    const second = setup.start();
    await until("the second works too", () => second.has("worked"));
    return [first, second];
  }

  const allSent = (setup: Setup) => async () => (await setup.statuses()).every((status) => status === "sent");
  const ids = (of: Worker[]) => of.flatMap((one) => one.sends().map((send) => send.id));

  /** Were the stretches between two events ever going on in two processes at once? */
  function oneAtATime(of: Worker[], begins: string, ends: string): void {
    const spans = of.flatMap((one) => {
      const at = (what: string) => one.events.flatMap((e) => (e.event === what && "at" in e ? [e.at] : []));
      const over = at(ends);
      return at(begins).map((from, i) => ({ from, to: over[i] ?? Infinity }));
    });
    spans.sort((a, b) => a.from - b.from);
    for (const [i, { from }] of spans.entries()) if (i > 0) assert.ok(from >= spans[i - 1].to, `${begins}: two at once`);
  }

  it("sends each message once, one at a time, whichever of two that start together takes it", async () => {
    const setup = await setUp("two-at-once", { sendMs: 60 });
    const queued = await setup.queue(12);
    const both = [setup.start(), setup.start()];
    await until("every message is sent", allSent(setup));
    // Longer than a lease lasts, so each had every chance to take what the other did.
    await wait(TIMES.lastsMs + 500);
    queued.push(...(await setup.queue(3)));
    await until("three more are sent", allSent(setup));
    assert.deepEqual(ids(both).sort(), queued.sort(), "each once");
    oneAtATime(both, "sending", "attempted");
    // Both begin with what is done once by each, in turn. On a busy machine one may lose its few seconds of
    // the lease, and begin again.
    assert.ok(both.every((one) => one.has("worked")));
    oneAtATime(both, "works", "worked");
  });

  it("makes a scheduled pass once per interval, and again after the one at it was killed (#3538)", async () => {
    const setup = await setUp("passes", { pass: { everyMs: 1_500, takesMs: 400 } });
    const [a, b] = await startTwo(setup);
    const begun = () => [a, b].flatMap((one) => one.events.flatMap((e) => (e.event === "pass" ? [e.at] : []))).sort((x, y) => x - y);
    await until("a few were made", () => begun().length >= 4);
    // Two that each made their own would be half an interval apart at the most, every other time. How long
    // a process took to be told that a pass is due is in these figures too, so they are not exact.
    for (const [i, at] of begun().entries()) {
      if (i > 0) assert.ok(at - begun()[i - 1] > 750, "not before it is due");
    }
    oneAtATime([a, b], "pass", "passed");

    const atIt = () => [a, b].find((one) => one.events.filter((e) => e.event === "pass").length > one.events.filter((e) => e.event === "passed").length);
    await until("one is at it", () => atIt() !== undefined);
    const killed = atIt()!;
    killed.signal("SIGKILL");
    await killed.exited();
    const { endsAt } = await leaseRow(`pass/${setup.lease}/pass`);
    const before = begun().length;
    await until("the other begins it again", () => begun().length > before);
    const [{ now }] = await prisma.$queryRaw<{ now: Date }[]>`SELECT now()::timestamptz AS now`;
    assert.ok(now >= endsAt && now.getTime() - endsAt.getTime() < 5_000, "when the killed one's time is up");
  });

  it("sends a killed process's message in the other, when its claim ends and under the name it had", async () => {
    const setup = await setUp("killed", { sendMs: 400 });
    const [a, b] = await startTwo(setup);
    const [id] = await setup.queue(1);
    await until("the message is with the provider", () => ids([a, b]).length === 1);
    const [killed, other] = a.sends().length ? [a, b] : [b, a];
    killed.signal("SIGKILL");
    await killed.exited();
    const { endsAt } = await setup.claimOn(id);
    await until("the other process has it", () => other.sends().length === 1);
    const [{ now }] = await prisma.$queryRaw<{ now: Date }[]>`SELECT now()::timestamptz AS now`;
    assert.ok(now >= endsAt, "not while the killed one's time ran");
    assert.ok(now.getTime() - endsAt.getTime() < 5_000, "and soon after");
    await until("the message is sent", allSent(setup));
    assert.equal(other.sends()[0].key, killed.sends()[0].key);
  });

  it("hands over at once what a process that stops cleanly could not finish", async () => {
    // A lease that lasts far longer than the test may take: only what is given back is free in time.
    const setup = await setUp("stopped", { times: { ...TIMES, lastsMs: 120_000 }, sendMs: 2_000 });
    const [a, b] = await startTwo(setup);
    await setup.queue(1);
    await until("the message is with the provider", () => ids([a, b]).length === 1);
    const [stops, other] = a.sends().length ? [a, b] : [b, a];
    stops.signal("SIGTERM");
    await until("the first process has stopped", () => stops.has("stopped"));
    const stoppedAt = Date.now();
    await until("the other process has it", () => other.sends().length === 1);
    assert.ok(Date.now() - stoppedAt < 5_000);
    await until("the message is sent", allSent(setup));
    assert.equal(other.sends()[0].key, stops.sends()[0].key);
  });

  it("does nothing twice when it wakes from standing still, and takes its share again", async () => {
    const setup = await setUp("stalled", { sendMs: 100 });
    const [a, b] = await startTwo(setup);
    a.signal("SIGSTOP");
    await wait(TIMES.lastsMs + 500);
    const queued = await setup.queue(12);
    await until("the other process works", () => b.sends().length > 2);
    const begun = () => a.events.filter((e) => e.event === "works").length;
    const before = begun();
    // It wakes to a queue full of messages and timers long due.
    a.signal("SIGCONT");
    await until("every message is sent", allSent(setup));
    assert.deepEqual(ids([a, b]).sort(), queued.sort(), "each once");
    oneAtATime([a, b], "sending", "attempted");

    await until("it shares the work again", () => begun() > before);
    b.signal("SIGTERM");
    await until("the other has stopped", () => b.has("stopped"));
    const [id] = await setup.queue(1);
    await until("it works", () => ids([a]).includes(id));
  });

  it("takes nothing while the database is away from it, and the one that still has it carries on", async () => {
    const setup = await setUp("cut-off", { sendMs: 250 });
    const line = await cuttableDatabase();
    try {
      const a = setup.start(line.url);
      await until("the first process works", () => a.has("works"));
      const first = await setup.queue(1);
      await until("it has a message", () => a.sends().length === 1);
      const b = setup.start();
      line.cut();
      const queued = await setup.queue(12);
      await until("the other process works", () => b.sends().length > 1);
      assert.deepEqual(a.sends().map((send) => send.id), first, "nothing after it lost the database");
      line.mend();
      await until("every message is sent", allSent(setup));
      await wait(500);
      assert.deepEqual(ids([a, b]).filter((id) => queued.includes(id)).sort(), queued.sort(), "each once");
      // What the first had with the provider when the line went is repeated under its own name.
      const again = b.sends().filter((send) => first.includes(send.id));
      assert.deepEqual(again.map((send) => send.key), again.length ? [a.sends()[0].key] : []);

      b.signal("SIGTERM");
      await until("the other has stopped", () => b.has("stopped"));
      const [id] = await setup.queue(1);
      await until("it works again", () => ids([a]).includes(id));
    } finally {
      line.close();
    }
  });

  /** A process of a version that knows one lease only (#3450), and holds it under its own id. */
  function olderVersion(lease: string, times: LeaseTimes): LeaseKeeper {
    const older = keepLease({
      store: leaseStore(lease, { holder: `older-${stamp}`, lastsMs: times.lastsMs }),
      words: { lease: "the older version's lease", othersAre: "another's", gained: "the older version works" },
      times,
      gained: () => {},
      lost: async () => {},
    });
    olderOnes.push(older);
    return older;
  }

  it("keeps an older version from the work until the last of them has stopped, and then lets it in at once (#3533)", async () => {
    // Far longer than the test may take: only a lease given back is free in time.
    const times = { ...TIMES, lastsMs: 120_000 };
    const setup = await setUp("older-waits", { times });
    const [a, b] = await startTwo(setup);
    await until("both share the work", async () => (await sharingOf(setup.lease)) === 2);
    const older = olderVersion(setup.lease, times);
    a.signal("SIGTERM");
    await until("the first process has stopped", () => a.has("stopped"));
    await wait(5 * TIMES.askEveryMs);
    assert.equal(older.held(), false);
    b.signal("SIGTERM");
    await until("the second has stopped too", () => b.has("stopped"));
    await until("the older version works", () => older.held(), 5_000);
  });

  it("lets an older version in once their time is up when they were killed (#3533)", async () => {
    const setup = await setUp("older-after-kill");
    const [a, b] = await startTwo(setup);
    await until("both share the work", async () => (await sharingOf(setup.lease)) === 2);
    const older = olderVersion(setup.lease, TIMES);
    for (const one of [a, b]) {
      assert.equal(older.held(), false);
      one.signal("SIGKILL");
      await one.exited();
    }
    const { endsAt } = await leaseRow(setup.lease);
    await until("the older version works", () => older.held());
    const [{ now }] = await prisma.$queryRaw<{ now: Date }[]>`SELECT now()::timestamptz AS now`;
    assert.ok(now >= endsAt && now.getTime() - endsAt.getTime() < 3_000);
  });

  it("waits while an older version works, all of them, and takes the work when it stops (#3533)", async () => {
    const setup = await setUp("older-first");
    const older = olderVersion(setup.lease, TIMES);
    await until("the older version works", () => older.held());
    const [id] = await setup.queue(1);
    const both = [setup.start(), setup.start()];
    await wait(TIMES.lastsMs + 1_000);
    assert.ok(older.held());
    assert.deepEqual(both.map((one) => one.events), [[], []]);
    assert.equal(await sharingOf(setup.lease), 0);
    await older.stop();
    await until("the message is sent", async () => (await setup.statuses())[0] === "sent");
    assert.deepEqual(both.flatMap((one) => one.sends().map((send) => send.id)), [id]);
    await until("both share the work", async () => (await sharingOf(setup.lease)) === 2);
  });
});
