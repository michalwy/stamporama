import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import path from "node:path";
import { prisma } from "../../src/lib/db";
import type { LeaseTimes } from "../../src/lib/platform/lease-keeper";
import { leaseStore } from "../../src/lib/platform/leases";
import type { BackgroundProcessEvent, BackgroundProcessOptions } from "./fixtures/background-process";

// Background work in one process at a time (#3450; ADR-0094 decision 6), with what only a database and
// real processes can prove: that of several asking at once one gets the lease, and that two processes
// on one database hand the work over when the one that has it is killed, stopped, standing still or cut
// off from the database. The rules in between, on a clock of their own, are the unit suite's
// (`lease-keeper.test.ts`, `background-jobs.test.ts`).

const DATABASE_URL = process.env.DATABASE_URL!;
const stamp = `${Date.now()}-${process.pid}`;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const leases = new Set<string>();
/** A lease nobody else asks for. */
function leaseName(what: string): string {
  const name = `test-${what}-${stamp}`;
  leases.add(name);
  return name;
}
const leaseRow = (name: string) => prisma.lease.findUniqueOrThrow({ where: { name } });

after(async () => {
  await prisma.lease.deleteMany({ where: { name: { in: [...leases] } } });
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

/** A way to the database that can be cut: every connection through it dropped, and new ones refused. */
async function cuttableDatabase() {
  const target = new URL(DATABASE_URL);
  const open = new Set<Socket>();
  let away = false;
  const server = createServer((from) => {
    if (away) return void from.destroy();
    const to = connect(Number(target.port || 5432), target.hostname);
    for (const [one, theOther] of [[from, to], [to, from]] as const) {
      open.add(one);
      one.on("error", () => {});
      one.on("close", () => {
        open.delete(one);
        theOther.destroy();
      });
      one.pipe(theOther);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = new URL(DATABASE_URL);
  url.hostname = "127.0.0.1";
  url.port = String((server.address() as { port: number }).port);
  return {
    url: url.toString(),
    cut() {
      away = true;
      for (const socket of open) socket.destroy();
    },
    mend: () => void (away = false),
    close() {
      this.cut();
      server.close();
    },
  };
}

type Sending = Extract<BackgroundProcessEvent, { event: "sending" }>;

/** A process that does background work, and what it said. */
class Worker {
  readonly events: BackgroundProcessEvent[] = [];
  private readonly child: ChildProcess;

  constructor(options: BackgroundProcessOptions, databaseUrl = DATABASE_URL) {
    // The loader this file runs under comes along with `process.execArgv`.
    this.child = fork(path.join(__dirname, "fixtures/background-process.ts"), [JSON.stringify(options)], {
      env: { ...process.env, DATABASE_URL: databaseUrl, STAMPORAMA_BACKGROUND_JOBS: "on" },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    this.child.on("message", (event) => this.events.push(event as BackgroundProcessEvent));
  }

  signal(signal: NodeJS.Signals): void {
    this.child.kill(signal);
  }

  async exited(): Promise<void> {
    if (this.child.exitCode === null && this.child.signalCode === null) await once(this.child, "exit");
  }

  async end(): Promise<void> {
    this.child.kill("SIGKILL");
    await this.exited();
  }

  has(event: BackgroundProcessEvent["event"]): boolean {
    return this.events.some((e) => e.event === event);
  }

  sends(): Sending[] {
    return this.events.filter((e): e is Sending => e.event === "sending");
  }
}

/** Wait for something another process does; `within` is far more than it should take. */
async function until(what: string, holds: () => boolean | Promise<boolean>, within = 20_000): Promise<void> {
  const deadline = Date.now() + within;
  while (!(await holds())) {
    if (Date.now() > deadline) assert.fail(`${what}: not within ${within / 1000} s`);
    await wait(20);
  }
}

describe("two processes on one database (#3450)", { concurrency: 3 }, () => {
  const userId = `test-user-lease-${stamp}`;
  const workers: Worker[] = [];

  before(async () => {
    const at = new Date();
    await prisma.user.create({
      data: { id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, createdAt: at, updatedAt: at },
    });
  });

  after(async () => {
    await Promise.all(workers.map((worker) => worker.end()));
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  /** Short enough for a test, and the rules of the real ones: renewed thrice, stopped before the end. */
  const TIMES: LeaseTimes = { lastsMs: 3_000, renewEveryMs: 800, askEveryMs: 100, stopBeforeEndMs: 700 };

  /** A collection with its own mail queue and its own lease, and processes to work it. */
  async function setUp(what: string, { times = TIMES, sendMs = 30 } = {}) {
    const collection = await prisma.collection.create({
      data: { slug: `lease-${what}-${stamp}`, name: what, baseCurrency: "EUR", ownerId: userId },
    });
    const collectionId = collection.id;
    const lease = leaseName(what);
    return {
      lease,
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
        const worker = new Worker({ lease, times, collectionId, sendMs }, databaseUrl);
        workers.push(worker);
        return worker;
      },
    };
  }

  /** Start one, and a second once the first has the lease. */
  async function startTwo(setup: Awaited<ReturnType<typeof setUp>>, firstDatabaseUrl?: string): Promise<[Worker, Worker]> {
    const first = setup.start(firstDatabaseUrl);
    await until("the first process gains the lease", () => first.has("gained"));
    return [first, setup.start()];
  }

  it("lets one of two that start together do all the work", async () => {
    const setup = await setUp("together", { sendMs: 100 });
    const ids = await setup.queue(12);
    const [a, b] = [setup.start(), setup.start()];
    await until("every message is sent", async () => (await setup.statuses()).every((status) => status === "sent"));
    // Longer than a lease lasts, so the other one had every chance to look.
    await wait(TIMES.lastsMs + 500);
    const more = await setup.queue(3);
    await until("three more are sent", async () => (await setup.statuses()).every((status) => status === "sent"));
    const [worked, waited] = a.has("gained") ? [a, b] : [b, a];
    assert.deepEqual(worked.sends().map((send) => send.id).sort(), [...ids, ...more].sort(), "each once");
    assert.deepEqual(waited.events, []);
    assert.equal((await leaseRow(setup.lease)).term, 1);
  });

  it("hands over from a process that was killed when its time is up, with the job it had in hand", async () => {
    const setup = await setUp("killed", { sendMs: 400 });
    const [id] = await setup.queue(1);
    const [a, b] = await startTwo(setup);
    await until("the message is with the provider", () => a.sends().length === 1);
    a.signal("SIGKILL");
    await a.exited();
    const { endsAt } = await leaseRow(setup.lease);
    await until("the other process gains the lease", () => b.has("gained"));
    const [{ now }] = await prisma.$queryRaw<{ now: Date }[]>`SELECT now()::timestamptz AS now`;
    assert.ok(now >= endsAt, "not while the killed one's time ran");
    assert.ok(now.getTime() - endsAt.getTime() < 3_000, "and soon after");
    await until("the message is sent", async () => (await setup.statuses())[0] === "sent");
    assert.deepEqual(b.events[0], { event: "gained", requeued: 1 });
    assert.deepEqual(b.sends(), [{ event: "sending", id, key: a.sends()[0].key }], "under the name it had");
  });

  it("hands over at once from a process that stops cleanly, with the job it could not finish", async () => {
    // A lease that lasts far longer than the test may take: only one given back is free in time.
    const setup = await setUp("stopped", { times: { ...TIMES, lastsMs: 120_000 }, sendMs: 2_000 });
    const [id] = await setup.queue(1);
    const [a, b] = await startTwo(setup);
    await until("the message is with the provider", () => a.sends().length === 1);
    a.signal("SIGTERM");
    await until("the first process has stopped", () => a.has("stopped"));
    const stoppedAt = Date.now();
    await until("the other process gains the lease", () => b.has("gained"));
    assert.ok(Date.now() - stoppedAt < 5_000);
    await until("the message is sent", async () => (await setup.statuses())[0] === "sent");
    assert.deepEqual(b.sends(), [{ event: "sending", id, key: a.sends()[0].key }]);
  });

  it("claims nothing on waking from standing still, while the other process works", async () => {
    const setup = await setUp("stalled", { sendMs: 250 });
    const [a, b] = await startTwo(setup);
    a.signal("SIGSTOP");
    await until("the other process gains the lease", () => b.has("gained"));
    const ids = await setup.queue(12);
    await until("the other process works", () => b.sends().length > 0);
    // It wakes to a queue full of messages and timers long due.
    a.signal("SIGCONT");
    await until("every message is sent", async () => (await setup.statuses()).every((status) => status === "sent"));
    assert.deepEqual(a.sends(), []);
    assert.deepEqual(b.sends().map((send) => send.id).sort(), ids.sort(), "each once");

    // And it is there to take over in its turn.
    b.signal("SIGTERM");
    await until("the first process gains it again", () => a.events.filter((e) => e.event === "gained").length === 2);
  });

  it("stops while the database is away from it, and the one that still has it carries on", async () => {
    const setup = await setUp("cut-off", { sendMs: 250 });
    const line = await cuttableDatabase();
    try {
      const [a, b] = await startTwo(setup, line.url);
      const first = await setup.queue(1);
      await until("the first process works", () => a.sends().length === 1);
      line.cut();
      await until("the other process gains the lease", () => b.has("gained"));
      const ids = await setup.queue(12);
      await until("the other process works", () => b.sends().length > 1);
      // Back on the line in the middle of it, it waits.
      line.mend();
      await until("every message is sent", async () => (await setup.statuses()).every((status) => status === "sent"));
      await wait(500);
      assert.deepEqual(a.sends().map((send) => send.id), first, "nothing after it lost the database");
      const sent = b.sends().map((send) => send.id);
      assert.deepEqual(sent.filter((id) => ids.includes(id)).sort(), ids.sort(), "each once");
      // What the first had with the provider when the line went is repeated under its own name.
      const again = b.sends().filter((send) => first.includes(send.id));
      assert.deepEqual(again.map((send) => send.key), again.length ? [a.sends()[0].key] : []);

      b.signal("SIGTERM");
      await until("the first process gains it again", () => a.events.filter((e) => e.event === "gained").length === 2);
      await setup.queue(1);
      await until("and works", () => a.sends().length === 2);
    } finally {
      line.close();
    }
  });
});
