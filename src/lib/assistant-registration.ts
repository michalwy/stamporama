import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { collectionDb, credentialDb } from "./db-handles";
import { createAssistantToken } from "./api-tokens";
import { LEGACY_ASSISTANT_TOKEN_KIND, WIDEST_ASSISTANT_TOKEN_SCOPE } from "./assistant-token-scope";

// One-time registration codes for the Stamporama Assistant extension (#252, part of #155).
//
// Typing an instance URL and a token into the extension is both tedious and easy to get wrong, so
// the instance registers *itself*: Settings mints a short-lived code and exposes it on the page next
// to the instance's own origin and collection; the extension reads that payload on a toolbar-icon
// click and exchanges the code for an `AssistantToken` (`api-tokens.ts`). The long-lived token is
// therefore never in a URL, a fragment, or the page — only the code is, and only for minutes.
//
// Codes are stored as SHA-256 hashes like tokens are, and redemption is a single atomic claim so a
// code cannot be spent twice even if two clients race for it.

const CODE_PREFIX = "stmpr_";

/** Long enough to be worth exposing on a page for a few minutes; short enough to be a one-shot. */
const CODE_TTL_MS = 5 * 60 * 1000;

/** The label registration-minted tokens carry in the Settings list, so their origin is obvious. */
const REGISTERED_TOKEN_LABEL = "Stamporama Assistant (registered)";

function hashCode(rawCode: string): string {
  return createHash("sha256").update(rawCode, "utf8").digest("hex");
}

export interface AssistantRegistrationCodeData {
  /** The raw code — returned once, at creation, and never recoverable afterwards. */
  code: string;
  expiresAt: string;
}

/**
 * Mint a registration code for a collection the caller owns. Any earlier code for the collection is
 * dropped first: only the code currently on screen should be redeemable, so re-clicking Connect
 * invalidates whatever the previous click left behind. Expired and already-used rows go with it —
 * this is also the sweep that keeps the table from growing.
 */
export async function createAssistantRegistrationCode(
  ownerId: string,
  collectionId: string
): Promise<AssistantRegistrationCodeData> {
  const db = collectionDb(collectionId);
  const collection = await db.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!collection || collection.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }

  const rawCode = CODE_PREFIX + randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);

  await db.$transaction(async (tx) => {
    await tx.assistantRegistrationCode.deleteMany({ where: { collectionId } });
    await tx.assistantRegistrationCode.create({
      data: { collectionId, codeHash: hashCode(rawCode), expiresAt },
    });
  });

  return { code: rawCode, expiresAt: expiresAt.toISOString() };
}

export interface RedeemedRegistration {
  /** The raw Assistant token the extension stores in its profile. */
  token: string;
  collectionId: string;
  collectionName: string;
}

/**
 * Exchange a registration code for a scoped Assistant token, or `null` when the code is unknown,
 * expired, or already spent. The claim is a conditional `updateMany` rather than a read-then-write,
 * so exactly one caller can ever move a code from unused to used; the token is minted only after
 * that claim succeeds, **in the same transaction**: a code is never spent without its token having
 * been made, and whoever removes a collection's codes and then its tokens leaves neither behind.
 * The token authorizes as the collection's owner, so no session is needed — possession of an unspent
 * code *is* the authorization, which is why it lives for minutes.
 */
export async function redeemAssistantRegistrationCode(
  rawCode: string
): Promise<RedeemedRegistration | null> {
  const code = rawCode.trim();
  if (!code.startsWith(CODE_PREFIX)) return null;

  const codeHash = hashCode(code);
  const row = await credentialDb(codeHash).assistantRegistrationCode.findUnique({
    where: { codeHash },
    select: { id: true, collectionId: true },
  });
  if (!row) return null;

  return collectionDb(row.collectionId).$transaction(async (tx) => {
    const claimed = await tx.assistantRegistrationCode.updateMany({
      where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) return null;

    // An extension token with the full reach the extension has always had (#707). Registration is
    // the extension connecting itself, so there is nobody to ask and nothing to choose: narrowing it
    // here would break the Colnect writes this exchange exists to enable.
    const collection = await tx.collection.findUniqueOrThrow({
      where: { id: row.collectionId },
      select: { id: true, name: true, ownerId: true },
    });
    const minted = await createAssistantToken(
      collection.ownerId,
      collection.id,
      {
        label: REGISTERED_TOKEN_LABEL,
        scope: WIDEST_ASSISTANT_TOKEN_SCOPE,
        kind: LEGACY_ASSISTANT_TOKEN_KIND,
      },
      tx
    );
    return { token: minted.token, collectionId: collection.id, collectionName: collection.name };
  });
}
