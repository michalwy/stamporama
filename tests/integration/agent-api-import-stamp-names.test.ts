import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { IMPORT_MAX_ROWS } from "../../src/lib/agent-api/imports";
import { PATCH, POST } from "../../src/app/api/v1/[...path]/route";
import { GET as FILE_GET, PUT as FILE_PUT } from "../../src/app/api/files/[key]/route";

// **A file of stamp names (#3193) through the real routes with a real token.** The *Done when* as
// calls: a stamp without a name gets it; a different name that is there — the stamp's own or a
// translation — is counted `unchanged` with its current value in the result file unless the row
// says `"replace": true` (the owner, 2026-12-13); `clear` takes a name off; a second apply writes
// nothing; a revert puts back the previous name or its absence. And `update_stamps` takes `name`.
// `agent-api-imports.test.ts` holds what every kind shares.

const ts = Date.now();

interface Created {
  importId: string;
  uploadUrl: string;
  maxRows: number;
  rowExample: string;
}

interface Preview {
  rows: number;
  write: number;
  unchanged: number;
  refused: number;
  conflicts: number;
  problems: { line: number; status: string; reason: string; accepted?: string[] }[];
  resultUrl: string;
}

interface Applied {
  complete: boolean;
  written: number;
  unchanged: number;
  changedSincePreview: number;
  refused: number;
  problems: { line: number; outcome: string; reason: string }[];
  resultUrl: string;
}

interface Reverted {
  complete: boolean;
  reverted: number;
  unchanged: number;
  changedSinceImport: number;
  problems: { line: number; outcome: string; reason: string }[];
}

type ResultRow = { line: number; status: string; reason?: string; outcome?: string } & Record<string, unknown>;

async function call(method: "POST" | "PATCH", token: string, path: string, body: unknown = {}) {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const handler = method === "POST" ? POST : PATCH;
  const response = await handler(request, { params: Promise.resolve({ path: path.split("/").filter(Boolean) }) });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function ok<T>(token: string, path: string, body: unknown = {}, method: "POST" | "PATCH" = "POST"): Promise<T> {
  const answer = await call(method, token, path, body);
  assert.equal(answer.status, 200, `${method} ${path} → ${JSON.stringify(answer.body)}`);
  return answer.body as T;
}

function keyOf(url: string): string {
  const match = /\/api\/files\/([A-Za-z0-9_-]+)$/.exec(url);
  assert.ok(match, `${url} is not a file link`);
  return match[1];
}

async function send(url: string, file: string) {
  const key = keyOf(url);
  const request = new NextRequest(`http://localhost/api/files/${key}`, { method: "PUT", body: file });
  const response = await FILE_PUT(request, { params: Promise.resolve({ key }) });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function resultOf(url: string): Promise<ResultRow[]> {
  const key = keyOf(url);
  const response = await FILE_GET(new NextRequest(`http://localhost/api/files/${key}`, { method: "GET" }), {
    params: Promise.resolve({ key }),
  });
  assert.equal(response.status, 200);
  return (await response.text())
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as ResultRow);
}

const fileOf = (rows: readonly (string | Record<string, unknown>)[]) =>
  `${rows.map((row) => (typeof row === "string" ? row : JSON.stringify(row))).join("\n")}\n`;

describe("a file of stamp names (#3193)", () => {
  let userId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let otherStampId: string;
  let token: string;

  const create = () => ok<Created>(token, "/imports", { kind: "stamp_names" });
  const preview = (importId: string) => ok<Preview>(token, `/imports/${importId}/preview`);
  const apply = (importId: string) => ok<Applied>(token, `/imports/${importId}/apply`);
  const revert = (importId: string) => ok<Reverted>(token, `/imports/${importId}/revert`);
  const previewed = async (rows: readonly (string | Record<string, unknown>)[]) => {
    const created = await create();
    const sent = await send(created.uploadUrl, fileOf(rows));
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    return { importId: created.importId, preview: await preview(created.importId) };
  };

  /** A stamp with a name (or none) and translated names, as the collector left it. */
  const stampOf = async (name: string | null, names: Record<string, string> = {}) =>
    prisma.stamp.create({
      data: {
        collectionId,
        name,
        translations: { create: Object.entries(names).map(([language, translated]) => ({ language, name: translated })) },
      },
      select: { id: true, stampNo: true },
    });
  const namesOf = async (stampId: string) => {
    const stamp = await prisma.stamp.findUniqueOrThrow({
      where: { id: stampId },
      select: { name: true, translations: { select: { language: true, name: true }, orderBy: { language: "asc" } } },
    });
    return { name: stamp.name, names: Object.fromEntries(stamp.translations.map((t) => [t.language, t.name])) };
  };

  beforeEach(() => {
    resetRateLimits();
  });

  before(async () => {
    const makeUser = async (key: string) => {
      const created = `test-user-importnames-${key}-${ts}`;
      await prisma.user.create({
        data: {
          id: created,
          name: `Test User importnames-${key}-${ts}`,
          email: `test-importnames-${key}-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      return created;
    };
    userId = await makeUser("a");
    const otherUserId = await makeUser("b");
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-importnames-${ts}`, name: "Names from a file", baseCurrency: "PLN", defaultLanguage: "en", ownerId: userId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-importnames-other-${ts}`, name: "Somebody else's", baseCurrency: "EUR", ownerId: otherUserId },
      })
    ).id;
    // Listings in Polish and German are what make them translation languages (#293).
    await prisma.platform.create({ data: { collectionId, name: "Allegro", titleLanguage: "pl" } });
    await prisma.platform.create({ data: { collectionId, name: "Delcampe", titleLanguage: "de" } });
    otherStampId = (await prisma.stamp.create({ data: { collectionId: otherCollectionId, name: "Not yours" } })).id;
    token = (await createAssistantToken(userId, collectionId, { label: "names import", scope: "read_write", kind: "agent" })).token;
  });

  after(async () => {
    for (const collection of [collectionId, otherCollectionId]) {
      await prisma.agentImport.deleteMany({ where: { collectionId: collection } });
      await prisma.agentFileLink.deleteMany({ where: { collectionId: collection } });
      await prisma.assistantToken.deleteMany({ where: { collectionId: collection } });
      await prisma.stamp.deleteMany({ where: { collectionId: collection } });
      await prisma.catalogVendor.deleteMany({ where: { collectionId: collection } });
      await prisma.platform.deleteMany({ where: { collectionId: collection } });
      await prisma.collection.deleteMany({ where: { id: collection } });
    }
    await prisma.user.deleteMany({ where: { id: { startsWith: "test-user-importnames-" } } });
  });

  it("is a kind of import, as long as the others", async () => {
    const created = await create();
    assert.equal(created.maxRows, IMPORT_MAX_ROWS.stamp_names);
    assert.match(created.rowExample, /"name": "Eagle", "names": \{"pl": "Orzeł"\}/);
  });

  it("is previewed on update_stamp's rules: a different name is kept unless the row says replace, and nothing is written", async () => {
    const bare = await stampOf(null);
    const same = await stampOf("Eagle", { pl: "Orzeł" });
    const named = await stampOf("Adler", { pl: "Orzełek" });
    const replaced = await stampOf("Adler", { pl: "Orzełek" });
    const partly = await stampOf("Adler");
    const cleared = await stampOf("Mermaid", { de: "Meerjungfrau" });
    const [own, foreign, both] = [await stampOf(null), await stampOf(null), await stampOf(null)];
    // An id no stamp has: the first stamp's with its last character changed — to another one, or an
    // id that happens to end in "x" would name the first stamp again and be refused as a repeat.
    const nobodyId = bare.id.slice(0, -1) + (bare.id.endsWith("x") ? "y" : "x");

    const { preview: answer } = await previewed([
      { stampId: bare.id, name: "Eagle", names: { pl: "Orzeł" } },
      { stampNo: same.stampNo, name: "Eagle", names: { pl: "Orzeł" } },
      { stampId: named.id, name: "Eagle", names: { pl: "Orzeł" } },
      { stampId: replaced.id, name: "Eagle", names: { pl: "Orzeł" }, replace: true },
      { stampId: partly.id, name: "Eagle", names: { pl: "Orzeł" } },
      { stampId: cleared.id, clear: ["name", "de"] },
      { stampId: bare.id, name: "Twice" },
      { stampId: otherStampId, name: "Not mine" },
      { stampId: nobodyId, name: "Nobody" },
      { stampNo: own.stampNo, names: { en: "Eagle" } },
      { stampNo: foreign.stampNo, names: { fr: "Aigle" } },
      { stampId: both.id, names: { pl: "Orzeł" }, clear: ["PL"] },
      "not json",
    ]);
    assert.equal(answer.rows, 13);
    assert.deepEqual(
      { write: answer.write, unchanged: answer.unchanged, refused: answer.refused, conflicts: answer.conflicts },
      { write: 4, unchanged: 2, refused: 7, conflicts: 0 }
    );
    const byLine = new Map(answer.problems.map((problem) => [problem.line, problem]));
    assert.match(byLine.get(7)!.reason, /same stamp as line 1/);
    assert.match(byLine.get(8)!.reason, /No stamp with id/);
    assert.match(byLine.get(9)!.reason, /No stamp with id/);
    assert.match(byLine.get(10)!.reason, /"en" is this collection's own language, so a name in it is the plain "name"/);
    assert.match(byLine.get(11)!.reason, /"fr" is not a language this collection keeps translations in/);
    assert.deepEqual(byLine.get(11)!.accepted?.sort(), ["de", "pl"]);
    assert.match(byLine.get(12)!.reason, /The language "pl" is both in "names" and in "clear"/);
    assert.match(byLine.get(13)!.reason, /not JSON/);

    // Nothing was written.
    assert.deepEqual(await namesOf(bare.id), { name: null, names: {} });
    assert.deepEqual(await namesOf(cleared.id), { name: "Mermaid", names: { de: "Meerjungfrau" } });

    const result = await resultOf(answer.resultUrl);
    const line = (n: number) => result.find((row) => row.line === n)!;
    assert.equal(line(1).status, "write");
    assert.equal(line(2).status, "unchanged");
    assert.equal(line(2).reason, undefined);
    // A different name that is there: kept, its current value in the result file.
    assert.equal(line(3).status, "unchanged");
    assert.deepEqual(line(3).current, { name: "Adler", names: { pl: "Orzełek" } });
    assert.match(line(3).reason!, /already has the name "Adler" and the pl name "Orzełek", which are left as they are\. A row replaces a name only with "replace": true\./);
    assert.equal(line(4).status, "write");
    assert.deepEqual(line(4).before, { name: "Adler", names: { pl: "Orzełek" } });
    // The Polish name is new, the name is kept: the row writes, and says what it kept.
    assert.equal(line(5).status, "write");
    assert.deepEqual(line(5).current, { name: "Adler" });
    assert.equal(line(5).before, undefined);
    assert.equal(line(6).status, "write");
    assert.deepEqual(line(6).before, { name: "Mermaid", names: { de: "Meerjungfrau" } });
    assert.deepEqual({ stampId: line(6).stampId, name: line(6).name, names: line(6).names }, { stampId: cleared.id, name: null, names: { de: null } });
  });

  it("is applied through the stamp form's write, writes nothing the second time, and is reverted to the names there were", async () => {
    const bare = await stampOf(null);
    const replaced = await stampOf("Adler", { pl: "Orzełek" });
    const partly = await stampOf("Adler");
    const cleared = await stampOf("Mermaid", { de: "Meerjungfrau" });
    const numbered = await prisma.catalogVendor.create({ data: { collectionId, name: `Michel ${ts}`, abbreviation: `M${ts}` } });
    await prisma.stampCatalogNumber.create({ data: { stampId: bare.id, catalogVendorId: numbered.id, number: "12a" } });
    await prisma.stamp.update({ where: { id: bare.id }, data: { issuedYear: 1938 } });

    const { importId, preview: answer } = await previewed([
      { stampId: bare.id, name: "Eagle", names: { pl: "Orzeł" } },
      { stampId: replaced.id, name: "Eagle", names: { pl: "Orzeł" }, replace: true },
      { stampId: partly.id, name: "Eagle", names: { pl: "Orzeł" } },
      { stampId: cleared.id, clear: ["name", "de"] },
    ]);
    assert.equal(answer.write, 4);

    const applied = await apply(importId);
    assert.deepEqual(
      { complete: applied.complete, written: applied.written, unchanged: applied.unchanged, refused: applied.refused },
      { complete: true, written: 4, unchanged: 0, refused: 0 }
    );
    assert.deepEqual(await namesOf(bare.id), { name: "Eagle", names: { pl: "Orzeł" } });
    assert.deepEqual(await namesOf(replaced.id), { name: "Eagle", names: { pl: "Orzeł" } });
    assert.deepEqual(await namesOf(partly.id), { name: "Adler", names: { pl: "Orzeł" } });
    assert.deepEqual(await namesOf(cleared.id), { name: null, names: {} });
    // Nothing else of the stamp moved: its number and its year are restated by the write.
    const kept = await prisma.stamp.findUniqueOrThrow({
      where: { id: bare.id },
      select: { issuedYear: true, catalogNumbers: { select: { number: true } } },
    });
    assert.deepEqual(kept, { issuedYear: 1938, catalogNumbers: [{ number: "12a" }] });

    const again = await apply(importId);
    assert.equal(again.written, 4, "the same counts, and nothing written a second time");

    // The collector renames one stamp after the import: its revert leaves it alone.
    await prisma.stamp.update({ where: { id: replaced.id }, data: { name: "Hawk" } });
    const reverted = await revert(importId);
    assert.deepEqual(
      { complete: reverted.complete, reverted: reverted.reverted, changedSinceImport: reverted.changedSinceImport },
      { complete: true, reverted: 3, changedSinceImport: 1 }
    );
    assert.match(reverted.problems[0].reason, /The stamp's name was set to "Eagle" by the import and holds "Hawk" now/);
    assert.deepEqual(await namesOf(bare.id), { name: null, names: {} }, "a name it had none of is taken off again");
    assert.deepEqual(await namesOf(partly.id), { name: "Adler", names: {} });
    assert.deepEqual(await namesOf(cleared.id), { name: "Mermaid", names: { de: "Meerjungfrau" } });
    assert.deepEqual(await namesOf(replaced.id), { name: "Hawk", names: { pl: "Orzeł" } });
  });

  it("leaves alone a stamp whose name is not what the preview found, and writes the others", async () => {
    const first = await stampOf(null);
    const second = await stampOf(null);
    const { importId } = await previewed([
      { stampId: first.id, name: "Eagle" },
      { stampId: second.id, name: "Mermaid" },
    ]);
    await prisma.stamp.update({ where: { id: first.id }, data: { name: "Falcon" } });
    const applied = await apply(importId);
    assert.deepEqual({ written: applied.written, changedSincePreview: applied.changedSincePreview }, { written: 1, changedSincePreview: 1 });
    assert.match(applied.problems[0].reason, /The stamp's name held nothing at the preview and holds "Falcon" now, so the row was left alone/);
    assert.equal((await namesOf(first.id)).name, "Falcon");
    assert.equal((await namesOf(second.id)).name, "Mermaid");
  });

  describe("update_stamps", () => {
    it("takes a name on update_stamp's rules, and says the one it replaced", async () => {
      const bare = await stampOf(null);
      const named = await stampOf("Adler", { pl: "Orzełek" });
      const answer = await ok<{
        written: number;
        unchanged: number;
        refused: number;
        updates: { status: string; name?: string; replacedName?: string | null; reason?: string }[];
      }>(
        token,
        "/stamps",
        {
          updates: [
            `stamp=st ${bare.stampNo}; name=Eagle`,
            `stamp=${named.id}; name=Eagle`,
            `stamp=st ${named.stampNo}; name=Eagle`,
            `stamp=st ${bare.stampNo}`,
          ],
        },
        "PATCH"
      );
      assert.deepEqual({ written: answer.written, unchanged: answer.unchanged, refused: answer.refused }, { written: 2, unchanged: 0, refused: 2 });
      assert.deepEqual(answer.updates[0], { ...answer.updates[0], status: "written", name: "Eagle", replacedName: null });
      assert.deepEqual(answer.updates[1], { ...answer.updates[1], status: "written", name: "Eagle", replacedName: "Adler" });
      assert.match(answer.updates[2].reason!, /same stamp as the update at index 1/);
      assert.match(answer.updates[3].reason!, /Add `catalog_numbers`, `issue_format`, `name` or several/);
      assert.deepEqual(await namesOf(named.id), { name: "Eagle", names: { pl: "Orzełek" } }, "translated names are update_stamp's");

      const same = await ok<{ unchanged: number; updates: { status: string; name?: string; replacedName?: string | null }[] }>(
        token,
        "/stamps",
        { updates: [`stamp=st ${bare.stampNo}; name=Eagle`] },
        "PATCH"
      );
      assert.equal(same.unchanged, 1);
      assert.equal(same.updates[0].name, "Eagle");
      assert.equal("replacedName" in same.updates[0], false);
    });
  });
});
