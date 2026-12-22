// What `restricted-run.ts` rests on, run by it as it runs the test files: with `bind-handles.ts` loaded,
// a handle's transaction is the restricted role's and nothing else is.
import { after, it } from "node:test";
import assert from "node:assert/strict";
import { prisma, type DbTransaction } from "../../../src/lib/db";
import { collectionDb, personDb } from "../../../src/lib/db-handles";
import { ROLE_VARIABLE } from "./restricted-run";
import { worldOf } from "./world";

const role = process.env[ROLE_VARIABLE]!;
const [own, other] = [worldOf("bndown"), worldOf("bndoth")];
const whoAmI = async (db: Pick<DbTransaction, "$queryRaw">) =>
  (await db.$queryRaw<{ name: string }[]>`SELECT current_user::text AS "name"`)[0]!.name;

after(() => prisma.$disconnect());

it("binds a handle's transaction, and lets the rest be", async () => {
  const now = new Date();
  await prisma.user.createMany({
    data: [own, other].map(({ userId }) => ({
      id: userId,
      name: userId,
      email: `${userId}@example.com`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })),
  });
  for (const world of [own, other]) {
    await prisma.collection.create({
      data: { id: world.id("collection"), slug: world.mark, name: world.mark, ownerId: world.userId, baseCurrency: "EUR" },
    });
    await prisma.tag.create({ data: { collectionId: world.id("collection"), name: world.mark } });
  }
  const scoped = collectionDb(own.id("collection"));

  assert.equal(await whoAmI(scoped), role);
  assert.equal(await whoAmI(personDb(own.userId)), role);
  await scoped.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SAVEPOINT made_up");
    await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT made_up");
    assert.equal(await whoAmI(tx), role);
  });
  assert.notEqual(await whoAmI(prisma), role);

  assert.deepEqual((await scoped.tag.findMany()).map(({ name }) => name), [own.mark]);
  assert.ok((await prisma.tag.count()) >= 2);
  await assert.rejects(
    scoped.tag.create({ data: { collectionId: other.id("collection"), name: "x" } }),
    /row-level security policy/
  );
  await prisma.user.deleteMany({ where: { id: { in: [own.userId, other.userId] } } });
});
