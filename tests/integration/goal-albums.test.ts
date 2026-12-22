import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import {
  createAlbum,
  gatherAlbumEntries,
  getAlbumEntries,
  getAlbumGathering,
  setAlbumChecklistKinds,
  updateAlbum,
} from "../../src/lib/albums";
import { albumPlanOverview, planAlbum } from "../../src/lib/album-plan";
import { markAlbumPagesPrinted } from "../../src/lib/album-printing";
import { DEFAULT_ALBUM_PRESET } from "../../src/lib/album-template-rules";
import { createCollectingGoal, type CollectingGoalInput } from "../../src/lib/collecting-goals";
import { getGoalBoard } from "../../src/lib/collecting-goal-reads";
import { getGoalAlbums, getGoalAlbumSheets } from "../../src/lib/goal-albums";
import { countIssues } from "../../src/lib/shell/issue-reads";
import { filterItemIds } from "../../src/lib/holdings/copy-list";
import { countStamps, listStampsPaginated } from "../../src/lib/shell/stamp-reads";

// The goal page's Albums card (#3263): the albums made from a goal, what each is waiting for, and
// the goal's stamps in none of them.
//
// What is pinned is that **every figure is the figure of the screen it opens**: an album's waiting
// and outside counts are its own Entries tab's, its sheets are its own plan's, and *Stamps of the
// goal in no album* is the number of rows the Stamps list shows when the link is followed.

const ts = Date.now();

describe("the goal page's Albums card (#3263)", () => {
  let userId: string;
  let collectionId: string;
  let poland: string;
  let goalId: string;
  let otherGoalId: string;
  let volume1: string;
  let volume2: string;
  let issueNo = 1;
  const stamps: Record<string, string> = {};
  let vendorId: string;

  /** One issue of one stamp under an area, on one checklist of the given kind. */
  const issueWithChecklist = async (
    areaId: string,
    year: number,
    number: string,
    kind = "standard"
  ) => {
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
        catalogNumbers: { create: [{ catalogVendorId: vendorId, number }] },
        stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
      },
    });
    stamps[number] = stamp.id;
    await prisma.checklist.create({
      data: {
        collectionId,
        issueId: issue.id,
        name: `Checklist ${number}`,
        kind,
        stamps: { create: [{ stampId: stamp.id, sortOrder: 0 }] },
      },
    });
  };

  const goalInput = (name: string, areaId: string): CollectingGoalInput => ({
    name,
    presetId: null,
    checklistKinds: ["standard"],
    lines: [{ areaId, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
    ladder: [],
  });

  /** The card's row for an album beside what the album's own screen reads. */
  const rowAndScreen = async (albumId: string) => {
    const [card, screen, entries] = await Promise.all([
      getGoalAlbums(userId, collectionId, goalId),
      getAlbumGathering(userId, collectionId, albumId),
      getAlbumEntries(userId, collectionId, albumId),
    ]);
    const row = card.albums.find((a) => a.id === albumId);
    assert.ok(row);
    assert.ok(screen);
    return { row, screen, entries };
  };

  before(async () => {
    userId = `test-user-goal-albums-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User goal-albums-${ts}`,
        email: `test-goal-albums-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-goal-albums-${ts}`,
          name: "Goal albums",
          baseCurrency: "EUR",
          ownerId: userId,
          defaultLanguage: "en",
        },
      })
    ).id;
    vendorId = (
      await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })
    ).id;
    poland = (
      await prisma.collectionArea.create({
        data: {
          collectionId,
          name: "Poland",
          catalogPrefix: "PL",
          primaryCatalogVendorId: vendorId,
          collectionAreaVendors: { create: [{ catalogVendorId: vendorId }] },
        },
      })
    ).id;
    const germany = (await prisma.collectionArea.create({ data: { collectionId, name: "Germany" } })).id;
    await prisma.hawidStrip.createMany({
      data: [{ collectionId, heightMm: 40, totalHeightMm: 44, stockLengthMm: 210, sortOrder: 0 }],
    });
    await prisma.albumTemplate.create({
      data: { collectionId, name: "Polska A4", ...DEFAULT_ALBUM_PRESET },
    });

    // Two volumes with a gap between them: 1930 and 1932 are in neither.
    await issueWithChecklist(poland, 1920, "100");
    await issueWithChecklist(poland, 1925, "200");
    await issueWithChecklist(poland, 1925, "201", "specialised");
    await issueWithChecklist(poland, 1930, "250");
    await issueWithChecklist(poland, 1932, "260");
    await issueWithChecklist(poland, 1936, "300");
    await issueWithChecklist(poland, 1938, "330");
    await issueWithChecklist(germany, 1925, "900");

    goalId = await createCollectingGoal(userId, collectionId, goalInput("Poland", poland));
    otherGoalId = await createCollectingGoal(userId, collectionId, goalInput("Germany", germany));
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { id: collectionId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  it("says a goal with no album has none, and counts no gap for it", async () => {
    assert.deepEqual(await getGoalAlbums(userId, collectionId, goalId), { albums: [], stampsInNoAlbum: 0 });
    assert.deepEqual(await getGoalAlbumSheets(userId, collectionId, goalId), {});
  });

  it("lists the goal's albums in the order of their years, with what each holds", async () => {
    // Made out of order, and one album of another goal and one of no goal beside them.
    volume2 = await createAlbum(
      userId,
      collectionId,
      { name: "Polska 1935–1939", language: "pl", goalId, yearFrom: 1935, yearTo: 1939 },
      null
    );
    volume1 = await createAlbum(
      userId,
      collectionId,
      { name: "Polska 1918–1926", language: "en", goalId, yearFrom: 1918, yearTo: 1926 },
      null
    );
    await createAlbum(userId, collectionId, { name: "Deutschland", language: "en", goalId: otherGoalId }, null);
    await createAlbum(userId, collectionId, { name: "Polska, by area", language: "en", collectionAreaId: poland }, null);

    const card = await getGoalAlbums(userId, collectionId, goalId);
    assert.deepEqual(card.albums, [
      {
        id: volume1,
        name: "Polska 1918–1926",
        language: "en",
        yearFrom: 1918,
        yearTo: 1926,
        entries: 2,
        waiting: 0,
        outside: 0,
      },
      {
        id: volume2,
        name: "Polska 1935–1939",
        language: "pl",
        yearFrom: 1935,
        yearTo: 1939,
        entries: 2,
        waiting: 0,
        outside: 0,
      },
    ]);
  });

  it("counts the goal's stamps that no album made from it names", async () => {
    // 1930 and 1932 fall between the volumes. The album made on the area holds both, and is not
    // one of the goal's albums.
    const card = await getGoalAlbums(userId, collectionId, goalId);
    assert.equal(card.stampsInNoAlbum, 2);
  });

  it("opens the Stamps list on exactly those stamps", async () => {
    const filter = { goalId, status: "any" as const, noAlbum: true as const };
    const listed = await listStampsPaginated(userId, collectionId, { goal: filter, pageSize: 200 });
    assert.deepEqual(listed.items.map((row) => row.id).sort(), [stamps["250"], stamps["260"]].sort());
    assert.equal(await countStamps(userId, collectionId, { goal: filter }), 2);
    // The figure on the card is the number of rows the list shows.
    assert.equal((await getGoalAlbums(userId, collectionId, goalId)).stampsInNoAlbum, listed.items.length);
    // Without the choice the list is every position of the goal, in an album or not.
    assert.equal(await countStamps(userId, collectionId, { goal: { goalId, status: "any" } }), 6);
    // The Issues and Copies lists narrow by the same positions.
    assert.equal(await countIssues(userId, collectionId, { goal: filter }), 2);
    assert.deepEqual(await filterItemIds(userId, collectionId, { goal: filter }), []);
  });

  it("narrows the gap further by a status, as the Goal filter does", async () => {
    const [board] = (await getGoalBoard(userId, collectionId)).filter((row) => row.goalId === goalId);
    assert.equal(board.counts.missing, 6);
    assert.equal(
      await countStamps(userId, collectionId, { goal: { goalId, status: "missing", noAlbum: true } }),
      2
    );
    assert.equal(
      await countStamps(userId, collectionId, { goal: { goalId, status: "fine", noAlbum: true } }),
      0
    );
  });

  it("shows on each row the figures the album's own screen shows", async () => {
    // A checklist the goal names appears inside volume 1's years: it waits to be gathered.
    await issueWithChecklist(poland, 1922, "150");
    let { row, screen } = await rowAndScreen(volume1);
    assert.equal(row.waiting, 1);
    assert.equal(row.waiting, screen.waiting);
    assert.equal(row.outside, screen.outsideEntryIds.length);
    // It is in no album until it is gathered, and in one afterwards.
    assert.equal((await getGoalAlbums(userId, collectionId, goalId)).stampsInNoAlbum, 3);
    assert.equal(await gatherAlbumEntries(userId, collectionId, volume1), 1);
    ({ row, screen } = await rowAndScreen(volume1));
    assert.deepEqual([row.entries, row.waiting, row.outside], [3, 0, 0]);
    assert.equal((await getGoalAlbums(userId, collectionId, goalId)).stampsInNoAlbum, 2);

    // Volume 2's years move: one entry is outside the goal for it, another checklist waits.
    await updateAlbum(userId, collectionId, volume2, {
      name: "Polska 1935–1939",
      language: "pl",
      yearFrom: 1932,
      yearTo: 1936,
    });
    const second = await rowAndScreen(volume2);
    assert.deepEqual([second.row.yearFrom, second.row.yearTo], [1932, 1936]);
    assert.deepEqual([second.row.entries, second.row.waiting, second.row.outside], [2, 1, 1]);
    assert.equal(second.row.waiting, second.screen.waiting);
    assert.equal(second.row.outside, second.screen.outsideEntryIds.length);
    assert.equal(second.row.entries, second.entries.length);
    // An entry outside the goal is still an entry of the album: its stamp is in an album.
    assert.equal((await getGoalAlbums(userId, collectionId, goalId)).stampsInNoAlbum, 2);
  });

  it("reads each album by its own checklist kinds in the one batch", async () => {
    // Volume 1 counts specialised checklists too; volume 2 goes on following the goal.
    await setAlbumChecklistKinds(userId, collectionId, volume1, ["standard", "specialised"]);
    const first = await rowAndScreen(volume1);
    assert.equal(first.row.waiting, 1);
    assert.equal(first.row.waiting, first.screen.waiting);
    const second = await rowAndScreen(volume2);
    assert.equal(second.row.waiting, second.screen.waiting);
    assert.equal(second.row.outside, second.screen.outsideEntryIds.length);
    await setAlbumChecklistKinds(userId, collectionId, volume1, null);
  });

  it("counts each album's sheets as its own plan does, live and printed", async () => {
    const overviewOf = async (albumId: string) => {
      const plan = await planAlbum(userId, collectionId, albumId);
      assert.ok(plan);
      return albumPlanOverview(plan);
    };
    const first = await overviewOf(volume1);
    const second = await overviewOf(volume2);
    assert.ok(first.pages.length > 0);
    assert.deepEqual(await getGoalAlbumSheets(userId, collectionId, goalId), {
      [volume1]: { sheets: first.pages.length, printed: 0 },
      [volume2]: { sheets: second.pages.length, printed: 0 },
    });

    await markAlbumPagesPrinted(
      userId,
      collectionId,
      volume1,
      first.pages.map((_, i) => i + 1),
      first.fingerprint
    );
    const after = await overviewOf(volume1);
    const sheets = await getGoalAlbumSheets(userId, collectionId, goalId);
    assert.deepEqual(sheets[volume1], {
      sheets: after.pages.length,
      printed: after.pages.filter((page) => page.printedPageId !== null).length,
    });
    assert.equal(sheets[volume1].printed, sheets[volume1].sheets);
    assert.equal(sheets[volume2].printed, 0);
  });

  it("answers only the goal's owner, and nothing for a goal that is gone", async () => {
    await assert.rejects(() => getGoalAlbums("someone-else", collectionId, goalId), /access denied/i);
    await assert.rejects(() => getGoalAlbumSheets("someone-else", collectionId, goalId), /access denied/i);
    await assert.rejects(() => getGoalAlbums(userId, collectionId, "no-such-goal"), /not found/i);
    // A goal that is gone narrows a list to nothing, with or without the choice.
    assert.equal(
      await countStamps(userId, collectionId, { goal: { goalId: "no-such-goal", status: "any", noAlbum: true } }),
      0
    );
  });
});
