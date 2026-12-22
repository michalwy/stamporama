import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Browser, configureExternalInstallation } from "./fixtures/external-installation";
import { OidcProvider } from "./fixtures/oidc-provider";

// A provider that is there and is not usable, or not in every way (#3479, ADR-0096 decision 5). One
// process learns about its provider once, so these are steps of one story and not cases of
// `external-sign-in.test.ts`.

const RUN = `unusual-provider-${Date.now()}`;
const provider = new OidcProvider();
const person = { sub: `${RUN}-ann`, email: `ann@${RUN}.example.com`, email_verified: true, name: "Ann" };

let prisma: typeof import("../../src/lib/db").prisma;

before(async () => {
  await provider.start();
  configureExternalInstallation(provider);
  ({ prisma } = await import("../../src/lib/db"));
  const { EXTERNAL_PROVIDER_ID, externalAccountKey } = await import("../../src/lib/auth-source");
  const id = `user-${RUN}`;
  const stamps = { createdAt: new Date(), updatedAt: new Date() };
  await prisma.user.create({ data: { id, name: "Ann", email: person.email, emailVerified: true, ...stamps } });
  const accountId = externalAccountKey(provider.issuer, person.sub);
  await prisma.account.create({ data: { id, providerId: EXTERNAL_PROVIDER_ID, accountId, userId: id, ...stamps } });
  await prisma.collection.create({ data: { ownerId: id, name: "Stamps", slug: "stamps", baseCurrency: "EUR" } });
  provider.person = person;
});

after(async () => {
  await provider.stop();
  await prisma.user.deleteMany({ where: { id: { contains: RUN } } });
  await prisma.$disconnect();
});

describe("a provider that is not usable, or not in every way", () => {
  it("that accepts a request and never answers holds nobody up but who is signing in, and them not for ever", async (t) => {
    provider.silent = true;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const signingIn = new Browser().open("/sign-in");
    let ended = false;
    void signingIn.then(() => (ended = true));

    // Everybody else is answered while that sign-in waits.
    const other = new Browser();
    assert.equal(await other.userId(), null);
    assert.match((await other.open("/signed-out")).words, /You are signed out/);
    assert.equal(ended, false);

    while (!ended) {
      t.mock.timers.tick(1_000);
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.match((await signingIn).words, /Sign-in did not complete/);
    provider.silent = false;
  });

  it("that calls itself something else than the setting says signs nobody in", async (t) => {
    const log = t.mock.method(console, "error", () => {});
    provider.callsItself = "https://elsewhere.example";
    const browser = new Browser();
    assert.match((await browser.open("/sign-in")).words, /Sign-in did not complete/);
    assert.equal(await browser.userId(), null);
    const said = log.mock.calls.map((call) => String(call.arguments[0])).join("\n");
    assert.match(said, /it calls itself https:\/\/elsewhere\.example, and STAMPORAMA_OIDC_ISSUER is http:/);
    provider.callsItself = null;
  });

  it("that has no address for signing out leaves the person signed in there, and they are told", async () => {
    provider.signsOut = false;
    const browser = new Browser();
    assert.equal((await browser.open("/sign-in")).path, "/collections");
    const place = await browser.signOut();
    assert.equal(await browser.userId(), null, "signed out here all the same");
    assert.equal(place.path, "/signed-out?provider-session-kept");
    assert.match(place.words, /You may still be signed in to your account elsewhere/);
    assert.equal((await browser.open("/sign-in/switch")).path, "/signed-out?provider-session-kept");
  });
});
