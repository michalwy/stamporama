import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { getStampAttributeLists } from "../../src/lib/stamp-attributes";
import { STAMP_ATTRIBUTE_KINDS, type StampAttributeKind } from "../../src/lib/stamp-attribute-kinds";
import { MAX_STAMP_ATTRIBUTE_NAMES, type AddedAttributeValues } from "../../src/lib/agent-api/operations/stamp-attributes";
import { GET, PATCH, POST } from "../../src/app/api/v1/[...path]/route";
import { PUT as FILE_PUT } from "../../src/app/api/files/[key]/route";

// **Colours, watermarks, papers and printings added through the connector (#3811)**, through the real
// routes with a real token: several in one call to each of the four, at the end of the collector's order
// and usable at once by `update_stamp` and by a file previewed again; a name that is there, in any case,
// answered with its value; a blank one refused alone; a read-only token and another collection kept out.

const ts = Date.now();
const HANDLERS = { GET, POST, PATCH };
const VOCABULARY = { color: "colors", watermark: "watermarks", paper: "papers", printing: "printings" } as const satisfies Record<StampAttributeKind, string>;

type Vocabulary = Record<(typeof VOCABULARY)[StampAttributeKind], { id: string; name: string }[]>;

async function call(token: string, method: keyof typeof HANDLERS, path: string, body?: unknown) {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await HANDLERS[method](request, { params: Promise.resolve({ path: path.split("/").filter(Boolean) }) });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function ok<T>(token: string, method: keyof typeof HANDLERS, path: string, body?: unknown): Promise<T> {
  const answer = await call(token, method, path, body);
  assert.equal(answer.status, 200, `${method} ${path} → ${JSON.stringify(answer.body)}`);
  return answer.body as T;
}

async function refused(token: string, method: keyof typeof HANDLERS, path: string, body?: unknown) {
  const answer = await call(token, method, path, body);
  assert.ok(answer.status >= 400, `expected a refusal, got ${JSON.stringify(answer.body)}`);
  return { status: answer.status, error: (answer.body as { error: { message: string; accepted?: string[] } }).error };
}

describe("values added to the stamp-attribute dictionaries (#3811)", () => {
  let userId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let token: string;
  let readOnlyToken: string;

  const add = (attribute: string, names: readonly string[], as = token) =>
    ok<AddedAttributeValues>(as, "POST", "/stamp-attribute-values", { attribute, names });
  const namesOf = async (kind: StampAttributeKind, of = collectionId) =>
    (await getStampAttributeLists(userId, of))[kind].map((entry) => entry.name);
  const statuses = (answer: AddedAttributeValues) => answer.values.map((value) => value.status);

  before(async () => {
    userId = `test-user-attrvalues-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Attribute values",
        email: `test-attrvalues-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const collection = (slug: string) =>
      prisma.collection.create({ data: { slug: `${slug}-${ts}`, name: slug, baseCurrency: "PLN", ownerId: userId } });
    collectionId = (await collection("attrvalues")).id;
    otherCollectionId = (await collection("attrvalues-other")).id;
    await prisma.stampColor.createMany({
      data: [
        { collectionId, name: "Zinnober", sortOrder: 0 },
        { collectionId, name: "Blue", sortOrder: 5 },
        { collectionId: otherCollectionId, name: "Olive", sortOrder: 0 },
      ],
    });
    token = (await createAssistantToken(userId, collectionId, { label: "attribute values", scope: "read_write", kind: "agent" })).token;
    readOnlyToken = (await createAssistantToken(userId, collectionId, { label: "attribute values, read", scope: "read", kind: "agent" })).token;
  });

  after(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  beforeEach(async () => {
    await resetRateLimits();
  });

  it("adds several to each of the four, at the end and in the order sent, and a stamp takes them at once", async () => {
    const stamp = await prisma.stamp.create({ data: { collectionId }, select: { id: true } });
    for (const kind of STAMP_ATTRIBUTE_KINDS) {
      const before = await namesOf(kind);
      const answer = await add(kind, [`Third ${kind}`, ` First ${kind} `, `Second ${kind}`]);
      assert.deepEqual(
        { attribute: answer.attribute, added: answer.added, alreadyThere: answer.alreadyThere, refused: answer.refused },
        { attribute: kind, added: 3, alreadyThere: 0, refused: 0 }
      );
      const added = [`Third ${kind}`, `First ${kind}`, `Second ${kind}`];
      assert.deepEqual(await namesOf(kind), [...before, ...added]);

      const listed = (await ok<Vocabulary>(token, "GET", "/vocabulary"))[VOCABULARY[kind]].slice(-3);
      assert.deepEqual(
        answer.values.map((value) => ("id" in value ? { id: value.id, name: value.name } : value)),
        listed.map(({ id, name }) => ({ id, name }))
      );
      await ok(token, "PATCH", `/stamps/${stamp.id}`, { [kind]: `first ${kind}` });
    }
    const stored = await prisma.stamp.findUniqueOrThrow({
      where: { id: stamp.id },
      select: { color: { select: { name: true } }, watermark: { select: { name: true } }, paper: { select: { name: true } }, printing: { select: { name: true } } },
    });
    assert.deepEqual(Object.values(stored).map((value) => value?.name), STAMP_ATTRIBUTE_KINDS.map((kind) => `First ${kind}`));
  });

  it("answers a name that is there with its value, refuses a blank one, and goes on with the others", async () => {
    const before = await namesOf("color");
    const zinnober = await prisma.stampColor.findFirstOrThrow({ where: { collectionId, name: "Zinnober" } });
    const answer = await add("color", ["  zINNOBER ", "   ", "Carmine", "carmine", ""]);
    assert.deepEqual(statuses(answer), ["already_there", "refused", "added", "already_there", "refused"]);
    assert.deepEqual([answer.added, answer.alreadyThere, answer.refused], [1, 2, 2]);
    const [there, blank, added, twice] = answer.values;
    assert.ok("id" in there && "id" in added && "id" in twice);
    assert.deepEqual({ id: there.id, name: there.name, entry: there.entry }, { id: zinnober.id, name: "Zinnober", entry: "zINNOBER" });
    assert.ok("reason" in blank && /The name is blank/.test(blank.reason));
    assert.equal(twice.id, added.id);
    assert.deepEqual(await namesOf("color"), [...before, "Carmine"]);
  });

  it("is where an unknown value is sent, by `update_stamp` and by a file, which takes it once it is added", async () => {
    const stamp = await prisma.stamp.create({ data: { collectionId }, select: { id: true } });
    const papers = await namesOf("paper");
    const { error } = await refused(token, "PATCH", `/stamps/${stamp.id}`, { paper: "Chalky paper" });
    assert.match(error.message, /ask the collector, and once they agree add it with `add_stamp_attribute_values`/);
    assert.deepEqual(error.accepted, papers);

    const created = await ok<{ importId: string; uploadUrl: string }>(token, "POST", "/imports", { kind: "stamp_attributes" });
    const key = created.uploadUrl.split("/").at(-1)!;
    const file = `${JSON.stringify({ stampId: stamp.id, paper: "Chalky paper" })}\n`;
    const sent = await FILE_PUT(new NextRequest(`http://localhost/api/files/${key}`, { method: "PUT", body: file }), { params: Promise.resolve({ key }) });
    assert.equal(sent.status, 201);
    const preview = () =>
      ok<{ write: number; refused: number; problems: { reason: string }[]; unknownValues: { field: string; values: string[] }[] }>(
        token,
        "POST",
        `/imports/${created.importId}/preview`
      );
    const first = await preview();
    assert.deepEqual([first.write, first.refused], [0, 1]);
    assert.match(first.problems[0].reason, /add_stamp_attribute_values/);
    assert.deepEqual(await namesOf("paper"), papers, "neither added it on the way");

    await add(first.unknownValues[0].field, first.unknownValues[0].values);
    const second = await preview();
    assert.deepEqual([second.write, second.refused, second.unknownValues.length], [1, 0, 0]);
  });

  it("refuses an unknown list, no names, too many, and a read-only token, and adds nothing", async () => {
    const before = await Promise.all(STAMP_ATTRIBUTE_KINDS.map((kind) => namesOf(kind)));
    const path = "/stamp-attribute-values";
    assert.deepEqual((await refused(token, "POST", path, { attribute: "subtype", names: ["Shade"] })).error.accepted, [...STAMP_ATTRIBUTE_KINDS]);
    assert.match((await refused(token, "POST", path, { attribute: "color", names: [] })).error.message, /at least one name/);
    const many = Array.from({ length: MAX_STAMP_ATTRIBUTE_NAMES + 1 }, (_, i) => `Shade ${i}`);
    assert.match((await refused(token, "POST", path, { attribute: "color", names: many })).error.message, /at most 100/);
    assert.equal((await refused(readOnlyToken, "POST", path, { attribute: "color", names: ["Sepia"] })).status, 403);
    assert.deepEqual(await Promise.all(STAMP_ATTRIBUTE_KINDS.map((kind) => namesOf(kind))), before);
  });

  it("neither reads nor writes another collection's list", async () => {
    const other = await prisma.stampColor.findFirstOrThrow({ where: { collectionId: otherCollectionId } });
    const answer = await add("color", ["Olive"]);
    assert.deepEqual(statuses(answer), ["added"]);
    assert.ok("id" in answer.values[0] && answer.values[0].id !== other.id);
    assert.deepEqual(await namesOf("color", otherCollectionId), ["Olive"]);
  });
});
