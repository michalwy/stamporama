import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ACCOUNT_URL, Browser, PUBLIC_URL, configureExternalInstallation } from "./fixtures/external-installation";
import { OidcProvider, newKey, type Person } from "./fixtures/oidc-provider";

// Signing in through an external provider (#3479; ADR-0096 decisions 2 to 5 and 9 to 11), against a
// provider of the suites' own: who is let in and who is not, what a refusal leaves behind, what
// follows the provider at every sign-in, signing out, what is switched off, and a provider that is
// away. This file is an installation in external mode; the database is the shared one, so it counts
// its own people only.

const RUN = `external-sign-in-${Date.now()}`;
const provider = new OidcProvider();

type App = Awaited<ReturnType<typeof loadApp>>;
let app: App;

async function loadApp() {
  const [db, source, placeholder, admission, auth] = await Promise.all([
    import("./owner-db"),
    import("../../src/lib/auth-source"),
    import("../../src/lib/auth-placeholder-address"),
    import("../../src/lib/auth-admission"),
    import("../../src/lib/auth"),
  ]);
  return { ...db, ...source, ...placeholder, ...admission, ...auth };
}

const person = (label: string, more: Partial<Person> = {}): Person => ({
  sub: `${RUN}-${label}`,
  email: `${label}@${RUN}.example.com`,
  email_verified: true,
  name: `Person ${label}`,
  ...more,
});

/** Somebody who has signed in before: their row, and as many collections as they own. */
async function known(who: Person, collections = 1): Promise<string> {
  const id = `user-${who.sub}`;
  const now = new Date();
  await app.prisma.user.create({
    data: { id, name: who.name!, email: who.email!.toLowerCase(), emailVerified: true, createdAt: now, updatedAt: now },
  });
  await app.prisma.account.create({
    data: {
      id: `account-${who.sub}`,
      providerId: app.EXTERNAL_PROVIDER_ID,
      accountId: app.externalAccountKey(provider.issuer, who.sub),
      userId: id,
      createdAt: now,
      updatedAt: now,
    },
  });
  for (let i = 1; i <= collections; i += 1) {
    await app.prisma.collection.create({
      data: { ownerId: id, name: `Stamps ${i} of ${who.sub}`, slug: `stamps-${i}`, baseCurrency: "EUR" },
    });
  }
  return id;
}

/** Everything of this file in the tables signing in writes, to say that nothing changed. */
async function rows() {
  const ours = { contains: RUN };
  const [users, accounts, sessions, verifications] = await Promise.all([
    app.prisma.user.findMany({ where: { OR: [{ id: ours }, { email: ours }] }, orderBy: { id: "asc" } }),
    app.prisma.account.findMany({ where: { accountId: ours }, orderBy: { id: "asc" } }),
    app.prisma.session.findMany({ where: { user: { OR: [{ id: ours }, { email: ours }] } }, orderBy: { id: "asc" } }),
    app.prisma.verification.count({ where: { value: ours } }),
  ]);
  return { users, accounts, sessions, verifications };
}

/** `who` signs in at the provider, on the way to `address`, in a browser that knows nothing yet. */
async function signIn(who: Person | null, address = "/sign-in", browser = new Browser()) {
  provider.person = who;
  return { browser, place: await browser.open(address) };
}

before(async () => {
  // Its port is known, and then it goes away: the process starts without it.
  await provider.start();
  await provider.stop();
  configureExternalInstallation(provider, { ADMIN_EMAILS: `admin@${RUN}.example.com` });
  app = await loadApp();
});

after(async () => {
  await provider.stop();
  await app.prisma.user.deleteMany({ where: { OR: [{ id: { contains: RUN } }, { email: { contains: RUN } }] } });
  await app.prisma.$disconnect();
});

describe("a provider that is away", () => {
  const early = person("early");

  it("does not keep the app from starting, nor from saying that nobody is signed in", async () => {
    await known(early);
    assert.equal(await new Browser().userId(), null);
  });

  it("ends a sign-in on the page that says it did not complete, with a way to try again", async () => {
    const { browser, place } = await signIn(early, "/c/stamps-1/inventory");
    assert.match(place.path, /^\/sign-in\/refused\?/);
    assert.match(place.words, /Sign-in did not complete/);
    assert.ok(place.words.includes("/sign-in/start?next=%2Fc%2Fstamps-1%2Finventory"), place.words);
    assert.equal(await browser.userId(), null);
  });

  it("is used once it is back, without a restart", async () => {
    await provider.start();
    const { browser, place } = await signIn(early, "/c/stamps-1/inventory");
    assert.equal(place.path, "/c/stamps-1/inventory");
    assert.equal(await browser.userId(), `user-${early.sub}`);

    // And while it is away again, whoever is signed in stays so and notices nothing.
    await provider.stop();
    assert.equal((await browser.open("/c/stamps-1/inventory")).path, "/c/stamps-1/inventory");
    await provider.start();
  });
});

describe("a person with a collection", () => {
  it("signs in and reaches it, on the screen they asked for", async () => {
    const ann = person("ann");
    const id = await known(ann);
    const { browser, place } = await signIn(ann, "/c/stamps-1/offers?status=draft");

    assert.equal(place.path, "/c/stamps-1/offers?status=draft");
    assert.ok(place.words.includes(`Stamps 1 of ${ann.sub}`), "the collection's own frame is drawn");
    assert.ok(place.words.includes(ACCOUNT_URL), "with the way to their account in it");
    assert.equal(await browser.userId(), id);
    assert.deepEqual(
      place.trail.map((address) => address.split("?")[0]),
      [
        "/c/stamps-1/offers",
        "/sign-in",
        "/sign-in/start",
        `${provider.issuer}/authorize`,
        "/api/auth/callback/oidc",
        "/c/stamps-1/offers",
      ]
    );
  });

  it("lands on the app's start when they asked for nothing, on the phone's when they asked for that", async () => {
    const bea = person("bea");
    await known(bea);
    assert.equal((await signIn(bea)).place.path, "/collections");
    assert.match((await signIn(bea, "/phone")).place.path, /^\/c\/stamps-1\/phone/);
  });

  it("is never sent to another site, whatever the address says", async () => {
    const cid = person("cid");
    await known(cid);
    for (const elsewhere of ["https://elsewhere.example/x", "//elsewhere.example/x", "/\\elsewhere.example", "/\t/elsewhere.example"]) {
      const { place } = await signIn(cid, `/sign-in?next=${encodeURIComponent(elsewhere)}`);
      assert.equal(place.path, "/collections", elsewhere);
    }
  });

  it("is found again by issuer and sub, and brings a changed address and name along", async () => {
    const dee = person("dee");
    const id = await known(dee);
    await signIn(dee);
    const { browser } = await signIn({ ...dee, email: `Dee.New@${RUN}.Example.com`, name: "Dee of Late" });

    assert.equal(await browser.userId(), id);
    const row = await app.prisma.user.findUniqueOrThrow({ where: { id }, include: { accounts: true } });
    assert.equal(row.email, `dee.new@${RUN}.example.com`);
    assert.equal(row.name, "Dee of Late");
    assert.equal(row.accounts.length, 1);
  });

  it("keeps the name they had when the provider reports none", async () => {
    const eve = person("eve");
    const id = await known(eve);
    await signIn({ ...eve, name: undefined });
    assert.equal((await app.prisma.user.findUniqueOrThrow({ where: { id } })).name, "Person eve");
  });

  it("has a session of 400 days, and of what the provider handed over only the ID token is kept", async () => {
    const fay = person("fay");
    const id = await known(fay);
    await signIn(fay);
    const [session] = await app.prisma.session.findMany({ where: { userId: id } });
    assert.equal(Math.round((session.expiresAt.getTime() - session.createdAt.getTime()) / 86_400_000), 400);
    const [account] = await app.prisma.account.findMany({ where: { userId: id } });
    assert.ok(account.idToken);
    assert.deepEqual(
      [account.accessToken, account.refreshToken, account.accessTokenExpiresAt, account.refreshTokenExpiresAt],
      [null, null, null, null]
    );
  });

  it("is not sent to the provider when they are signed in already", async () => {
    const gil = person("gil");
    await known(gil);
    const { browser } = await signIn(gil);
    const place = await browser.open("/sign-in?next=%2Fc%2Fstamps-1%2Fsales");
    assert.deepEqual(place.trail, [
      "/sign-in?next=%2Fc%2Fstamps-1%2Fsales",
      "/sign-in/start?next=%2Fc%2Fstamps-1%2Fsales",
      "/c/stamps-1/sales",
    ]);
  });
});

describe("a person whose account was deleted (#3485)", () => {
  it("is refused and gets no other account, whatever they bring, and is let in once it is restored", async () => {
    const liv = person("liv");
    const id = await known(liv, 2);
    const signedIn = await signIn(liv);
    assert.equal(await signedIn.browser.userId(), id);

    await app.prisma.user.update({ where: { id }, data: { deletedAt: new Date() } });
    assert.equal(await signedIn.browser.userId(), null, "the session that was open");
    const before = await rows();
    const { browser, place } = await signIn(liv, "/c/stamps-1/inventory");
    assert.match(place.path, /^\/sign-in\/refused\?/);
    assert.match(place.words, /account was deleted/i);
    assert.equal(await browser.userId(), null);
    // Nor does somebody else get in with its address, or with a grant to start anew.
    const other = await signIn(person("liv-again", { email: liv.email }));
    assert.match(other.place.words, /No collection here/);
    const arrival = { issuer: provider.issuer, subject: liv.sub, email: liv.email!, emailVerified: true };
    const { admission } = await app.checkAdmission(arrival, async () => "good" as const);
    assert.deepEqual(admission, { admitted: false, reason: "account-deleted" });
    assert.deepEqual(await rows(), before, "a refusal writes nothing");

    await app.prisma.user.update({ where: { id }, data: { deletedAt: null } });
    const again = await signIn(liv, "/c/stamps-1/inventory");
    assert.equal(again.place.path, "/c/stamps-1/inventory");
    assert.equal(await again.browser.userId(), id);
    assert.equal(await signedIn.browser.userId(), id, "and the session, which no statement had ended");
  });
});

describe("a person without a ground to be let in", () => {
  /** Refused with `reason`, with nothing written and no session. */
  async function refused(who: Person, title: RegExp) {
    const before = await rows();
    const { browser, place } = await signIn(who, "/c/stamps-1/inventory");
    assert.match(place.path, /^\/sign-in\/refused\?/);
    assert.match(place.words, title);
    assert.ok(place.words.includes(ACCOUNT_URL), "with the way to their account");
    assert.ok(place.words.includes("/sign-in/switch"), "and to another one");
    assert.equal(await browser.userId(), null);
    assert.deepEqual(await rows(), before, "a refusal writes nothing");
    return { browser, place };
  }

  it("is refused, and no row of theirs exists afterwards", async () => {
    await refused(person("stranger"), /No collection here/);
  });

  it("is refused once their last collection is gone, and their row stays", async () => {
    const hal = person("hal");
    await known(hal, 0);
    await refused(hal, /No collection here/);
  });

  it("is refused while their only collection is closed, and let in once it is restored (#3485)", async () => {
    const kay = person("kay");
    const ownerId = await known(kay);
    await app.prisma.collection.updateMany({ where: { ownerId }, data: { archivedAt: new Date() } });
    await refused(kay, /No collection here/);
    await app.prisma.collection.updateMany({ where: { ownerId }, data: { archivedAt: null } });
    const { browser } = await signIn(kay);
    assert.equal(await browser.userId(), ownerId);
  });

  it("is refused with an address that is not verified, whatever they own", async () => {
    const ida = person("ida");
    await known(ida);
    await refused({ ...ida, email_verified: false }, /Address not verified/);
    await refused({ ...ida, email_verified: undefined }, /Address not verified/);
    await refused({ ...ida, email: undefined }, /Address not verified/);
    await refused(person("ida-stranger", { email_verified: false }), /Address not verified/);
  });

  it("takes no address from anybody", async () => {
    const jan = person("jan");
    await known(jan);
    await refused(person("jan-stranger", { email: jan.email }), /No collection here/);
  });

  it("is let in with a grant, the other ground", async () => {
    const arrival = {
      issuer: provider.issuer,
      subject: person("grantee").sub,
      email: person("grantee").email!,
      emailVerified: true,
    };
    const brings = (grant: "good" | "used" | null) => app.checkAdmission(arrival, async () => grant);
    assert.deepEqual((await brings("good")).admission, { admitted: true, ground: "grant" });
    assert.deepEqual((await brings("used")).admission, { admitted: false, reason: "grant-used" });
    assert.deepEqual((await brings(null)).admission, { admitted: false, reason: "no-collection" });
    // Not even a grant lets in somebody whose address nobody has verified, and it is not looked at.
    const { admission } = await app.checkAdmission({ ...arrival, emailVerified: false }, async () => assert.fail());
    assert.deepEqual(admission, { admitted: false, reason: "address-not-verified" });
  });

  it("can go on with another account, signed out at the provider first", async () => {
    const { browser } = await refused(person("kim-stranger"), /No collection here/);
    const place = await browser.open("/sign-in/switch");
    assert.equal(place.path, "/signed-out");
    assert.equal(provider.person, null, "signed out there");
    const kim = person("kim");
    await known(kim);
    assert.equal((await signIn(kim, "/sign-in/start", browser)).place.path, "/collections");
  });
});

describe("an address that passes from one person to another", () => {
  it("gives nobody the other's collection, and the old row a placeholder nothing is sent to", async () => {
    const lea = person("lea");
    const max = person("max");
    const [leaId, maxId] = [await known(lea), await known(max)];

    const { browser, place } = await signIn({ ...max, email: lea.email }, "/c/stamps-1/inventory");
    assert.equal(await browser.userId(), maxId);
    assert.ok(place.words.includes(max.sub) && !place.words.includes(lea.sub), "their own collection, not hers");
    assert.equal((await app.prisma.user.findUniqueOrThrow({ where: { id: maxId } })).email, lea.email);

    const old = await app.prisma.user.findUniqueOrThrow({ where: { id: leaId } });
    assert.ok(app.isPlaceholderAddress(old.email), old.email);
    assert.equal(old.emailVerified, false);

    // She signs in with the address she has now, and everything of hers is still hers.
    const back = await signIn({ ...lea, email: `lea.now@${RUN}.example.com` }, "/c/stamps-1/inventory");
    assert.equal(await back.browser.userId(), leaId);
    assert.ok(back.place.words.includes(lea.sub));
    assert.equal((await app.prisma.user.findUniqueOrThrow({ where: { id: leaId } })).email, `lea.now@${RUN}.example.com`);
  });

  it("is not taken from an account the installation made itself, which is never joined either", async () => {
    const now = new Date();
    const local = await app.prisma.user.create({
      data: { id: `local-${RUN}`, name: "Local", email: `ned@${RUN}.example.com`, emailVerified: true, createdAt: now, updatedAt: now },
    });
    await app.prisma.collection.create({ data: { ownerId: local.id, name: "Local stamps", slug: "local", baseCurrency: "EUR" } });

    const before = await rows();
    const stranger = await signIn(person("ned"));
    assert.match(stranger.place.words, /No collection here/);
    assert.deepEqual(await rows(), before);

    // Not even for somebody who is let in: they are told it did not work, and the log says why.
    const ned = person("ned-known");
    await known(ned);
    const { browser, place } = await signIn({ ...ned, email: local.email });
    assert.match(place.words, /Sign-in did not complete/);
    assert.equal(await browser.userId(), null);
    assert.equal((await app.prisma.user.findUniqueOrThrow({ where: { id: local.id } })).email, local.email);
  });
});

describe("an answer that is not the provider's own", () => {
  it("signs nobody in and writes nothing: signature, issuer, audience, nonce, time", async () => {
    const olga = person("olga");
    await known(olga);
    const past = Math.floor(Date.now() / 1000) - 3600;
    const wrong: Record<string, () => void> = {
      "a signature by a key that is not published": () => (provider.forged = true),
      "another issuer": () => (provider.wrongClaims = { iss: "https://elsewhere.example" }),
      "another audience": () => (provider.wrongClaims = { aud: "another-app" }),
      "another nonce": () => (provider.wrongClaims = { nonce: "of-another-sign-in" }),
      "no nonce": () => (provider.wrongClaims = { nonce: undefined }),
      "an end in the past": () => (provider.wrongClaims = { iat: past - 300, exp: past }),
      "no sub": () => (provider.wrongClaims = { sub: undefined }),
    };
    for (const [what, make] of Object.entries(wrong)) {
      const before = await rows();
      make();
      const { browser, place } = await signIn(olga);
      provider.forged = false;
      provider.wrongClaims = {};
      assert.match(place.words, /Sign-in did not complete/, what);
      assert.equal(await browser.userId(), null, what);
      assert.deepEqual(await rows(), before, what);
    }
  });

  it("is only taken by the browser that began the sign-in", async () => {
    const pia = person("pia");
    await known(pia);
    provider.person = pia;
    const began = new Browser();
    const start = await began.send("GET", "/sign-in/start");
    assert.equal(start.status, 200, "a script is not sent away");

    const { place } = await signIn(pia, "/sign-in", began);
    const callback = place.trail.find((address) => address.startsWith("/api/auth/callback/"))!;
    const other = new Browser();
    assert.match((await other.open(callback)).words, /Sign-in did not complete/);
    assert.equal(await other.userId(), null);
  });

  it("shows a person who turned back at the provider that nothing was completed", async () => {
    const { browser, place } = await signIn(null);
    assert.match(place.words, /Sign-in did not complete/);
    assert.equal(await browser.userId(), null);
  });
});

describe("signing out", () => {
  it("ends the session here and at the provider, and stays on the page that says so", async () => {
    const quin = person("quin");
    const id = await known(quin);
    const { browser } = await signIn(quin);
    const place = await browser.signOut();

    assert.equal(place.path, "/signed-out");
    assert.match(place.words, /You are signed out of Stamporama/);
    assert.doesNotMatch(place.words, /may still be signed in/);
    const there = new URL(place.trail[0]);
    assert.equal(`${there.origin}${there.pathname}`, `${provider.issuer}/sign-out`);
    assert.ok(there.searchParams.get("id_token_hint"));
    assert.equal(there.searchParams.get("post_logout_redirect_uri"), `${PUBLIC_URL}/signed-out`);
    assert.equal(provider.person, null, "signed out there");
    assert.equal(await browser.userId(), null);
    assert.equal(await app.prisma.session.count({ where: { userId: id } }), 0);
  });

  it("sends somebody who is signed in from the signed-out page to the app", async () => {
    const roy = person("roy");
    await known(roy);
    const { browser } = await signIn(roy);
    assert.equal((await browser.open("/signed-out")).path, "/collections");
  });
});

describe("what external mode switches off", () => {
  it("answers no registration, password or account endpoint of the library", async () => {
    const sam = person("sam");
    await known(sam);
    const { browser } = await signIn(sam);
    const before = await rows();
    const body = {
      email: `new@${RUN}.example.com`,
      password: "correct horse battery staple",
      name: "New",
      newPassword: "another horse battery staple",
      currentPassword: "correct horse battery staple",
      newEmail: `newer@${RUN}.example.com`,
      provider: "oidc",
      providerId: "oidc",
      idToken: { token: "x" },
      token: "x",
      callbackURL: "/",
    };
    for (const path of [
      "sign-up/email",
      "sign-in/email",
      "sign-in/social",
      "request-password-reset",
      "reset-password",
      "verify-password",
      "change-password",
      "send-verification-email",
      "change-email",
      "update-user",
      "delete-user",
      "link-social",
      "unlink-account",
      "get-access-token",
      "refresh-token",
    ]) {
      assert.equal((await browser.send("POST", `/api/auth/${path}`, body)).status, 404, path);
    }
    for (const path of ["verify-email?token=x", "delete-user/callback?token=x", "account-info?providerId=oidc"]) {
      assert.equal((await browser.send("GET", `/api/auth/${path}`)).status, 404, path);
    }
    assert.deepEqual(await rows(), before);
  });

  it("refuses registration and passwords inside the app too, and has no form for either", async () => {
    const { isRegistrationOpen } = await import("../../src/lib/registration-server");
    assert.equal(await isRegistrationOpen(), false);
    const body = { email: `inside@${RUN}.example.com`, password: "correct horse battery staple", name: "Inside" };
    await assert.rejects(app.auth.api.signUpEmail({ body }));
    await assert.rejects(app.auth.api.signInEmail({ body }));
    assert.equal(await app.prisma.user.count({ where: { email: body.email } }), 0);
    provider.person = null;
    assert.equal((await new Browser().open("/sign-up")).trail[1], "/sign-in");
  });

  it("shows an administrator the panel without the registration switch, and refuses to set it", async () => {
    const admin = person("admin");
    await known(admin);
    const { browser, place } = await signIn(admin, "/admin");
    assert.equal(place.path, "/admin");
    assert.ok(place.words.includes(ACCOUNT_URL));
    const { getAdminOverview } = await import("../../src/lib/admin");
    assert.equal((await getAdminOverview(`user-${admin.sub}`)).registration, null);

    const { setRegistrationOpenAction } = await import("../../src/app/actions/admin");
    const before = await app.prisma.instanceSettings.findMany();
    const result = await browser.act("/admin", () => setRegistrationOpenAction(true));
    assert.deepEqual([result.status, result.status === "error" && result.message], [
      "error",
      "Accounts are made at this instance's external provider, not here.",
    ]);
    assert.deepEqual(await app.prisma.instanceSettings.findMany(), before);
  });

  it("does not let in an administrator who owns nothing here", async () => {
    await app.prisma.user.deleteMany({ where: { id: `user-${person("admin").sub}` } });
    assert.match((await signIn(person("admin"), "/admin")).place.words, /No collection here/);
  });

  it("creates no collection, and does not offer to", async () => {
    const tea = person("tea");
    const id = await known(tea);
    const { browser, place } = await signIn(tea, "/collections");
    assert.equal(place.path, "/collections");
    assert.match(place.words, /Choose a collection\./);
    const { createCollectionAction } = await import("../../src/app/actions/collections");
    const form = new FormData();
    form.set("name", "One more");
    const result = await browser.act("/collections", () => createCollectionAction({ status: "idle" }, form));
    assert.equal(result.status, "error");
    assert.equal(await app.prisma.collection.count({ where: { ownerId: id } }), 1);
  });

  it("refuses the app's own tokens on /api/v1 and /api/mcp, and takes the extension's on its routes", async () => {
    const uma = person("uma");
    const id = await known(uma);
    const collection = await app.prisma.collection.findFirstOrThrow({ where: { ownerId: id } });
    const { createAssistantToken } = await import("../../src/lib/api-tokens");
    const { token } = await createAssistantToken(id, collection.id, { scope: "read_write", kind: "extension" });
    const authorization = `Bearer ${token}`;
    const { NextRequest } = await import("next/server");
    const { authorizeCollectionCaller, resolveAgentApiCaller, resolveMcpCaller } = await import("../../src/lib/route-auth");
    const call = (path: string) => new NextRequest(`${PUBLIC_URL}${path}`, { method: "POST", headers: { authorization } });
    assert.equal(await resolveAgentApiCaller(call("/api/v1/stamps")), null);
    assert.deepEqual(await resolveMcpCaller(call("/api/mcp")), { kind: "refused" });
    assert.deepEqual(await authorizeCollectionCaller(null, authorization, collection.id), { ownerId: id, canWrite: true });
  });
});

describe("a session made while the installation kept its own accounts", () => {
  it("is not taken, and neither is one made for another provider", async () => {
    const { betterAuth } = await import("better-auth");
    const { prismaAdapter } = await import("better-auth/adapters/prisma");
    const { externalAuthOptions } = await import("../../src/lib/auth-external");
    const secret = process.env.BETTER_AUTH_SECRET!;
    const vic = person("vic");
    const id = await known(vic);
    const { browser } = await signIn(vic);
    assert.equal(await browser.userId(), id);

    const options = { database: prismaAdapter(app.prisma, { provider: "postgresql" }), logger: { disabled: true } };
    const cookie = [...browser.jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const local = betterAuth({ ...options, baseURL: PUBLIC_URL, secret });
    assert.equal(await local.api.getSession({ headers: new Headers({ cookie }) }), null);
    const elsewhere = { ...app.externalProvider()!, issuer: "https://elsewhere.example" };
    const other = betterAuth({ ...options, ...externalAuthOptions(elsewhere, secret) });
    assert.equal(await other.api.getSession({ headers: new Headers({ cookie }) }), null);
  });
});

describe("the provider's keys", () => {
  // The library remembers when it last read them, so the clock of these two only goes forward.
  const started = Date.now();
  const HOUR = 60 * 60_000;

  it("are kept ten minutes at most, and a key published a quarter of an hour ahead is known in time", async (t) => {
    const wes = person("wes");
    await known(wes);
    await signIn(wes);
    const signsIn = async () => (await signIn(wes)).place.path === "/collections";
    const [old] = provider.keys;
    const successor = await newKey();

    t.mock.timers.enable({ apis: ["Date"], now: started + HOUR });
    assert.ok(await signsIn());
    const reads = provider.keyReads;
    provider.keys = [old, successor];
    t.mock.timers.tick(9 * 60_000);
    assert.ok(await signsIn());
    assert.equal(provider.keyReads, reads);

    // Fifteen minutes after it was published the successor signs. It has been read by then, so no
    // sign-in waits for it.
    t.mock.timers.tick(2 * 60_000);
    assert.ok(await signsIn());
    assert.equal(provider.keyReads, reads + 1);
    provider.keys = [successor];
    t.mock.timers.tick(4 * 60_000);
    assert.ok(await signsIn());
    assert.equal(provider.keyReads, reads + 1);
  });

  it("are read once more for a key that is not known, and not again within half a minute", async (t) => {
    const xia = person("xia");
    await known(xia);
    await signIn(xia);
    t.mock.timers.enable({ apis: ["Date"], now: started + 2 * HOUR });
    assert.equal((await signIn(xia)).place.path, "/collections");
    t.mock.timers.tick(31_000);

    const reads = provider.keyReads;
    provider.keys = [await newKey()];
    assert.equal((await signIn(xia)).place.path, "/collections", "one published without notice is found");
    assert.equal(provider.keyReads, reads + 1);

    const published = provider.keys;
    const stray = await newKey();
    const sign = provider.sign.bind(provider);
    t.mock.method(provider, "sign", (type: string, claims: Record<string, unknown>) => sign(type, claims, { key: stray }));
    for (let i = 0; i < 3; i += 1) assert.match((await signIn(xia)).place.words, /Sign-in did not complete/);
    assert.equal(provider.keyReads, reads + 1, "unknown keys do not make the app ask on every request");
    assert.deepEqual(provider.keys, published);
  });
});
