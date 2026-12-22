import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "pg";
import { bundleWorker } from "../../scripts/worker/bundle";
import { GET as live } from "../../src/app/api/health/live/route";
import { GET as ready } from "../../src/app/api/health/ready/route";
import { prisma } from "../../src/lib/db";
import { until } from "./fixtures/background-workers";

// The worker's own command (#3459; ADR-0094 decision 5): the file the image runs, bundled as the build
// bundles it and run by plain `node`. How several processes share the work is
// `background-lease.test.ts`'s, with a job list of its own; here it is the whole list, which works on
// every collection there is, so it gets a database of its own.

const root = process.cwd();
const run = promisify(execFile);
const name = `worker_${process.pid}_${Date.now()}`;
const databaseUrl = new URL(process.env.DATABASE_URL!);
databaseUrl.pathname = `/${name}`;
/** In the repository, where the bundle finds the packages it imports. */
const command = path.join(root, "build", `${name}.mjs`);

const server = new Client({ connectionString: process.env.DATABASE_URL });
const db = new Client({ connectionString: databaseUrl.toString() });

/** Stands in for the mail provider: it notes each message, and answers when the test says so. */
const sending: { subject: string; answer: () => void }[] = [];
const mail = createServer(async (request, response: ServerResponse) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  sending.push({ subject: JSON.parse(body).subject, answer: () => void response.end('{"id":"sent"}') });
});

class WorkerCommand {
  static all: WorkerCommand[] = [];
  log = "";
  private readonly child: ChildProcess;

  constructor(env: Record<string, string> = {}) {
    const mailPort = (mail.address() as AddressInfo).port;
    const redirect = `const ask = fetch; globalThis.fetch = (url, init) => ask(url === "https://api.resend.com/emails" ? "http://127.0.0.1:${mailPort}" : url, init);`;
    this.child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(redirect)}`, command], {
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

  async started(): Promise<this> {
    await until(`the worker answers; it said:\n${this.log}`, async () => {
      if (this.child.exitCode !== null) assert.fail(`the worker ended:\n${this.log}`);
      return this.port !== undefined && (await this.ask("/api/health/ready"))[0] === 200;
    });
    return this;
  }

  hasTheWork = () => this.log.includes("this process does the background work");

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
    mail.listen(0, "127.0.0.1");
    await Promise.all([server.connect(), bundleWorker(command), once(mail, "listening")]);
    await server.query(`create database ${name}`);
    await run("pnpm", ["exec", "prisma", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: databaseUrl.toString() } });
    await db.connect();
    await db.query(`insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ('u', 'U', 'u@example.com', true, now(), now())`);
    await db.query(`insert into collection (id, slug, name, "baseCurrency", "ownerId") values ('c', 'c', 'C', 'EUR', 'u')`);
  });

  after(async () => {
    await Promise.all(WorkerCommand.all.map((worker) => worker.end()));
    mail.closeAllConnections();
    mail.close();
    await db.end();
    await server.query(`drop database if exists ${name} with (force)`);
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
    await queue("first");
    const old = await new WorkerCommand().started();
    await until("the old worker sends the first message", () => sending.length === 1);
    assert.ok(old.hasTheWork());

    // The next one is started before the old one is stopped: ready, and without the work.
    const next = await new WorkerCommand().started();
    await queue("second");
    assert.equal(next.hasTheWork(), false);

    // As the app itself answers, so one check fits both.
    assert.deepEqual(await next.ask("/api/health/live"), await answered(live()));
    assert.deepEqual(await next.ask("/api/health/ready"), await answered(await ready()));
    assert.equal((await next.ask("/"))[0], 404);

    // The message in hand is finished, no other is begun, and the lease is given back, not left to end.
    old.stop();
    await until("the old worker hears the stop", () => old.log.includes("stopping on SIGTERM"));
    sending[0].answer();
    assert.equal(await old.exitCode(), 0);
    await until("the next worker has the work", () => next.hasTheWork(), 8_000);
    await until("the next worker sends the second message", () => sending.length === 2);
    assert.equal(sending[1].subject, "second");
    assert.equal((await statuses()).first, "sent");
    sending[1].answer();
    await until("both are sent", async () => (await statuses()).second === "sent");

    next.stop();
    assert.equal(await next.exitCode(), 0);
    const { rows } = await db.query(`select "endsAt" <= now() as free from lease where name = 'background-work'`);
    assert.deepEqual(rows, [{ free: true }]);
  });

  it("is not ready on a database that lacks a migration it ships", async () => {
    const { rows: [last] } = await db.query(
      `delete from _prisma_migrations where migration_name = (select max(migration_name) from _prisma_migrations) returning migration_name, id, checksum, finished_at, applied_steps_count`
    );
    const worker = new WorkerCommand();
    await until("the worker answers", () => worker.port !== undefined);
    assert.deepEqual(await worker.ask("/api/health/ready"), [503, { status: "unavailable" }, "no-store"]);
    assert.equal((await worker.ask("/api/health/live"))[0], 200);
    assert.match(worker.log, new RegExp(`lacks 1 migration\\(s\\), ${last.migration_name} first`));

    await db.query(
      `insert into _prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count) values ($1, $2, $3, $4, $5)`,
      [last.id, last.checksum, last.finished_at, last.migration_name, last.applied_steps_count]
    );
    assert.equal((await worker.ask("/api/health/ready"))[0], 200);
  });

  it("does not start where it cannot answer for itself", async () => {
    const taken = (mail.address() as AddressInfo).port;
    const worker = new WorkerCommand({ STAMPORAMA_WORKER_PORT: String(taken) });
    assert.equal(await worker.exitCode(), 1);
    assert.match(worker.log, /could not start.*EADDRINUSE/s);
  });
});
