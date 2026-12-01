import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "../../src/lib/db";
import { isAdmin } from "../../src/lib/admin-access";
import { ADMIN_ADDRESS_REFUSED_MESSAGE, signUpGuard } from "../../src/lib/registration";
import { instanceHasAccounts } from "../../src/lib/registration-server";

// Administrator rights belong to an established account (#2748): an address listed in
// `ADMIN_EMAILS` may be taken by a new account only while the instance has none (first-run setup).
//
// The database is shared with every file running beside it (#2199), so the instance is never empty
// here and the one `InstanceSettings` row is not this file's to change. Better Auth runs against the
// real database with the real `instanceHasAccounts`; registration is held open, and first-run setup
// is the guard told the instance is empty. `ADMIN_EMAILS` is this process's own.

const RUN = `admin-sign-up-${Date.now()}`;
const emailOf = (suffix: string) => `test-${RUN}-${suffix}@example.com`;
const PASSWORD = "correct horse battery staple";

process.env.ADMIN_EMAILS = `${emailOf("first")}, ${emailOf("listed").toUpperCase()}, ${emailOf("existing")}`;

function authWith(hasAccounts: () => Promise<boolean>) {
  return betterAuth({
    database: prismaAdapter(prisma, { provider: "postgresql" }),
    emailAndPassword: { enabled: true },
    baseURL: "https://stamps.example.com",
    secret: "integration-test-secret-integration-test-secret",
    hooks: { before: signUpGuard(async () => true, hasAccounts) },
    logger: { disabled: true },
  });
}

async function userId(email: string): Promise<string | null> {
  return (await prisma.user.findUnique({ where: { email }, select: { id: true } }))?.id ?? null;
}

describe("signing up with an administrator's address", () => {
  before(async () => {
    // An administrator who existed before this rule: an account created and then listed.
    await prisma.user.create({
      data: {
        id: `test-user-${RUN}-existing`,
        name: "Existing administrator",
        email: emailOf("existing"),
        emailVerified: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
  });

  after(async () => {
    await prisma.user.deleteMany({ where: { email: { startsWith: `test-${RUN}-` } } });
    await prisma.$disconnect();
  });

  it("knows the instance has accounts", async () => {
    assert.equal(await instanceHasAccounts(), true);
  });

  it("refuses a new account for a listed address on an instance with accounts", async () => {
    const auth = authWith(instanceHasAccounts);
    const response = await auth.handler(
      new Request("https://stamps.example.com/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://stamps.example.com" },
        body: JSON.stringify({ email: emailOf("listed"), password: PASSWORD, name: "Someone" }),
      })
    );
    assert.equal(response.status, 403);
    assert.ok((await response.text()).includes(ADMIN_ADDRESS_REFUSED_MESSAGE));
    assert.equal(await userId(emailOf("listed")), null, "no account was created");
  });

  it("creates an unlisted account as before, and it is not an administrator", async () => {
    const auth = authWith(instanceHasAccounts);
    const response = await auth.api.signUpEmail({
      body: { email: emailOf("collector"), password: PASSWORD, name: "Collector" },
      asResponse: true,
    });
    assert.equal(response.status, 200);
    const id = await userId(emailOf("collector"));
    assert.ok(id);
    assert.equal(await isAdmin(id), false);
  });

  it("lets first-run setup create the administrator's account", async () => {
    const auth = authWith(async () => false);
    const response = await auth.api.signUpEmail({
      body: { email: emailOf("first"), password: PASSWORD, name: "Owner" },
      asResponse: true,
    });
    assert.equal(response.status, 200);
    const id = await userId(emailOf("first"));
    assert.ok(id);
    assert.equal(await isAdmin(id), true);
  });

  it("keeps an existing administrator one", async () => {
    const id = await userId(emailOf("existing"));
    assert.ok(id);
    assert.equal(await isAdmin(id), true);
  });
});
