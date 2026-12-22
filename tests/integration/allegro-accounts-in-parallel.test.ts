import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// A key of this process's own, before anything reads it: the tokens below are stored sealed.
process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");

import { prisma } from "../../src/lib/db";
import { clearAllegroLeftovers } from "../../src/lib/allegro-passes";
import { claimAllegroAccount } from "../../src/lib/allegro-sync-claim";
import { collectionsReadOnAllegro, runAllegroEventPoll, runAllegroSync } from "../../src/lib/allegro-sync";
import { SYNC_LOCK_TIMEOUT_MS } from "../../src/lib/allegro-sync-rules";
import type { LeaseTimes } from "../../src/lib/platform/lease-keeper";
import { sealSecret } from "../../src/lib/secret-box";
import type { AllegroProcessEvent, AllegroProcessOptions } from "./fixtures/allegro-process";
import { BackgroundProcess, until, wait } from "./fixtures/background-workers";
import { answerAsAllegro, type AskedOfAllegro } from "./fixtures/fake-allegro";

// Allegro read for several collections side by side (#3539; ADR-0097 decision 6), by real processes, each
// with an Allegro of its own that takes as long as the test says.

const realFetch = globalThis.fetch;
const stamp = `${Date.now()}-${process.pid}`;
const TIMES: LeaseTimes = { lastsMs: 3_000, renewEveryMs: 500, askEveryMs: 100, stopBeforeEndMs: 500 };

/** What a poll asks when there is nothing new, and it knows where it had got to. */
const QUIET_POLL = ["/sale/offer-events", "/order/events"];
const QUIET_SYNC = ["/order/events", "/sale/offers"];

type Request = AskedOfAllegro & { answeredAt: number };

class AllegroProcess extends BackgroundProcess<AllegroProcessEvent> {
  /** What it asked, in order. One that was never answered counts as going on. */
  requests(collectionId: string): Request[] {
    const requests: Request[] = [];
    for (const event of this.events) {
      if (event.event === "stopped" || event.event === "began" || event.collectionId !== collectionId) continue;
      if (event.event === "asked") requests.push({ ...event, answeredAt: Infinity });
      else requests.find((r) => r.path === event.path && r.answeredAt === Infinity)!.answeredAt = event.at;
    }
    return requests;
  }

  /** When it began to read an account, before anything was asked for it. */
  begun = (collectionId: string): number[] =>
    this.events.flatMap((event) => (event.event === "began" && event.collectionId === collectionId ? [event.at] : []));
}

describe("Allegro accounts read side by side (#3539)", () => {
  const ownerId = `test-allegro-side-by-side-${stamp}`;
  const processes: AllegroProcess[] = [];

  before(async () => {
    await prisma.user.create({
      data: { id: ownerId, name: "Test", email: `${ownerId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
  });

  afterEach(async () => {
    globalThis.fetch = realFetch;
    await Promise.all(processes.splice(0).map((p) => p.end()));
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
    await prisma.lease.deleteMany({ where: { name: { contains: stamp } } });
  });

  let made = 0;

  /** A collection whose connected account has been read before, so a quiet pass over it asks two things. */
  async function connected(needsReconnect = false): Promise<string> {
    made += 1;
    const { id: collectionId } = await prisma.collection.create({
      data: { slug: `allegro-${made}-${stamp}`, name: "Allegro", baseCurrency: "PLN", ownerId },
    });
    await prisma.allegroConnection.create({
      data: {
        collectionId,
        clientId: "client",
        clientSecretSealed: sealSecret("secret"),
        accessTokenSealed: sealSecret(collectionId),
        refreshTokenSealed: sealSecret("refresh"),
        expiresAt: new Date(Date.now() + 3_600_000),
        needsReconnect,
      },
    });
    await prisma.allegroSyncState.create({ data: { collectionId, orderCursor: "1", offerEventCursor: "1" } });
    return collectionId;
  }

  function start(what: string, collectionIds: string[], options: Partial<AllegroProcessOptions>): AllegroProcess {
    const started = new AllegroProcess(
      "allegro-process.ts",
      { lease: `test-allegro-${what}-${stamp}`, times: TIMES, collectionIds, ...options },
      { STAMPORAMA_BACKGROUND_JOBS: "on" }
    );
    processes.push(started);
    return started;
  }

  const all = (collectionId: string, more: Request[] = []) =>
    [...processes.flatMap((p) => p.requests(collectionId)), ...more].sort((a, b) => a.at - b.at);

  /** When each reading of an account began, given what one asks; it asks that and nothing else. Not told by
   *  the first request, which comes the later after it the busier the machine is, and latest the first time. */
  function readings(collectionId: string, asks: readonly string[]): number[] {
    const requests = all(collectionId);
    const whole = requests.slice(0, requests.length - (requests.length % asks.length));
    assert.deepEqual(whole.map((r) => r.path), whole.map((_, i) => asks[i % asks.length]));
    const begun = processes.flatMap((p) => p.begun(collectionId)).sort((a, b) => a - b);
    assert.ok(begun.length >= whole.length / asks.length, `${begun.length} begun, ${requests.length} requests`);
    return begun;
  }

  function assertOneAtATime(requests: readonly Request[]): void {
    for (const [i, request] of requests.entries()) {
      const next = requests[i + 1];
      if (next) assert.ok(next.at >= request.answeredAt, `${next.path} was asked before ${request.path} was answered`);
    }
  }

  const stateOf = (collectionId: string) => prisma.allegroSyncState.findUniqueOrThrow({ where: { collectionId } });

  it("reads one on time while another takes long, asking neither for more than it did", async () => {
    const [slow, quick, gone, refused] = [await connected(), await connected(), await connected(true), await connected()];
    const options = { pollEveryMs: 1_000, takesMs: { [slow]: 2_500 }, refuses: [refused] };
    start("one-slow", [slow, quick, gone, refused], options);
    await until("the quick one was read seven times", () => all(quick).length >= 14);

    // From the second on: during the first the process still loads what it needs, and on a busy machine that
    // takes about as long as the interval.
    const [, ...begun] = readings(quick, QUIET_POLL);
    assert.ok(begun.length >= 6);
    for (const [i, at] of begun.entries()) {
      assert.ok(at - begun[0] >= i * 1_000 - 500, `${begun.map((b) => b - begun[0])}`);
      if (i > 0) assert.ok(at - begun[i - 1] < 1_800, `${begun.map((b) => b - begun[0])}`);
    }
    assert.ok(all(slow).length >= 2 && all(slow).length <= 4, `${all(slow).length}`);
    assertOneAtATime(all(slow));
    assert.deepEqual(all(gone), [], "one that has to be made again is left alone");
    assert.ok(all(refused).length >= 5, "one that is refused comes round again, and stops nobody");
    assert.ok(all(refused).every((r) => r.path === QUIET_POLL[0]));
    assert.ok((await stateOf(refused)).eventPollError);
  });

  it("reads each once per interval, whatever the number of processes", async () => {
    const ids = await Promise.all(Array.from({ length: 5 }, () => connected()));
    const pollEveryMs = 1_500;
    for (let i = 0; i < 3; i += 1) start("divided", ids, { pollEveryMs, takesMs: Object.fromEntries(ids.map((id) => [id, 100])) });
    await until("each was read four times", () => ids.every((id) => all(id).length >= 8), 30_000);
    await Promise.all(processes.map((p) => (p.signal("SIGTERM"), p.exited())));
    for (const id of ids) {
      assertOneAtATime(all(id));
      const begun = readings(id, QUIET_POLL);
      for (const [i, at] of begun.entries()) assert.ok(at - begun[0] >= i * pollEveryMs - 500, `${i}: ${at - begun[0]}`);
      assert.equal((await stateOf(id)).running, false);
    }
  });

  it("never reads one twice at once: the sync, the event poll and Sync now, in three processes", async () => {
    const id = await connected();
    const takesMs = { [id]: 60 };
    for (let i = 0; i < 2; i += 1) start("one-at-a-time", [id], { syncEveryMs: 500, pollEveryMs: 300, takesMs });
    const here: Request[] = [];
    answerAsAllegro({ takesMs }, (what, request) => {
      if (what === "asked") here.push({ ...request, answeredAt: Infinity });
      else here.at(-1)!.answeredAt = request.at;
    });
    await until("the others have begun", () => all(id).length > 0);
    const outcomes: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      outcomes.push((await runAllegroSync(ownerId, id, TIMES)).status);
      await wait(100);
    }
    await Promise.all(processes.map((p) => (p.signal("SIGTERM"), p.exited())));
    assertOneAtATime(all(id, here));
    assert.ok(outcomes.includes("ok") && outcomes.includes("skipped"), `${outcomes}`);
    assert.ok(!outcomes.includes("failed"));
    const elsewhere = all(id).map((r) => r.path);
    assert.ok(elsewhere.includes("/sale/offers") && elsewhere.includes("/sale/offer-events"), "both passes were made");
  });

  it("takes over a connection whose process was killed in the middle, once its lease has ended", async () => {
    const id = await connected();
    const everyMs = 60_000;
    const killed = start("killed", [id], { syncEveryMs: everyMs, takesMs: { [id]: 60_000 } });
    await until("it is being read", () => killed.requests(id).length > 0);
    // Long enough for the claim to have been renewed, and longer than it lasts.
    await wait(TIMES.lastsMs + 500);
    assert.equal((await runAllegroSync(ownerId, id, TIMES)).status, "skipped", "it is still at it");
    const next = start("killed", [id], { syncEveryMs: everyMs });
    await wait(1_000);
    assert.deepEqual(next.requests(id), []);
    await killed.end();
    const killedAt = Date.now();
    // The whole sync, though the claim on the account ends a moment after the lease on the pass.
    await until("it was read again", async () => (await stateOf(id)).lastSucceededAt !== null);
    const [first] = next.requests(id);
    assert.ok(first.at - killedAt < TIMES.lastsMs + 1_500, `after ${first.at - killedAt} ms`);
    assert.deepEqual(next.requests(id).map((r) => r.path), QUIET_SYNC);
  });

  describe("the claim on an account", () => {
    const longAgo = (ms: number) => new Date(Date.now() - ms);

    it("is one that an older version respects, and respects an older version's", async () => {
      const id = await connected();
      const claim = await claimAllegroAccount(id);
      const { running, startedAt } = await stateOf(id);
      assert.equal(running, true);
      // What an older version asks: is it more than ten minutes since it began?
      const leftMs = startedAt!.getTime() + SYNC_LOCK_TIMEOUT_MS - Date.now();
      assert.ok(leftMs > 25_000 && leftMs <= 31_000, `${leftMs}`);
      await claim!.release();
      assert.equal((await stateOf(id)).running, false);

      await prisma.allegroSyncState.update({ where: { collectionId: id }, data: { running: true, startedAt: longAgo(60_000) } });
      assert.equal(await claimAllegroAccount(id), null);
      await prisma.allegroSyncState.update({ where: { collectionId: id }, data: { startedAt: longAgo(SYNC_LOCK_TIMEOUT_MS + 1_000) } });
      const taken = await claimAllegroAccount(id);
      assert.equal(taken?.held(), true);
      await taken?.release();
    });

    it("is given to one of many that ask, also for a collection that was never read", async () => {
      const id = await connected();
      await prisma.allegroSyncState.delete({ where: { collectionId: id } });
      const claims = await Promise.all(Array.from({ length: 6 }, () => claimAllegroAccount(id)));
      const [won, ...others] = claims.filter((claim) => claim !== null);
      assert.ok(won && others.length === 0);
      await won.release();
    });

    it("ends the reading that lost it, which then asks nothing more and leaves the row to the other", async () => {
      for (const read of [runAllegroSync, runAllegroEventPoll]) {
        const id = await connected();
        const asked: string[] = [];
        const another = longAgo(0);
        answerAsAllegro({ takesMs: { [id]: TIMES.renewEveryMs * 3 } }, (what, { path }) => {
          if (what !== "asked") return;
          asked.push(path);
          // As if this process had stood still, and another had taken the account over.
          void prisma.allegroSyncState
            .update({ where: { collectionId: id }, data: { startedAt: another, orderCursor: "9", offerEventCursor: "9" } })
            .then();
        });
        const outcome = await read(ownerId, id, TIMES);
        assert.equal(outcome.status, "skipped");
        assert.match(outcome.message!, /interrupted/);
        assert.equal(asked.length, 1);
        const state = await stateOf(id);
        assert.deepEqual([state.orderCursor, state.offerEventCursor, state.running], ["9", "9", true]);
        assert.deepEqual([state.startedAt, state.lastError, state.eventPollError], [another, null, null]);
      }
    });
  });

  it("forgets when an account was due once it has not been read for a day", async () => {
    const lease = (which: string, ms: number) => ({
      name: `pass/allegro-${which}-${stamp}`,
      holder: "somebody",
      term: 1,
      endsAt: new Date(Date.now() + ms),
    });
    const day = 24 * 3_600_000;
    const rows = [lease("sync/gone", -2 * day), lease("events/gone", -2 * day), lease("sync/late", -day / 2), lease("events/read", 60_000)];
    await prisma.lease.createMany({ data: rows });
    await clearAllegroLeftovers();
    const left = await prisma.lease.findMany({ where: { name: { in: rows.map((r) => r.name) } }, select: { name: true } });
    assert.deepEqual(left.map((r) => r.name).sort(), [rows[3].name, rows[2].name].sort());
  });

  it("lists the accounts that can be read, and not one that has to be connected again", async () => {
    const [usable, broken] = [await connected(), await connected(true)];
    const listed = await collectionsReadOnAllegro();
    assert.ok(listed.includes(usable) && !listed.includes(broken));
  });
});
