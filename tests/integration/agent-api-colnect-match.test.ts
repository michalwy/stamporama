import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { GET, POST } from "../../src/app/api/v1/[...path]/route";
import type { AgentColnectMatchAnswer } from "../../src/lib/agent-api/colnect-ids";
import type { AgentStampListRow } from "../../src/lib/agent-api/collection-reads";

// **Linking stamps to Colnect in bulk through the agent API (#3042)**, driven through the real route
// with real tokens: `list_stamps` says each stamp's Colnect ID and narrows to the unlinked ones, and
// `match_colnect_ids` answers each Colnect item as a match, already linked, a conflict with its reason
// or a miss — writing nothing on a preview and only the matches on `apply`.
// `tests/unit/agent-api-colnect-match.test.ts` holds the classification itself.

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

describe("Colnect IDs in bulk (#3042)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let readOnlyToken: string;
  /** Mi 301 + Fi 290, unlinked: the clean match. */
  let a: string;
  /** Mi 302, already carrying 1002. */
  let b: string;
  /** Mi 303, carrying 999 — another ID than the item's. */
  let c: string;
  /** Two stamps both Mi 304. */
  let d1: string, d2: string;
  /** Mi 305 + Fi 500: the item says Fi 501. */
  let e: string;
  /** Mi 306, unlinked — but 1006 is already on `g`. */
  let f: string;
  let g: string;

  const FIXTURE_IDS: Record<string, string | null> = {};
  const colnectIdOf = async (stampId: string) =>
    (await prisma.stamp.findUniqueOrThrow({ where: { id: stampId }, select: { colnectId: true } })).colnectId;

  const match = async (body: unknown): Promise<AgentColnectMatchAnswer> => {
    const answer = await call(token, "POST", "/colnect-id-matches", body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body as AgentColnectMatchAnswer;
  };

  const ENTRIES = [
    "colnect_id=1001; numbers=Mi:PL 301, Fi:290, Sn:PL 250",
    "colnect_id=https://colnect.com/en/stamps/stamp/1002-Something; numbers=Mi:PL 302",
    "colnect_id=1003; numbers=Mi:PL 303",
    "colnect_id=1004; numbers=Mi:PL 304",
    "colnect_id=1005; numbers=Mi:PL 305, Fi:501",
    "colnect_id=1006; numbers=Mi PL 306",
    "colnect_id=1009; numbers=Mi:PL 999",
    "colnect_id=1010; numbers=Yt:PL 1",
    "colnect_id=1001; numbers=Mi:PL 302",
    "colnect_id=1007; numbers=Mi:PL 301",
    "colnect_id=1008",
  ];

  before(async () => {
    userId = `test-user-colnectmatch-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User colnectmatch-${ts}`,
        email: `test-colnectmatch-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-colnectmatch-${ts}`, name: "Colnect match", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const mi = (await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })).id;
    const fi = (await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } })).id;
    const areaId = (await prisma.collectionArea.create({ data: { collectionId, name: "Poland" } })).id;
    await prisma.collectionAreaVendor.create({ data: { collectionAreaId: areaId, catalogVendorId: mi, areaPrefix: "PL" } });

    const stamp = async (numbers: { mi?: string; fi?: string }, colnectId: string | null = null) => {
      const id = (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: `Stamp Mi ${numbers.mi}`,
            catalogNumbers: {
              create: [
                ...(numbers.mi ? [{ catalogVendorId: mi, number: numbers.mi }] : []),
                ...(numbers.fi ? [{ catalogVendorId: fi, number: numbers.fi }] : []),
              ],
            },
            stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
          },
        })
      ).id;
      FIXTURE_IDS[id] = colnectId;
      return id;
    };
    a = await stamp({ mi: "301", fi: "290" });
    b = await stamp({ mi: "302" }, "1002");
    c = await stamp({ mi: "303" }, "999");
    d1 = await stamp({ mi: "304" });
    d2 = await stamp({ mi: "304" });
    e = await stamp({ mi: "305", fi: "500" });
    f = await stamp({ mi: "306" });
    g = await stamp({ mi: "307" }, "1006");

    token = (await createAssistantToken(userId, collectionId, { label: "match agent", scope: "read_write", kind: "agent" })).token;
    readOnlyToken = (
      await createAssistantToken(userId, collectionId, { label: "match agent, read", scope: "read", kind: "agent" })
    ).token;
  });

  beforeEach(async () => {
    for (const [id, colnectId] of Object.entries(FIXTURE_IDS)) {
      await prisma.stamp.update({ where: { id }, data: { colnectId } });
    }
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.collectionArea.deleteMany({ where: { collectionId } });
    await prisma.catalogVendor.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: collectionId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  describe("list_stamps", () => {
    it("says each stamp's Colnect ID, absent when it carries none", async () => {
      const answer = await call(token, "GET", "/stamps?limit=100");
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      const rows = (answer.body as { items: AgentStampListRow[] }).items;
      const byId = new Map(rows.map((row) => [row.stampId, row]));
      assert.equal(byId.get(b)?.colnectId, "1002");
      assert.equal(byId.get(g)?.colnectId, "1006");
      assert.equal("colnectId" in byId.get(a)!, false);
    });

    it("narrows to the stamps without a Colnect ID, with one, or with a given one — total included", async () => {
      const read = async (query: string) => {
        const answer = await call(token, "GET", `/stamps?${query}`);
        assert.equal(answer.status, 200, JSON.stringify(answer.body));
        const body = answer.body as { items: AgentStampListRow[]; total: number };
        return { ids: body.items.map((row) => row.stampId).sort(), total: body.total };
      };
      const none = await read("colnect_id=none");
      assert.deepEqual(none.ids, [a, d1, d2, e, f].sort());
      assert.equal(none.total, 5);
      const any = await read("colnect_id=any");
      assert.deepEqual(any.ids, [b, c, g].sort());
      assert.equal(any.total, 3);
      assert.deepEqual((await read("colnect_id=NONE&limit=2")).total, 5);
      assert.deepEqual((await read("colnect_id=1002")).ids, [b]);
      assert.deepEqual((await read("colnect_id=https://colnect.com/en/stamps/stamp/999-X")).ids, [c]);
    });

    it("refuses a value that is neither none, any nor an item-ID", async () => {
      const answer = await call(token, "GET", "/stamps?colnect_id=https://colnect.com/en/stamps/list/country/173");
      assert.equal(answer.status, 400, JSON.stringify(answer.body));
    });
  });

  describe("match_colnect_ids", () => {
    it("answers every entry on its own, and a preview writes nothing", async () => {
      const answer = await match({ entries: ENTRIES });
      assert.equal(answer.applied, false);
      const rows = answer.entries;
      assert.deepEqual(
        rows.map((row) => [row.index, row.status, "reason" in row ? row.reason : undefined]),
        [
          [0, "match", undefined],
          [1, "already_linked", undefined],
          [2, "conflict", "stamp_has_other_id"],
          [3, "conflict", "several_stamps"],
          [4, "conflict", "numbers_disagree"],
          [5, "conflict", "id_used_elsewhere"],
          [6, "miss", "no_stamp"],
          [7, "miss", "no_known_catalogue"],
          [8, "conflict", "repeated_id"],
          [9, "conflict", "stamp_matched_twice"],
          [10, "refused", (rows[10] as { reason: string }).reason],
        ]
      );
      assert.deepEqual(
        { matches: answer.matches, written: answer.written, alreadyLinked: answer.alreadyLinked, conflicts: answer.conflicts, misses: answer.misses, refused: answer.refused },
        { matches: 1, written: 0, alreadyLinked: 1, conflicts: 6, misses: 2, refused: 1 }
      );

      const [m, linked, other, several, disagree, elsewhere, , , repeated, twice] = rows as Extract<
        (typeof rows)[number],
        { colnectId: string }
      >[];
      assert.equal(m.stamp?.stampId, a);
      assert.equal(m.stamp?.catalogNumbers.length, 2);
      assert.equal("colnectId" in m.stamp!, false);
      assert.deepEqual(m.unmapped, ["Sn:PL 250"]);
      assert.equal(linked.colnectId, "1002");
      assert.equal(linked.stamp?.stampId, b);
      assert.equal(other.stamp?.stampId, c);
      assert.equal(other.stamp?.colnectId, "999");
      assert.deepEqual(several.candidates?.map((s) => s.stampId).sort(), [d1, d2].sort());
      assert.equal(several.candidateCount, 2);
      assert.equal(disagree.stamp?.stampId, e);
      assert.deepEqual(disagree.disagreeing, ["Fi:501"]);
      assert.equal(elsewhere.stamp?.stampId, f);
      assert.deepEqual(elsewhere.heldBy?.map((s) => s.stampId), [g]);
      assert.equal(repeated.earlierIndex, 0);
      assert.equal(twice.stamp?.stampId, a);
      assert.equal(twice.earlierIndex, 0);
      assert.match((rows[10] as { reason: string }).reason, /numbers/);

      for (const [id, colnectId] of Object.entries(FIXTURE_IDS)) {
        assert.equal(await colnectIdOf(id), colnectId, id);
      }
    });

    it("on apply writes the matches only, and leaves every conflict and miss alone", async () => {
      const answer = await match({ entries: ENTRIES, apply: true });
      assert.equal(answer.applied, true);
      assert.equal(answer.written, 1);
      assert.equal(answer.entries[0].status, "written");
      assert.equal((answer.entries[0] as { stamp?: { colnectId?: string } }).stamp?.colnectId, "1001");
      assert.equal(await colnectIdOf(a), "1001");
      for (const id of [b, c, d1, d2, e, f, g]) assert.equal(await colnectIdOf(id), FIXTURE_IDS[id], id);

      // The same entries again: the one written is now already linked, and nothing else moves.
      const again = await match({ entries: ENTRIES, apply: true });
      assert.equal(again.written, 0);
      assert.equal(again.entries[0].status, "already_linked");
    });

    it("refuses a read-only token, and a call with no entries or too many", async () => {
      const readOnly = await call(readOnlyToken, "POST", "/colnect-id-matches", { entries: [ENTRIES[0]] });
      assert.equal(readOnly.status, 403);
      assert.ok((readOnly.body as ApiErrorBody).error.accepted?.includes("read_write"));
      assert.equal(await colnectIdOf(a), null);

      const empty = await call(token, "POST", "/colnect-id-matches", { entries: [] });
      assert.equal(empty.status, 400);
      const tooMany = await call(token, "POST", "/colnect-id-matches", {
        entries: Array.from({ length: 101 }, (_, i) => `colnect_id=${i + 1}; numbers=Mi:PL ${i}`),
      });
      assert.equal(tooMany.status, 400);
    });
  });
});
