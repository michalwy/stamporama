import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-ai-parallel-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

import { startPhotoRead } from "../../src/lib/ai-suggestions/photo-identify";
import { requestTileSuggestions } from "../../src/lib/ai-suggestions/requests";
import { prisma } from "./owner-db";
import type { LeaseTimes } from "../../src/lib/platform/lease-keeper";
import { aiCollection, aiUser, phonePhoto, removeAiUser, waitingTiles } from "./fixtures/ai-collection";
import { AiProvider, reachProviderAt } from "./fixtures/ai-provider";
import { until, wait } from "./fixtures/background-workers";
import { QueueProcess, SOON_OVER } from "./fixtures/shared-queue-workers";

// The AI's reads with two processes at them (#3536, #3724; ADR-0097 decision 3), and the provider played by a
// server that counts what each key is asked at once: a collection that is alone has the places of both, two people's
// are read at the same time, and nothing is read twice.

const stamp = `${Date.now()}-${process.pid}`;
const KEYS = ["a", "b"].map((who) => `sk-ant-api03-test-key-of-${who}-0123456789abcdefghijklmnopqrstuvwxyz`);
const people = ["a", "b"].map((who) => `test-user-ai-parallel-${who}-${stamp}`);

describe("AI reads of several collections with several processes (#3536)", () => {
  let provider: AiProvider;
  let restore = () => {};
  let processes: QueueProcess[] = [];
  let open = () => {};

  before(async () => {
    for (const person of people) await aiUser(person);
  });

  afterEach(async () => {
    open();
    await Promise.all(processes.map((p) => p.end()));
    processes = [];
    restore();
    provider.close();
  });

  after(async () => {
    await prisma.lease.deleteMany({ where: { name: { contains: stamp } } });
    const collections = await prisma.collection.findMany({ where: { ownerId: { in: people } }, select: { id: true } });
    for (const { id } of collections) await prisma.lease.deleteMany({ where: { name: { startsWith: "job/", contains: `/${id}/` } } });
    for (const person of people) await removeAiUser(person);
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  /** A collection of each of the two, and a provider that answers nobody until it is opened. */
  async function setUp(what: string, times?: LeaseTimes) {
    provider = await new AiProvider().start();
    restore = reachProviderAt(provider.url);
    const collectionIds: string[] = [];
    for (const [i, person] of people.entries()) collectionIds.push(await aiCollection(person, `ai-parallel-${what}-${i}-${stamp}`, KEYS[i]));
    const opened = new Promise<void>((resolve) => (open = resolve));
    const refusals = new Map<number, () => void>();
    provider.onMessage = (n) =>
      new Promise((answer) => {
        refusals.set(n, () => answer({ taken: false, answer: 400 }));
        void opened.then(() => answer({ taken: true, answer: "yes" }));
      });
    const lease = `test-ai-parallel-${what}-${stamp}`;
    return {
      collectionIds,
      /** End one read, by the n-th request that is waiting for its answer. */
      refuse: (n: number) => refusals.get(n)!(),
      start(): QueueProcess {
        const started = new QueueProcess({ lease, collectionIds, providerUrl: provider.url }, times);
        processes.push(started);
        return started;
      },
    };
  }

  /** What each key is asked at this moment, and was asked at most. */
  const now = () => KEYS.map((key) => provider.answering.get(key)?.now ?? 0);
  const most = () => KEYS.map((key) => provider.answering.get(key)?.most ?? 0);
  /** It is so, and stays so while both processes look again and again. */
  async function settlesAt(expected: number[]): Promise<void> {
    await until(`the keys are asked ${expected.join(" and ")} at once`, () => now().join() === expected.join());
    await wait(500);
    assert.deepEqual(now(), expected);
  }

  /** The provider finds nothing on any of them. */
  const tilesRead = (tiles: readonly string[]) =>
    until("every tile is read", async () => {
      const read = await prisma.scanTileSuggestion.count({ where: { tileId: { in: [...tiles] }, status: "nothing" } });
      return read === tiles.length;
    });

  /** Tiles that wait to be read as after a cut, in the order given. */
  const inLine = (collectionId: string, tiles: readonly string[]) =>
    prisma.scanTileSuggestion.createMany({
      data: tiles.map((tileId, i) => ({ tileId, collectionId, trigger: "cut", queuedAt: new Date(Date.now() - 60_000 + i) })),
    });
  const statusOf = async (tileId: string) => (await prisma.scanTileSuggestion.findUniqueOrThrow({ where: { tileId } })).status;

  it("reads tiles: four in each process and a fifth when somebody asks, all of them one collection's when it is alone", async () => {
    const { collectionIds, start } = await setUp("tiles");
    const tiles = await waitingTiles(people[0], collectionIds[0], 13);
    await prisma.scanTileConditionRead.deleteMany({ where: { collectionId: { in: collectionIds } } });
    await inLine(collectionIds[0], tiles.slice(0, 10));
    start();
    start();
    await settlesAt([8, 0]);
    await requestTileSuggestions(people[0], collectionIds[0], [tiles[10]]);
    await settlesAt([9, 0]);
    await requestTileSuggestions(people[0], collectionIds[0], [tiles[11]]);
    await settlesAt([10, 0]);
    await requestTileSuggestions(people[0], collectionIds[0], [tiles[12]]);
    await settlesAt([10, 0]);
    assert.equal(await statusOf(tiles[12]), "queued");

    open();
    await tilesRead(tiles);
    assert.deepEqual(most(), [10, 0]);
    assert.equal(await prisma.scanTileSuggestion.count({ where: { tileId: { in: tiles }, attempts: 1 } }), 13);
    // Each read once, and once more by the stronger model, since nothing was found; two turns every time.
    const ledger = await prisma.aiUsage.groupBy({ by: ["purpose"], where: { collectionId: { in: collectionIds } }, _count: true });
    assert.deepEqual(ledger.map((l) => [l.purpose, l._count]).sort(), [["escalate", 13], ["suggest", 13]]);
    assert.equal(provider.messageRequests, 52);
  });

  it("reads the other person's tile as soon as one is read, before those that have waited longer", async () => {
    const { collectionIds, start, refuse } = await setUp("turns");
    const ofA = await waitingTiles(people[0], collectionIds[0], 10);
    const ofB = await waitingTiles(people[1], collectionIds[1], 1);
    await prisma.scanTileConditionRead.deleteMany({ where: { collectionId: { in: collectionIds } } });
    await inLine(collectionIds[0], ofA);
    start();
    start();
    await settlesAt([8, 0]);
    await inLine(collectionIds[1], ofB);
    await settlesAt([8, 0]);
    refuse(1);
    await settlesAt([7, 1]);
    assert.deepEqual([await statusOf(ofA[8]), await statusOf(ofA[9])], ["queued", "queued"]);

    open();
    const refused = await prisma.scanTileSuggestion.findFirstOrThrow({ where: { tileId: { in: ofA }, status: "failed" } });
    await tilesRead([...ofA, ...ofB].filter((id) => id !== refused.tileId));
  });

  it("reads conditions: two in each process, one of them the other person's", async () => {
    const { collectionIds, start } = await setUp("conditions");
    await waitingTiles(people[0], collectionIds[0], 5);
    await waitingTiles(people[1], collectionIds[1], 1);
    const rows = { collectionId: { in: collectionIds } };
    assert.equal(await prisma.scanTileConditionRead.count({ where: { ...rows, status: "queued" } }), 6, "a cut puts its tiles in line");
    start();
    start();
    await settlesAt([3, 1]);

    open();
    await until("every tile is read", async () => (await prisma.scanTileConditionRead.count({ where: { ...rows, status: "done" } })) === 6);
    assert.ok(most()[0] <= 4, "no more than the places of both");
    assert.equal(provider.messageRequests, 6);
    assert.equal(await prisma.scanTileConditionRead.count({ where: { ...rows, attempts: 1 } }), 6);
  });

  it("reads photos from the phone: four in each process, one of them the other person's", async () => {
    const { collectionIds, start } = await setUp("photos");
    const bytes = await phonePhoto();
    for (let i = 0; i < 9; i += 1) assert.ok((await startPhotoRead(people[0], collectionIds[0], { bytes })).ok);
    assert.ok((await startPhotoRead(people[1], collectionIds[1], { bytes })).ok);
    const rows = { collectionId: { in: collectionIds } };
    start();
    start();
    await settlesAt([7, 1]);

    open();
    await until("every photo is read", async () => (await prisma.aiPhotoRead.count({ where: { ...rows, status: "done" } })) === 10);
    assert.equal(provider.messageRequests, 20);
    assert.equal(await prisma.aiPhotoRead.count({ where: { ...rows, attempts: 1 } }), 10);
  });

  it("reads what a killed process had in hand once more, and nothing else twice", async () => {
    const { collectionIds, start } = await setUp("killed", SOON_OVER);
    const tiles = await waitingTiles(people[0], collectionIds[0], 3);
    await prisma.scanTileConditionRead.deleteMany({ where: { collectionId: { in: collectionIds } } });
    const killed = start();
    await requestTileSuggestions(people[0], collectionIds[0], [tiles[0]]);
    await settlesAt([1, 0]);
    start();
    await requestTileSuggestions(people[0], collectionIds[0], tiles.slice(1));
    await settlesAt([3, 0]);
    const before = await prisma.scanTileSuggestion.findMany({ where: { tileId: { in: tiles } }, select: { tileId: true, startedAt: true } });

    await killed.end();
    open();
    await tilesRead(tiles);
    const after = await prisma.scanTileSuggestion.findMany({ where: { tileId: { in: tiles } }, select: { tileId: true, startedAt: true, attempts: true } });
    const again = after.filter((row) => row.startedAt?.getTime() !== before.find((b) => b.tileId === row.tileId)?.startedAt?.getTime());
    assert.ok(again.some((row) => row.tileId === tiles[0]), "the first tile was in the killed process's hands");
    assert.ok(again.every((row) => row.attempts === 2));
    assert.ok(after.filter((row) => !again.includes(row)).every((row) => row.attempts === 1));
  });
});
