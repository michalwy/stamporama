import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Browser, PUBLIC_URL, configureExternalInstallation } from "./fixtures/external-installation";
import { OidcProvider, newKey, type Person } from "./fixtures/oidc-provider";

// Creating a collection with the external provider's grant (#3480; ADR-0096 decision 6), against the
// suites' own provider: the grant as a ground to be let in, on the page and when the form is sent;
// every refusal with nothing left behind; and one grant good for one collection.

const RUN = `external-grant-${Date.now()}`;
const NEW_COLLECTION_URL = "https://account.example.test/new-collection";
const provider = new OidcProvider();

/** What the page hands its form. The form itself needs a browser, so a walk sees only this of it. */
const FORM = /granted slug/;

let prisma: typeof import("../../src/lib/db").prisma;

const person = (label: string): Person => ({
  sub: `${RUN}-${label}`,
  email: `${label}@${RUN}.example.com`,
  email_verified: true,
  name: `Person ${label}`,
});

/** A grant for `who`, right in everything but what `wrong` says. */
function grantFor(who: Person, wrong: Record<string, unknown> = {}, how: { type?: string; forged?: boolean } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: provider.issuer,
    aud: provider.clientId,
    sub: who.sub,
    iat: now,
    exp: now + 600,
    jti: `${RUN}-${randomUUID()}`,
    stamporama_collection_slug: "first-stamps",
    ...wrong,
  };
  const token = provider.sign(how.type ?? "stamporama-collection-grant+jwt", claims, { forged: how.forged });
  return token.then((grant) => ({ grant, jti: claims.jti as string, address: `/collections/new?grant=${grant}` }));
}

/** Everything of this file that creating a collection or being let in writes. */
async function rows() {
  const ours = { contains: RUN };
  const [users, collections, spent] = await Promise.all([
    prisma.user.findMany({ where: { email: ours }, select: { id: true, email: true }, orderBy: { id: "asc" } }),
    prisma.collection.findMany({ where: { owner: { email: ours } }, select: { id: true }, orderBy: { id: "asc" } }),
    prisma.spentGrant.findMany({ where: { jti: ours }, orderBy: { jti: "asc" } }),
  ]);
  return { users, collections, spent };
}

/** Send the form of the page: where it leads, or what it says instead. */
async function submit(browser: Browser, form: Record<string, string> = {}): Promise<string> {
  const { createCollectionAction } = await import("../../src/app/actions/collections");
  const data = new FormData();
  for (const [name, value] of Object.entries({ name: "My stamps", baseCurrency: "PLN", ...form })) data.set(name, value);
  try {
    const result = await browser.act("/collections/new", () => createCollectionAction({ status: "idle" }, data));
    return result.status === "error" ? result.message : result.status;
  } catch (error) {
    const digest = (error as { digest?: unknown }).digest;
    if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT;")) throw error;
    return digest.split(";")[2];
  }
}

const collectionsOf = (who: Person) =>
  prisma.collection.findMany({ where: { owner: { email: who.email } }, orderBy: { createdAt: "asc" } });

/** `who`, let in with a grant and with the collection it was for. */
async function withFirstCollection(label: string) {
  const who = person(label);
  provider.person = who;
  const browser = new Browser();
  await browser.open((await grantFor(who)).address);
  assert.equal(await submit(browser), "/c/first-stamps");
  return { who, browser };
}

before(async () => {
  await provider.start();
  configureExternalInstallation(provider, { STAMPORAMA_OIDC_NEW_COLLECTION_URL: NEW_COLLECTION_URL });
  ({ prisma } = await import("../../src/lib/db"));
});

after(async () => {
  await provider.stop();
  await prisma.spentGrant.deleteMany({ where: { jti: { contains: RUN } } });
  await prisma.user.deleteMany({ where: { email: { contains: RUN } } });
  await prisma.$disconnect();
});

describe("a person without a row here, with a grant", () => {
  it("is let in, and creates their first collection under the address it names", async () => {
    const ann = person("ann");
    provider.person = ann;
    const { address, jti, grant } = await grantFor(ann);
    const browser = new Browser();
    const place = await browser.open(address);

    assert.equal(place.path, "/collections/new", "the grant is out of the address");
    assert.deepEqual(
      place.trail.slice(1).map((hop) => hop.split("?")[0]),
      ["/collections/new", "/sign-in", "/sign-in/start", `${provider.issuer}/authorize`, "/api/auth/callback/oidc", "/collections/new"]
    );
    assert.ok(!place.trail.slice(1).some((hop) => hop.includes(grant)), "and in none after the first");
    assert.ok(place.words.includes("first-stamps"), "the address is shown");
    assert.match(place.words, FORM);
    assert.deepEqual(await collectionsOf(ann), [], "looking creates nothing");

    assert.equal(await submit(browser), "/c/first-stamps");
    const [collection, ...others] = await collectionsOf(ann);
    assert.deepEqual(others, []);
    assert.deepEqual([collection.slug, collection.name, collection.baseCurrency], ["first-stamps", "My stamps", "PLN"]);
    assert.ok((await prisma.stampCondition.count({ where: { collectionId: collection.id } })) > 0, "with its starting data");
    assert.equal(await prisma.spentGrant.count({ where: { jti } }), 1);
    assert.equal(browser.jar.has("stamporama_collection_grant"), false);
    assert.equal((await browser.open("/c/first-stamps")).path, "/c/first-stamps");

    // From now on the collection is their ground, and no grant is needed.
    assert.equal((await new Browser().open("/c/first-stamps")).path, "/c/first-stamps");
  });

  it("gets the name the grant carries, whatever the form says", async () => {
    const bea = person("bea");
    provider.person = bea;
    const browser = new Browser();
    const place = await browser.open((await grantFor(bea, { stamporama_collection_name: "Łódź 1918" })).address);
    assert.ok(place.words.includes("Łódź 1918"));
    assert.equal(await submit(browser, { name: "Another" }), "/c/first-stamps");
    assert.equal((await collectionsOf(bea))[0].name, "Łódź 1918");
  });

  it("is taken to the form when they arrive by another way, after changing the account", async () => {
    const { address } = await grantFor(person("cid"));
    provider.person = person("cid-other");
    const browser = new Browser();
    const refused = await browser.open(address);
    assert.match(refused.words, /is for another account/);
    await browser.open("/sign-in/switch");
    provider.person = person("cid");
    assert.equal((await browser.open("/sign-in/start")).path, "/collections/new");
    assert.equal(await submit(browser), "/c/first-stamps");
    assert.deepEqual(await collectionsOf(person("cid-other")), []);
  });
});

describe("a grant that is no good", () => {
  const now = Math.floor(Date.now() / 1000);
  const NOT_VALID: Record<string, [Record<string, unknown>, { type?: string; forged?: boolean }?]> = {
    "a signature by a key that is not published": [{}, { forged: true }],
    "another type": [{}, { type: "JWT" }],
    "an access token's type": [{}, { type: "at+jwt" }],
    "another issuer": [{ iss: "https://elsewhere.example" }],
    "another audience": [{ aud: `${PUBLIC_URL}/api/mcp` }],
    "a life of more than ten minutes": [{ iat: now, exp: now + 660 }],
    "issued in the future": [{ iat: now + 300, exp: now + 600 }],
    "no end": [{ exp: undefined }],
    "no identifier": [{ jti: undefined }],
    "an identifier too long to keep": [{ jti: `${RUN}-${"x".repeat(300)}` }],
    "no address": [{ stamporama_collection_slug: undefined }],
    "an address of another shape": [{ stamporama_collection_slug: "First Stamps" }],
    "a name too long": [{ stamporama_collection_name: "x".repeat(101) }],
  };

  it("lets in nobody who has no row, and leaves none", async () => {
    const dee = person("dee");
    const before = await rows();
    const { who: earlier } = await withFirstCollection("dee-earlier");
    const used = (await prisma.spentGrant.findMany({ where: { jti: { contains: RUN } } })).at(-1)!;
    const after = await rows();
    assert.notDeepEqual(after, before, `${earlier.sub} is here now`);

    const cases: [string, string, RegExp][] = [
      ["one that has ended", (await grantFor(dee, { iat: now - 700, exp: now - 100 })).address, /has ended/],
      ["one for somebody else", (await grantFor(person("somebody"))).address, /is for another account/],
      ["one used already", (await grantFor(dee, { jti: used.jti })).address, /has been used already/],
      ["no token at all", "/collections/new?grant=nonsense", /is not valid/],
      ["an empty one", "/collections/new?grant=", /is not valid/],
      ["one no cookie can hold", `/collections/new?grant=${"x".repeat(5000)}.x.x`, /is not valid/],
    ];
    for (const [what, [wrong, how]] of Object.entries(NOT_VALID)) {
      cases.push([what, (await grantFor(dee, wrong, how)).address, /is not valid/]);
    }
    for (const [what, address, says] of cases) {
      provider.person = dee;
      const browser = new Browser();
      const place = await browser.open(address);
      assert.match(place.path, /^\/sign-in\/refused\?/, what);
      assert.match(place.words, says, what);
      assert.ok(place.words.includes(NEW_COLLECTION_URL), "with the way to start again");
      assert.equal(await browser.userId(), null, what);
      assert.deepEqual(await rows(), after, what);
    }
  });

  it("creates nothing for somebody who is signed in, on the page or when the form is sent", async () => {
    const { who: eve, browser } = await withFirstCollection("eve");
    const [{ jti: used }] = await prisma.spentGrant.findMany({ where: { jti: { contains: RUN } }, take: 1 });
    const second = { stamporama_collection_slug: "second" };
    const before = await rows();
    for (const [grant, says] of [
      [await grantFor(eve, second, { forged: true }), /is not valid/],
      [await grantFor(eve, { ...second, iat: now - 700, exp: now - 100 }), /has ended/],
      [await grantFor(person("somebody"), second), /is for another account/],
      [await grantFor(eve, { ...second, jti: used }), /has been used already/],
      [await grantFor(eve), /You already have a collection at this address/],
    ] as const) {
      const place = await browser.open(grant.address);
      assert.equal(place.path, "/collections/new");
      assert.match(place.words, says);
      assert.doesNotMatch(place.words, FORM, "no form");
      assert.match(await submit(browser), says);
      assert.deepEqual(await rows(), before);
    }
  });

  it("is refused when the form is sent, though it was good when the page was opened", async (t) => {
    const { who: fay, browser } = await withFirstCollection("fay");
    const { address } = await grantFor(fay, { stamporama_collection_slug: "second" });
    assert.match((await browser.open(address)).words, FORM);
    const before = await rows();
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 11 * 60_000 + 1_000 });
    assert.match(await submit(browser), /has ended/);
    t.mock.timers.reset();
    assert.deepEqual(await rows(), before);
  });

  it("is not called bad while the provider's keys cannot be had", async (t) => {
    const { who: gil, browser } = await withFirstCollection("gil");
    const { address } = await grantFor(gil, { stamporama_collection_slug: "second", iat: now + 3_600, exp: now + 4_200 });
    const log = t.mock.method(console, "error", () => {});
    // Kept for ten minutes and no longer.
    t.mock.timers.enable({ apis: ["Date"], now: (now + 3_600) * 1000 });
    await provider.stop();
    try {
      assert.match((await browser.open(address)).words, /cannot be checked at the moment/);
      assert.match(await submit(browser), /cannot be checked at the moment/);
    } finally {
      await provider.start();
    }
    const said = log.mock.calls.map((call) => String(call.arguments[0]));
    assert.ok(said.some((line) => line.includes("the external provider's keys cannot be read")), said.join(" | "));
    assert.equal(await submit(browser), "/c/second");
  });
});

describe("one grant", () => {
  it("makes one collection when it is sent several times at once", async () => {
    const { who: hal, browser } = await withFirstCollection("hal");
    const { address, jti } = await grantFor(hal, { stamporama_collection_slug: "second" });
    await browser.open(address);
    // Each with a jar of its own, as several tabs would send it before any has an answer.
    const tabs = Array.from({ length: 4 }, () => {
      const tab = new Browser();
      for (const [name, value] of browser.jar) tab.jar.set(name, value);
      return tab;
    });
    const answers = [];
    for (const tab of tabs) answers.push(submit(tab));
    const results = await Promise.all(answers);
    assert.equal(results.filter((result) => result === "/c/second").length, 1, results.join(" | "));
    for (const result of results.filter((other) => other !== "/c/second")) assert.match(result, /has been used already/);
    assert.deepEqual((await collectionsOf(hal)).map(({ slug }) => slug), ["first-stamps", "second"]);
    assert.equal(await prisma.spentGrant.count({ where: { jti } }), 1);
  });

  it("is not used up when its collection was not created", async () => {
    const { who: ida } = await withFirstCollection("ida");
    const { id } = await prisma.user.findFirstOrThrow({ where: { email: ida.email } });
    const { createGrantedCollection } = await import("../../src/lib/shell/granted-collection");
    const { externalProvider } = await import("../../src/lib/auth-source");
    const form = { name: "Race", baseCurrency: "EUR", seedDemo: false };
    const [one, two] = await Promise.all([1, 2].map(() => grantFor(ida, { stamporama_collection_slug: "raced" })));
    const results = await Promise.all([one, two].map(({ grant }) => createGrantedCollection(externalProvider()!, id, grant, form)));
    const [lost] = results.filter((result) => !result.ok);
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.deepEqual(lost, { ok: false, reason: "address-taken" });
    assert.equal(await prisma.spentGrant.count({ where: { jti: { in: [one.jti, two.jti] } } }), 1);
  });

  it("may name an address another owner has", async () => {
    const [jan, kim] = [await withFirstCollection("jan"), await withFirstCollection("kim")];
    const slugs = await Promise.all([jan, kim].map(async ({ who }) => (await collectionsOf(who)).map(({ slug }) => slug)));
    assert.deepEqual(slugs, [["first-stamps"], ["first-stamps"]]);
  });

  it("is forgotten once it has long ended, on the way of the next", async () => {
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);
    await prisma.spentGrant.createMany({
      data: [
        { jti: `${RUN}-long-ended`, endsAt: at(-12) },
        { jti: `${RUN}-just-ended`, endsAt: at(-2) },
      ],
    });
    await withFirstCollection("lea");
    const left = await prisma.spentGrant.findMany({ where: { jti: { endsWith: "-ended" } }, select: { jti: true } });
    assert.deepEqual(left, [{ jti: `${RUN}-just-ended` }]);
  });
});

describe("without a grant", () => {
  it("a collection is started at the provider, and the server creates none", async () => {
    const { who: max, browser } = await withFirstCollection("max");
    const list = await browser.open("/collections");
    assert.equal(list.path, "/collections");
    assert.ok(list.words.includes(NEW_COLLECTION_URL), "New collection leads there");
    assert.match(list.words, /Choose a collection\./, "and there is no form to create one beside the list");
    const page = await browser.open("/collections/new");
    assert.match(page.words, /A new collection is started from your account/);
    assert.match(await submit(browser), /A new collection is started from your account/);
    assert.equal((await collectionsOf(max)).length, 1);
  });

  it("somebody without a collection is told where to start one", async () => {
    provider.person = person("ned");
    const place = await new Browser().open("/");
    assert.match(place.words, /No collection here/);
    assert.ok(place.words.includes(NEW_COLLECTION_URL));
  });
});

it("a grant under a key published since the last reading is good", async (t) => {
  const { who: olga, browser } = await withFirstCollection("olga");
  // Past the half minute in which the keys are not read again for a key id they do not have.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 3_600_000 });
  await browser.open((await grantFor(olga, { stamporama_collection_slug: "second" })).address);
  t.mock.timers.tick(31_000);
  const reads = provider.keyReads;
  provider.keys = [await newKey()];
  const { address } = await grantFor(olga, { stamporama_collection_slug: "second" });
  assert.match((await browser.open(address)).words, FORM);
  assert.equal(provider.keyReads, reads + 1);
});
