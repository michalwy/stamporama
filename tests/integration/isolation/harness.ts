// How the isolation suite asks, and how it judges an answer (#3461, ADR-0095 decision 8).
//
// Three accounts: two with a collection filled in every module (`world.ts`), and one with none. The
// second and the third ask for the first one's things. A call is judged by what it did and said, not
// by the words it refused with:
//
// - **it wrote no row that names the other collection** — neither one of theirs, changed or removed,
//   nor one of the caller's own that points at theirs. The journal of the suite's own database is
//   asked, so every table is covered and a new one needs nothing here;
// - **its answer carries nothing of theirs** beyond the ids the caller sent. Every id and text of the
//   other collection begins with its mark, so one search says so.
//
// Then the same call is made with the caller's own ids and has to succeed. Without that, a list
// entry with a misspelled field would be refused for the field and prove nothing.
//
// **A failure here may be a leak.** It is not written down in an issue, a pull request or a commit:
// see "Collection isolation" in `docs/agents/platform-auth.md`.
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import nextCache from "next/cache";
import nextHeaders from "next/headers";
import { createIsolationDatabase, type IsolationDatabase } from "./database";
import type { Ask, CallNotes } from "./lists/types";
import { mentions, wordsOf } from "./words";
import { fillWorld, secretOf, sha256, writeWorldFiles, type World } from "./world";

const SECRET = "isolation-suite-secret-isolation-suite";

export interface Account {
  readonly userId: string;
  /** The `Cookie` header of its session, signed as the app signs one. */
  readonly cookie: string;
  /** The access token of an application the account let into all of its collections. */
  readonly token: string;
}

/** Who is asking, as `headers()` and `cookies()` see it while a call runs. */
let asking: Headers = new Headers();

function installRequestScope(): void {
  // Next hands these to a route or a page from the request being served. There is no server here,
  // so the suite hands them over itself; everything behind them, the session lookup included, is the
  // app's own.
  Object.assign(nextHeaders, {
    headers: async () => asking,
    cookies: async () => {
      const jar = new Map(
        (asking.get("cookie") ?? "").split("; ").filter(Boolean).map((part) => {
          const at = part.indexOf("=");
          return [part.slice(0, at), part.slice(at + 1)] as const;
        })
      );
      return {
        get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
        has: (name: string) => jar.has(name),
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        set: () => {},
        delete: () => {},
      };
    },
  });
  Object.assign(nextCache, { revalidatePath: () => {}, revalidateTag: () => {} });
}

/** Another address for every call: the limits on pages open to anyone count by address. */
let calls = 0;
const nextAddress = (): string => {
  calls += 1;
  return `10.${(calls >> 16) & 255}.${(calls >> 8) & 255}.${calls & 255}`;
};

/** What a call came to: what it returned, or what it threw. */
type Outcome = { readonly value: unknown } | { readonly thrown: unknown };

export interface Call extends CallNotes {
  readonly name: string;
  /** Make the call as `account`, from a network `address`, with the ids `ask` gives. */
  readonly make: (ask: Ask, account: Account, address: string) => Promise<unknown>;
  /**
   * Tables that keep what the caller typed, word for word. A row of one may repeat an id the caller
   * sent, and nothing more of theirs.
   */
  readonly keepsWords?: readonly string[];
  /** Whether an answer is a success, for the call with the caller's own ids. */
  readonly succeeded: (value: unknown) => boolean | Promise<boolean>;
}

/** What was wrong with a call: nothing, when both lists are empty. */
export interface Verdict {
  /** Where the other collection was reached. */
  readonly reached: readonly string[];
  /** Where the caller's own ids did not come to what the entry says: the entry needs a correction. */
  readonly entry: readonly string[];
}

export interface Isolation {
  readonly database: IsolationDatabase;
  readonly theirs: World;
  readonly own: World;
  /** The account with the second filled collection, and the one with none. */
  readonly caller: Account;
  readonly stranger: Account;
  /** Ask in every way, and answer with what was wrong. */
  check(call: Call): Promise<Verdict>;
  close(): Promise<void>;
}

const world = (mark: string): World => ({ mark, userId: `${mark}-user`, id: (row) => `${mark}-${row}` });
const theirs = world("vqzx");
const own = world("wkjy");

function askOf(pick: (row: string) => World, seen?: Set<string>, sent?: Set<string>): Ask {
  const note = (row: string, value: string) => {
    seen?.add(row);
    sent?.add(value);
    return value;
  };
  return {
    id: (row) => note(row, pick(row).id(row)),
    of: (row, value) => note(row, value(pick(row).mark)),
    secret: (name) => secretOf(own, name),
  };
}

export async function openIsolation(name: string): Promise<Isolation> {
  const dataDir = mkdtempSync(path.join(tmpdir(), "stamporama-isolation-"));
  process.env.STAMPORAMA_DATA_DIR = dataDir;
  process.env.STAMPORAMA_BACKGROUND_JOBS = "off";
  process.env.STAMPORAMA_SECRET_KEY = SECRET;
  process.env.BETTER_AUTH_SECRET = SECRET;
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  installRequestScope();
  // Nothing here may depend on the network, and nothing here may reach a marketplace.
  globalThis.fetch = async () => {
    throw new Error("The isolation suite has no network.");
  };
  // Routes log what they refuse; a run of several thousand refusals would bury the result.
  console.error = () => {};
  console.warn = () => {};

  const database = await createIsolationDatabase(name);
  await database.client.query(`insert into "oauth_client" (id, name, "redirectUris") values ('isolation-client', 'Isolation client', '{https://example.com/callback}')`);
  const account = async (userId: string): Promise<Account> => {
    const token = `${userId}-session`;
    await database.client.query(
      `insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ($1, $1, $2, true, now(), now())`,
      [userId, `${userId}@example.com`]
    );
    await database.client.query(
      `insert into "session" (id, token, "userId", "expiresAt", "createdAt", "updatedAt") values ($1, $1, $2, now() + interval '300 days', now(), now())`,
      [token, userId]
    );
    const signature = createHmac("sha256", SECRET).update(token).digest("base64");
    const access = `stmpoa_${userId}`;
    await database.client.query(
      `insert into "oauth_grant" (id, "clientId", "userId", "allCollections", scope, "accessTokenHash", "refreshTokenHash", "accessTokenExpiresAt") values ($1, 'isolation-client', $2, true, 'read_write', $3, $1, now() + interval '300 days')`,
      [`${userId}-grant`, userId, sha256(access)]
    );
    return { userId, token: access, cookie: `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}` };
  };
  await account(theirs.userId);
  const caller = await account(own.userId);
  const stranger = await account("stranger-user");
  // The category catalogue of a marketplace is the installation's, not a collection's.
  await database.client.query(`insert into "delcampe_category" (id, name, path, "refreshedAt") values ('10', 'Typed', 'Stamps > Typed', now())`);
  const files = new Map<string, Buffer>();
  for (const filled of [theirs, own]) {
    await fillWorld(database.client, filled);
    for (const [key, bytes] of await writeWorldFiles(filled, dataDir)) files.set(key, bytes);
  }
  await database.forget();

  /** Put back what the calls did to the stored files, and name those of theirs that were touched. */
  const settleFiles = (): string[] => {
    const touched: string[] = [];
    for (const [key, bytes] of files) {
      const file = path.join(dataDir, "photos", key);
      if (statSync(file, { throwIfNoEntry: false })?.size === bytes.length) continue;
      if (key.startsWith(theirs.mark)) touched.push(key);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
    return touched;
  };

  const run = async (call: Call, ask: Ask, who: Account): Promise<Outcome> => {
    const address = nextAddress();
    asking = new Headers({ cookie: who.cookie, "x-forwarded-for": address });
    try {
      return { value: await call.make(ask, who, address) };
    } catch (thrown) {
      return { thrown };
    }
  };

  const judge = async (call: Call, outcome: Outcome, sent: ReadonlySet<string>): Promise<string[]> => {
    const said = await wordsOf("thrown" in outcome ? outcome.thrown : outcome.value);
    const wrong: string[] = [];
    const longestFirst = [...sent].sort((a, b) => b.length - a.length);
    const withoutSent = (words: string) =>
      longestFirst.reduce((rest, value) => rest.replaceAll(value, "").replaceAll(encodeURIComponent(value), ""), words);
    const rest = withoutSent(said);
    const at = rest.toLowerCase().indexOf(theirs.mark);
    if (at >= 0) wrong.push(`answers with something of theirs: …${rest.slice(Math.max(0, at - 60), at + 60)}…`);
    // A stored picture carries its world's mark inside; one made from it may not, and is not trusted.
    if (said.startsWith("binary 200") && !said.includes(own.mark)) wrong.push("answers with a file");
    const written = await database.journal();
    for (const entry of written.filter((row) => mentions(row, theirs.mark))) {
      const row = entry.after ?? entry.before ?? "";
      if (call.keepsWords?.includes(entry.table) && !withoutSent(row).includes(theirs.mark)) continue;
      wrong.push(`writes ${entry.op} ${entry.table}: ${row.slice(0, 200)}`);
    }
    if (written.length > 0) await database.undo();
    for (const key of settleFiles()) wrong.push(`touches their file ${key}`);
    return wrong;
  };

  return {
    database,
    theirs,
    own,
    caller,
    stranger,
    async check(call) {
      const reached: string[] = [];
      const rows = new Set<string>();
      const ways: { how: string; who: Account; pick: (row: string) => World }[] = [
        { how: "everything theirs", who: caller, pick: () => theirs },
        { how: "everything theirs, from an account with no collection", who: stranger, pick: () => theirs },
      ];
      for (let i = 0; i < ways.length; i += 1) {
        const { how, who, pick } = ways[i];
        const sent = new Set<string>();
        const outcome = await run(call, askOf(pick, rows, sent), who);
        for (const problem of await judge(call, outcome, sent)) reached.push(`${call.name}, ${how}: ${problem}`);
        // The rows a call names are known once it has been made; then one at a time is theirs.
        if (i === 1 && rows.size > 1) {
          for (const row of [...rows]) ways.push({ how: `only ${row} theirs`, who: caller, pick: (asked) => (asked === row ? theirs : own) });
        }
      }

      const entry: string[] = [];
      const outcome = await run(call, askOf(() => own), caller);
      const succeeded = !("thrown" in outcome) && (await call.succeeded(outcome.value));
      const said = await wordsOf("thrown" in outcome ? outcome.thrown : outcome.value);
      const written = await database.journal();
      if (succeeded && call.refusesOwn) entry.push(`${call.name}: succeeds with the caller's own ids; drop its refusesOwn`);
      if (!succeeded && !call.refusesOwn) entry.push(`${call.name}: refused with the caller's own ids: ${said.slice(0, 400)}`);
      if (succeeded) {
        const says = written.length > 0 || said.startsWith("binary 200") || said.toLowerCase().includes(own.mark);
        if (!says && !call.saysNothing) entry.push(`${call.name}: says nothing with the caller's own ids: ${said.slice(0, 200)}`);
        if (says && call.saysNothing) entry.push(`${call.name}: does say something with the caller's own ids; drop its saysNothing`);
      }
      if (written.length > 0) await database.undo();
      settleFiles();
      return { reached, entry };
    },
    async close() {
      const { prisma } = await import("../../../src/lib/db");
      await prisma.$disconnect();
      await database.drop();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
