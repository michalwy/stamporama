import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import {
  createAssistantRegistrationCode,
  redeemAssistantRegistrationCode,
} from "../../src/lib/assistant-registration";
import { listAssistantTokens, verifyAssistantToken } from "../../src/lib/api-tokens";

describe("assistant registration codes", () => {
  let userId: string;
  let collectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = (
      await prisma.user.create({
        data: {
          id: `test-user-reg-${ts}`,
          name: "Test User Reg",
          email: `test-reg-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      })
    ).id;
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-reg-${ts}`, name: "Registered", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("redeems a code into a token scoped to the collection", async () => {
    const { code, expiresAt } = await createAssistantRegistrationCode(userId, collectionId);
    assert.ok(code.startsWith("stmpr_"));
    assert.ok(new Date(expiresAt).getTime() > Date.now());

    const redeemed = await redeemAssistantRegistrationCode(code);
    assert.ok(redeemed);
    assert.equal(redeemed.collectionId, collectionId);
    assert.equal(redeemed.collectionName, "Registered");

    const verified = await verifyAssistantToken(redeemed.token);
    // Registration is the extension connecting itself, so the token it mints is what the extension
    // has always had (#707): narrowing it here would break the Colnect writes it exists to enable.
    assert.deepEqual(verified, {
      collectionId,
      ownerId: userId,
      scope: "read_write",
      kind: "extension",
    });
  });

  it("a redeemed token is listed and revocable like any other", async () => {
    const { code } = await createAssistantRegistrationCode(userId, collectionId);
    const redeemed = await redeemAssistantRegistrationCode(code);
    assert.ok(redeemed);

    const tokens = await listAssistantTokens(userId, collectionId);
    assert.ok(tokens.some((t) => t.label === "Stamporama Assistant (registered)"));
  });

  it("spends a code exactly once", async () => {
    const { code } = await createAssistantRegistrationCode(userId, collectionId);
    assert.ok(await redeemAssistantRegistrationCode(code));
    assert.equal(await redeemAssistantRegistrationCode(code), null);
  });

  it("rejects malformed, unknown, and expired codes", async () => {
    assert.equal(await redeemAssistantRegistrationCode(""), null);
    assert.equal(await redeemAssistantRegistrationCode("not-a-code"), null);
    assert.equal(await redeemAssistantRegistrationCode("stmpr_nope"), null);

    const { code } = await createAssistantRegistrationCode(userId, collectionId);
    await prisma.assistantRegistrationCode.updateMany({
      where: { collectionId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    assert.equal(await redeemAssistantRegistrationCode(code), null);
  });

  it("minting supersedes the collection's previous code", async () => {
    const first = await createAssistantRegistrationCode(userId, collectionId);
    const second = await createAssistantRegistrationCode(userId, collectionId);
    assert.equal(await redeemAssistantRegistrationCode(first.code), null);
    assert.ok(await redeemAssistantRegistrationCode(second.code));
  });

  describe("codes and tokens removed while a code is being redeemed", () => {
    /** Whatever ends a collection's access: its codes first, then its tokens, in one transaction. */
    const removeAccess = () =>
      prisma.$transaction([
        prisma.assistantRegistrationCode.deleteMany({ where: { collectionId } }),
        prisma.assistantToken.deleteMany({ where: { collectionId } }),
      ]);

    /** The connection waiting for a lock that `pid` holds, once there is one, or null when `ended`. */
    async function waiterOn(pid: number, ended: () => boolean = () => false): Promise<number | null> {
      for (let tries = 0; tries < 200; tries++) {
        const [waiter] = await prisma.$queryRaw<{ pid: number }[]>`
          SELECT pid FROM pg_stat_activity
           WHERE datname = current_database() AND ${pid}::int = ANY(pg_blocking_pids(pid))`;
        if (waiter) return waiter.pid;
        if (ended()) return null;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`Nothing came to wait for connection ${pid}.`);
    }

    it("leaves no token when the redemption was first", async () => {
      const { code } = await createAssistantRegistrationCode(userId, collectionId);

      // Holding the collection's row stops the redemption exactly between spending the code and
      // storing the token: the token's foreign key has to wait for it.
      const { redeeming, removing } = await prisma.$transaction(async (tx) => {
        const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        await tx.$queryRaw`SELECT id FROM "collection" WHERE id = ${collectionId} FOR UPDATE`;

        const redeeming = redeemAssistantRegistrationCode(code);
        const redeemer = await waiterOn(pid);
        assert.ok(redeemer);

        let removed = false;
        const removing = removeAccess().then(() => {
          removed = true;
        });
        // It waits for the redemption; were it not to, it would be over before the token exists.
        await waiterOn(redeemer, () => removed);
        // Wrapped, so that the transaction ends without waiting for the two it holds up.
        return { redeeming, removing };
      });

      const redeemed = await redeeming;
      await removing;
      assert.ok(redeemed);
      assert.equal(await verifyAssistantToken(redeemed.token), null);
      assert.deepEqual(await listAssistantTokens(userId, collectionId), []);
    });

    it("makes no token when the removal was first", async () => {
      const { code } = await createAssistantRegistrationCode(userId, collectionId);

      const { redeeming } = await prisma.$transaction(async (tx) => {
        const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        await tx.assistantRegistrationCode.deleteMany({ where: { collectionId } });
        await tx.assistantToken.deleteMany({ where: { collectionId } });
        const redeeming = redeemAssistantRegistrationCode(code);
        await waiterOn(pid);
        return { redeeming };
      });

      assert.equal(await redeeming, null);
      assert.deepEqual(await listAssistantTokens(userId, collectionId), []);
    });
  });

  it("only the owner can mint", async () => {
    await assert.rejects(
      () => createAssistantRegistrationCode("wrong-user", collectionId),
      /access denied/i
    );
  });
});
