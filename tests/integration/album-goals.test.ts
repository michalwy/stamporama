import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import {
  countAlbumGoalChecklists,
  createAlbum,
  deleteAlbum,
  gatherAlbumEntries,
  getAlbum,
  getAlbumEntries,
  getAlbumGathering,
  getAlbumGoalChoices,
  getAlbums,
  linkAlbumToGoal,
  setAlbumChecklistKinds,
  updateAlbum,
} from "../../src/lib/albums";
import { AlbumGoalError } from "../../src/lib/album-goal-rules";
import { albumPlanOverview, planAlbum } from "../../src/lib/album-plan";
import { markAlbumPagesPrinted } from "../../src/lib/album-printing";
import { DEFAULT_ALBUM_PRESET } from "../../src/lib/album-template-rules";
import { deleteCollectionArea } from "../../src/lib/areas";
import {
  createCollectingGoal,
  deleteCollectingGoal,
  setCollectingGoalPaused,
  updateCollectingGoal,
  type CollectingGoalInput,
} from "../../src/lib/collecting-goals";
import { GoalScopeError } from "../../src/lib/collecting-goal-scope-rules";

// An album takes its contents from a collecting goal (#3261).
//
// What is pinned here is what only real rows show: that the migration leaves every existing album
// gathering from its area **exactly as before**; that an album on a goal gathers the checklists
// naming a stamp of the goal — across several areas, inside the album's years, by the kinds the
// goal, its lines and the album state, a checklist spanning issues included — and never removes one;
// that **Link** only adds and leaves every printed card as it was stored; that deleting the goal
// unlinks the album; and that an area an album is on can no longer be deleted from under it.

const ts = Date.now();

describe("albums on collecting goals (#3261)", () => {
  let userId: string;
  let otherUserId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let templateId: string;
  let poland: string, republic: string, due: string, gg: string, germany: string;
  let goalId: string;
  let areaAlbumId: string;
  let goalAlbumId: string;
  let volumeId: string;
  const checklists: Record<string, string> = {};

  /** The album's entries as checklist names, in the order the album reads in. */
  const entryNames = async (albumId: string) =>
    (await getAlbumEntries(userId, collectionId, albumId)).map((e) => e.checklistName);

  /** The names of the entries marked *outside the goal*. */
  const outsideNames = async (albumId: string) => {
    const [gathering, entries] = await Promise.all([
      getAlbumGathering(userId, collectionId, albumId),
      getAlbumEntries(userId, collectionId, albumId),
    ]);
    assert.ok(gathering);
    const outside = new Set(gathering.outsideEntryIds);
    return entries.filter((e) => outside.has(e.id)).map((e) => e.checklistName);
  };

  const goalInput = (over: Partial<CollectingGoalInput> = {}): CollectingGoalInput => ({
    name: "Poland to 1939",
    presetId: null,
    checklistKinds: ["standard"],
    lines: [
      { areaId: republic, yearFrom: null, yearTo: null, except: false, checklistKinds: null },
      { areaId: due, yearFrom: null, yearTo: 1939, except: false, checklistKinds: null },
    ],
    ladder: [],
    ...over,
  });

  before(async () => {
    const user = async (suffix: string) => {
      const id = `test-user-album-goals-${suffix}-${ts}`;
      await prisma.user.create({
        data: {
          id,
          name: `Test User album-goals-${suffix}`,
          email: `test-album-goals-${suffix}-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      return id;
    };
    userId = await user("owner");
    otherUserId = await user("other");
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-album-goals-${ts}`,
          name: "Album goals",
          baseCurrency: "EUR",
          ownerId: userId,
          defaultLanguage: "en",
        },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-album-goals-other-${ts}`,
          name: "Somebody else's",
          baseCurrency: "EUR",
          ownerId: otherUserId,
          defaultLanguage: "en",
        },
      })
    ).id;

    const vendor = await prisma.catalogVendor.create({
      data: { collectionId, name: "Michel", abbreviation: "Mi" },
    });
    const area = async (name: string, parentId?: string) =>
      (
        await prisma.collectionArea.create({
          data: {
            collectionId,
            name,
            parentId,
            ...(parentId
              ? {}
              : {
                  catalogPrefix: name.slice(0, 2).toUpperCase(),
                  primaryCatalogVendorId: vendor.id,
                  collectionAreaVendors: { create: [{ catalogVendorId: vendor.id }] },
                }),
          },
        })
      ).id;
    poland = await area("Poland");
    republic = await area("Second Republic", poland);
    due = await area("Postage Due", poland);
    gg = await area("Generalgouvernement", poland);
    germany = await area("Germany");

    await prisma.hawidStrip.createMany({
      data: [{ collectionId, heightMm: 40, totalHeightMm: 44, stockLengthMm: 210, sortOrder: 0 }],
    });
    templateId = (
      await prisma.albumTemplate.create({
        data: { collectionId, name: "Polska A4", ...DEFAULT_ALBUM_PRESET },
      })
    ).id;

    let issueNo = 1;
    /** One issue of one stamp under an area, and that stamp's id. */
    const issueWithStamp = async (areaId: string, year: number, number: string) => {
      const sortKey = number.padStart(10, "0");
      const issue = await prisma.issue.create({
        data: {
          collectionId,
          issueNo: issueNo++,
          collectionAreaId: areaId,
          name: `Issue ${number}`,
          year,
          primaryCatalogSortKey: sortKey,
        },
      });
      const stamp = await prisma.stamp.create({
        data: {
          collectionId,
          name: `Stamp ${number}`,
          issuedYear: year,
          widthMm: 26,
          heightMm: 32,
          primaryCatalogSortKey: sortKey,
          catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
          stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
        },
      });
      return { issueId: issue.id, stampId: stamp.id };
    };
    const checklist = async (
      name: string,
      issueId: string | null,
      stampIds: string[],
      over: { kind?: string; sortOrder?: number } = {}
    ) => {
      checklists[name] = (
        await prisma.checklist.create({
          data: {
            collectionId,
            issueId,
            name,
            kind: over.kind ?? "standard",
            sortOrder: over.sortOrder ?? 0,
            stamps: { create: stampIds.map((stampId, i) => ({ stampId, sortOrder: i })) },
          },
        })
      ).id;
    };

    const r200 = await issueWithStamp(republic, 1925, "200");
    const r303 = await issueWithStamp(republic, 1938, "303");
    const d65 = await issueWithStamp(due, 1930, "65");
    const d100 = await issueWithStamp(due, 1946, "100");
    const g70 = await issueWithStamp(gg, 1941, "70");
    const de350 = await issueWithStamp(germany, 1925, "350");

    await checklist("Republic 1925", r200.issueId, [r200.stampId]);
    await checklist("Republic 1925 colours", r200.issueId, [r200.stampId], {
      kind: "specialised",
      sortOrder: 1,
    });
    await checklist("Republic 1938", r303.issueId, [r303.stampId]);
    // An issue's checklist that names no stamp: its area gathers it, a goal has nothing to name it by.
    await checklist("Republic 1938 unfilled", r303.issueId, [], { sortOrder: 1 });
    await checklist("Due 1930", d65.issueId, [d65.stampId]);
    await checklist("Due 1946", d100.issueId, [d100.stampId]);
    await checklist("GG 1941", g70.issueId, [g70.stampId]);
    await checklist("Germany 1925", de350.issueId, [de350.stampId]);
    // Spanning issues: no issue, so no area — and one of its two stamps is the goal's.
    await checklist("Grosik", null, [de350.stampId, r200.stampId]);

    goalId = await createCollectingGoal(userId, collectionId, goalInput());
  });

  after(async () => {
    // Albums go with their collection, and so do the areas they are on: the area's foreign key
    // refuses a delete from under an album, not a delete of the whole collection.
    await prisma.collection.deleteMany({ where: { id: { in: [collectionId, otherCollectionId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  // ── The migration: an album with no goal is the album it was ─────────────────

  it("leaves an album made on an area with no goal, years or checklist choice", async () => {
    areaAlbumId = await createAlbum(
      userId,
      collectionId,
      { name: "Polska", collectionAreaId: poland, language: "en" },
      templateId
    );
    const album = await getAlbum(userId, collectionId, areaAlbumId);
    assert.ok(album);
    assert.equal(album.goalId, null);
    assert.equal(album.yearFrom, null);
    assert.equal(album.yearTo, null);
    assert.equal(album.checklistKinds, null);
    assert.equal(album.collectionAreaId, poland);
  });

  it("gathers such an album from its area's subtree exactly as before", async () => {
    // Catalog order; no checklist spanning issues, none from another area, and specialised ones
    // only by the per-browser switch.
    assert.deepEqual(await entryNames(areaAlbumId), [
      "Republic 1925",
      "Due 1930",
      "Republic 1938",
      "Republic 1938 unfilled",
      "GG 1941",
      "Due 1946",
    ]);
    const gathering = await getAlbumGathering(userId, collectionId, areaAlbumId);
    assert.ok(gathering);
    assert.equal(gathering.goal, null);
    assert.equal(gathering.waiting, 0);
    assert.deepEqual(gathering.outsideEntryIds, []);
    // The switch still decides what such an album is offered.
    assert.equal((await getAlbumGathering(userId, collectionId, areaAlbumId, true))?.waiting, 1);
  });

  it("refuses years the wrong way round and half a checklist choice in the database", async () => {
    await assert.rejects(() =>
      prisma.album.update({ where: { id: areaAlbumId }, data: { yearFrom: 1940, yearTo: 1930 } })
    );
    await assert.rejects(() =>
      prisma.album.update({ where: { id: areaAlbumId }, data: { countStandard: true } })
    );
    await assert.rejects(() =>
      prisma.album.update({
        where: { id: areaAlbumId },
        data: { countStandard: false, countSpecialised: false },
      })
    );
  });

  // ── An album on a goal ───────────────────────────────────────────────────────

  it("offers the collection's goals with the area a new album would be made on", async () => {
    const choices = await getAlbumGoalChoices(userId, collectionId);
    assert.deepEqual(
      choices.map((c) => ({ name: c.name, areaId: c.areaId, lines: c.lines.length })),
      [{ name: "Poland to 1939", areaId: poland, lines: 2 }]
    );
    await assert.rejects(() => getAlbumGoalChoices(otherUserId, collectionId), /access denied/i);
  });

  it("makes an album on a goal across several areas and gathers what the goal names", async () => {
    assert.equal(
      await countAlbumGoalChecklists(userId, collectionId, goalId, { yearFrom: null, yearTo: null }),
      4
    );
    goalAlbumId = await createAlbum(
      userId,
      collectionId,
      // The area handed in is not read: the goal gives the album its area.
      { name: "Poland to 1939", language: "en", goalId, collectionAreaId: germany },
      templateId
    );
    const album = await getAlbum(userId, collectionId, goalAlbumId);
    assert.ok(album);
    assert.equal(album.goalId, goalId);
    // The deepest area holding both lines (Second Republic and Postage Due).
    assert.equal(album.collectionAreaId, poland);

    // Each line with its own years — *Due 1946* is past the line's 1939 — no area the goal has no
    // line on, no specialised checklist, nothing that names no stamp; and the checklist spanning
    // issues, which names a goal stamp, after the dated ones.
    assert.deepEqual(await entryNames(goalAlbumId), [
      "Republic 1925",
      "Due 1930",
      "Republic 1938",
      "Grosik",
    ]);
    const gathering = await getAlbumGathering(userId, collectionId, goalAlbumId);
    assert.ok(gathering);
    assert.equal(gathering.goal?.id, goalId);
    assert.equal(gathering.waiting, 0);
    assert.deepEqual(gathering.outsideEntryIds, []);
  });

  it("does not read the per-browser switch for an album on a goal", async () => {
    assert.equal((await getAlbumGathering(userId, collectionId, goalAlbumId, true))?.waiting, 0);
    assert.equal(await gatherAlbumEntries(userId, collectionId, goalAlbumId, true), 0);
  });

  it("narrows a volume to the album's own years", async () => {
    assert.equal(
      await countAlbumGoalChecklists(userId, collectionId, goalId, { yearFrom: 1927, yearTo: 1939 }),
      2
    );
    volumeId = await createAlbum(
      userId,
      collectionId,
      // Typed backwards: stored the right way round.
      { name: "Poland 1927–1939", language: "en", goalId, yearFrom: 1939, yearTo: 1927 },
      templateId
    );
    const album = await getAlbum(userId, collectionId, volumeId);
    assert.deepEqual([album?.yearFrom, album?.yearTo], [1927, 1939]);
    // *Grosik* names the goal's stamp of 1925 and a German one: no stamp of the goal in these years.
    assert.deepEqual(await entryNames(volumeId), ["Due 1930", "Republic 1938"]);
  });

  it("moves no entry when the album's years change, and marks what they leave out", async () => {
    await updateAlbum(userId, collectionId, volumeId, {
      name: "Poland 1918–1926",
      language: "en",
      yearFrom: 1918,
      yearTo: 1926,
    });
    assert.deepEqual(await entryNames(volumeId), ["Due 1930", "Republic 1938"]);
    assert.deepEqual(await outsideNames(volumeId), ["Due 1930", "Republic 1938"]);
    assert.equal((await getAlbumGathering(userId, collectionId, volumeId))?.waiting, 2);

    // Gathering is the collector's press, and only adds.
    assert.equal(await gatherAlbumEntries(userId, collectionId, volumeId), 2);
    assert.deepEqual(await entryNames(volumeId), ["Due 1930", "Republic 1938", "Republic 1925", "Grosik"]);
    assert.deepEqual(await outsideNames(volumeId), ["Due 1930", "Republic 1938"]);
  });

  it("stores no years on an album with no goal", async () => {
    await updateAlbum(userId, collectionId, areaAlbumId, { name: "Polska", language: "en", yearFrom: 1918, yearTo: 1939 });
    const album = await getAlbum(userId, collectionId, areaAlbumId);
    assert.deepEqual([album?.yearFrom, album?.yearTo], [null, null]);
  });

  it("lets the album count checklist kinds of its own", async () => {
    await setAlbumChecklistKinds(userId, collectionId, goalAlbumId, ["standard", "specialised"]);
    assert.deepEqual((await getAlbum(userId, collectionId, goalAlbumId))?.checklistKinds, ["standard", "specialised"]);
    assert.equal((await getAlbumGathering(userId, collectionId, goalAlbumId))?.waiting, 1);
    assert.equal(await gatherAlbumEntries(userId, collectionId, goalAlbumId), 1);
    assert.deepEqual(await entryNames(goalAlbumId), [
      "Republic 1925",
      "Due 1930",
      "Republic 1938",
      "Grosik",
      "Republic 1925 colours",
    ]);

    // Back to the goal's kinds: the specialised entry stays, marked, and nothing is removed.
    await setAlbumChecklistKinds(userId, collectionId, goalAlbumId, null);
    assert.equal((await getAlbum(userId, collectionId, goalAlbumId))?.checklistKinds, null);
    assert.deepEqual(await outsideNames(goalAlbumId), ["Republic 1925 colours"]);
    assert.equal((await entryNames(goalAlbumId)).length, 5);

    // Specialised only: every standard entry is outside, and stays.
    await setAlbumChecklistKinds(userId, collectionId, goalAlbumId, ["specialised"]);
    assert.deepEqual(await outsideNames(goalAlbumId), [
      "Republic 1925",
      "Due 1930",
      "Republic 1938",
      "Grosik",
    ]);
    await setAlbumChecklistKinds(userId, collectionId, goalAlbumId, null);
  });

  it("refuses a checklist choice that names no kind, or an album with no goal", async () => {
    await assert.rejects(() => setAlbumChecklistKinds(userId, collectionId, goalAlbumId, []), GoalScopeError);
    await assert.rejects(() => setAlbumChecklistKinds(userId, collectionId, areaAlbumId, ["standard"]), AlbumGoalError);
    await assert.rejects(
      () => setAlbumChecklistKinds(otherUserId, collectionId, goalAlbumId, ["standard"]),
      /access denied/i
    );
  });

  it("offers what a goal gains and marks what it loses, removing nothing", async () => {
    // The goal gains the Generalgouvernement and loses Postage Due.
    await updateCollectingGoal(
      userId,
      collectionId, goalId,
      goalInput({
        lines: [
          { areaId: republic, yearFrom: null, yearTo: null, except: false, checklistKinds: null },
          { areaId: gg, yearFrom: null, yearTo: null, except: false, checklistKinds: null },
        ],
      })
    );
    const before = await entryNames(goalAlbumId);
    const gathering = await getAlbumGathering(userId, collectionId, goalAlbumId);
    assert.equal(gathering?.waiting, 1);
    assert.deepEqual(await outsideNames(goalAlbumId), ["Due 1930", "Republic 1925 colours"]);
    assert.deepEqual(await entryNames(goalAlbumId), before);

    assert.equal(await gatherAlbumEntries(userId, collectionId, goalAlbumId), 1);
    assert.deepEqual(await entryNames(goalAlbumId), [...before, "GG 1941"]);
    assert.deepEqual(await outsideNames(goalAlbumId), ["Due 1930", "Republic 1925 colours"]);
  });

  it("gathers by an except line and by a line's own kinds", async () => {
    // Poland whole except the Generalgouvernement; Second Republic counts specialised too.
    await updateCollectingGoal(
      userId,
      collectionId, goalId,
      goalInput({
        lines: [
          { areaId: poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null },
          { areaId: gg, yearFrom: null, yearTo: null, except: true, checklistKinds: null },
          {
            areaId: republic,
            yearFrom: null,
            yearTo: null,
            except: false,
            checklistKinds: ["standard", "specialised"],
          },
        ],
      })
    );
    // *Due 1946* is the goal's now; *GG 1941* is excepted; the specialised checklist of a Second
    // Republic stamp counts by its line.
    assert.deepEqual(await outsideNames(goalAlbumId), ["GG 1941"]);
    assert.equal((await getAlbumGathering(userId, collectionId, goalAlbumId))?.waiting, 1);
    assert.equal(await gatherAlbumEntries(userId, collectionId, goalAlbumId), 1);
    assert.equal((await entryNames(goalAlbumId)).at(-1), "Due 1946");
  });

  it("gathers the same whether the goal is paused or not", async () => {
    await setCollectingGoalPaused(userId, collectionId, goalId, true);
    const gathering = await getAlbumGathering(userId, collectionId, goalAlbumId);
    assert.equal(gathering?.goal?.id, goalId);
    assert.equal(gathering?.waiting, 0);
    assert.deepEqual(await outsideNames(goalAlbumId), ["GG 1941"]);
    await setCollectingGoalPaused(userId, collectionId, goalId, false);
  });

  it("refuses an album on a goal with no line of its own, or on somebody else's goal", async () => {
    const empty = await createCollectingGoal(userId, collectionId, goalInput({ name: "Empty", lines: [] }));
    await assert.rejects(
      () => createAlbum(userId, collectionId, { name: "Nothing", language: "en", goalId: empty }, null),
      (err: unknown) => err instanceof AlbumGoalError && /no scope line/.test(err.message)
    );
    const foreign = await createCollectingGoal(otherUserId, otherCollectionId, {
      ...goalInput({ name: "Foreign" }),
      lines: [],
    });
    await assert.rejects(
      () => createAlbum(userId, collectionId, { name: "Borrowed", language: "en", goalId: foreign }, null),
      (err: unknown) => err instanceof AlbumGoalError && /not found/.test(err.message)
    );
    assert.equal(await countAlbumGoalChecklists(userId, collectionId, foreign, { yearFrom: null, yearTo: null }), 0);
    assert.equal(await prisma.album.count({ where: { name: { in: ["Nothing", "Borrowed"] } } }), 0);
    await deleteCollectingGoal(userId, collectionId, empty);
    // Neither an area nor a goal: there is nothing to make an album of.
    await assert.rejects(
      () => createAlbum(userId, collectionId, { name: "Nowhere", language: "en" }, null),
      /area not found/i
    );
  });

  // ── The Albums list ──────────────────────────────────────────────────────────

  it("lists each album with its goal and years, or its area and the goals that cover it", async () => {
    const albums = await getAlbums(userId, collectionId);
    const byName = new Map(albums.map((a) => [a.name, a]));
    assert.deepEqual(byName.get("Poland to 1939")?.goal, { id: goalId, name: "Poland to 1939" });
    assert.deepEqual(byName.get("Poland to 1939")?.linkGoals, []);
    const volume = byName.get("Poland 1918–1926");
    assert.deepEqual([volume?.yearFrom, volume?.yearTo], [1918, 1926]);
    // The goal has a line on Poland itself now, so it covers the area this album gathers from.
    const polska = byName.get("Polska");
    assert.equal(polska?.goal, null);
    assert.equal(polska?.areaName, "Poland");
    assert.deepEqual(polska?.linkGoals, [{ id: goalId, name: "Poland to 1939" }]);
  });

  // ── Link ─────────────────────────────────────────────────────────────────────

  it("refuses to link to a goal that does not cover the album's area", async () => {
    const part = await createCollectingGoal(
      userId,
      collectionId,
      goalInput({
        name: "Second Republic only",
        lines: [{ areaId: republic, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
      })
    );
    await assert.rejects(
      () => linkAlbumToGoal(userId, collectionId, areaAlbumId, part),
      (err: unknown) => err instanceof AlbumGoalError && /does not cover/.test(err.message)
    );
    const foreign = await prisma.collectingGoal.findFirstOrThrow({
      where: { collectionId: otherCollectionId },
      select: { id: true },
    });
    await assert.rejects(
      () => linkAlbumToGoal(userId, collectionId, areaAlbumId, foreign.id),
      (err: unknown) => err instanceof AlbumGoalError && /not found/.test(err.message)
    );
    await assert.rejects(() => linkAlbumToGoal(otherUserId, collectionId, areaAlbumId, goalId), /access denied/i);
    assert.equal((await getAlbum(userId, collectionId, areaAlbumId))?.goalId, null);
    await deleteCollectingGoal(userId, collectionId, part);
  });

  it("links an album by adding only what it lacks, and leaves every printed card as stored", async () => {
    // Everything the album holds goes onto paper first.
    const plan = await planAlbum(userId, collectionId, areaAlbumId);
    assert.ok(plan);
    const overview = albumPlanOverview(plan);
    assert.ok(overview.pages.length > 0);
    await markAlbumPagesPrinted(
      userId,
      collectionId,
      areaAlbumId,
      overview.pages.map((_, i) => i + 1),
      overview.fingerprint
    );
    const cards = () =>
      prisma.albumPrintedPage.findMany({
        where: { albumId: areaAlbumId },
        orderBy: { id: "asc" },
        include: { stamps: { orderBy: [{ albumEntryId: "asc" }, { stampId: "asc" }] } },
      });
    const cardsBefore = await cards();
    assert.ok(cardsBefore.length > 0);
    const entriesBefore = await getAlbumEntries(userId, collectionId, areaAlbumId);

    // The goal names two checklists the album lacks: the specialised one of the Second Republic
    // (its line counts them) and the one spanning issues, which an area could never gather.
    assert.equal(await linkAlbumToGoal(userId, collectionId, areaAlbumId, goalId), 2);

    const album = await getAlbum(userId, collectionId, areaAlbumId);
    assert.equal(album?.goalId, goalId);
    assert.equal(album?.collectionAreaId, poland);
    assert.deepEqual([album?.yearFrom, album?.yearTo, album?.checklistKinds], [null, null, null]);

    // Every entry it had, in the order it had them, with the new ones after.
    const entriesAfter = await getAlbumEntries(userId, collectionId, areaAlbumId);
    assert.deepEqual(
      entriesAfter.slice(0, entriesBefore.length).map((e) => e.id),
      entriesBefore.map((e) => e.id)
    );
    assert.deepEqual(
      entriesAfter.slice(entriesBefore.length).map((e) => e.checklistName),
      ["Republic 1925 colours", "Grosik"]
    );
    // What the goal does not name stays, marked.
    assert.deepEqual(await outsideNames(areaAlbumId), ["Republic 1938 unfilled", "GG 1941"]);
    // No printed card was touched.
    assert.deepEqual(await cards(), cardsBefore);
  });

  it("refuses to link an album that is already on a goal", async () => {
    await assert.rejects(
      () => linkAlbumToGoal(userId, collectionId, areaAlbumId, goalId),
      (err: unknown) => err instanceof AlbumGoalError && /already/.test(err.message)
    );
  });

  // ── Deleting a goal, an area, a collection ───────────────────────────────────

  it("unlinks its albums when a goal is deleted, keeping every entry", async () => {
    const before = await entryNames(goalAlbumId);
    await updateAlbum(userId, collectionId, goalAlbumId, { name: "Poland to 1939", language: "en", yearFrom: 1918, yearTo: 1939 });
    await deleteCollectingGoal(userId, collectionId, goalId);

    const album = await getAlbum(userId, collectionId, goalAlbumId);
    assert.equal(album?.goalId, null);
    assert.equal(album?.collectionAreaId, poland);
    assert.deepEqual(await entryNames(goalAlbumId), before);
    const gathering = await getAlbumGathering(userId, collectionId, goalAlbumId);
    assert.equal(gathering?.goal, null);
    assert.deepEqual(gathering?.outsideEntryIds, []);
    // The list no longer reads the years of a goal that is gone.
    const listed = (await getAlbums(userId, collectionId)).find((a) => a.id === goalAlbumId);
    assert.deepEqual([listed?.goal, listed?.yearFrom, listed?.yearTo], [null, null, null]);

    // It gathers from its area again: the one checklist of Poland it does not hold yet.
    assert.equal(gathering?.waiting, 1);
    assert.equal(await gatherAlbumEntries(userId, collectionId, goalAlbumId), 1);
    assert.equal((await entryNames(goalAlbumId)).at(-1), "Republic 1938 unfilled");
  });

  it("refuses to delete an area an album is on, naming the albums", async () => {
    const lonely = (await prisma.collectionArea.create({ data: { collectionId, name: "Danzig" } })).id;
    const first = await createAlbum(
      userId,
      collectionId,
      { name: "Danzig", collectionAreaId: lonely, language: "en" },
      null
    );
    await assert.rejects(
      () => deleteCollectionArea(userId, collectionId, lonely),
      /Cannot delete an area the album "Danzig" is on\. Delete the album first\./
    );
    const second = await createAlbum(
      userId,
      collectionId,
      { name: "Danzig airmail", collectionAreaId: lonely, language: "en" },
      null
    );
    await assert.rejects(
      () => deleteCollectionArea(userId, collectionId, lonely),
      /Cannot delete an area the albums "Danzig", "Danzig airmail" are on\. Delete the albums first\./
    );
    // The database refuses it as well: nothing can take an album with its area any more.
    await assert.rejects(() => prisma.collectionArea.delete({ where: { id: lonely } }));
    assert.equal(await prisma.album.count({ where: { collectionAreaId: lonely } }), 2);

    await deleteAlbum(userId, collectionId, first);
    await deleteAlbum(userId, collectionId, second);
    await deleteCollectionArea(userId, collectionId, lonely);
    assert.equal(await prisma.collectionArea.count({ where: { id: lonely } }), 0);
  });

  it("still deletes a whole collection with its albums and their areas", async () => {
    const doomed = await prisma.collection.create({
      data: {
        slug: `col-album-goals-doomed-${ts}`,
        name: "Doomed",
        baseCurrency: "EUR",
        ownerId: userId,
        defaultLanguage: "en",
      },
    });
    const area = await prisma.collectionArea.create({ data: { collectionId: doomed.id, name: "Area" } });
    const goal = await createCollectingGoal(userId, doomed.id, {
      ...goalInput({ name: "Goal" }),
      lines: [{ areaId: area.id, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
    });
    const album = await createAlbum(userId, doomed.id, { name: "Album", language: "en", goalId: goal }, null);
    await prisma.collection.delete({ where: { id: doomed.id } });
    assert.equal(await prisma.album.count({ where: { id: album } }), 0);
    assert.equal(await prisma.collectionArea.count({ where: { id: area.id } }), 0);
  });
});
