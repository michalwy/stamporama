import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "pg";
import { bundleWorker } from "../../scripts/worker/bundle";
import { GET as live } from "../../src/app/api/health/live/route";
import { GET as ready } from "../../src/app/api/health/ready/route";
import { prisma } from "./owner-db";
import { QUEUE_WORKERS } from "../../src/lib/queue-workers";
import { Outside } from "../fixtures/outside/server";
import { smokeImageTexts } from "../fixtures/smoke-image-texts";
import { until, wait } from "./fixtures/background-workers";
import { OWNER_VARIABLE } from "./isolation/owner-variable";
import { createRestrictedRole, type RestrictedRole } from "./isolation/restricted-role";

// The worker's own command (#3459; ADR-0094 decision 5): the file the image runs, bundled as the build
// bundles it and run by plain `node`. How several processes share the work is
// `background-lease.test.ts`'s, with a job list of its own; here it is the whole list, which works on
// every collection there is, so it gets a database of its own.

const root = process.cwd();
const run = promisify(execFile);
const name = `worker_${process.pid}_${Date.now()}`;
/** Where the owner of the tables connects; the app's own code may be connected as the restricted role. */
const ownerUrl = process.env[OWNER_VARIABLE];
const databaseUrl = new URL(ownerUrl ?? process.env.DATABASE_URL!);
databaseUrl.pathname = `/${name}`;
/** The role the command finds and connects as, where that is not the owner. */
let role: RestrictedRole | undefined;
/** In the repository, where the bundle finds the packages it imports. */
const command = path.join(root, "build", `${name}.mjs`);

const server = new Client({ connectionString: ownerUrl ?? process.env.DATABASE_URL });
const db = new Client({ connectionString: databaseUrl.toString() });

const outside = new Outside();
/** In the words the smoke test of a built image waits for (#3574). */
const HAS_THE_WORK = smokeImageTexts()("work");

class WorkerCommand {
  static all: WorkerCommand[] = [];
  log = "";
  private readonly child: ChildProcess;

  constructor(env: Record<string, string> = {}) {
    this.child = spawn(process.execPath, [...outside.nodeArguments, command], {
      cwd: root,
      env: {
        PATH: process.env.PATH!,
        NODE_ENV: "production",
        DATABASE_URL: databaseUrl.toString(),
        STAMPORAMA_DATA_DIR: path.join(root, "build", `${name}-data`),
        STAMPORAMA_SECRET_KEY: "k".repeat(40),
        STAMPORAMA_MAIL_PROVIDER: "resend",
        STAMPORAMA_RESEND_API_KEY: "none",
        STAMPORAMA_RESEND_FROM: "app@example.com",
        // Shared with the processes that serve, which must not do the work.
        STAMPORAMA_BACKGROUND_JOBS: "off",
        STAMPORAMA_WORKER_PORT: "0",
        ...outside.env,
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const stream of [this.child.stdout!, this.child.stderr!]) stream.on("data", (chunk) => (this.log += chunk));
    WorkerCommand.all.push(this);
  }

  get port(): string | undefined {
    return /health addresses on port (\d+)/.exec(this.log)?.[1];
  }

  /** What it answers, as status, body and whether it may be kept. */
  ask = async (address: string) => answered(await fetch(`http://127.0.0.1:${this.port}${address}`));

  metrics = async (): Promise<string> => (await fetch(`http://127.0.0.1:${this.port}/metrics`)).text();

  async started(): Promise<this> {
    await until(`the worker answers; it said:\n${this.log}`, async () => {
      if (this.child.exitCode !== null) assert.fail(`the worker ended:\n${this.log}`);
      return this.port !== undefined && (await this.ask("/api/health/ready"))[0] === 200;
    });
    return this;
  }

  hasTheWork = () => this.log.includes(HAS_THE_WORK);

  stop = () => void this.child.kill("SIGTERM");

  async exitCode(): Promise<number | null> {
    if (this.child.exitCode === null && this.child.signalCode === null) await once(this.child, "exit");
    return this.child.exitCode;
  }

  async end(): Promise<void> {
    this.child.kill("SIGKILL");
    await this.exitCode();
  }
}

const answered = async (response: Response) =>
  [response.status, await response.json(), response.headers.get("cache-control")] as const;

describe("the worker's command (#3459)", () => {
  before(async () => {
    await Promise.all([server.connect(), bundleWorker(command), outside.open()]);
    await server.query(`create database ${name}`);
    await run("pnpm", ["exec", "prisma", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: databaseUrl.toString() } });
    await db.connect();
    if (ownerUrl) role = await createRestrictedRole(db, databaseUrl.toString());
    await db.query(`insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ('u', 'U', 'u@example.com', true, now(), now())`);
    await db.query(`insert into collection (id, slug, name, "baseCurrency", "ownerId") values ('c', 'c', 'C', 'EUR', 'u')`);
  });

  after(async () => {
    await Promise.all(WorkerCommand.all.map((worker) => worker.end()));
    outside.close();
    await db.end();
    await server.query(`drop database if exists ${name} with (force)`);
    await role?.drop(server);
    await Promise.all([server.end(), prisma.$disconnect(), rm(command, { force: true })]);
    await rm(path.join(root, "build", `${name}-data`), { recursive: true, force: true });
  });

  const queue = (subject: string) =>
    db.query(
      `insert into mail_message (id, "collectionId", subject, text) values ($1, 'c', $1, 't')`,
      [subject]
    );
  const statuses = async () =>
    Object.fromEntries((await db.query("select subject, status from mail_message")).rows.map((r) => [r.subject, r.status]));

  it("does the work without a web server, and hands it to the next one as it stops", async () => {
    outside.holdMail = true;
    await queue("first");
    const old = await new WorkerCommand().started();
    await until("the old worker sends the first message", () => outside.mail.length === 1);
    assert.ok(old.hasTheWork());

    // The next one is started before the old one is stopped, and works beside it: what keeps the second
    // message waiting is the first one, for the provider gets one at a time.
    const next = await new WorkerCommand().started();
    await until("the next worker works too", next.hasTheWork);
    await queue("second");
    await wait(1_000);
    assert.equal(outside.mail.length, 1);

    // What the queues hold is the installation's, so either says it (#3540): one message in hand, and the
    // other not counted, for a third worker would not send it sooner. Every queue there is has its line.
    const counted = await old.metrics();
    assert.equal(await next.metrics(), counted);
    assert.deepEqual(
      counted.match(/^stamporama_queue_waiting_jobs\{.*$/gm),
      QUEUE_WORKERS.map(({ id }) => `stamporama_queue_waiting_jobs{queue="${id}"} 0`)
    );
    assert.deepEqual(
      counted.match(/^stamporama_queue_jobs_in_hand\{.*$/gm),
      QUEUE_WORKERS.map(({ id }) => `stamporama_queue_jobs_in_hand{queue="${id}"} ${id === "mail-worker" ? 1 : 0}`)
    );
    assert.match(counted, /^stamporama_workers_wanted 1$/m);

    // Each says what it has in hand, and one of them what stands in the queues (#3636).
    const now = async () => (await db.query("select source, picture from background_jobs_now")).rows;
    await until("both say what they do", async () => (await now()).length === 3, 20_000);
    const said = await now();
    const inHand = said.flatMap(({ picture }) => picture.running ?? []).filter(({ kind }) => kind === "queue");
    assert.deepEqual(inHand.map(({ job, class: jobClass, attempt }) => [job, jobClass, attempt]), [["mail-worker", "soon", 1]]);
    const queues = said.find(({ source }) => source === "queues").picture.queues;
    assert.equal(queues.length, QUEUE_WORKERS.length);
    await until("the second message is next", async () => {
      const { picture } = (await now()).find(({ source }) => source === "queues");
      return picture.queues.find(({ job }: { job: string }) => job === "mail-worker").waiting === 1;
    }, 20_000);

    // As the app itself answers, so one check fits both.
    assert.deepEqual(await next.ask("/api/health/live"), await answered(live()));
    assert.deepEqual(await next.ask("/api/health/ready"), await answered(await ready()));
    assert.equal((await next.ask("/"))[0], 404);

    // The message in hand is finished, no other is begun, and what it held is given back, not left to end.
    old.stop();
    await until("the old worker hears the stop", () => old.log.includes("stopping on SIGTERM"));
    outside.mail[0].answer();
    assert.equal(await old.exitCode(), 0);
    await until("the next worker sends the second message", () => outside.mail.length === 2, 8_000);
    assert.equal(outside.mail[1].subject, "second");
    assert.equal((await statuses()).first, "sent");
    outside.mail[1].answer();
    await until("both are sent", async () => (await statuses()).second === "sent");

    next.stop();
    assert.equal(await next.exitCode(), 0);
    const { rows } = await db.query(
      `select name from lease where (name like 'background-work%' or name like 'job/%') and "endsAt" > now()`
    );
    assert.deepEqual(rows, [], "the lease is given back, and nobody is written down as there or at a job");
    assert.deepEqual((await now()).map(({ source }) => source), ["queues"], "nor as having one in hand (#3636)");
  });

  it("is not ready on a database that lacks a migration it ships, and leaves the work alone", async () => {
    const { rows: [last] } = await db.query(
      `delete from _prisma_migrations where migration_name = (select max(migration_name) from _prisma_migrations) returning migration_name, id, checksum, finished_at, applied_steps_count`
    );
    const worker = new WorkerCommand();
    await until("the worker answers", () => worker.port !== undefined);
    assert.deepEqual(await worker.ask("/api/health/ready"), [503, { status: "unavailable" }, "no-store"]);
    assert.equal((await worker.ask("/api/health/live"))[0], 200);
    assert.match(worker.log, new RegExp(`lacks 1 migration\\(s\\), ${last.migration_name} first`));
    // Longer than it waits between two looks at the lease.
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    assert.equal(worker.hasTheWork(), false);

    await db.query(
      `insert into _prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count) values ($1, $2, $3, $4, $5)`,
      [last.id, last.checksum, last.finished_at, last.migration_name, last.applied_steps_count]
    );
    assert.equal((await worker.ask("/api/health/ready"))[0], 200);
    await until("it has the work", worker.hasTheWork);
  });

  it("does not start where it cannot answer for itself", async () => {
    const worker = new WorkerCommand({ STAMPORAMA_WORKER_PORT: String(outside.port) });
    assert.equal(await worker.exitCode(), 1);
    assert.match(worker.log, /could not start.*EADDRINUSE/s);
  });
});
