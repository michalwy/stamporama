import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import path from "node:path";
import type { BackgroundProcessEvent, BackgroundProcessOptions } from "./background-process";

// Processes that do background work on the test's database, for the tests of how several share it
// (`background-lease.test.ts`, `queue-wakeups.test.ts`), and a line to the database that can be cut.

const DATABASE_URL = process.env.DATABASE_URL!;

export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A way to the database that can be cut: every connection through it dropped, and new ones refused. */
export async function cuttableDatabase() {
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
    /** Nothing more passes on the connections there are, and neither end is told. */
    freeze() {
      for (const socket of open) socket.unpipe().pause();
    },
    close() {
      this.cut();
      server.close();
    },
  };
}

/** One of this folder's processes that do background work, and what it said. */
export class BackgroundProcess<Event extends { event: string }> {
  readonly events: Event[] = [];
  protected readonly child: ChildProcess;

  constructor(script: string, options: object, env: Record<string, string> = {}) {
    // The loader this file runs under comes along with `process.execArgv`.
    this.child = fork(path.join(__dirname, script), [JSON.stringify(options)], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    this.child.on("message", (event) => this.events.push(event as Event));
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

  has(event: Event["event"]): boolean {
    return this.events.some((e) => e.event === event);
  }
}

type Sending = Extract<BackgroundProcessEvent, { event: "sending" }>;

/** One that sends mail (`background-process.ts`). */
export class Worker extends BackgroundProcess<BackgroundProcessEvent> {
  constructor(
    options: BackgroundProcessOptions,
    { databaseUrl = DATABASE_URL, backgroundJobs = "on" }: { databaseUrl?: string; backgroundJobs?: "on" | "off" } = {}
  ) {
    super("background-process.ts", options, { DATABASE_URL: databaseUrl, STAMPORAMA_BACKGROUND_JOBS: backgroundJobs });
  }

  /** Have it queue a message, and wake whoever sends them, as a request it serves would. */
  queue(): void {
    this.child.send("queue");
  }

  sends(): Sending[] {
    return this.events.filter((e): e is Sending => e.event === "sending");
  }
}

/** Wait for something another process does; `within` is far more than it should take. */
export async function until(what: string, holds: () => boolean | Promise<boolean>, within = 20_000): Promise<void> {
  const deadline = Date.now() + within;
  while (!(await holds())) {
    if (Date.now() > deadline) assert.fail(`${what}: not within ${within / 1000} s`);
    await wait(20);
  }
}
