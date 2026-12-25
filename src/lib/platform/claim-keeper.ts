// Keeping the claims on the jobs a process has in hand (#3534; ADR-0097 decision 1).
//
// A claim is a lease on one job (`shared-queue.ts` writes and deletes it). A process has a handful of
// them at a time, so they are renewed together, by one statement for all, and only while there are any.
//
// The rules are those of a lease (`lease-keeper.ts`): counted from before the question was asked, not
// relied on for the last seconds, and answered by comparing clocks, so a process that stood still or lost
// the database knows it at once. A claim that is lost stays lost: its job goes back to the queue and is
// claimed anew, perhaps by another process.
//
// Pure on purpose: the store is a parameter.

import { answeredWithin, LEASE_TIMES, msSince, now, type LeaseTimes, type Moment } from "./lease-keeper";
import { logError } from "./server-log";

/** Extend the claims of these holders that have not ended, and say which those are. */
export type RenewClaims = (holders: readonly string[], lastsMs: number) => Promise<readonly string[]>;

/** One claim in this process's hands. */
export interface HeldClaim {
  /** The name it is held under, which no other claim ever has. */
  readonly holder: string;
  /** Is the job still this process's, with time to spare? For the work to ask before a step that must not
   * be taken twice. */
  held(): boolean;
  /** Renew it no more. */
  drop(): void;
}

export interface ClaimKeeper {
  /** Keep a claim that was asked for at `asked`, until it is dropped or lost. */
  keep(holder: string, asked: Moment): HeldClaim;
  /** The holders of the claims this process has not dropped, lost ones among them. */
  holders(): string[];
}

export function claimKeeper(renew: RenewClaims, times: LeaseTimes = LEASE_TIMES): ClaimKeeper {
  const claims = new Map<string, { grantedAt: Moment; lost: boolean }>();
  /** The next renewal is due or under way. */
  let renewing = false;
  /** Said once, not every two seconds for as long as it lasts. */
  let saidTrouble = false;

  const live = () => [...claims].filter(([, claim]) => !claim.lost).map(([holder]) => holder);

  const renewIn = (ms: number) => {
    renewing = true;
    const timer = setTimeout(() => void renewAll(), ms);
    (timer as { unref?: () => void }).unref?.();
  };

  const renewAll = async (): Promise<void> => {
    const holders = live();
    renewing = holders.length > 0;
    if (!renewing) return;
    const asked = now();
    let nextIn = times.renewEveryMs;
    try {
      const renewed = new Set(await answeredWithin(times.lastsMs, renew(holders, times.lastsMs)));
      saidTrouble = false;
      for (const holder of holders) {
        const claim = claims.get(holder);
        if (!claim) continue;
        if (renewed.has(holder)) claim.grantedAt = asked;
        else claim.lost = true;
      }
    } catch (err) {
      if (!saidTrouble) logError("[jobs] renewing the claims on jobs in hand failed; trying again", err);
      saidTrouble = true;
      nextIn = times.askEveryMs;
    }
    renewIn(nextIn);
  };

  return {
    keep(holder, asked) {
      const claim = { grantedAt: asked, lost: false };
      claims.set(holder, claim);
      if (!renewing) renewIn(times.renewEveryMs);
      return {
        holder,
        held: () => claims.has(holder) && !claim.lost && msSince(claim.grantedAt) < times.lastsMs - times.stopBeforeEndMs,
        drop: () => void claims.delete(holder),
      };
    },
    holders: () => [...claims.keys()],
  };
}
