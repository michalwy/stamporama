import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { followGeneration, readGenerationProgress } from "../../src/lib/offer-generation-progress";
import type { GenerationStepReport } from "../../src/lib/offer-generation-progress-rules";
import { inAnotherProcess } from "./fixtures/in-another-process";

// How far an offer-generation pass has got, kept in the database (#3451; ADR-0094 §9): one process
// runs the pass and another answers the dialog. What is made of a stored figure is the unit suite's
// (`offer-generation-progress.test.ts` there), and so is how often it is written
// (`latest-value-writer.test.ts`).

describe("the progress of an offer-generation pass (#3451)", () => {
  const stamp = `${Date.now()}-${process.pid}`;
  const users = [`test-user-generation-a-${stamp}`, `test-user-generation-b-${stamp}`];
  const [owner, stranger] = users;
  let collectionId: string;
  let strangersId: string;

  before(async () => {
    const ids: string[] = [];
    for (const [i, id] of users.entries()) {
      await prisma.user.create({
        data: {
          id,
          name: `Generation ${i}`,
          email: `${id}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      const collection = await prisma.collection.create({
        data: { slug: `generation-${i}-${stamp}`, name: `Generation ${i}`, baseCurrency: "PLN", ownerId: id },
      });
      ids.push(collection.id);
    }
    [collectionId, strangersId] = ids;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  });

  const rows = () => prisma.offerGenerationProgress.count({ where: { collectionId: { in: [collectionId, strangersId] } } });
  const read = (runId: string) => readGenerationProgress(owner, collectionId, runId);

  /** What the dialog is told, once it is told `done` of the step. */
  async function until(runId: string, { step, done }: Pick<GenerationStepReport, "step" | "done">) {
    for (const giveUpAt = Date.now() + 5_000; Date.now() < giveUpAt; ) {
      const view = await read(runId);
      if (view?.step === step && view.done === done) return view;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail(`never saw ${done} of ${step}`);
  }

  it("written by one process is read by another", async () => {
    await inAnotherProcess({
      do: "generation",
      ownerId: owner,
      collectionId,
      runId: "run-elsewhere",
      reports: [
        { step: "checking", done: 0, total: 0 },
        { step: "preparing", done: 10, total: 10 },
      ],
    });
    assert.deepEqual(await read("run-elsewhere"), {
      step: "preparing",
      done: 10,
      total: 10,
      fraction: 1 / 3,
      msLeft: null,
    });
  });

  it("is seen while the pass has its transaction open, and gone when the pass ends", async () => {
    const progress = followGeneration(owner, collectionId, "run-open");
    await prisma.$transaction(async (tx) => {
      await tx.collection.update({ where: { id: collectionId }, data: { name: "Not committed yet" } });
      progress.report({ step: "writing", done: 1, total: 4 });
      progress.report({ step: "writing", done: 2, total: 4 });
      const view = await until("run-open", { step: "writing", done: 2 });
      assert.equal(view.fraction, 0.5);
    });
    // Reported and ended at once: the row does not come back after it was deleted.
    progress.report({ step: "finishing", done: 4, total: 4 });
    await progress.end();
    assert.equal(await read("run-open"), null);
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.equal(await read("run-open"), null);
  });

  it("estimates from when counting began, not from the check before it", async () => {
    const progress = followGeneration(owner, collectionId, "run-estimate");
    progress.report({ step: "checking", done: 0, total: 0 });
    await until("run-estimate", { step: "checking", done: 0 });
    const where = { collectionId_runId: { collectionId, runId: "run-estimate" } };
    assert.equal((await prisma.offerGenerationProgress.findUniqueOrThrow({ where })).countingSince, null);

    progress.report({ step: "preparing", done: 0, total: 10 });
    await until("run-estimate", { step: "preparing", done: 0 });
    await prisma.$executeRaw`
      UPDATE "offer_generation_progress" SET "countingSince" = now() - interval '10 seconds'
      WHERE "collectionId" = ${collectionId} AND "runId" = 'run-estimate'`;
    progress.report({ step: "preparing", done: 10, total: 10 });
    // A third done in ten seconds of counting: about twenty more.
    const { msLeft } = await until("run-estimate", { step: "preparing", done: 10 });
    assert.ok(msLeft !== null && msLeft >= 20_000 && msLeft < 26_000, String(msLeft));
    await progress.end();
  });

  it("is nobody else's to read, write or end", async () => {
    const progress = followGeneration(owner, collectionId, "run-mine");
    progress.report({ step: "writing", done: 5, total: 9 });
    await until("run-mine", { step: "writing", done: 5 });
    const before = await rows();

    assert.equal(await readGenerationProgress(stranger, collectionId, "run-mine"), null);
    assert.equal(await readGenerationProgress(stranger, strangersId, "run-mine"), null, "the same id, in their collection");
    const theirs = followGeneration(stranger, collectionId, "run-mine");
    theirs.report({ step: "posts", done: 0, total: 1 });
    await theirs.end();
    const planted = followGeneration(stranger, collectionId, "run-planted");
    planted.report({ step: "posts", done: 0, total: 1 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(await rows(), before);
    assert.equal((await read("run-mine"))?.done, 5);
    await planted.end();
    await progress.end();
  });

  it("says nothing of a pass that ended without a word, and the next pass takes its row along", async () => {
    // `run-elsewhere` was left by the process that is gone.
    await prisma.$executeRaw`
      UPDATE "offer_generation_progress" SET "reportedAt" = now() - interval '11 minutes'
      WHERE "collectionId" = ${collectionId} AND "runId" = 'run-elsewhere'`;
    assert.equal(await read("run-elsewhere"), null);
    const next = followGeneration(owner, collectionId, "run-after");
    next.report({ step: "checking", done: 0, total: 0 });
    await next.end();
    assert.equal(await rows(), 0);
  });
});
