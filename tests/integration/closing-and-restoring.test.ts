import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { hashPassword } from "better-auth/crypto";
import { openIsolation, type Account, type Call, type Isolation } from "./isolation/harness";
import { collectionPages, linkPages } from "./isolation/lists/pages";
import { collectionRoutes } from "./isolation/lists/routes/collections";
import { otherRoutes } from "./isolation/lists/routes/shared";
import { callTool } from "./isolation/operations";
import { pageCalls } from "./isolation/pages";
import { routeCalls } from "./isolation/routes";
import { wordsOf } from "./isolation/words";

// Closing a collection or an account and opening it again (#3485, ADR-0098): every way in is refused while
// the mark is there and works again without it, whoever has made the mark. That each single page, route,
// action and operation keeps away from a closed collection is asked one by one in the
// `collection-isolation-*` files; here it is what lets somebody in. An installation whose accounts come from
// an external provider is `external-sign-in.test.ts`'s and `external-access-tokens.test.ts`'s.

const PASSWORD = "a password of the caller's";

let isolation: Isolation;
let closing: typeof import("../../src/lib/shell/closing");
let handles: typeof import("../../src/lib/db-handles");
let rules: typeof import("../../src/lib/shell/closing-rules");
let auth: typeof import("../../src/lib/auth").auth;

/** What lets its person in, whatever becomes of the collection. */
let ofThePerson: Record<string, () => Promise<boolean>>;
/** What lets somebody into the collection. */
let intoTheCollection: Record<string, () => Promise<boolean>>;

const NOBODY: Account = { userId: "", cookie: "", token: "" };
/** Ended when an account is deleted, and not brought back with it. */
const ENDED = ["a session already open", "a screen of the collection", "a connected app", "a connected app that asks for its next token"];

async function only<T extends Call>(calls: Promise<T[]>): Promise<T> {
  const [call, ...more] = await calls;
  assert.ok(call && more.length === 0);
  return call;
}

const collectionId = () => isolation.own.id("collection");
const userId = () => isolation.own.userId;
const sql = (text: string, ...values: unknown[]) => isolation.database.client.query(text, values);

before(async () => {
  isolation = await openIsolation("closing");
  [closing, handles, rules, { auth }] = await Promise.all([
    import("../../src/lib/shell/closing"),
    import("../../src/lib/db-handles"),
    import("../../src/lib/shell/closing-rules"),
    import("../../src/lib/auth"),
  ]);
  await sql(
    `insert into "account" (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") values ('password-row', $1, 'credential', $1, $2, now(), now())`,
    userId(),
    await hashPassword(PASSWORD)
  );
  await isolation.database.forget();

  const screen = await only(pageCalls({ "c/[collectionSlug]/page": collectionPages["c/[collectionSlug]/page"] }));
  const token = await only(
    routeCalls({
      "GET api/collections/[collectionId]/search": {
        ...collectionRoutes["GET api/collections/[collectionId]/search"],
        headers: ({ secret }) => ({ authorization: `Bearer ${secret("token")}` }),
      },
    })
  );
  const [file, refresh] = await routeCalls({
    "GET api/files/[key]": otherRoutes["GET api/files/[key]"],
    "POST api/oauth/token": otherRoutes["POST api/oauth/token"],
  });
  const app: Call = {
    name: "a connected app",
    make: (ask, account, address) => callTool("get_collection_vocabulary", { collection: ask.id("collection") }, account, address),
    succeeded: async (value) => {
      const answer = (await (value as Response).json()) as { result?: { isError?: boolean } };
      return answer.result !== undefined && !answer.result.isError;
    },
  };

  ofThePerson = {
    "signing in with a password": signIn,
    "a session already open": async () =>
      (await auth.api.getSession({ headers: new Headers({ cookie: isolation.caller.cookie }) }))?.user.id === userId(),
  };
  intoTheCollection = {
    "a screen of the collection": () => isolation.ask(screen),
    "the extension's token": () => isolation.ask(token, NOBODY),
    "a connected app": () => isolation.ask(app),
    "a connected app that asks for its next token": () => isolation.ask(refresh!, NOBODY),
    "a one-time link to a file": () => isolation.ask(file!, NOBODY),
  };
  for (const [name, { params }] of Object.entries(linkPages)) {
    // A page shared by link says something to everybody, so it lets somebody in when it says anything else
    // than for a link that never was.
    const unknown = await only(pageCalls({ [name]: { params: (ask) => ({ token: params!(ask).token!.replace("secret", "unknown") }) } }));
    let toAStranger = "";
    await isolation.ask({ ...unknown, succeeded: async (value) => Boolean((toAStranger = await wordsOf(value))) }, NOBODY);
    const page = await only(pageCalls({ [name]: { params } }));
    intoTheCollection[`the page shared at ${name}`] = () =>
      isolation.ask({ ...page, succeeded: async (value) => (await wordsOf(value)) !== toAStranger }, NOBODY);
  }
});

afterEach(() => isolation.database.undo());
after(() => isolation.close());

async function signIn(): Promise<boolean> {
  const response = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: `${userId()}@example.com`, password: PASSWORD }),
    })
  );
  return response.ok;
}

/** The ways that let somebody in now. */
async function open(ways: Record<string, () => Promise<boolean>>): Promise<string[]> {
  const letIn: string[] = [];
  for (const [name, way] of Object.entries(ways)) if (await way()) letIn.push(name);
  return letIn;
}

/** Whether the collection is closed: as the database says, which has to be what the app shows. */
async function saysClosed(): Promise<boolean> {
  const { rows } = await sql(`select 1 from "closed_collection" where id = $1`, collectionId());
  const { rows: collections } = await sql(`select * from "collection" where id = $1`, collectionId());
  const { rows: users } = await sql(`select * from "user" where id = $1`, userId());
  assert.equal(rows.length === 1, (rules.collectionClosing(collections[0]) ?? rules.accountClosing(users[0])) !== null);
  return rows.length === 1;
}

describe("a collection that is open", () => {
  it("is reached every way there is", async () => {
    assert.equal(await saysClosed(), false);
    assert.deepEqual(await open({ ...ofThePerson, ...intoTheCollection }), [...Object.keys(ofThePerson), ...Object.keys(intoTheCollection)]);
  });
});

describe("a closed collection", () => {
  const byStatement = (column: string, value: string) => () => sql(`update "collection" set "${column}" = ${value} where id = $1`, collectionId());
  const marks: Record<string, () => Promise<unknown>> = {
    "archived by the app": () => closing.archiveCollection(userId(), collectionId()),
    "archived by a statement": byStatement("archivedAt", "now()"),
    "archived with a date still to come": byStatement("archivedAt", "now() + interval '1 year'"),
    "to be deleted, said by the app": () => closing.requestCollectionDeletion(userId(), collectionId()),
    "to be deleted, said by a statement": byStatement("deletionRequestedAt", "now()"),
    "being deleted": byStatement("deletionStartedAt", "now()"),
  };

  for (const [name, mark] of Object.entries(marks)) {
    it(`is reached in no way while it is ${name}, and its person signs in as before`, async () => {
      await mark();
      assert.equal(await saysClosed(), true);
      assert.deepEqual(await open(intoTheCollection), []);
      assert.deepEqual(await open(ofThePerson), Object.keys(ofThePerson));

      const back = await closing.restoreCollection(userId(), collectionId());
      assert.equal(back, name.startsWith("archived"), "only an archived one is restored");
      assert.equal(await saysClosed(), !back);
      assert.deepEqual(await open(intoTheCollection), back ? Object.keys(intoTheCollection) : []);
    });
  }

  it("is not among its person's, nor among what the background work finds", async () => {
    const mine = () => handles.personDb(userId()).collection.findMany({ where: { ownerId: userId() }, select: { id: true } });
    const waiting = async () => {
      const work = handles.instanceTaskDb("background_work") as unknown as Record<string, { count(args: object): Promise<number> }>;
      const found: string[] = [];
      for (const model of ["aiBatch", "aiPhotoRead", "allegroConnection", "lotCheckPhoto", "mailMessage", "offerPhotoGeneration", "scanTileSuggestion", "scanUpload"]) {
        const all = await work[model]!.count({});
        const ours = await work[model]!.count({ where: { collectionId: collectionId() } });
        assert.ok(all > 0, `${model}: the other collection's are found in any case`);
        if (ours > 0) found.push(model);
      }
      return found;
    };
    assert.deepEqual(await mine(), [{ id: collectionId() }]);
    assert.equal((await waiting()).length, 8);
    await closing.archiveCollection(userId(), collectionId());
    assert.deepEqual(await mine(), []);
    assert.deepEqual(await waiting(), []);
  });

  it("keeps its address", async () => {
    const { createCollection } = await import("../../src/lib/shell/collection-setup");
    await closing.archiveCollection(userId(), collectionId());
    const { rows } = await sql(`select slug from "collection" where id = $1`, collectionId());
    const made = await createCollection(userId(), rows[0].slug.replaceAll("-", " "), "EUR");
    assert.equal(made.slug, `${rows[0].slug}-2`);
  });

  it("is closed and restored by its own person only", async () => {
    const { userId: other } = isolation.theirs;
    for (const act of [closing.archiveCollection, closing.requestCollectionDeletion, closing.restoreCollection]) {
      await assert.rejects(act(other, collectionId()), /not found or access denied/);
    }
    assert.equal(await saysClosed(), false);
  });

  it("keeps the date it was archived on, and none once its deletion was asked for", async () => {
    await sql(`update "collection" set "archivedAt" = now() - interval '9 days' where id = $1`, collectionId());
    const dates = async () => (await sql(`select "archivedAt", "deletionRequestedAt" from "collection" where id = $1`, collectionId())).rows[0];
    const before = await dates();
    await closing.archiveCollection(userId(), collectionId());
    assert.deepEqual(await dates(), before);
    await closing.requestCollectionDeletion(userId(), collectionId());
    const asked = await dates();
    assert.ok(asked.deletionRequestedAt);
    assert.equal(await closing.restoreCollection(userId(), collectionId()), false);
    await closing.requestCollectionDeletion(userId(), collectionId());
    assert.deepEqual(await dates(), asked);
  });
});

describe("a deleted account", () => {
  const every = () => ({ ...ofThePerson, ...intoTheCollection });
  const byStatement = (column: string, value: string) => () => sql(`update "user" set "${column}" = ${value} where id = $1`, userId());

  it("lets nobody in, and once restored its collection is as it was and its person signs in again", async () => {
    await closing.deleteAccount(userId());
    assert.equal(await saysClosed(), true);
    assert.deepEqual(await open(every()), []);
    // The collection carries no date of its own, so nothing has to be put back in it.
    const { rows } = await sql(`select "archivedAt", "deletionRequestedAt", "deletionStartedAt" from "collection" where id = $1`, collectionId());
    assert.deepEqual(rows, [{ archivedAt: null, deletionRequestedAt: null, deletionStartedAt: null }]);

    assert.equal(await closing.restoreAccount(userId()), true);
    assert.equal(await saysClosed(), false);
    const ended = new Set(ENDED);
    assert.deepEqual(await open(every()), Object.keys(every()).filter((way) => !ended.has(way)));
  });

  for (const [name, mark, restorable] of [
    ["deleted by a statement", byStatement("deletedAt", "now()"), true],
    ["deleted with a date still to come", byStatement("deletedAt", "now() + interval '1 year'"), true],
    ["being deleted for good", byStatement("deletionStartedAt", "now()"), false],
  ] as const) {
    it(`lets nobody in while it is ${name}`, async () => {
      await mark();
      assert.equal(await saysClosed(), true);
      assert.deepEqual(await open(every()), []);
      assert.equal(await closing.restoreAccount(userId()), restorable);
      assert.deepEqual(await open(every()), restorable ? Object.keys(every()) : []);
    });
  }

  it("says to its person why, and only after the right password", async () => {
    await closing.deleteAccount(userId());
    const answer = async (password: string) => {
      const response = await auth.handler(
        new Request("http://localhost:3000/api/auth/sign-in/email", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost:3000" },
          body: JSON.stringify({ email: `${userId()}@example.com`, password }),
        })
      );
      return `${response.status} ${((await response.json()) as { message: string }).message}`;
    };
    assert.match(await answer(PASSWORD), /^403 This account was deleted/);
    assert.match(await answer("another password"), /^401 (?!.*deleted)/);
  });

  it("is no administrator", async () => {
    const { isAdmin } = await import("../../src/lib/admin");
    const before = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = `${userId()}@example.com`;
    try {
      assert.equal(await isAdmin(userId()), true);
      await closing.deleteAccount(userId());
      assert.equal(await isAdmin(userId()), false);
    } finally {
      if (before === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = before;
    }
  });

  it("leaves a collection archived that was so before, and that one's own restoring opens nothing yet", async () => {
    await closing.archiveCollection(userId(), collectionId());
    await closing.deleteAccount(userId());
    assert.equal(await closing.restoreAccount(userId()), true);
    assert.equal(await saysClosed(), true, "archived on its own");

    await closing.deleteAccount(userId());
    assert.equal(await closing.restoreCollection(userId(), collectionId()), true);
    assert.equal(await saysClosed(), true, "closed with the account");
    assert.equal(await closing.restoreAccount(userId()), true);
    assert.equal(await saysClosed(), false);
  });

  it("is not restored twice, nor when it was never deleted", async () => {
    assert.equal(await closing.restoreAccount(userId()), false);
    assert.equal(await closing.restoreCollection(userId(), collectionId()), false);
    await assert.rejects(closing.deleteAccount("nobody-at-all"), /no longer exists/);
  });
});
