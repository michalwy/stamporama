import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "pg";
import sharp from "sharp";
import { Outside } from "../../fixtures/outside/server";
import { appRoleAccess } from "../../../src/lib/platform/app-role";

// An installation of several copies: the build of this tree, run by its own commands on a database made
// for the test, with the outside world and the proxy in front played by the test.

const root = process.cwd();
const run = promisify(execFile);

export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait for something a copy does; `within` is far more than it should take. */
export async function until(what: string, holds: () => boolean | Promise<boolean>, within = 20_000): Promise<void> {
  const deadline = Date.now() + within;
  while (!(await holds())) {
    if (Date.now() > deadline) assert.fail(`${what}: not within ${within / 1000} s`);
    await wait(25);
  }
}

export async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  server.close();
  await once(server, "close");
  return port;
}

/** The address people open. Each copy is behind it, on a port of its own. */
const ADDRESS = "http://stamps.example";

type Asked = Omit<RequestInit, "headers"> & { headers?: Record<string, string> };

/** One process of the installation, and what it logged. */
export class Copy {
  log = "";
  private readonly child: ChildProcess;

  constructor(
    readonly name: string,
    readonly port: number,
    [command, ...args]: string[],
    env: Record<string, string>
  ) {
    this.child = spawn(command, args, { cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "production", ...env }, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [this.child.stdout!, this.child.stderr!]) stream.on("data", (chunk) => (this.log += chunk));
  }

  /** A request as the proxy in front passes it on. */
  ask(address: string, { headers, ...init }: Asked = {}): Promise<Response> {
    const forwarded = { "x-forwarded-host": new URL(ADDRESS).host, "x-forwarded-proto": "http", origin: ADDRESS };
    return fetch(`http://127.0.0.1:${this.port}${address}`, { redirect: "manual", ...init, headers: { ...forwarded, ...headers } });
  }

  /** The status of a health address, or null while nothing answers. */
  async health(which: "live" | "ready"): Promise<number | null> {
    return this.ask(`/api/health/${which}`).then(
      async (response) => (await response.arrayBuffer(), response.status),
      () => null
    );
  }

  async untilReady(): Promise<this> {
    await until(`${this.name} is ready`, async () => {
      if (this.ended) assert.fail(`${this.name} ended:\n${this.log}`);
      return (await this.health("ready")) === 200;
    }, 60_000);
    return this;
  }

  /** As whom it is connected to the database, in its own words, or null until it has said so (#3475). */
  connectedAs(): string | null {
    const said = /\[database\] connected as (?:the app's own role "([^"]+)"|the user in DATABASE_URL)/.exec(this.log);
    return said && (said[1] ?? "the owner");
  }

  /** Releases up to 1.56 say "the background work": there only one process did it. */
  hasTheWork = () => /this process does (the )?background work/.test(this.log);

  get ended(): boolean {
    return this.child.exitCode !== null || this.child.signalCode !== null;
  }

  async stop(signal: NodeJS.Signals = "SIGTERM"): Promise<void> {
    this.child.kill(signal);
    if (!this.ended) await once(this.child, "exit");
  }
}

export class Installation {
  readonly copies: Copy[] = [];
  private constructor(
    readonly databaseUrl: string,
    readonly db: Client,
    readonly outside: Outside,
    private readonly server: Client,
    private readonly env: Record<string, string>
  ) {}

  /** An empty database, and nothing running yet. */
  static async create(name: string, env: Record<string, string> = {}): Promise<Installation> {
    for (const built of [".next/BUILD_ID", "build/worker.mjs"]) {
      assert.ok(existsSync(path.join(root, built)), `${built} is missing: run this through \`pnpm test:copies\`.`);
    }
    const base = process.env.DATABASE_URL;
    assert.ok(base, "DATABASE_URL is not set: run this through `pnpm test:copies`.");
    const database = `copies_${name}_${process.pid}_${Date.now()}`;
    const url = new URL(base);
    url.pathname = `/${database}`;
    const server = new Client({ connectionString: base });
    await server.connect();
    await server.query(`create database ${database}`);
    const db = new Client({ connectionString: url.href, application_name: "the test" });
    await db.connect();
    return new Installation(url.href, db, await new Outside().open(), server, env);
  }

  /** The environment every copy shares, as one `.env` does. */
  private settings(): Record<string, string> {
    return {
      DATABASE_URL: this.databaseUrl,
      BETTER_AUTH_URL: ADDRESS,
      BETTER_AUTH_SECRET: "a".repeat(40),
      STAMPORAMA_SECRET_KEY: "k".repeat(40),
      STAMPORAMA_BACKGROUND_JOBS: "off",
      STAMPORAMA_MAIL_PROVIDER: "resend",
      STAMPORAMA_RESEND_API_KEY: "none",
      STAMPORAMA_RESEND_FROM: "app@example.com",
      STAMPORAMA_UPLOAD_CHUNK_KB: "64",
      ...this.env,
    };
  }

  /** The app's own database role, which `migrate` makes. */
  get role(): string {
    return appRoleAccess({ DATABASE_URL: this.databaseUrl }).role;
  }

  /** The accounts that the processes are connected to the database with, as it sees them. The server's own
   *  processes, such as an autovacuum passing through, have none. */
  async accounts(): Promise<string[]> {
    const { rows } = await this.db.query<{ name: string }>(
      `select distinct usename::text as name from pg_stat_activity where datname = current_database() and backend_type = 'client backend' and application_name <> 'the test' order by 1`
    );
    return rows.map(({ name }) => name);
  }

  /** `pnpm migrate`, the step before a new version starts. */
  async migrate(): Promise<void> {
    await run("pnpm", ["migrate"], { env: { ...process.env, ...this.settings() } });
  }

  /** Start a copy that serves pages. It has a disk of its own, unless `env` names a shared one. */
  async web(name: string, env: Record<string, string> = {}): Promise<Copy> {
    const port = await freePort();
    return this.start(name, port, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], env);
  }

  /** Start a copy that does background work and serves nothing. */
  async worker(name: string, env: Record<string, string> = {}): Promise<Copy> {
    const port = await freePort();
    return this.start(name, port, ["build/worker.mjs"], { STAMPORAMA_WORKER_PORT: String(port), ...env });
  }

  /** Bring the database to what the previous release needs, with its own step, which makes the app's role too. */
  async migrateToPrevious(): Promise<void> {
    await run("docker", this.previous({}, "pnpm", "migrate"));
  }

  /** Start the previous release, from its own image, serving pages. */
  async previousWeb(name: string, disk: string): Promise<Copy> {
    const port = await freePort();
    const env = { STAMPORAMA_DATA_DIR: disk };
    const serve = ["node", "node_modules/next/dist/bin/next", "start", "-p", String(port)];
    return this.add(new Copy(name, port, ["docker", ...this.previous(env, ...serve)], {}));
  }

  /** Start the previous release's worker, from its own image. */
  async previousWorker(name: string, disk: string): Promise<Copy> {
    const port = await freePort();
    const env = { ...this.outside.env, STAMPORAMA_DATA_DIR: disk, STAMPORAMA_WORKER_PORT: String(port) };
    const work = ["node", ...this.outside.nodeArguments, "build/worker.mjs"];
    return this.add(new Copy(name, port, ["docker", ...this.previous(env, ...work)], {}));
  }

  private readonly containers: string[] = [];
  private previous(env: Record<string, string>, ...command: string[]): string[] {
    const image = process.env.COPIES_PREVIOUS_IMAGE;
    assert.ok(image, "COPIES_PREVIOUS_IMAGE is not set: run this through `pnpm test:copies`.");
    const name = `${new URL(this.databaseUrl).pathname.slice(1)}_${this.containers.length}`;
    this.containers.push(name);
    const settings = Object.entries({ ...this.settings(), ...env }).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
    // On this machine's network and as this user, so it has the same database and the same disk.
    const as = ["--network", "host", "--user", `${process.getuid!()}:${process.getgid!()}`, "--volume", `${tmpdir()}:${tmpdir()}`];
    // What `outside.nodeArguments` loads, for the one that works: it would ask the real world by itself.
    const outside = path.join(root, "tests/fixtures/outside");
    as.push("--volume", `${outside}:${outside}:ro`);
    return ["run", "--rm", "--init", "--name", name, ...as, ...settings, image, ...command];
  }

  private start(name: string, port: number, script: string[], env: Record<string, string>): Copy {
    return this.add(
      new Copy(name, port, [process.execPath, ...this.outside.nodeArguments, ...script], {
        ...this.settings(),
        ...this.outside.env,
        STAMPORAMA_DATA_DIR: this.disk(),
        ...env,
      })
    );
  }

  add(copy: Copy): Copy {
    this.copies.push(copy);
    return copy;
  }

  private readonly disks: string[] = [];
  /** A directory for one copy, or for several. */
  disk(): string {
    this.disks.push(mkdtempSync(path.join(tmpdir(), "copies-")));
    return this.disks.at(-1)!;
  }

  async end(): Promise<void> {
    // Killing the client of a container leaves the container. One that has ended is gone already, and
    // asking for it is an error in some versions of Docker.
    for (const name of this.containers) await run("docker", ["rm", "--force", name]).catch(() => {});
    await Promise.all(this.copies.map((copy) => copy.stop("SIGKILL")));
    this.outside.close();
    await this.db.end();
    await this.server.query(`drop database if exists ${new URL(this.databaseUrl).pathname.slice(1)} with (force)`);
    await this.server.query(`drop role if exists "${this.role}"`);
    await this.server.end();
    await Promise.all(this.disks.map((disk) => rm(disk, { recursive: true, force: true })));
  }

  /** Wait until a card scan is prepared, and fail if it cannot be. */
  async prepared(upload: string): Promise<void> {
    await until("the scan is prepared", async () => {
      const { status, error } = await this.one<{ status: string; error: string | null }>(
        `select status, error from scan_upload where id = $1`,
        [upload]
      );
      assert.notEqual(status, "failed", error ?? "");
      return status === "done";
    });
  }

  async one<Row extends object>(sql: string, values: unknown[] = []): Promise<Row> {
    return (await this.db.query<Row>(sql, values)).rows[0];
  }
}

/** Somebody signed in who may use any copy, with a collection of their own, `c` unless said otherwise,
 *  and in it a purchase. */
export class Collector {
  private constructor(
    readonly cookie: string,
    private readonly collection: string
  ) {}

  static async signUp(installation: Installation, copy: Copy, collection = "c"): Promise<Collector> {
    const email = `collector-${collection}@example.com`;
    const response = await copy.ask("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "a-long-password", name: "Collector" }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    const { db } = installation;
    await db.query(
      `insert into collection (id, slug, name, "baseCurrency", "ownerId") select $1, $1, upper($1), 'PLN', id from "user" where email = $2`,
      [collection, email]
    );
    await db.query(
      `insert into purchase (id, "collectionId", "purchaseNo", "purchasedAt", currency) values ('p-' || $1, $1, 1, now(), 'PLN')`,
      [collection]
    );
    return new Collector(response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; "), collection);
  }

  ask(copy: Copy, address: string, { headers, ...init }: Asked = {}) {
    return copy.ask(address, { ...init, headers: { ...headers, cookie: this.cookie } });
  }

  async json<T>(copy: Copy, address: string, init: Asked = {}): Promise<T> {
    const response = await this.ask(copy, address, init);
    const text = await response.text();
    assert.ok(response.ok, `${copy.name} ${address}: ${response.status} ${text.slice(0, 300)}`);
    return JSON.parse(text) as T;
  }

  /** Send the scan of a card that looks like no other, in several parts, each request to the next of
   *  `copies`. Answers which upload it is, and of how many parts. */
  async sendCard(copies: () => Copy[]): Promise<{ id: string; parts: number }> {
    let turn = 0;
    const next = () => copies()[turn++ % copies().length];
    const bytes = await sharp(randomBytes(360 * 320), { raw: { width: 360, height: 320, channels: 1 } })
      .resize(1440, 1280, { kernel: "nearest" })
      .jpeg({ quality: 80 })
      .toBuffer();
    const { id, chunkBytes } = await this.json<{ id: string; chunkBytes: number }>(
      next(),
      `/api/collections/${this.collection}/purchases/p-${this.collection}/scan-sheets/uploads`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mime: "image/jpeg", side: "front", totalBytes: bytes.length }),
      }
    );
    const upload = `/api/collections/${this.collection}/scan-sheets/uploads/${id}`;
    const parts = Math.ceil(bytes.length / chunkBytes);
    for (let i = 0; i < parts; i++) {
      const part = new Uint8Array(bytes.subarray(i * chunkBytes, (i + 1) * chunkBytes));
      await this.json(next(), `${upload}?index=${i}`, { method: "PUT", body: part });
    }
    await this.json(next(), `${upload}/finalize`, { method: "POST" });
    return { id, parts };
  }

  /** Press a button: call a server action the way its page does. */
  async act<T>(copy: Copy, page: string, action: string, args: unknown[]): Promise<T> {
    const response = await this.ask(copy, page, {
      method: "POST",
      headers: { "next-action": actionId(action), "content-type": "text/plain;charset=UTF-8", accept: "text/x-component" },
      body: JSON.stringify(args),
    });
    const text = await response.text();
    // Line `0` names the row the answer is in, and that row is JSON as long as the answer is plain data.
    const answer = /^1:(\{.*)$/m.exec(text)?.[1];
    assert.ok(response.ok && answer, `${copy.name} ${action}: ${response.status} ${text.slice(0, 300)}`);
    return JSON.parse(answer) as T;
  }
}

let actions: Map<string, string> | undefined;
/** The build's id of an exported server action. */
function actionId(name: string): string {
  if (!actions) {
    const manifest = JSON.parse(readFileSync(path.join(root, ".next/server/server-reference-manifest.json"), "utf8"));
    const entries = Object.entries(manifest.node as Record<string, { exportedName: string }>);
    actions = new Map(entries.map(([id, { exportedName }]) => [exportedName, id]));
  }
  const id = actions.get(name);
  assert.ok(id, `The build has no server action ${name}.`);
  return id;
}
