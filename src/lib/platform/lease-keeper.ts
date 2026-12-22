// Holding a lease: how a process comes to do background work (#3450; ADR-0094 decision 6). Two leases
// decide it (`jobs.ts`): one that the processes of one kind hold together, and one that a single process
// holds, which is worth something only under the first (#3533; ADR-0097 decision 7).
//
// A lease is a row that says who holds it, in which term, and until when by the database's clock
// (`leases.ts`). This file is the other half: asking for it, renewing it, noticing that it is gone and
// giving it back.
//
// **The holder stops before its time ends, by its own reckoning.** It counts from the moment it *asked*
// for the renewal that was granted, so its own end is never later than the database's, and it stops a
// few seconds earlier still. That needs no answer from anybody, so it also holds for a process that
// has lost the database, or that stood still for a minute and does not know it yet: `held()` compares
// clocks when it is asked, and does not wait for a timer to fire.
//
// **It asks again only when nothing it began is still going**, because whoever gains the lease puts
// `running` jobs back in their queues, and its own must not be among them.
//
// `takeLease`, at the end, is the small sibling: a lease for one piece of work and no longer (#3453).
// The many claims on queued jobs are renewed together, by `claim-keeper.ts`.
//
// Pure on purpose, no imports, like `jobs.ts`: the store is a parameter.

/** The lease itself, wherever it is kept. Each question may fail or never be answered. */
export interface LeaseStore {
  /** Take it if it is free, has ended or is this holder's own: the term, or how long it is still somebody else's. */
  take(): Promise<{ term: number } | { heldForMs: number }>;
  /** Extend this holder's term. False when it has ended or is somebody else's now. */
  renew(term: number): Promise<boolean>;
  /** End this holder's term now, so the next one need not wait. A lease held together ends with the last holder. */
  giveBack(term: number): Promise<void>;
}

export interface LeaseTimes {
  /** How long a lease lasts from when it was taken or renewed. */
  lastsMs: number;
  renewEveryMs: number;
  /** How often a process without it looks whether it is free, and how soon a failed question is repeated. */
  askEveryMs: number;
  /** How long before the end the holder stops counting on it. */
  stopBeforeEndMs: number;
}

export const LEASE_TIMES: LeaseTimes = {
  lastsMs: 30_000,
  renewEveryMs: 10_000,
  askEveryMs: 2_000,
  stopBeforeEndMs: 5_000,
};

/** What the log calls a lease, and what having it means. */
export interface LeaseWords {
  /** As in "asking for … failed". */
  lease: string;
  /** Whose it is while this process waits for it. */
  othersAre: string;
  gained: string;
}

export interface LeaseKeeper {
  /** Does this process hold the lease now, with time to spare? */
  held(): boolean;
  /** Which time it is that this process holds it, counted from 1; null while it does not. */
  holding(): number | null;
  /** Ask and renew no more, and give the lease back if it is held. Never rejects. */
  stop(): Promise<void>;
}

/**
 * How long ago a moment was. Two clocks, and the longer answer counts: the monotonic one is never set
 * back, and the wall clock goes on while a suspended machine's monotonic one may not.
 */
export interface Moment {
  monotonic: number;
  wall: number;
}

export function now(): Moment {
  return { monotonic: performance.now(), wall: Date.now() };
}

export function msSince(moment: Moment): number {
  return Math.max(performance.now() - moment.monotonic, Date.now() - moment.wall);
}

/** The answer, or a rejection once `ms` have passed without one: a connection can hang for minutes. */
export async function answeredWithin<T>(ms: number, answer: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the database did not answer within ${Math.round(ms / 1000)} s`)), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  // An answer nobody waits for any more must not be an unhandled rejection.
  answer.catch(() => {});
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Keep asking for the lease, and hold it for as long as possible. `gained` is called each time this
 * process gets it; `lost` when it no longer has it, and is waited for before it is asked for again:
 * it resolves once nothing begun under the lease is still going.
 *
 * `ready` is asked first, and nothing else is until it has once answered yes: a process may be started
 * before the database has what its version needs, and must not take the work from one that can do it.
 *
 * `under` is a lease without which this one is worth nothing: it is not asked for while the other is not
 * held, and it is lost with the other, at once and also when the other has been regained since. Whoever
 * had that meanwhile may have done anything with the work.
 */
export function keepLease({
  store,
  words,
  ready = async () => true,
  under,
  gained,
  lost,
  times = LEASE_TIMES,
}: {
  store: LeaseStore;
  words: LeaseWords;
  ready?: () => Promise<boolean>;
  under?: Pick<LeaseKeeper, "holding">;
  gained: () => void;
  lost: () => Promise<void>;
  times?: LeaseTimes;
}): LeaseKeeper {
  let term: number | null = null;
  /** When the question was asked whose answer is the lease as it stands. */
  let grantedAt: Moment = now();
  let timesGained = 0;
  /** Which holding of `under` this lease was taken in. */
  let takenUnder: number | null = null;
  let stopped = false;
  let wake = () => {};
  /** Said once, not every two seconds for as long as it lasts. */
  let saidWaiting = false;
  let saidTrouble = false;

  const leftMs = () => times.lastsMs - times.stopBeforeEndMs - msSince(grantedAt);
  const held = () => term !== null && leftMs() > 0 && (!under || under.holding() === takenUnder);

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      if (stopped) return resolve();
      const timer = setTimeout(resolve, Math.max(0, ms));
      (timer as { unref?: () => void }).unref?.();
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  const trouble = (what: string, err: unknown) => {
    if (!saidTrouble) console.error(`[jobs] ${what}; trying again`, err);
    saidTrouble = true;
  };

  /** Renew until it is lost, true, or the process stops, false. */
  const lostWhileHolding = async (mine: number): Promise<boolean> => {
    let waitMs = times.renewEveryMs;
    for (;;) {
      await pause(Math.min(waitMs, leftMs()));
      if (stopped) return false;
      if (!held()) return true;
      const asked = now();
      try {
        if (!(await answeredWithin(leftMs(), store.renew(mine)))) return true;
        grantedAt = asked;
        saidTrouble = false;
        waitMs = times.renewEveryMs;
      } catch (err) {
        trouble(`renewing ${words.lease} failed`, err);
        waitMs = times.askEveryMs;
      }
    }
  };

  const keep = async (): Promise<void> => {
    while (!stopped && !(await ready())) await pause(times.askEveryMs);
    while (!stopped) {
      let waitMs = times.askEveryMs;
      takenUnder = under?.holding() ?? null;
      if (under && takenUnder === null) {
        await pause(waitMs);
        continue;
      }
      const asked = now();
      try {
        const answer = await answeredWithin(times.lastsMs, store.take());
        saidTrouble = false;
        if ("term" in answer) {
          grantedAt = asked;
          term = answer.term;
          if (stopped) return;
          // An answer that took longer than the lease lasts is worth nothing: ask again.
          if (held()) {
            console.log(`[jobs] ${words.gained} (term ${term})`);
            saidWaiting = false;
            timesGained += 1;
            gained();
            if (!(await lostWhileHolding(term))) return;
            console.warn(`[jobs] ${words.lease} is lost: this process claims nothing until it has it again`);
            term = null;
            await lost();
          }
          term = null;
          continue;
        }
        if (!saidWaiting) {
          console.log(
            `[jobs] ${words.lease} is ${words.othersAre} for ${Math.ceil(answer.heldForMs / 1000)} s more; this process waits for it`
          );
          saidWaiting = true;
        }
        waitMs = Math.min(waitMs, answer.heldForMs);
      } catch (err) {
        trouble(`asking for ${words.lease} failed`, err);
      }
      if (!stopped) await pause(waitMs);
    }
  };

  const keeping = keep().catch((err) => console.error(`[jobs] keeping ${words.lease} failed`, err));

  return {
    held,
    holding: () => (held() ? timesGained : null),
    async stop() {
      stopped = true;
      wake();
      await keeping;
      if (term === null) return;
      const mine = term;
      term = null;
      try {
        await store.giveBack(mine);
      } catch (err) {
        console.error(`[jobs] giving ${words.lease} back failed; it ends by itself`, err);
      }
    },
  };
}

/** A lease held for one piece of work. */
export interface HeldLease {
  /** Is it still held, with time to spare? For the work to ask before each step that nobody else may
   * be taking at the same time. */
  held(): boolean;
  /** Renew it no more and give it back. Never rejects. */
  release(): Promise<void>;
}

/**
 * Take a lease for one piece of work and keep it renewed until it is released; null when it is somebody
 * else's (#3453). For work that must not be done twice at once, whoever begins it. Once lost it is not
 * asked for again: the work ends without its result, and whoever has the lease now does it afresh.
 */
export async function takeLease(store: LeaseStore, times: LeaseTimes = LEASE_TIMES): Promise<HeldLease | null> {
  let grantedAt = now();
  const answer = await answeredWithin(times.lastsMs, store.take());
  if (!("term" in answer)) return null;
  const { term } = answer;
  let over = false;
  let asking = false;
  const timer = setInterval(async () => {
    if (over || asking) return;
    asking = true;
    const asked = now();
    try {
      if (await answeredWithin(times.lastsMs, store.renew(term))) grantedAt = asked;
      else over = true;
    } catch {
      // The next tick asks again, and `held` counts the time whatever the database says.
    } finally {
      asking = false;
    }
  }, times.renewEveryMs);
  (timer as { unref?: () => void }).unref?.();
  return {
    held: () => !over && msSince(grantedAt) < times.lastsMs - times.stopBeforeEndMs,
    async release() {
      over = true;
      clearInterval(timer);
      try {
        await answeredWithin(times.stopBeforeEndMs, store.giveBack(term));
      } catch {
        // Not given back, it ends by itself.
      }
    },
  };
}
