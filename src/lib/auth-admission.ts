import "server-only";
import { prisma } from "./db";
import { personDb } from "./db-handles";
import { decideAdmission, type Admission, type Arrival } from "./auth-admission-rules";
import type { GrantRefusal } from "./auth-grant-rules";
import { isPlaceholderAddress, placeholderAddress } from "./auth-placeholder-address";
import { EXTERNAL_PROVIDER_ID, externalAccountKey } from "./auth-source";
import { logError } from "./platform/server-log";

// The admission rule of external mode with the database behind it (#3479; ADR-0096 decisions 3 and
// 4). It runs at every sign-in, before a row or a session is made, and **a refusal writes nothing**.

/** What the grant is worth that this arrival brings, the second ground; `null` when it brings none. */
export type GrantOf = (arrival: Arrival) => Promise<"good" | GrantRefusal | null>;

/** The person's row here, as signing in needs it. */
export interface ArrivalRow {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  /** Whether the account is deleted (#3485). Then nothing of it is counted. */
  readonly deleted: boolean;
  /** Those that are not closed. */
  readonly collections: number;
}

/** The row of this person of this issuer, or `null`. Never found by address. */
export async function findArrivalRow(arrival: Pick<Arrival, "issuer" | "subject">): Promise<ArrivalRow | null> {
  const account = await prisma.account.findUnique({
    where: {
      providerId_accountId: {
        providerId: EXTERNAL_PROVIDER_ID,
        accountId: externalAccountKey(arrival.issuer, arrival.subject),
      },
    },
    select: { user: { select: { id: true, name: true, email: true, deletedAt: true, deletionStartedAt: true } } },
  });
  if (!account) return null;
  const { id, name, email, deletedAt, deletionStartedAt } = account.user;
  if (deletedAt || deletionStartedAt) return { userId: id, name, email, deleted: true, collections: 0 };
  // Counted acting for the person and not through the relation: a query that has not said whom it acts
  // for sees no collection of anybody's (`platform-prisma.md`, *Acting for one collection*).
  const collections = await personDb(id).collection.count({ where: { ownerId: id } });
  return { userId: id, name, email, deleted: false, collections };
}

/** Decide whether this person is let in. Reads only. */
export async function checkAdmission(
  arrival: Arrival,
  grantOf: GrantOf
): Promise<{ readonly admission: Admission; readonly row: ArrivalRow | null }> {
  const row = await findArrivalRow(arrival);
  const known = { arrival, accountDeleted: row?.deleted ?? false, ownsCollection: (row?.collections ?? 0) > 0 };
  const admission = decideAdmission({ ...known, grant: null });
  // A grant is only asked about when it would decide.
  if (admission.admitted || admission.reason !== "no-collection") return { admission, row };
  return { admission: decideAdmission({ ...known, grant: await grantOf(arrival) }), row };
}

/**
 * Take the arriving person's address away from another person's row that still holds it. Answers
 * whether they can have it.
 *
 * The provider reports an address for one person at a time, so that row is out of date by definition;
 * its person brings their present address when they next sign in. Only called for somebody who is let
 * in: a refused arrival takes nothing from anyone.
 *
 * **Only a row that signs in through the provider is touched.** One the installation made while it
 * kept its own accounts stays as it is, so that going back to local finds it (decision 10). The
 * arriving person then cannot be given their address: the sign-in ends as one that did not complete,
 * with the reason in the log. **So does a deleted account's** (#3485): its address stays taken until it
 * is gone, or restoring it would not bring it back as it was.
 */
export async function releaseAddress(
  arrival: Pick<Arrival, "email">,
  ownRow: Pick<ArrivalRow, "userId"> | null
): Promise<boolean> {
  if (!arrival.email || isPlaceholderAddress(arrival.email)) return false;
  const holder = await prisma.user.findUnique({
    where: { email: arrival.email },
    select: {
      id: true,
      deletedAt: true,
      deletionStartedAt: true,
      accounts: { where: { providerId: EXTERNAL_PROVIDER_ID }, select: { id: true } },
    },
  });
  if (!holder || holder.id === ownRow?.userId) return true;
  if (holder.deletedAt || holder.deletionStartedAt) {
    logError(
      `[auth] a person of the external provider has the address of account ${holder.id}, which is deleted. They cannot sign in until that account is gone or restored.`
    );
    return false;
  }
  if (holder.accounts.length === 0) {
    logError(
      `[auth] a person of the external provider has the address of account ${holder.id}, which this installation made itself. They cannot sign in while that account holds it.`
    );
    return false;
  }
  await prisma.user.updateMany({
    where: { id: holder.id, email: arrival.email },
    data: { email: placeholderAddress(holder.id), emailVerified: false },
  });
  return true;
}
