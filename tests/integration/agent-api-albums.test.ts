import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { getAlbumChapters, mergeAlbumChapters } from "../../src/lib/album-chapter-edits";
import { albumPlanOverview, planAlbum } from "../../src/lib/album-plan";
import { markAlbumPagesPrinted } from "../../src/lib/album-printing";
import { DEFAULT_ALBUM_PRESET } from "../../src/lib/album-template-rules";
import { createAlbum, getAlbumEntries, getAlbumGathering, getAlbums, updateAlbum } from "../../src/lib/albums";
import { createCollectingGoal, type CollectingGoalInput } from "../../src/lib/collecting-goals";
import type { AgentAlbum } from "../../src/lib/agent-api/album-reads";
import { isApiError } from "../../src/lib/agent-api/errors";
import type { ListResponse } from "../../src/lib/agent-api/list";
import { buildToolList } from "../../src/lib/agent-api/mcp";
import { buildOpenApiDocument } from "../../src/lib/agent-api/openapi";
import { readAlbums } from "../../src/lib/agent-api/operations/albums";
import { readCollectionVocabulary } from "../../src/lib/agent-api/operations/vocabulary";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import type { ParsedParams } from "../../src/lib/agent-api/types";
import { GET } from "../../src/app/api/v1/[...path]/route";

// The albums through the agent API (#3264): `list_albums`, and the albums each collecting goal
// carries in the vocabulary.
//
// What is pinned is that **every figure is the album's own screen's**: the albums and their entries
// are the Albums list's, the chapters are the Chapters… dialog's, what waits and what is outside
// the goal are the Entries tab's, and the sheets are the album's own plan's — for an album made
// from a goal and for one that still gathers from its area.

const ts = Date.now();

type Context = { ownerId: string; collectionId: string };

async function refusal(run: () => Promise<unknown>): Promise<{ code: string; accepted?: readonly string[] }> {
  try {
    await run();
  } catch (error) {
    assert.ok(isApiError(error), `expected an API refusal, got ${String(error)}`);
    return { code: error.code, accepted: error.accepted };
  }
  assert.fail("expected a refusal");
}

describe("the album reads of the agent API (#3264)", () => {
  let userId: string;
  let context: Context;
  let emptyContext: Context;
  let readToken: string;
  let vendorId: string;
  let poland: string, occupations: string, alsace: string, lorraine: string, germany: string;
  let polandGoal: string, occupationsGoal: string, germanyGoal: string;
  let volume1: string, volume2: string, occupied: string, byArea: string;
  let issueNo = 1;

  /** One issue of one stamp under an area, on one checklist of the given kind. */
  const issueWithChecklist = async (areaId: string, year: number, number: string, name: string, kind = "standard") => {
    const collectionId = context.collectionId;
    const sortKey = number.padStart(10, "0");
    const issue = await prisma.issue.create({
      data: { collectionId, issueNo: issueNo++, collectionAreaId: areaId, name: `Issue ${name}`, year, primaryCatalogSortKey: sortKey },
    });
    const stamp = await prisma.stamp.create({
      data: {
        collectionId,
        name: `Stamp ${name}`,
        issuedYear: year,
        widthMm: 26,
        heightMm: 32,
        primaryCatalogSortKey: sortKey,
        catalogNumbers: { create: [{ catalogVendorId: vendorId, number }] },
        stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
      },
    });
    await prisma.checklist.create({
      data: { collectionId, issueId: issue.id, name: `Checklist ${name}`, kind, stamps: { create: [{ stampId: stamp.id, sortOrder: 0 }] } },
    });
  };

  const goalInput = (name: string, areaId: string): CollectingGoalInput => ({
    name,
    presetId: null,
    checklistKinds: ["standard"],
    lines: [{ areaId, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
    ladder: [],
  });

  /** One album of the answer, by id. */
  const rowOf = async (albumId: string, params: ParsedParams = {}): Promise<AgentAlbum> => {
    const row = (await readAlbums(context, params)).items.find((album) => album.albumId === albumId);
    assert.ok(row, `album ${albumId} is not listed`);
    return row;
  };

  /** What the album's own screen reads: the Entries tab, the plan and the Chapters… dialog. */
  const screenOf = async (albumId: string, includeSpecialised = false) => {
    const [gathering, plan, chapters, entries] = await Promise.all([
      getAlbumGathering(userId, context.collectionId, albumId, includeSpecialised),
      planAlbum(userId, context.collectionId, albumId),
      getAlbumChapters(userId, context.collectionId, albumId),
      getAlbumEntries(userId, context.collectionId, albumId),
    ]);
    assert.ok(gathering && plan && chapters);
    const overview = albumPlanOverview(plan);
    const printed = overview.pages.filter((page) => page.printedPageId !== null).length;
    return { gathering, overview, chapters, entries, live: overview.pages.length - printed, printed };
  };

  before(async () => {
    userId = `test-user-agent-albums-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Agent Albums",
        email: `test-agent-albums-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const collection = async (suffix: string) =>
      (
        await prisma.collection.create({
          data: { slug: `agent-albums-${suffix}-${ts}`, name: `Agent albums ${suffix}`, baseCurrency: "EUR", ownerId: userId, defaultLanguage: "en" },
        })
      ).id;
    const collectionId = await collection("main");
    context = { ownerId: userId, collectionId };
    emptyContext = { ownerId: userId, collectionId: await collection("empty") };

    vendorId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })).id;
    const area = async (name: string, sortOrder: number, catalogPrefix: string | null, parentId: string | null = null) =>
      (
        await prisma.collectionArea.create({
          data: {
            collectionId,
            name,
            sortOrder,
            parentId,
            catalogPrefix,
            primaryCatalogVendorId: vendorId,
            collectionAreaVendors: { create: [{ catalogVendorId: vendorId }] },
          },
        })
      ).id;
    poland = await area("Poland", 0, "PL");
    // A grouping area: no issue is filed in it, so a goal's line on it gives a chapter per child.
    occupations = await area("German Occupation", 1, null);
    alsace = await area("Alsace", 0, "DE-EL", occupations);
    lorraine = await area("Lorraine", 1, "DE-LO", occupations);
    germany = await area("Germany", 2, "DR");
    await prisma.hawidStrip.createMany({
      data: [{ collectionId, heightMm: 40, totalHeightMm: 44, stockLengthMm: 210, sortOrder: 0 }],
    });
    await prisma.albumTemplate.create({ data: { collectionId, name: "A4", ...DEFAULT_ALBUM_PRESET } });

    await issueWithChecklist(poland, 1920, "100", "PL 100");
    await issueWithChecklist(poland, 1925, "200", "PL 200");
    await issueWithChecklist(poland, 1925, "201", "PL 201", "specialised");
    await issueWithChecklist(poland, 1936, "300", "PL 300");
    await issueWithChecklist(alsace, 1940, "1", "EL 1");
    await issueWithChecklist(alsace, 1941, "17", "EL 17");
    await issueWithChecklist(lorraine, 1940, "1", "LO 1");
    await issueWithChecklist(germany, 1925, "900", "DR 900");

    polandGoal = await createCollectingGoal(userId, collectionId, goalInput("Poland", poland));
    occupationsGoal = await createCollectingGoal(userId, collectionId, goalInput("German occupations", occupations));
    germanyGoal = await createCollectingGoal(userId, collectionId, goalInput("Germany", germany));

    // Made out of the order of their years; one album of another goal, one of no goal.
    volume2 = await createAlbum(userId, collectionId, { name: "Polska 1935–1939", language: "pl", goalId: polandGoal, yearFrom: 1935, yearTo: 1939 }, null);
    volume1 = await createAlbum(userId, collectionId, { name: "Polska 1918–1926", language: "en", goalId: polandGoal, yearFrom: 1918, yearTo: 1926 }, null);
    occupied = await createAlbum(userId, collectionId, { name: "Occupations", language: "en", goalId: occupationsGoal }, null);
    byArea = await createAlbum(userId, collectionId, { name: "Poland, by area", language: "en", collectionAreaId: poland }, null);

    readToken = (await createAssistantToken(userId, collectionId, { label: "albums, read only", scope: "read", kind: "agent" })).token;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  // ── The vocabulary ─────────────────────────────────────────────────────────

  it("names each goal's albums in the vocabulary, volumes in the order of their years", async () => {
    const vocabulary = await readCollectionVocabulary(context);
    const goal = (name: string) => vocabulary.collectingGoals.find((entry) => entry.name === name);
    assert.deepEqual(goal("Poland")?.albums, [
      { id: volume1, name: "Polska 1918–1926", yearFrom: 1918, yearTo: 1926 },
      { id: volume2, name: "Polska 1935–1939", yearFrom: 1935, yearTo: 1939 },
    ]);
    // An album that takes every year of its goal states no years.
    assert.deepEqual(goal("German occupations")?.albums, [{ id: occupied, name: "Occupations" }]);
    // A goal no album is made from says nothing; an album on an area belongs to no goal.
    const germanyEntry = goal("Germany");
    assert.ok(germanyEntry);
    assert.ok(!("albums" in germanyEntry));
    const named = vocabulary.collectingGoals.flatMap((entry) => (entry.albums ?? []).map((album) => album.id));
    assert.ok(!named.includes(byArea));
  });

  // ── list_albums ────────────────────────────────────────────────────────────

  it("lists every album as the Albums screen lists them, each with its source", async () => {
    const answer = await readAlbums(context, {});
    const screen = await getAlbums(userId, context.collectionId);
    assert.equal(answer.total, 4);
    assert.equal(answer.nextCursor, null);
    assert.deepEqual(answer.items.map((album) => album.albumId), screen.map((album) => album.id));
    assert.deepEqual(answer.items.map((album) => album.entries), screen.map((album) => album.entryCount));

    const first = await rowOf(volume1);
    assert.deepEqual(
      [first.name, first.language, first.source, first.goalId, first.goal, first.yearFrom, first.yearTo],
      ["Polska 1918–1926", "en", "goal", polandGoal, "Poland", 1918, 1926]
    );
    // The source carries only its own fields.
    assert.ok(!("area" in first) && !("areaId" in first));

    const unlinked = await rowOf(byArea);
    assert.deepEqual([unlinked.source, unlinked.areaId, unlinked.area], ["area", poland, "Poland"]);
    for (const key of ["goal", "goalId", "yearFrom", "yearTo", "outsideGoal"]) {
      assert.ok(!(key in unlinked), `${key} is stated on an album with no goal`);
    }

    // An album that takes every year of its goal states no years.
    const whole = await rowOf(occupied);
    assert.ok(!("yearFrom" in whole) && !("yearTo" in whole));
  });

  it("states an album's chapters as its Chapters… dialog does", async () => {
    // A goal on a grouping area: a chapter per area under it, each with its prefix and title page.
    const row = await rowOf(occupied);
    assert.deepEqual(row.chapters, [
      { areas: ["Alsace"], areaIds: [alsace], prefix: "DE-EL", titlePage: true, entries: 2, years: "1940–1941" },
      { areas: ["Lorraine"], areaIds: [lorraine], prefix: "DE-LO", titlePage: true, entries: 1, years: "1940" },
    ]);
    assert.ok(!("entriesInNoChapter" in row));
    const screen = await screenOf(occupied);
    assert.deepEqual(
      row.chapters.map((chapter) => [chapter.areaIds, chapter.prefix ?? null, chapter.titlePage, chapter.entries, chapter.years ?? ""]),
      screen.chapters.chapters.map((chapter) => [chapter.areaIds, chapter.prefix, chapter.titlePage, chapter.entries, chapter.years])
    );

    // An album never divided is one chapter of its own area, with no title page made for it.
    const unlinked = await rowOf(byArea);
    assert.deepEqual(unlinked.chapters, [
      { areas: ["Poland"], areaIds: [poland], prefix: "PL", titlePage: false, entries: 3, years: "1920–1936" },
    ]);

    // A merged chapter names every area it holds.
    const chapterIds = screen.chapters.chapters.map((chapter) => chapter.id);
    await mergeAlbumChapters(userId, context.collectionId, occupied, chapterIds);
    const merged = await rowOf(occupied);
    assert.deepEqual(merged.chapters.map((chapter) => [chapter.areas, chapter.entries, chapter.years]), [
      [["Alsace", "Lorraine"], 3, "1940–1941"],
    ]);
    assert.deepEqual(merged.chapters[0].areaIds, [alsace, lorraine]);
  });

  it("counts what an album waits for and holds outside its goal as its Entries tab does", async () => {
    for (const albumId of [volume1, volume2, occupied, byArea]) {
      const [row, screen] = [await rowOf(albumId), await screenOf(albumId)];
      assert.equal(row.entries, screen.entries.length);
      assert.equal(row.waitingToGather, screen.gathering.waiting);
      if (row.source === "goal") assert.equal(row.outsideGoal, screen.gathering.outsideEntryIds.length);
    }
    assert.deepEqual([(await rowOf(volume1)).waitingToGather, (await rowOf(volume1)).outsideGoal], [0, 0]);

    // A new checklist inside volume 1's years waits to be gathered, there and in the area album.
    await issueWithChecklist(poland, 1924, "150", "PL 150");
    assert.equal((await rowOf(volume1)).waitingToGather, 1);
    assert.equal((await rowOf(volume1)).waitingToGather, (await screenOf(volume1)).gathering.waiting);
    assert.equal((await rowOf(byArea)).waitingToGather, 1);
    assert.equal((await rowOf(volume2)).waitingToGather, 0);

    // Volume 2's years move off its one entry: it is kept, outside the goal for this album.
    await updateAlbum(userId, context.collectionId, volume2, { name: "Polska 1935–1939", language: "pl", yearFrom: 1937, yearTo: 1939 });
    const moved = await rowOf(volume2);
    assert.deepEqual([moved.yearFrom, moved.yearTo, moved.entries, moved.outsideGoal], [1937, 1939, 1, 1]);
    assert.equal(moved.outsideGoal, (await screenOf(volume2)).gathering.outsideEntryIds.length);
    await updateAlbum(userId, context.collectionId, volume2, { name: "Polska 1935–1939", language: "pl", yearFrom: 1935, yearTo: 1939 });
  });

  it("reads include_specialised for an album with no goal only", async () => {
    // Poland's specialised checklist: the area album's switch counts it, a goal album does not ask.
    const plain = await rowOf(byArea);
    const withSpecialised = await rowOf(byArea, { include_specialised: true });
    assert.equal(withSpecialised.waitingToGather, plain.waitingToGather + 1);
    assert.equal(withSpecialised.waitingToGather, (await screenOf(byArea, true)).gathering.waiting);
    assert.equal((await rowOf(volume1, { include_specialised: true })).waitingToGather, (await rowOf(volume1)).waitingToGather);
  });

  it("counts each album's sheets as its own plan does, live and printed", async () => {
    for (const albumId of [volume1, volume2, occupied, byArea]) {
      const [row, screen] = [await rowOf(albumId), await screenOf(albumId)];
      assert.deepEqual([row.liveSheets, row.printedSheets], [screen.live, screen.printed]);
      assert.ok(row.liveSheets > 0);
    }

    const before = await screenOf(byArea);
    await markAlbumPagesPrinted(userId, context.collectionId, byArea, [1], before.overview.fingerprint);
    const [row, screen] = [await rowOf(byArea), await screenOf(byArea)];
    assert.equal(row.printedSheets, 1);
    assert.deepEqual([row.liveSheets, row.printedSheets], [screen.live, screen.printed]);
  });

  it("narrows to one goal's albums, and pages", async () => {
    const ofPoland = await readAlbums(context, { goal: "Poland" });
    assert.deepEqual(ofPoland.items.map((album) => album.albumId).sort(), [volume1, volume2].sort());
    assert.equal(ofPoland.total, 2);
    assert.deepEqual((await readAlbums(context, { goal: occupationsGoal })).items.map((album) => album.albumId), [occupied]);
    // A goal with no album answers an empty list.
    assert.deepEqual(await readAlbums(context, { goal: "Germany" }), { items: [], total: 0, nextCursor: null });

    const unknown = await refusal(() => readAlbums(context, { goal: "Bavaria" }));
    assert.equal(unknown.code, "invalid_request");
    assert.ok(unknown.accepted?.includes("Poland"));

    const page = await readAlbums(context, { limit: 3 });
    assert.deepEqual([page.items.length, page.total, page.nextCursor], [3, 4, "3"]);
    const rest = await readAlbums(context, { limit: 3, cursor: "3" });
    assert.deepEqual([rest.items.length, rest.total, rest.nextCursor], [1, 4, null]);
    assert.equal(new Set([...page.items, ...rest.items].map((album) => album.albumId)).size, 4);
  });

  it("answers a collection with no albums or goals with empty lists", async () => {
    assert.deepEqual(await readAlbums(emptyContext, {}), { items: [], total: 0, nextCursor: null });
    assert.deepEqual(await readAlbums(emptyContext, { goal: "Poland" }), { items: [], total: 0, nextCursor: null });
    assert.deepEqual((await readCollectionVocabulary(emptyContext)).collectingGoals, []);
    // The goal named is this collection's alone: the other collection's goal does not answer here.
    assert.equal((await readAlbums(emptyContext, { goal: germanyGoal })).total, 0);
  });

  // ── What adding it to the registry published ───────────────────────────────

  it("publishes one read and no write: OpenAPI, MCP, read scope", async () => {
    const document = buildOpenApiDocument(OPERATIONS, { appVersion: "test" }) as {
      paths: Record<string, Record<string, { operationId: string }>>;
    };
    const published = Object.values(document.paths).flatMap((methods) =>
      Object.values(methods).map((operation) => operation.operationId)
    );
    assert.ok(published.includes("list_albums"), "list_albums is not in the document");
    assert.ok(buildToolList(OPERATIONS).some((tool) => tool.name === "list_albums"));
    // Creating, linking, gathering and changing chapters stay on the screen: the album surface is
    // this one read.
    assert.deepEqual(
      OPERATIONS.filter((operation) => operation.path.startsWith("/albums")).map(
        (operation) => `${operation.method} ${operation.path} ${operation.writes ? "writes" : "reads"}`
      ),
      ["GET /albums reads"]
    );

    // A read token reaches it on the wire, with the goal and the page as query parameters.
    const response = await GET(
      new NextRequest(`http://localhost/api/v1/albums?goal=${encodeURIComponent("Poland")}&limit=1`, {
        method: "GET",
        headers: { authorization: `Bearer ${readToken}` },
      }),
      { params: Promise.resolve({ path: ["albums"] }) }
    );
    const body = (await response.json()) as ListResponse<AgentAlbum>;
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.deepEqual([body.items.length, body.total, body.nextCursor], [1, 2, "1"]);
    assert.equal(body.items[0].goal, "Poland");
  });
});
