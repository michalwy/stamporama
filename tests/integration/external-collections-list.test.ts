import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Browser, configureExternalInstallation } from "./fixtures/external-installation";
import { OidcProvider, type Person } from "./fixtures/oidc-provider";

// An external provider that lists all of a person's collections (#3608; ADR-0096 decision 8): every
// way to a list of collections leads there, since this installation may hold only some of them.

const RUN = `external-list-${Date.now()}`;
const provider = new OidcProvider();

let elsewhere: Server;
/** The provider's list, and the same asked for from a phone. */
let list: string;
let phoneList: string;
let prisma: typeof import("./owner-db").prisma;

const person = (label: string): Person => ({
  sub: `${RUN}-${label}`,
  email: `${label}@${RUN}.example.com`,
  email_verified: true,
  name: `Person ${label}`,
});

/** A browser of `label`, signed in, with one collection here. */
async function withOneCollection(label: string): Promise<{ browser: Browser; slug: string; userId: string }> {
  const who = person(label);
  provider.person = who;
  const now = Math.floor(Date.now() / 1000);
  const slug = `${label}-stamps`;
  const grant = await provider.sign("stamporama-collection-grant+jwt", {
    iss: provider.issuer,
    aud: provider.clientId,
    sub: who.sub,
    iat: now,
    exp: now + 600,
    jti: `${RUN}-${label}`,
    stamporama_collection_slug: slug,
  });
  const browser = new Browser();
  await browser.open(`/collections/new?grant=${grant}`);
  const { createCollectionAction } = await import("../../src/app/actions/collections");
  const form = new FormData();
  form.set("name", "My stamps");
  form.set("baseCurrency", "PLN");
  await assert.rejects(
    browser.act("/collections/new", () => createCollectionAction({ status: "idle" }, form)),
    (error: { digest?: string }) => error.digest?.split(";")[2] === `/c/${slug}`
  );
  return { browser, slug, userId: (await browser.userId())! };
}

before(async () => {
  await provider.start();
  elsewhere = createServer((_, response) => response.end("all of them"));
  await new Promise<void>((resolve) => elsewhere.listen(0, "127.0.0.1", resolve));
  list = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/collections`;
  phoneList = `${list}?view=phone`;
  configureExternalInstallation(provider, { STAMPORAMA_OIDC_COLLECTIONS_URL: list });
  ({ prisma } = await import("./owner-db"));
});

after(async () => {
  await provider.stop();
  await new Promise((resolve) => elsewhere.close(resolve));
  await prisma.spentGrant.deleteMany({ where: { jti: { contains: RUN } } });
  await prisma.user.deleteMany({ where: { email: { contains: RUN } } });
  await prisma.$disconnect();
});

describe("where the provider lists a person's collections", () => {
  it("the desk's list and the phone's lead there", async () => {
    const { browser } = await withOneCollection("ann");
    assert.deepEqual((await browser.open("/collections")).trail, ["/collections", list]);
    assert.deepEqual((await browser.open("/phone/collections")).trail, ["/phone/collections", phoneList]);
  });

  it("a collection's own screens link to it", async () => {
    const { browser, slug } = await withOneCollection("ben");
    assert.ok((await browser.open(`/c/${slug}`)).words.includes(list), "All collections in the sidebar");
    const phone = (await browser.open(`/c/${slug}/phone`)).words;
    assert.ok(phone.includes("Other collections"), "offered with one collection here: the others may be elsewhere");
    assert.ok(phone.includes(phoneList));
  });

  it("starting still opens the collection used last, and the list when that one is gone", async () => {
    const { browser, slug, userId } = await withOneCollection("cat");
    const { id } = await prisma.collection.findFirstOrThrow({ where: { ownerId: userId } });
    await prisma.user.update({ where: { id: userId }, data: { deskCollectionId: id } });
    assert.equal((await browser.open("/")).path, `/c/${slug}`);
    await prisma.collection.delete({ where: { id } });
    assert.deepEqual((await browser.open("/")).trail, ["/", "/collections", list]);
  });

  it("somebody signed out goes there without being asked, or refused, here", async () => {
    provider.person = person("dan");
    assert.deepEqual((await new Browser().open("/collections")).trail, ["/collections", list]);
    assert.deepEqual((await new Browser().open("/phone/collections")).trail, ["/phone/collections", phoneList]);
    assert.equal(await prisma.user.count({ where: { email: provider.person.email } }), 0);
  });

  it("a page about a new collection leads back to it", async () => {
    const { browser } = await withOneCollection("eve");
    assert.ok((await browser.open("/collections/new")).words.includes(list));
  });

  it("a grant for a first collection comes before it", async () => {
    const fay = person("fay");
    provider.person = fay;
    const now = Math.floor(Date.now() / 1000);
    const grant = await provider.sign("stamporama-collection-grant+jwt", {
      iss: provider.issuer,
      aud: provider.clientId,
      sub: fay.sub,
      iat: now,
      exp: now + 600,
      jti: `${RUN}-fay`,
      stamporama_collection_slug: "first-stamps",
    });
    const browser = new Browser();
    await browser.open(`/collections/new?grant=${grant}`);
    assert.equal((await browser.open("/")).path, "/collections/new");
  });
});
