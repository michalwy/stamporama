import { mock } from "node:test";
import type { LeaseStore } from "../../src/lib/platform/lease-keeper";

// A lease table in memory for the unit suite (#3450), with the rules `leases.ts` writes in SQL and
// `Date` as the database's clock. Its SQL is proved against PostgreSQL in
// `tests/integration/background-lease.test.ts`.

export class FakeLeaseTable {
  row: { holder: string; term: number; endsAt: number } | null = null;
  /** How many times each question reached the table. */
  asked = { take: 0, renew: 0, giveBack: 0 };

  constructor(readonly lastsMs = 30_000) {}

  heldBy(): string | null {
    return this.row && this.row.endsAt > Date.now() ? this.row.holder : null;
  }

  /** One process's way to the table. `reach` stands for its connection: it may throw or never answer. */
  store(holder: string, reach: () => Promise<void> = async () => {}): LeaseStore {
    const mine = (term: number) => this.heldBy() === holder && this.row!.term === term;
    return {
      take: async () => {
        await reach();
        this.asked.take += 1;
        const other = this.heldBy();
        if (other !== null && other !== holder) return { heldForMs: this.row!.endsAt - Date.now() };
        this.row = { holder, term: (this.row?.term ?? 0) + 1, endsAt: Date.now() + this.lastsMs };
        return { term: this.row.term };
      },
      renew: async (term) => {
        await reach();
        this.asked.renew += 1;
        if (!mine(term)) return false;
        this.row!.endsAt = Date.now() + this.lastsMs;
        return true;
      },
      giveBack: async (term) => {
        await reach();
        this.asked.giveBack += 1;
        if (mine(term)) this.row!.endsAt = Date.now();
      },
    };
  }
}

/** Let every settled promise's callbacks run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
}

/** Let `ms` of mocked time pass, a step at a time, everything due in between done on the way. */
export async function pass(ms: number, stepMs = 500): Promise<void> {
  for (let left = ms; left > 0; left -= stepMs) {
    mock.timers.tick(Math.min(stepMs, left));
    await settle();
  }
}

export function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
