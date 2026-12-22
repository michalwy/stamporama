import { mock } from "node:test";
import type { LeaseStore } from "../../src/lib/platform/lease-keeper";

// A lease in memory for the unit suite (#3450), with the rules `leases.ts` writes in SQL and `Date` as the
// database's clock. Its SQL is proved against PostgreSQL in
// `tests/integration/background-lease.test.ts`.

export class FakeLeaseTable {
  row: { holder: string; term: number; endsAt: number } | null = null;
  /** The processes that hold it together, and until when each counts as there. */
  present = new Map<string, number>();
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

  /** One process's way to it where processes of a generation hold it together (#3533). */
  sharedStore(process: string, generation = 1): LeaseStore {
    const holder = `shared:${generation}`;
    const key = `${holder} ${process}`;
    const mine = (term: number) => this.heldBy() === holder && this.row!.term === term;
    return {
      take: async () => {
        this.asked.take += 1;
        const by = this.heldBy();
        if (by !== null && by !== holder) return { heldForMs: this.row!.endsAt - Date.now() };
        const endsAt = Date.now() + this.lastsMs;
        this.present.set(key, endsAt);
        this.row = { holder, term: (this.row?.term ?? 0) + (by === null ? 1 : 0), endsAt };
        return { term: this.row.term };
      },
      renew: async (term) => {
        this.asked.renew += 1;
        if (!mine(term) || !this.present.has(key)) return false;
        this.row!.endsAt = Date.now() + this.lastsMs;
        this.present.set(key, this.row!.endsAt);
        return true;
      },
      giveBack: async (term) => {
        this.asked.giveBack += 1;
        this.present.delete(key);
        const others = [...this.present].some(([who, until]) => who.startsWith(`${holder} `) && until > Date.now());
        if (mine(term) && !others) this.row!.endsAt = Date.now();
      },
    };
  }
}

/** The two leases of the background work for one process (#3533): `table` for the single one, and a
 * shared one that nothing disturbs unless the test names it. */
export function workLeases(table: FakeLeaseTable, process: string, shared = new FakeLeaseTable()) {
  return { shared: shared.sharedStore(process), single: table.store(process) };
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
