// What `restricted-run.ts` rests on, run by it as it runs the test files: the app is connected as the
// restricted role and bound by the policies, and the test's own client is not.
import { after, it } from "node:test";
import assert from "node:assert/strict";
import { databaseConnection, prisma as app } from "../../../src/lib/db";
import { CLOSED_TOO, collectionDb, personDb } from "../../../src/lib/db-handles";
import { appRoleAccess } from "../../../src/lib/platform/app-role";
import { prisma, type DbTransaction } from "../owner-db";
import { worldOf } from "./world";

const { role } = appRoleAccess(process.env);
const [own, other] = [worldOf("bndown"), worldOf("bndoth")];
const whoAmI = async (db: Pick<DbTransaction, "$queryRaw">) =>
  (await db.$queryRaw<{ name: string }[]>`SELECT current_user::text AS "name"`)[0]!.name;

after(async () => void (await Promise.all([app.$disconnect(), prisma.$disconnect()])));

it("connects the app as the restricted role, and the test as the owner", async () => {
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
  assert.equal(await whoAmI(personDb(own.userId, CLOSED_TOO)), role);
  await scoped.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SAVEPOINT made_up");
    await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT made_up");
    assert.equal(await whoAmI(tx), role);
  });
  assert.equal(await whoAmI(app), role);
  assert.equal((await databaseConnection()).bound, true);
  assert.notEqual(await whoAmI(prisma), role);

  assert.deepEqual((await scoped.tag.findMany()).map(({ name }) => name), [own.mark]);
  assert.deepEqual(await app.$queryRaw`SELECT "name" FROM "tag"`, [], "without a handle it acts for nobody");
  assert.ok((await prisma.tag.count()) >= 2);
  await assert.rejects(
    scoped.tag.create({ data: { collectionId: other.id("collection"), name: "x" } }),
    /row-level security policy/
  );
  await prisma.user.deleteMany({ where: { id: { in: [own.userId, other.userId] } } });
});
