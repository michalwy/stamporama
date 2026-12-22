import "server-only";
import { createHash } from "node:crypto";
import { CLOSED_TOO, collectionDb, credentialDb, instanceTaskDb, isOpen } from "./db-handles";

// Connections to Allegro being made (#3451; ADR-0094 §9): what has to be remembered between starting
// one and Allegro's answer. It was a map in the process's memory, so a restart, or a second copy of
// the app answering the next question, lost the attempt.
//
// They were in memory **on purpose**, so that as few secrets as possible reach a table (ADR-0023).
// So the device code comes here sealed and leaves sealed (`allegro-connection.ts` is still the only
// module that opens anything), the `state` of a sign-in is kept as a hash, and a row lives ten
// minutes at most: used or refused, it is deleted at once.
//
// **The clock is the database's** throughout, and what may happen once is one statement (asking
// Allegro in this interval, finishing a sign-in), so of two processes one does it.

/** How long an attempt may take: long enough to sign in and confirm on Allegro, short enough that an
 *  abandoned one is not a lasting entry. */
export const PENDING_FLOW_SECONDS = 600;

/** RFC 8628's own step: how much longer to wait each time Allegro answers `slow_down`. */
const SLOW_DOWN_MS = 5000;

// ---------------------------------------------------------------------------
// Device code flow
// ---------------------------------------------------------------------------

/** Keep a device code to ask with. One per collection: a new attempt ends the one before it. */
export async function keepDeviceFlow(
  collectionId: string,
  flow: { deviceCodeSealed: string; intervalMs: number; expiresInSeconds: number }
): Promise<void> {
  await collectionDb(collectionId).$executeRaw`
    INSERT INTO "allegro_device_flow" ("collectionId", "deviceCodeSealed", "intervalMs", "nextPollAt", "expiresAt")
    VALUES (
      ${collectionId}, ${flow.deviceCodeSealed}, ${flow.intervalMs},
      now() + ${flow.intervalMs}::double precision * interval '1 millisecond',
      now() + ${flow.expiresInSeconds}::double precision * interval '1 second'
    )
    ON CONFLICT ("collectionId") DO UPDATE SET
      "deviceCodeSealed" = EXCLUDED."deviceCodeSealed",
      "intervalMs"       = EXCLUDED."intervalMs",
      "nextPollAt"       = EXCLUDED."nextPollAt",
      "expiresAt"        = EXCLUDED."expiresAt"`;
}

/** What a question about a device flow finds. */
export type DeviceFlowTurn =
  /** Ask Allegro now: until its interval has passed, nobody else is told to. */
  | { status: "ask"; deviceCodeSealed: string; intervalMs: number }
  | { status: "wait"; forMs: number }
  | { status: "expired" }
  | { status: "none" };

export async function takeDeviceFlowTurn(collectionId: string): Promise<DeviceFlowTurn> {
  const [turn] = await collectionDb(collectionId).$queryRaw<{ deviceCodeSealed: string; intervalMs: number }[]>`
    UPDATE "allegro_device_flow" SET "nextPollAt" = now() + "intervalMs" * interval '1 millisecond'
    WHERE "collectionId" = ${collectionId} AND "expiresAt" > now() AND "nextPollAt" <= now()
    RETURNING "deviceCodeSealed", "intervalMs"`;
  if (turn) return { status: "ask", ...turn };

  const [flow] = await collectionDb(collectionId).$queryRaw<{ expired: boolean; forMs: number }[]>`
    SELECT "expiresAt" <= now() AS "expired",
           (EXTRACT(EPOCH FROM "nextPollAt" - now()) * 1000)::double precision AS "forMs"
    FROM "allegro_device_flow" WHERE "collectionId" = ${collectionId}`;
  if (!flow) return { status: "none" };
  if (flow.expired) {
    await collectionDb(collectionId).$executeRaw`
      DELETE FROM "allegro_device_flow" WHERE "collectionId" = ${collectionId} AND "expiresAt" <= now()`;
    return { status: "expired" };
  }
  return { status: "wait", forMs: Math.max(0, flow.forMs) };
}

/** Allegro wants to be asked less often. Answers the new pause between two questions. */
export async function slowDeviceFlowDown(
  collectionId: string,
  { deviceCodeSealed, intervalMs }: { deviceCodeSealed: string; intervalMs: number }
): Promise<number> {
  const slower = intervalMs + SLOW_DOWN_MS;
  await collectionDb(collectionId).$executeRaw`
    UPDATE "allegro_device_flow" SET
      "intervalMs" = ${slower},
      "nextPollAt" = now() + ${slower}::double precision * interval '1 millisecond'
    WHERE "collectionId" = ${collectionId} AND "deviceCodeSealed" = ${deviceCodeSealed}`;
  return slower;
}

/**
 * End a device flow, and say whether it was still running. With `deviceCodeSealed` only that very
 * attempt: a newer one begun meanwhile is left alone.
 */
export async function endDeviceFlow(collectionId: string, deviceCodeSealed?: string): Promise<boolean> {
  const { count } = await collectionDb(collectionId).allegroDeviceFlow.deleteMany({ where: { collectionId, deviceCodeSealed } });
  return count > 0;
}

// ---------------------------------------------------------------------------
// Authorization code flow
// ---------------------------------------------------------------------------

/** The form a `state` is kept in. It is 24 random bytes, so a plain digest cannot be searched. */
function hashState(state: string): string {
  return createHash("sha256").update(state, "utf8").digest("hex");
}

/** Keep a `state` that a browser is being sent to Allegro with, for the session that asked (#2745). */
export async function keepCodeFlow(state: string, flow: { collectionId: string; sessionId: string }): Promise<void> {
  // The collection's abandoned ones go when it begins another; `deleteExpiredAllegroFlows` finds the rest.
  await collectionDb(flow.collectionId).$executeRaw`
    DELETE FROM "allegro_code_flow" WHERE "collectionId" = ${flow.collectionId} AND "expiresAt" <= now()`;
  await collectionDb(flow.collectionId).$executeRaw`
    INSERT INTO "allegro_code_flow" ("stateHash", "collectionId", "sessionId", "expiresAt")
    VALUES (${hashState(state)}, ${flow.collectionId}, ${flow.sessionId},
            now() + ${PENDING_FLOW_SECONDS}::double precision * interval '1 second')`;
}

/**
 * The sign-in `state` names, but only for the browser session that started it (#2745). A state is a
 * bearer secret in a URL; binding it to the session as well means a state that escaped (a link
 * forwarded, a URL in a log) completes nothing in another browser. Null when the session is missing
 * or another one's, or the collection is closed (#3485): such a caller is told nothing, and the flow is
 * left for its owner.
 */
export async function findCodeFlow(
  state: string,
  sessionId: string | null
): Promise<{ collectionId: string } | null> {
  if (!sessionId) return null;
  const stateHash = hashState(state);
  const [flow] = await credentialDb(stateHash).$queryRaw<{ collectionId: string }[]>`
    SELECT "collectionId" FROM "allegro_code_flow"
    WHERE "stateHash" = ${stateHash} AND "sessionId" = ${sessionId} AND "expiresAt" > now()`;
  return flow && (await isOpen(flow.collectionId)) ? flow : null;
}

/** The same, and spends it: of two callers with one state, one gets it. */
export async function takeCodeFlow(
  state: string,
  sessionId: string | null
): Promise<{ collectionId: string } | null> {
  const found = await findCodeFlow(state, sessionId);
  if (!found) return null;
  // Asked again as it is spent: another caller may have been quicker, or its time may have run out.
  const [flow] = await collectionDb(found.collectionId).$queryRaw<{ collectionId: string }[]>`
    DELETE FROM "allegro_code_flow"
    WHERE "stateHash" = ${hashState(state)} AND "sessionId" = ${sessionId} AND "expiresAt" > now()
    RETURNING "collectionId"`;
  return flow ?? null;
}

// ---------------------------------------------------------------------------

/** Delete the attempts nobody came back to, in every collection that is open (`allegro-passes.ts`, every ten
 *  minutes). */
export async function deleteExpiredAllegroFlows(): Promise<number> {
  const collections = await instanceTaskDb("background_work", CLOSED_TOO).$queryRaw<{ collectionId: string }[]>`
    (SELECT "collectionId" FROM "allegro_device_flow" WHERE "expiresAt" <= now()
     UNION
     SELECT "collectionId" FROM "allegro_code_flow" WHERE "expiresAt" <= now())
    EXCEPT SELECT "id" FROM "closed_collection"`;
  let deleted = 0;
  for (const { collectionId } of collections) {
    deleted += await collectionDb(collectionId).$executeRaw`
      DELETE FROM "allegro_device_flow" WHERE "collectionId" = ${collectionId} AND "expiresAt" <= now()`;
    deleted += await collectionDb(collectionId).$executeRaw`
      DELETE FROM "allegro_code_flow" WHERE "collectionId" = ${collectionId} AND "expiresAt" <= now()`;
  }
  return deleted;
}
