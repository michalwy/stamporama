import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { GET, POST } from "../../src/app/api/v1/[...path]/route";
import type { AgentColnectMove } from "../../src/lib/agent-api/colnect-ids";
import type { AgentStampListRow } from "../../src/lib/agent-api/collection-reads";

// **#3103, driven through the real route with real tokens**: `list_stamps`' `has_variants` narrows
// what is left to link to the stamps with no variants (every row saying `hasVariants`), and
// `move_colnect_id` moves an ID from one stamp to another in one write — refused, with nothing
// written, when there is nothing to move or when the target carries another ID.

const ts = Date.now();

type Method = "GET" | "POST";
const HANDLERS = { GET, POST };

interface ApiErrorBody {
  error: { code: string; message: string; accepted?: string[] };
}

async function call(token: string, method: Method, path: string, body?: unknown) {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await HANDLERS[method](request, {
    params: Promise.resolve({ path: path.split("?")[0].split("/").filter(Boolean) }),
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

describe("No-variants filter and moving a Colnect ID to a variant (#3103)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let readOnlyToken: string;
  /** Fi 768, an umbrella with variants 768a and 768b; 768a has its own variant 768a1. */
  let umbrella: string, va: string, vb: string, va1: string;
  /** Fi 769, a plain stamp; Fi 769F, its forgery — a child that does not act as a variant, so 769
   *  is no umbrella (ADR-0010 §3). */
  let plain: string, forgery: string;
  /** Fi 770, another umbrella, with variant 770a. */
  let other: string, otherA: string;

  const colnectIdOf = async (stampId: string) =>
    (await prisma.stamp.findUniqueOrThrow({ where: { id: stampId }, select: { colnectId: true } })).colnectId;
  const stampNoOf = async (stampId: string) =>
    (await prisma.stamp.findUniqueOrThrow({ where: { id: stampId }, select: { stampNo: true } })).stampNo;

  const move = async (body: unknown): Promise<AgentColnectMove> => {
    const answer = await call(token, "POST", "/stamp-colnect-id/move", body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body as AgentColnectMove;
  };
  const refused = async (body: unknown, as = token) => {
    const answer = await call(as, "POST", "/stamp-colnect-id/move", body);
    assert.ok(answer.status >= 400, `expected a refusal, got ${JSON.stringify(answer.body)}`);
    return { status: answer.status, error: (answer.body as ApiErrorBody).error };
  };
  const listed = async (query: string) => {
    const answer = await call(token, "GET", `/stamps?${query}`);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    const body = answer.body as { items: AgentStampListRow[]; total: number };
    return { ids: body.items.map((row) => row.stampId).sort(), total: body.total, rows: body.items };
  };

  before(async () => {
    userId = `test-user-colnectmove-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User colnectmove-${ts}`,
        email: `test-colnectmove-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-colnectmove-${ts}`, name: "Colnect move", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const fi = (await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } })).id;
    const areaId = (await prisma.collectionArea.create({ data: { collectionId, name: "Poland" } })).id;
    const variantSubtype = (
      await prisma.stampSubtype.create({ data: { collectionId, name: "Variant", actsAsVariant: true, sortOrder: 0 } })
    ).id;
    const forgerySubtype = (
      await prisma.stampSubtype.create({ data: { collectionId, name: "Forgery", actsAsVariant: false, sortOrder: 1 } })
    ).id;

    const stamp = async (number: string, parentId?: string, subtypeId = variantSubtype) =>
      (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: `Stamp ${number}`,
            ...(parentId ? { parentId, subtypeId } : {}),
            catalogNumbers: { create: [{ catalogVendorId: fi, number }] },
            stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
          },
        })
      ).id;
    umbrella = await stamp("768");
    va = await stamp("768a", umbrella);
    vb = await stamp("768b", umbrella);
    va1 = await stamp("768a1", va);
    plain = await stamp("769");
    forgery = await stamp("769F", plain, forgerySubtype);
    other = await stamp("770");
    otherA = await stamp("770a", other);

    token = (await createAssistantToken(userId, collectionId, { label: "move agent", scope: "read_write", kind: "agent" })).token;
    readOnlyToken = (
      await createAssistantToken(userId, collectionId, { label: "move agent, read", scope: "read", kind: "agent" })
    ).token;
  });

  beforeEach(async () => {
    await prisma.stamp.updateMany({ where: { collectionId }, data: { colnectId: null, colnectAsParent: false } });
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.stamp.updateMany({ where: { collectionId }, data: { parentId: null } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.stampSubtype.deleteMany({ where: { collectionId } });
    await prisma.collectionArea.deleteMany({ where: { collectionId } });
    await prisma.catalogVendor.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: collectionId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  describe("list_stamps has_variants", () => {
    it("false lists the stamps with no variants of their own, true the umbrellas", async () => {
      const leaves = await listed("has_variants=false");
      // 769 has only a forgery under it, which is not a variant: it is a stamp to link like any other.
      assert.deepEqual(leaves.ids, [vb, va1, plain, forgery, otherA].sort());
      assert.equal(leaves.total, 5);
      const umbrellas = await listed("has_variants=true");
      assert.deepEqual(umbrellas.ids, [umbrella, va, other].sort());
      assert.equal(umbrellas.total, 3);
      assert.equal((await listed("")).total, 8);
    });

    it("says hasVariants on every row, false included", async () => {
      const { rows } = await listed("");
      const byId = new Map(rows.map((row) => [row.stampId, row.hasVariants]));
      for (const id of [umbrella, va, other]) assert.equal(byId.get(id), true);
      for (const id of [vb, va1, plain, forgery, otherA]) assert.equal(byId.get(id), false);
    });

    it("combines with colnect_id=none: what is really left to link", async () => {
      await prisma.stamp.update({ where: { id: vb }, data: { colnectId: "2002" } });
      const left = await listed("colnect_id=none&has_variants=false");
      assert.deepEqual(left.ids, [va1, plain, forgery, otherA].sort());
      assert.equal(left.total, 4);
    });

    it("refuses a value that is not a boolean", async () => {
      const answer = await call(token, "GET", "/stamps?has_variants=maybe");
      assert.equal(answer.status, 400, JSON.stringify(answer.body));
    });
  });

  describe("move_colnect_id", () => {
    it("moves the umbrella's ID onto its variant in one call", async () => {
      await prisma.stamp.update({ where: { id: umbrella }, data: { colnectId: "1001" } });
      const answer = await move({ from_stamp: "Fi 768", to_stamp: "Fi 768a" });
      assert.deepEqual(answer, {
        status: "moved",
        colnectId: "1001",
        from: { stampId: umbrella, stampNo: await stampNoOf(umbrella), catalogNumbers: ["Fi 768"] },
        to: { stampId: va, stampNo: await stampNoOf(va), catalogNumbers: ["Fi 768a"] },
      });
      assert.equal(await colnectIdOf(umbrella), null);
      assert.equal(await colnectIdOf(va), "1001");
    });

    it("moves it between any two stamps of the collection", async () => {
      await prisma.stamp.update({ where: { id: va }, data: { colnectId: "1002" } });
      await move({ from_stamp: va, to_stamp: vb });
      assert.equal(await colnectIdOf(va), null);
      assert.equal(await colnectIdOf(vb), "1002");
      await move({ from_stamp: vb, to_stamp: plain });
      assert.equal(await colnectIdOf(vb), null);
      assert.equal(await colnectIdOf(plain), "1002");
    });

    it("names the source's variants listed on Colnect as their parent item, which lose the ID", async () => {
      await prisma.stamp.update({ where: { id: umbrella }, data: { colnectId: "1003" } });
      await prisma.stamp.update({ where: { id: vb }, data: { colnectAsParent: true } });
      await prisma.stamp.update({ where: { id: va }, data: { colnectAsParent: true } });
      const answer = await move({ from_stamp: umbrella, to_stamp: va });
      assert.deepEqual(answer.parentItemVariants, [await stampNoOf(vb)]);
    });

    it("refuses a source with no ID, and says when the target already carries one", async () => {
      await prisma.stamp.update({ where: { id: va }, data: { colnectId: "1004" } });
      const { status, error } = await refused({ from_stamp: umbrella, to_stamp: va });
      assert.equal(status, 400);
      assert.match(error.message, /carries no Colnect ID/);
      assert.match(error.message, /carries 1004 .* already been moved/);
      assert.equal(await colnectIdOf(va), "1004");
    });

    it("refuses a target carrying another ID, and writes nothing", async () => {
      await prisma.stamp.update({ where: { id: umbrella }, data: { colnectId: "1007" } });
      await prisma.stamp.update({ where: { id: va }, data: { colnectId: "1008" } });
      const { error } = await refused({ from_stamp: umbrella, to_stamp: va });
      assert.match(error.message, /already carries Colnect ID 1008, so 1007 was not moved/);
      assert.deepEqual(error.accepted, [va]);
      assert.equal(await colnectIdOf(umbrella), "1007");
      assert.equal(await colnectIdOf(va), "1008");
    });

    it("refuses the same stamp at both ends, a missing end and a read-only token", async () => {
      await prisma.stamp.update({ where: { id: umbrella }, data: { colnectId: "1009" } });
      assert.equal((await refused({ from_stamp: umbrella, to_stamp: umbrella })).status, 400);
      assert.equal((await refused({ from_stamp: umbrella })).status, 400);
      const { status, error } = await refused({ from_stamp: umbrella, to_stamp: va }, readOnlyToken);
      assert.equal(status, 403);
      assert.equal(error.code, "forbidden");
      assert.equal(await colnectIdOf(umbrella), "1009");
      assert.equal(await colnectIdOf(va), null);
    });
  });
});
