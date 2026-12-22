import { LEASE_TIMES, type LeaseTimes } from "../../../src/lib/platform/lease-keeper";
import { backgroundWorkLease } from "../../../src/lib/platform/leases";
import { whenDue } from "../../../src/lib/platform/when-due";

/** How a test's processes share the background work: as the app's do, under leases of the test's own, so
 * that those of other files are left alone. */
export const ownLeases = (name: string, times: LeaseTimes = LEASE_TIMES) => ({
  lease: backgroundWorkLease(name, { lastsMs: times.lastsMs }),
  whenDue: (id: string, everyMs: number, work: () => Promise<unknown>) => whenDue(`${name}/${id}`, everyMs, work, times),
  times,
});
