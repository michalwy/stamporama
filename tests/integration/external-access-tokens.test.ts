import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { ACCOUNT_URL, Browser, PUBLIC_URL, configureExternalInstallation } from "./fixtures/external-installation";
import { OidcProvider, newKey, type Person } from "./fixtures/oidc-provider";

// The external provider's access tokens on `/api/mcp` and `/api/v1` (#3481; ADR-0096 decision 7),
// through the routes themselves and against the suites' own provider: what a token reaches and may do,
// how a call names its collection, the feedback tools of one that names none here (#3670), every token that is refused, the provider's keys changing or not to
// be had, and what of the app's own is off in this mode or goes on working.

const RUN = `external-tokens-${Date.now()}`;
const MCP = `${PUBLIC_URL}/api/mcp`;
const API = `${PUBLIC_URL}/api/v1`;
/** A second address the provider may issue tokens for. */
const AUDIENCE = "https://collections.example.test";
const HEADER = "Stamporama-Collection";
const provider = new OidcProvider();

async function loadApp() {
  const [db, source, tokens, mcp, api, openapi, resource] = await Promise.all([
    import("./owner-db"),
    import("../../src/lib/auth-source"),
    import("../../src/lib/api-tokens"),
    import("../../src/app/api/mcp/route"),
    import("../../src/app/api/v1/[...path]/route"),
    import("../../src/app/api/v1/openapi.json/route"),
    import("../../src/app/.well-known/oauth-protected-resource/[[...path]]/route"),
  ]);
  return { ...db, ...source, ...tokens, mcp: mcp.POST, api, openapi: openapi.GET, resource: resource.GET };
}
let app: Awaited<ReturnType<typeof loadApp>>;

interface Known extends Person {
  readonly email: string;
  readonly name: string;
  readonly id: string;
  /** The addresses of their collections. */
  readonly slugs: readonly string[];
}

/** Somebody with a row here, made as signing in makes one, and with these collections. */
async function known(label: string, ...names: string[]): Promise<Known> {
  const sub = `${RUN}-${label}`;
  const [id, email, name] = [`user-${sub}`, `${label}@${RUN}.example.com`, `Person ${label}`];
  const made = { createdAt: new Date(), updatedAt: new Date() };
  await app.prisma.user.create({ data: { id, name, email, emailVerified: true, ...made } });
  await app.prisma.account.create({
    data: {
      id: `account-${sub}`,
      providerId: app.EXTERNAL_PROVIDER_ID,
      accountId: app.externalAccountKey(provider.issuer, sub),
      userId: id,
      ...made,
    },
  });
  const slugs = names.map((collection) => `${label}-${collection}`);
  for (const slug of slugs) {
    await app.prisma.collection.create({
      data: {
        ownerId: id,
        name: `Collection ${slug}`,
        slug,
        baseCurrency: "EUR",
        // What a read of the collection is told apart by.
        contacts: { create: { name: `Contact of ${slug}` } },
      },
    });
  }
  return { sub, email, email_verified: true, name, id, slugs };
}

type Wrong = Record<string, unknown>;

/** An access token for `who`, good on both surfaces in everything but what `wrong` says. */
function tokenFor(who: Pick<Person, "sub">, wrong: Wrong = {}, how: { type?: string; forged?: boolean } = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: provider.issuer,
    aud: [MCP, API],
    sub: who.sub,
    iat: now,
    exp: now + 600,
    stamporama_collections: "*",
    stamporama_access: "read-only",
    ...wrong,
  };
  return provider.sign(how.type ?? "at+jwt", claims, { forged: how.forged });
}

/** One JSON-RPC message to `/api/mcp`. */
function mcp(token: string | null, method: string, params: Wrong = {}): Promise<Response> {
  return app.mcp(
    new NextRequest(MCP, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })
  );
}

/** Call a tool: its answer, or the sentence it refused with. */
async function tool(token: string, name: string, args: Wrong = {}): Promise<Record<string, unknown> | string> {
  const response = await mcp(token, "tools/call", { name, arguments: args });
  assert.equal(response.status, 200, await response.clone().text());
  const { result } = (await response.json()) as { result: { isError?: boolean; content: { text: string }[] } };
  return result.isError ? result.content[0].text : JSON.parse(result.content[0].text);
}

/** One call to `/api/v1`. */
function api(token: string | null, path: string, { collection, body }: { collection?: string; body?: unknown } = {}): Promise<Response> {
  const method = body === undefined ? "GET" : "POST";
  const request = new NextRequest(`${API}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(collection === undefined ? {} : { [HEADER]: collection }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return app.api[method](request, { params: Promise.resolve({ path: path.slice(1).split("/") }) });
}

/** Whose contacts a call to `/api/v1` read, or what it was refused with. */
async function read(token: string, collection?: string) {
  const response = await api(token, "/contacts", { collection });
  const body = (await response.json()) as { items?: { name: string }[]; error?: { code: string; accepted?: string[] } };
  return body.items ? body.items.map(({ name }) => name) : { status: response.status, ...body.error };
}

/** Everything of a refusal a caller can see. */
async function seen(response: Response) {
  return { status: response.status, challenge: response.headers.get("www-authenticate"), body: await response.json() };
}

const names = (list: Record<string, unknown> | string) =>
  ((list as { collections: { name: string }[] }).collections ?? []).map(({ name }) => name.replace("Collection ", ""));

before(async () => {
  await provider.start();
  configureExternalInstallation(provider, { STAMPORAMA_OIDC_API_AUDIENCE: AUDIENCE });
  app = await loadApp();
});

after(async () => {
  await provider.stop();
  await app.prisma.user.deleteMany({ where: { OR: [{ email: { contains: RUN } }, { id: { contains: RUN } }] } });
  await app.prisma.$disconnect();
});

describe("what a token reaches", () => {
  it("is every collection of its person, later ones included, or those it names", async () => {
    const ann = await known("ann", "one", "two");
    await known("bob", "one");

    const all = await tokenFor(ann);
    assert.deepEqual(await tool(all, "list_collections").then((list) => [(list as Wrong).access, names(list)]), ["all", ann.slugs]);
    await app.prisma.collection.create({ data: { ownerId: ann.id, name: "Collection ann-three", slug: "ann-three", baseCurrency: "EUR" } });
    assert.deepEqual(names(await tool(all, "list_collections")), [...ann.slugs, "ann-three"], "read at every call");

    // One that is not there, and one that is somebody else's, add nothing.
    const chosen = await tokenFor(ann, { stamporama_collections: ["ann-two", "ann-nine", "bob-one"] });
    const list = await tool(chosen, "list_collections");
    assert.deepEqual([(list as Wrong).access, names(list)], ["selected", ["ann-two"]]);
    assert.deepEqual(await read(chosen), ["Contact of ann-two"]);
    assert.match((await tool(chosen, "find_contacts", { collection: "ann-one" })) as string, /is not a collection this connection reaches/);
  });

  it("is nothing of a closed collection, and nothing at all for a deleted account (#3485)", async () => {
    const una = await known("una", "one", "two");
    const token = await tokenFor(una);
    const close = (slug: string, archivedAt: Date | null) =>
      app.prisma.collection.updateMany({ where: { ownerId: una.id, slug }, data: { archivedAt } });
    await close("una-one", new Date());
    assert.deepEqual(names(await tool(token, "list_collections")), ["una-two"]);
    assert.match((await tool(token, "find_contacts", { collection: "una-one" })) as string, /is not a collection this connection reaches/);
    await close("una-one", null);

    await app.prisma.user.update({ where: { id: una.id }, data: { deletedAt: new Date() } });
    const unknown = await tokenFor({ sub: `${RUN}-nobody` });
    assert.deepEqual(await seen(await mcp(token, "tools/list")), await seen(await mcp(unknown, "tools/list")));
    assert.deepEqual(await seen(await api(token, "/contacts")), await seen(await api(unknown, "/contacts")));
    assert.equal((await mcp(token, "tools/list")).status, 401);
    await app.prisma.user.update({ where: { id: una.id }, data: { deletedAt: null } });
    assert.deepEqual(names(await tool(token, "list_collections")), una.slugs);
  });

  it("is nothing when it names none of theirs, where the installation takes no feedback", async () => {
    const cat = await known("cat", "one");
    for (const stamporama_collections of [[], ["ann-one"]]) {
      const token = await tokenFor(cat, { stamporama_collections });
      assert.equal((await mcp(token, "tools/list")).status, 401);
      assert.equal((await api(token, "/contacts")).status, 401);
    }
  });

  it("is what `/api/v1` chooses among, by the header", async () => {
    const dan = await known("dan", "one", "two");
    const { id } = await app.prisma.collection.findFirstOrThrow({ where: { ownerId: dan.id, slug: "dan-two" } });
    const all = await tokenFor(dan);
    assert.deepEqual(await read(all, "dan-one"), ["Contact of dan-one"]);
    assert.deepEqual(await read(all, "dan-two"), ["Contact of dan-two"]);
    assert.deepEqual(await read(all, id), ["Contact of dan-two"]);

    // Left out, unknown, somebody else's, and one of theirs the token does not name.
    const one = await tokenFor(dan, { stamporama_collections: ["dan-one"] });
    for (const [token, header, accepted] of [
      [all, undefined, dan.slugs],
      [all, "", dan.slugs],
      [all, "dan-nine", dan.slugs],
      [all, "ann-one", dan.slugs],
      [one, "dan-two", ["dan-one"]],
    ] as const) {
      const refused = await read(token, header);
      assert.ok(!Array.isArray(refused));
      assert.deepEqual([refused.status, refused.code, refused.accepted], [400, "invalid_request", [...accepted]], String(header));
    }
    assert.deepEqual(await read(one), ["Contact of dan-one"], "with one reachable it may be left out");
    assert.deepEqual(await read(one, "dan-one"), ["Contact of dan-one"]);
  });
});

describe("a token that names none of its person's collections here (#3670)", () => {
  const FIVE = ["send_feedback", "list_my_feedback", "get_my_feedback", "comment_on_my_feedback", "reopen_my_feedback"];
  const { STAMPORAMA_FEEDBACK, ADMIN_EMAILS } = process.env;
  const set = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  before(() => set("STAMPORAMA_FEEDBACK", "on"));
  after(async () => {
    set("STAMPORAMA_FEEDBACK", STAMPORAMA_FEEDBACK);
    set("ADMIN_EMAILS", ADMIN_EMAILS);
    await app.prisma.feedbackReport.deleteMany({ where: { userId: { contains: RUN } } });
  });

  /** The tools a token is offered, and the whole answer. */
  async function offered(token: string) {
    const response = await mcp(token, "tools/list");
    assert.equal(response.status, 200);
    const text = await response.text();
    return { text, tools: (JSON.parse(text) as { result: { tools: { name: string }[] } }).result.tools.map(({ name }) => name) };
  }

  it("has the five tools about the person's own reports, a read-only one too", async () => {
    const [zoe, other] = [await known("zoe", "one", "two"), await known("other", "one")];
    const [, two] = await app.prisma.collection.findMany({ where: { ownerId: zoe.id }, orderBy: { slug: "asc" } });
    const sent = await app.prisma.feedbackReport.create({
      data: { kind: "problem", message: "Sent in the app", source: "app", route: `/c/${two.slug}/stamps`, userId: zoe.id, collectionId: two.id, appVersion: "1.0.0" },
    });
    const foreign = await app.prisma.feedbackReport.create({
      data: { kind: "problem", message: "Somebody else's", source: "app", route: "/c/other-one/stamps", userId: other.id, appVersion: "1.0.0" },
    });

    const answers: unknown[] = [];
    const ask = async (token: string, name: string, args: Wrong = {}) => {
      const answer = await tool(token, name, args);
      answers.push(answer);
      return answer as Wrong;
    };
    for (const [stamporama_access, stamporama_collections] of [["read-only", []], ["read-write", ["zoe-nine", "other-one"]]]) {
      const token = await tokenFor(zoe, { stamporama_access, stamporama_collections });
      const connecting = await mcp(token, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
      assert.equal(connecting.status, 200);
      const connected = (await connecting.json()) as { result: { instructions: string; capabilities: object } };
      assert.match(connected.result.instructions, /none of the collector's collections/);
      assert.deepEqual(Object.keys(connected.result.capabilities), ["tools"], "no views");
      const { tools, text } = await offered(token);
      assert.deepEqual(tools.sort(), [...FIVE].sort());
      answers.push(connected, text);

      const { id } = await ask(token, "send_feedback", { kind: "idea", message: `Sent ${stamporama_access}` });
      const mine = await app.prisma.feedbackReport.findUniqueOrThrow({ where: { id: String(id) } });
      assert.deepEqual([mine.userId, mine.collectionId, mine.source], [zoe.id, null, "mcp"]);
      const list = (await ask(token, "list_my_feedback")) as { items: { id: string }[]; total: number };
      assert.ok([id, sent.id].every((one) => list.items.some((row) => row.id === one)), "those sent in a collection as well");
      assert.ok(!list.items.some((row) => row.id === foreign.id));
      assert.equal((await ask(token, "get_my_feedback", { feedback_id: sent.id })).message, "Sent in the app");
      assert.match(String(await tool(token, "get_my_feedback", { feedback_id: foreign.id })), /has sent no report with that id/);
      const commented = await ask(token, "comment_on_my_feedback", { feedback_id: id, message: "One thing more" });
      assert.deepEqual((commented.comments as { by: string; message: string }[]).map(({ by, message }) => [by, message]), [["you", "One thing more"]]);
      await app.prisma.feedbackReport.update({ where: { id: String(id) }, data: { status: "resolved", doneAt: new Date() } });
      assert.equal((await ask(token, "reopen_my_feedback", { feedback_id: id, reason: "Still there" })).status, "new");
    }
    const said = JSON.stringify(answers);
    for (const { id, slug, name } of await app.prisma.collection.findMany({ where: { ownerId: zoe.id } })) {
      for (const word of [id, slug, name]) assert.ok(!said.includes(word), `says ${word}`);
    }
  });

  it("is refused every other tool as a bad token is, an administrator's too, and all of `/api/v1`", async () => {
    const roy = await known("roy", "one");
    set("ADMIN_EMAILS", roy.email);
    const token = await tokenFor(roy, { stamporama_access: "read-write", stamporama_collections: [] });
    const { resetRateLimits } = await import("../../src/lib/rate-limit-store");
    const { ADMIN_OPERATIONS } = await import("../../src/lib/agent-api/admin-registry");

    // With a collection the same person has them all, so what is refused below is there to be refused.
    const { tools: all } = await offered(await tokenFor(roy, { stamporama_access: "read-write", stamporama_collections: roy.slugs }));
    for (const { name } of ADMIN_OPERATIONS) assert.ok(all.includes(name), name);
    const others = [...all.filter((name) => !FIVE.includes(name)), "no_such_tool", undefined];
    assert.equal(others.length, all.length - FIVE.length + 2);
    assert.ok(others.includes("list_collections"));

    const bad = JSON.stringify(await seen(await mcp(await tokenFor(roy, {}, { forged: true }), "tools/list")));
    assert.match(bad, /^\{"status":401,/);
    const rows = () => app.prisma.contact.count({ where: { collection: { ownerId: roy.id } } });
    const contacts = await rows();
    const refusedOf = async (name: string | undefined) => {
      const answer = await seen(await mcp(token, "tools/call", { name, arguments: { collection: roy.slugs[0], name: "New one" } }));
      assert.equal(JSON.stringify(answer), bad, name);
    };
    for (let from = 0; from < others.length; from += 10) {
      if (from % 200 === 0) resetRateLimits();
      await Promise.all(others.slice(from, from + 10).map(refusedOf));
    }
    resetRateLimits();
    assert.equal(await rows(), contacts);
    assert.deepEqual((await offered(token)).tools.sort(), [...FIVE].sort(), "an administrator is offered no more");
    for (const path of ["/contacts", "/my-feedback"]) assert.equal((await api(token, path)).status, 401, path);
    const document = await app.openapi(new NextRequest(`${API}/openapi.json`, { headers: { authorization: `Bearer ${token}` } }));
    assert.equal(document.status, 401);
  });

  it("counts a call to another tool for the address, as any that is refused", async () => {
    const sam = await known("sam", "one");
    const token = await tokenFor(sam, { stamporama_collections: [] });
    const { resetRateLimits, rateLimitLeft } = await import("../../src/lib/rate-limit-store");
    const { clientAddress } = await import("../../src/lib/rate-limit");
    const left = async () => (await rateLimitLeft(`mcp:address:${clientAddress(new Headers())}`, 1)).ok;
    resetRateLimits();
    await offered(token);
    assert.equal(await left(), true);
    assert.equal((await mcp(token, "tools/call", { name: "list_collections" })).status, 401);
    assert.equal(await left(), false);
    resetRateLimits();
  });

  it("is no good for whoever has no collection here, with the same answer as any bad token", async () => {
    const [tom, bareToo, gone] = [await known("tom", "one"), await known("bare-too"), await known("gone", "one")];
    await app.prisma.collection.updateMany({ where: { ownerId: tom.id }, data: { archivedAt: new Date() } });
    await app.prisma.user.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    const bad = await seen(await mcp(await tokenFor(tom, {}, { forged: true }), "tools/list"));
    assert.equal(bad.status, 401);
    for (const who of [tom, bareToo, gone, { sub: `${RUN}-nobody` }]) {
      for (const stamporama_collections of [[], ["ann-one"], ["tom-one"], "*"]) {
        const token = await tokenFor(who, { stamporama_collections });
        assert.deepEqual(await seen(await mcp(token, "tools/list")), bad, who.sub);
        assert.deepEqual(await seen(await mcp(token, "tools/call", { name: "list_my_feedback" })), bad, who.sub);
      }
    }

    // Closed is not gone: opened again, it is a collection here once more.
    await app.prisma.collection.updateMany({ where: { ownerId: tom.id }, data: { archivedAt: null } });
    assert.equal((await offered(await tokenFor(tom, { stamporama_collections: [] }))).tools.length, FIVE.length);
  });
});

describe("what a token may do", () => {
  it("is to read, or to read and write, on both surfaces", async () => {
    const eve = await known("eve", "one");
    const [reads, writes] = await Promise.all(["read-only", "read-write"].map((stamporama_access) => tokenFor(eve, { stamporama_access })));
    const contacts = () => app.prisma.contact.count({ where: { collection: { ownerId: eve.id } } });

    const refused = await api(reads, "/contacts", { body: { name: "New one" } });
    assert.equal(refused.status, 403);
    assert.ok((await refused.text()).includes(ACCOUNT_URL), "it says where a wider one is given");
    assert.match((await tool(reads, "create_contact", { name: "New one" })) as string, /needs a token with the `read_write` scope/);
    assert.equal(await contacts(), 1);

    assert.equal((await api(writes, "/contacts", { body: { name: "New one" } })).status, 200);
    assert.equal(typeof (await tool(writes, "create_contact", { name: "Another" })), "object");
    assert.equal(await contacts(), 3);
  });

  it("covers the same tools and the same operations as in an installation with its own accounts", async () => {
    const fay = await known("fay", "one", "two");
    const token = await tokenFor(fay);
    const { buildToolList, listCollectionsTool } = await import("../../src/lib/agent-api/mcp");
    const { OPERATIONS } = await import("../../src/lib/agent-api/registry");
    const { result } = (await (await mcp(token, "tools/list")).json()) as { result: { tools: { name: string }[] } };
    assert.deepEqual(
      result.tools.map(({ name }) => name).sort(),
      [listCollectionsTool, ...buildToolList(OPERATIONS)].map(({ name }) => name).sort()
    );

    // The document says how to name a collection, so asking for it does not require that.
    const document = await app.openapi(new NextRequest(`${API}/openapi.json`, { headers: { authorization: `Bearer ${token}` } }));
    assert.equal(document.status, 200);
    const { paths, components, info } = (await document.json()) as {
      paths: Record<string, Record<string, { operationId?: string }>>;
      components: { parameters: Record<string, { name: string }> };
      info: { description: string };
    };
    const operations = Object.values(paths).flatMap((path) => Object.values(path).flatMap(({ operationId }) => operationId ?? []));
    assert.deepEqual(operations.sort(), OPERATIONS.map(({ name }) => name).sort());
    assert.equal(components.parameters.Collection.name, HEADER);
    assert.ok(info.description.includes(ACCOUNT_URL));
  });
});

describe("a token that is no good", () => {
  it("is refused with one and the same answer, whatever is wrong with it", async () => {
    const gus = await known("gus", "one");
    const nobody = { sub: `${RUN}-nobody` };
    const bare = await known("bare");
    const now = Math.floor(Date.now() / 1000);
    const users = await app.prisma.user.count({ where: { id: { contains: RUN } } });
    const { token: own } = await app.createAssistantToken(
      gus.id,
      (await app.prisma.collection.findFirstOrThrow({ where: { ownerId: gus.id } })).id,
      { scope: "read_write", kind: "agent" }
    );

    const bad: Record<string, string> = {
      "has ended": await tokenFor(gus, { iat: now - 900, exp: now - 100 }),
      "lives too long": await tokenFor(gus, { iat: now, exp: now + 3_601 }),
      "is from the future": await tokenFor(gus, { iat: now + 300, exp: now + 900 }),
      "is by another issuer": await tokenFor(gus, { iss: "https://elsewhere.example" }),
      "is for something else": await tokenFor(gus, { aud: "https://elsewhere.example/api/mcp" }),
      "is for the app as a client": await tokenFor(gus, { aud: provider.clientId }),
      "is an ID token": await tokenFor(gus, {}, { type: "JWT" }),
      "is a grant": await tokenFor(gus, {}, { type: "stamporama-collection-grant+jwt" }),
      "is signed by nobody known": await tokenFor(gus, {}, { forged: true }),
      "says nothing of access": await tokenFor(gus, { stamporama_access: undefined }),
      "says nothing of collections": await tokenFor(gus, { stamporama_collections: undefined }),
      "is for somebody without a row": await tokenFor(nobody, { email: `nobody@${RUN}.example.com`, email_verified: true }),
      "is for somebody without a collection": await tokenFor(bare),
      "is the app's own": own,
      "is not a token": "nonsense",
    };
    const answers = { mcp: new Set<string>(), api: new Set<string>() };
    for (const [what, token] of Object.entries(bad)) {
      const [onMcp, onApi] = [await seen(await mcp(token, "tools/list")), await seen(await api(token, "/contacts"))];
      assert.deepEqual([onMcp.status, onApi.status], [401, 401], what);
      answers.mcp.add(JSON.stringify(onMcp));
      answers.api.add(JSON.stringify(onApi));
    }
    assert.deepEqual([answers.mcp.size, answers.api.size], [1, 1], "none says which check failed");
    const metadata = `${PUBLIC_URL}/.well-known/oauth-protected-resource`;
    assert.ok([...answers.mcp][0].includes(`${metadata}/api/mcp`));
    assert.ok([...answers.api][0].includes(`${metadata}/api/v1`));
    assert.equal(await app.prisma.user.count({ where: { id: { contains: RUN } } }), users);
    assert.equal(await app.prisma.user.count({ where: { email: { contains: "nobody@" } } }), 0, "and nobody gets a row");

    // Without any, a client is told the same address, and not that its token is bad.
    for (const surface of [answers.mcp, answers.api]) assert.match([...surface][0], /invalid_token/);
    for (const without of [await seen(await mcp(null, "tools/list")), await seen(await api(null, "/contacts"))]) {
      assert.equal(without.status, 401);
      assert.ok(without.challenge?.includes(metadata));
      assert.doesNotMatch(without.challenge!, /invalid_token/);
    }
  });

  it("may be good on the other surface: each is for one address, unless the installation names a third", async () => {
    const hal = await known("hal", "one");
    const works = async (aud: unknown) => {
      const token = await tokenFor(hal, { aud });
      return [(await mcp(token, "tools/list")).status, (await api(token, "/contacts")).status];
    };
    assert.deepEqual(await works(MCP), [200, 401]);
    assert.deepEqual(await works(API), [401, 200]);
    assert.deepEqual(await works(AUDIENCE), [200, 200]);
  });

  it("is given a minute, because two clocks differ", async () => {
    const ida = await known("ida", "one");
    const now = Math.floor(Date.now() / 1000);
    assert.equal((await mcp(await tokenFor(ida, { iat: now - 600, exp: now - 30 }), "tools/list")).status, 200);
    assert.equal((await mcp(await tokenFor(ida, { iat: now + 30, exp: now + 600 }), "tools/list")).status, 200);
  });
});

describe("the person's name and address in a token", () => {
  it("are followed as at a sign-in, the address only when it is verified", async () => {
    const [jan, kim] = [await known("jan", "one"), await known("kim", "one")];
    const row = (id: string) => app.prisma.user.findUniqueOrThrow({ where: { id }, select: { name: true, email: true, emailVerified: true } });
    const call = async (more: Wrong) => assert.equal((await mcp(await tokenFor(jan, more), "tools/list")).status, 200);

    await call({});
    await call({ email: `other@${RUN}.example.com`, email_verified: false });
    assert.deepEqual(await row(jan.id), { name: jan.name, email: jan.email, emailVerified: true });
    await call({ email: `Jan2@${RUN}.example.com`, email_verified: true, name: "Jan Nowak" });
    assert.deepEqual(await row(jan.id), { name: "Jan Nowak", email: `jan2@${RUN}.example.com`, emailVerified: true });

    // The provider reports an address for one person at a time, so the other row is out of date.
    await call({ email: kim.email, email_verified: true });
    assert.equal((await row(jan.id)).email, kim.email);
    assert.notEqual((await row(kim.id)).email, kim.email);
  });

  it("never take the address of an account the installation made itself, and the call goes on", async (t) => {
    const lea = await known("lea", "one");
    const email = `local@${RUN}.example.com`;
    const made = { createdAt: new Date(), updatedAt: new Date() };
    await app.prisma.user.create({ data: { id: `local-${RUN}`, name: "Local", email, emailVerified: true, ...made } });
    const log = t.mock.method(console, "error", () => {});
    assert.equal((await mcp(await tokenFor(lea, { email, email_verified: true }), "tools/list")).status, 200);
    assert.equal(log.mock.callCount(), 1);
    assert.equal((await app.prisma.user.findUniqueOrThrow({ where: { email } })).id, `local-${RUN}`);
    assert.equal((await app.prisma.user.findUniqueOrThrow({ where: { id: lea.id } })).email, lea.email);
  });
});

describe("the provider's keys", () => {
  const HOUR = 3_600_000;

  it("are not asked for at every call, and a new one is found by its first token", async (t) => {
    const max = await known("max", "one");
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * HOUR });
    const status = async () => (await mcp(await tokenFor(max), "tools/list")).status;
    assert.equal(await status(), 200);
    const reads = provider.keyReads;
    t.mock.timers.tick(31_000);
    for (let i = 0; i < 3; i += 1) assert.equal(await status(), 200);
    assert.equal(provider.keyReads, reads);

    provider.keys = [await newKey("RS256"), ...provider.keys];
    assert.equal(await status(), 200, "published just now");
    assert.equal(provider.keyReads, reads + 1);

    // A withdrawn key is good for the ten minutes the copy is kept, and no longer.
    const [, old] = provider.keys;
    provider.keys = [provider.keys[0]];
    const underOld = async () => {
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: provider.issuer, aud: MCP, sub: max.sub, iat: now, exp: now + 60 };
      const access = { stamporama_collections: "*", stamporama_access: "read-only" };
      return (await mcp(await provider.sign("at+jwt", { ...claims, ...access }, { key: old }), "tools/list")).status;
    };
    assert.equal(await underOld(), 200);
    t.mock.timers.tick(10 * 60_000 + 1_000);
    assert.equal(await underOld(), 401);
    assert.equal(await underOld(), 401);
    assert.equal(provider.keyReads, reads + 2, "and it does not make the app ask again");
  });

  it("not to be had says nothing about the token: it is asked to come back", async (t) => {
    const ned = await known("ned", "one");
    const log = t.mock.method(console, "error", () => {});
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 4 * HOUR });
    const token = await tokenFor(ned);
    const counts = await import("../../src/lib/rate-limit-store");
    counts.resetRateLimits();
    const figures = await import("../../src/lib/agent-api/call-figures");
    figures.startCallFigures([]);
    await provider.stop();
    try {
      for (const response of [await mcp(token, "tools/list"), await api(token, "/contacts")]) {
        assert.equal(response.status, 503);
        assert.equal(response.headers.get("retry-after"), "30");
        assert.equal(((await response.json()) as { error: { code: string } }).error.code, "unavailable");
      }
      // For the monitoring it is our own fault, and not a wrong token (#3695).
      const refused = figures.callFiguresText().split("\n").filter((line) => /^mcp_requests.* [1-9]/.test(line));
      assert.deepEqual(refused, ['mcp_requests_refused_total{reason="unavailable"} 1']);
    } finally {
      figures.stopCallFigures();
      await provider.start();
    }
    assert.ok(log.mock.calls.every((call) => String(call.arguments[0]).includes("keys cannot be read")));
    // Nor is it counted as a call without a good token (#3524).
    const keys = ["mcp", "api"].map((surface) => counts.storedRateLimitKey(`${surface}:address:unknown`));
    const counted = () => app.prisma.rateLimitWindow.count({ where: { key: { in: keys } } });
    assert.equal(await counted(), 0);
    assert.deepEqual([(await mcp(null, "tools/list")).status, (await api(null, "/contacts")).status], [401, 401]);
    assert.equal(await counted(), 2, "which one without a token is");
    assert.equal((await mcp(token, "tools/list")).status, 200);
  });
});

describe("what is the app's own", () => {
  it("is no authorization server: none of its addresses is found", async () => {
    const olga = await known("olga", "one");
    const [metadata, register, token, revoke] = await Promise.all([
      import("../../src/app/.well-known/oauth-authorization-server/route"),
      import("../../src/app/api/oauth/register/route"),
      import("../../src/app/api/oauth/token/route"),
      import("../../src/app/api/oauth/revoke/route"),
    ]);
    const post = (path: string) =>
      new NextRequest(`${PUBLIC_URL}${path}`, { method: "POST", body: JSON.stringify({ redirect_uris: ["https://app.example/cb"] }) });
    const answers = [
      await metadata.GET(new NextRequest(`${PUBLIC_URL}/.well-known/oauth-authorization-server`)),
      await register.POST(post("/api/oauth/register")),
      await token.POST(post("/api/oauth/token")),
      await revoke.POST(post("/api/oauth/revoke")),
    ];
    assert.deepEqual(answers.map(({ status }) => status), [404, 404, 404, 404]);

    provider.person = olga;
    const browser = new Browser();
    await browser.open("/collections");
    assert.equal(await browser.userId(), olga.id);
    assert.match((await browser.open("/oauth/authorize?client_id=x")).words, /^NEXT_HTTP_ERROR_FALLBACK;404/);
    const actions = await import("../../src/app/actions/oauth");
    const access = { all: true, collectionIds: [] };
    const decided = await browser.act("/oauth/authorize", () => actions.decideOAuthAuthorizationAction({}, { allow: true, access, scope: "read" }));
    const changed = await browser.act("/c/olga-one/settings", () => actions.updateOAuthGrantAccessAction("x", access));
    const ended = await browser.act("/c/olga-one/settings", () => actions.revokeOAuthGrantAction("x"));
    for (const answer of [decided, changed, ended]) assert.match((answer as { message: string }).message, /in your account, not here/);
  });

  it("is the metadata of both surfaces, naming the provider", async () => {
    const describes = async (path: string[]) => {
      const address = ["/.well-known/oauth-protected-resource", ...path].join("/");
      const response = await app.resource(new NextRequest(`${PUBLIC_URL}${address}`), { params: Promise.resolve({ path }) });
      const body = (await response.json()) as { resource?: string; authorization_servers?: string[] };
      return [response.status, body.resource, body.authorization_servers];
    };
    assert.deepEqual(await describes([]), [200, MCP, [provider.issuer]]);
    assert.deepEqual(await describes(["api", "mcp"]), [200, MCP, [provider.issuer]]);
    assert.deepEqual(await describes(["api", "v1"]), [200, API, [provider.issuer]]);
    assert.deepEqual(await describes(["api", "v2"]), [404, undefined, undefined]);
  });

  it("is the extension's token, on its own routes; one for an agent is not made and opens nothing", async () => {
    const pia = await known("pia", "one", "two");
    const [one, two] = await app.prisma.collection.findMany({ where: { ownerId: pia.id }, orderBy: { slug: "asc" } });
    provider.person = pia;
    const browser = new Browser();
    const settings = "/c/pia-one/settings";
    await browser.open(settings);
    const { createAssistantTokenAction } = await import("../../src/app/actions/assistant");
    const make = (kind: string) => {
      const form = new FormData();
      for (const [name, value] of Object.entries({ kind, scope: "read_write", label: `for ${kind}` })) form.set(name, value);
      return browser.act(settings, () => createAssistantTokenAction(one.id, form));
    };
    const refused = await make("agent");
    assert.match((refused as { message: string }).message, /in your account, not here/);
    assert.equal(await app.prisma.assistantToken.count({ where: { collectionId: one.id } }), 0);
    const made = await make("extension");
    assert.equal(made.status, "success");
    const { token: agents } = await app.createAssistantToken(pia.id, one.id, { scope: "read_write", kind: "agent", label: "from before" });

    const { authorizeCollectionCaller } = await import("../../src/lib/route-auth");
    const extension = (made as { token: string }).token;
    assert.deepEqual(await authorizeCollectionCaller(null, `Bearer ${extension}`, one.id), { ownerId: pia.id, canWrite: true });
    assert.equal(await authorizeCollectionCaller(null, `Bearer ${extension}`, two.id), null);
    assert.equal(await authorizeCollectionCaller(null, `Bearer ${agents}`, one.id), null);
    // Nor does the provider's token open the routes of the app's screens.
    assert.equal(await authorizeCollectionCaller(null, `Bearer ${await tokenFor(pia)}`, one.id), null);
    for (const token of [extension, agents]) {
      assert.equal((await mcp(token, "tools/list")).status, 401);
      assert.equal((await api(token, "/contacts")).status, 401);
    }

    // Settings keeps the extension, and leads to the account for the rest.
    const { words } = await browser.open(settings);
    assert.ok(words.includes(ACCOUNT_URL));
    assert.ok(words.includes("for extension"));
    assert.ok(!words.includes("from before"));
  });
});
