import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { prisma } from "./owner-db";
import { Prisma } from "../../src/generated/prisma/client";
import { errorText } from "../../src/lib/platform/error-text";
import { logError } from "../../src/lib/platform/server-log";
import { FAILURES, TYPED_ANYWHERE, type FailureName } from "./fixtures/loud-failures";

// What somebody typed does not reach the server's log with an error of the database (#3653): a call that
// Prisma refuses, whose message prints every field of it, a value that is there already, and an error of
// our own. Caught by our code, and caught by nobody. The rest is in `tests/unit/server-log.test.ts`.

describe("an error in the server's log (#3653)", () => {
  const ts = Date.now();
  const userId = `test-user-server-log-${ts}`;
  let collectionId: string;

  before(async () => {
    await prisma.user.create({
      data: { id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    const collection = await prisma.collection.create({
      data: { slug: `col-server-log-${ts}`, name: `Server log ${ts}`, baseCurrency: "EUR", ownerId: userId },
    });
    collectionId = collection.id;
  });

  after(async () => {
    await prisma.collection.delete({ where: { id: collectionId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  /** What each failure is written as, after the text of the line. */
  const SAID: Record<FailureName, RegExp> = {
    validation: /PrismaClientValidationError/,
    unique: /PrismaClientKnownRequestError P2002 \(model Contact\b/,
    raw: /PrismaClientKnownRequestError P2010 \(.*database code 22P02/,
    own: /Error: A contact named "…" already exists in this collection\. at /,
  };

  for (const name of Object.keys(FAILURES) as FailureName[]) {
    it(`says nothing typed when our code catches it: ${name}`, async (t) => {
      const lines: string[] = [];
      t.mock.method(console, "error", (...said: unknown[]) => void lines.push(said.map(String).join(" ")));
      const error = await FAILURES[name](prisma, collectionId).then(
        () => assert.fail("it went through"),
        (error: unknown) => error
      );
      // Prisma names the rule here and not the value; the other messages hold what was typed.
      if (name !== "unique") assert.match(String((error as Error).message), TYPED_ANYWHERE);
      logError("[x] failed", error);
      assert.equal(lines.length, 1);
      assert.match(lines[0], SAID[name]);
      assert.doesNotMatch(lines[0], TYPED_ANYWHERE);
    });

    it(`says nothing typed when nobody catches it: ${name}`, async () => {
      const written = await loudProcess(name, collectionId);
      const lines = written.trim().split("\n");
      assert.equal(lines.length, 3, written);
      // As the worker, as Next.js and as a library say it.
      for (const line of lines) assert.match(line, SAID[name]);
      assert.doesNotMatch(written, TYPED_ANYWHERE);
    });
  }

  it("names the rule that a value broke", async () => {
    const error = await FAILURES.unique(prisma, collectionId).catch((error: unknown) => error);
    assert.ok(error instanceof Prisma.PrismaClientKnownRequestError);
    assert.match(errorText(error), /fields .*name|constraint \w*name\w*/);
  });
});

/** Everything `fixtures/loud-process.ts` writes. */
function loudProcess(name: FailureName, collectionId: string): Promise<string> {
  const script = path.join(__dirname, "fixtures", "loud-process.ts");
  const args = ["--import", "tsx", script, name, collectionId];
  const env = { ...process.env, TSX_TSCONFIG_PATH: path.join(__dirname, "tsconfig.json") };
  return new Promise((resolve) => execFile(process.execPath, args, { env }, (_, stdout, stderr) => resolve(stdout + stderr)));
}
