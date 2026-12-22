import "server-only";
import { askForLease, LEASE_TIMES, type LeaseTimes } from "./lease-keeper";
import { dueLeaseStore } from "./leases";

/** What came of asking: it was done here, or it is somebody else's, or not due, for so long yet. */
export type WhenDue = "done" | { heldForMs: number };

/**
 * Do `work` if it is due, in whichever process asks first (#3537; ADR-0097 decision 6): once in
 * `everyMs` for the installation, however many processes ask, and as often as they like. With 0 it is
 * due whenever nobody is at it.
 *
 * A lease, `pass/<name>`, is held while the work goes on, and then left to end when the work is **next
 * due**, counted from when this began. So the row says both that somebody is at it and that nobody need
 * be yet, and work whose process died is begun again once the lease has ended. Work that failed waits
 * its turn like any other.
 */
export async function whenDue(
  name: string,
  everyMs: number,
  work: () => Promise<unknown>,
  times: LeaseTimes = LEASE_TIMES
): Promise<WhenDue> {
  const lease = await askForLease(dueLeaseStore(`pass/${name}`, everyMs, times.lastsMs), times);
  if (!("held" in lease)) return lease;
  try {
    await work();
  } finally {
    await lease.release();
  }
  return "done";
}
