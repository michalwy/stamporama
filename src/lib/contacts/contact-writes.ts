import "server-only";
import type { DbTransaction } from "../db";
import type { ContactRoles } from "../contacts";

// **The one place outside the address book's own screens where a `Contact` is written** (#3309,
// ADR-0092). Every order import — Allegro, Colnect, Delcampe, Facebook, auctions, proposals — used to
// create or touch its buyer's contact itself. They now call the functions here, each in the `*Tx`
// idiom: it takes the transaction its caller is in, or the collection's handle when the caller is in none.
//
// **The matching rules are kept as they were, not unified** (how buyers are matched is the owner's
// decision, #3309). There are two, and `findOrCreateContactTx` takes either:
//
// - **By name** (#463, #120): an explicit id the caller picked, then the name, case-insensitively,
//   then a new contact carrying the role. A contact found this way does **not** gain the role. Used by
//   the sale form (Allegro's order among it), Colnect and Delcampe order imports, auctions, purchases,
//   trades and price observations — all through `resolvePurchaseContact` or directly.
// - **The caller's own rule** (`matched`): Facebook finds a buyer by their profile link first and
//   their name second, and refuses a name held by somebody with another link (#1777,
//   `facebook-sales.ts`). It passes in whom it found; a found contact takes the buyer role and, when it
//   has no profile yet, the link.
//
// Pure of other modules on purpose: only a type of the database client's and one from `contacts.ts`, so the
// marketplaces may import it without closing a cycle.

/** Where a contact came from: found, or created by this call. */
export interface ContactFoundOrCreated {
  contactId: string;
  created: boolean;
}

export interface FindOrCreateContactInput {
  /** An explicit pick — honoured only when it is a contact of this collection (a tampered or
   *  cross-collection id is ignored, and the name decides). */
  id?: string | null;
  /** The name a new contact is created under, and — unless `matched` is given — the one looked for. */
  name?: string | null;
  /** The role a new contact carries (a supplier gets `seller`, a buyer `buyer`); none when left out. */
  role?: keyof ContactRoles;
  /**
   * The contact a marketplace's own rule already found, in place of the name rule: its id, or `null`
   * when that rule found nobody and a contact is to be created. Left out: the name rule.
   */
  matched?: string | null;
  /** A found contact takes `role` too. Off for the name rule (#120's resolve sets a role only on
   *  create); on for Facebook's buyer (#1777). */
  roleOnFound?: boolean;
  /** A Facebook profile link to keep on the contact (#2042): on a new contact, and on a found one that
   *  has no profile yet. */
  facebookProfileUrl?: string | null;
}

/**
 * Find a contact or create it (#3309) — see the file's head for the two matching rules. Returns null
 * when there is nobody to find or create: no id of this collection, nothing matched, and no name.
 * The caller has checked the collection is the collector's.
 *
 * Safe inside a transaction: a name another writer took a moment ago is skipped by the insert
 * (`ON CONFLICT DO NOTHING`) and read back, rather than raised as an error that would abort the
 * caller's transaction.
 */
export async function findOrCreateContactTx(
  db: DbTransaction,
  collectionId: string,
  input: FindOrCreateContactInput
): Promise<ContactFoundOrCreated | null> {
  const id = input.id?.trim();
  if (id) {
    const existing = await db.contact.findFirst({ where: { id, collectionId }, select: { id: true } });
    if (existing) return found(db, collectionId, existing.id, input);
  }

  const name = input.name?.trim();
  if (input.matched !== undefined) {
    if (input.matched) return found(db, collectionId, input.matched, input);
  } else if (name) {
    const byName = await db.contact.findFirst({
      where: { collectionId, name: { equals: name, mode: "insensitive" } },
      select: { id: true },
    });
    if (byName) return found(db, collectionId, byName.id, input);
  }
  if (!name) return null;

  const role = input.role ? { [input.role]: true } : {};
  const { count } = await db.contact.createMany({
    data: [{ collectionId, name, ...role }],
    skipDuplicates: true,
  });
  // Created, or lost a race to the same name: either way the row under that name is the contact.
  const row = await db.contact.findUniqueOrThrow({
    where: { collectionId_name: { collectionId, name } },
    select: { id: true },
  });
  if (count === 0) return found(db, collectionId, row.id, input);
  if (input.facebookProfileUrl) {
    await db.contactFacebookProfile.create({
      data: { collectionId, contactId: row.id, url: input.facebookProfileUrl },
    });
  }
  return { contactId: row.id, created: true };
}

/** What a found contact gains: the role where `roleOnFound` asks, and a profile link where it has none. */
async function found(
  db: DbTransaction,
  collectionId: string,
  contactId: string,
  input: FindOrCreateContactInput
): Promise<ContactFoundOrCreated> {
  const role = input.roleOnFound && input.role ? { [input.role]: true } : {};
  const profile =
    input.facebookProfileUrl &&
    (await db.contactFacebookProfile.count({ where: { contactId } })) === 0
      ? { facebookProfiles: { create: { collectionId, url: input.facebookProfileUrl } } }
      : {};
  if (Object.keys(role).length > 0 || Object.keys(profile).length > 0) {
    await db.contact.update({ where: { id: contactId, collectionId }, data: { ...role, ...profile } });
  }
  return { contactId, created: false };
}

/**
 * Fill in what an order knows about its buyer — the e-mail, the name on the paperwork — **only where
 * the contact has none**: an empty field gains what the marketplace says, and a field the collector
 * filled in is never overwritten by a marketplace (Allegro, Colnect, Delcampe). A contact that is not
 * in this collection is left alone.
 */
export async function fillContactBlanksTx(
  db: DbTransaction,
  collectionId: string,
  contactId: string,
  details: { email?: string | null; fullName?: string | null }
): Promise<void> {
  const contact = await db.contact.findFirst({
    where: { id: contactId, collectionId },
    select: { id: true, email: true, fullName: true },
  });
  if (!contact) return;
  const data: { email?: string; fullName?: string } = {};
  if (details.email && !contact.email) data.email = details.email;
  if (details.fullName && !contact.fullName) data.fullName = details.fullName;
  if (Object.keys(data).length === 0) return;
  await db.contact.update({ where: { id: contact.id, collectionId }, data });
}

/**
 * Give a buyer contact the Colnect user id a transaction page states (#2918) — **only where it has
 * none**. The filter carries the rule, so two tabs reporting at once cannot overwrite each other, and
 * an id already on the contact is never replaced: the login → id pairing is Colnect's and does not
 * change, so a different one is a misreading rather than news.
 */
export async function fillContactColnectUserIdTx(
  db: DbTransaction,
  collectionId: string,
  contactId: string,
  colnectUserId: string
): Promise<void> {
  await db.contact.updateMany({
    where: { id: contactId, collectionId, colnectUserId: null },
    data: { colnectUserId },
  });
}

/** Whoever a proposal is sold to is a buyer from now on, as a Facebook buyer becomes one. */
export async function markContactBuyerTx(
  db: DbTransaction,
  collectionId: string,
  contactId: string
): Promise<void> {
  await db.contact.update({ where: { id: contactId, collectionId }, data: { buyer: true } });
}

/**
 * Remember which platform a seller was last tracked on (auctions). A no-op when the memory already
 * says this, so the common repeat costs nothing.
 */
export async function rememberSellerAuctionPlatformTx(
  db: DbTransaction,
  collectionId: string,
  sellerId: string,
  platformId: string
): Promise<void> {
  await db.contact.updateMany({
    where: {
      id: sellerId,
      collectionId,
      // The null branch is not redundant: `<> 'x'` is NULL — not true — for a NULL column, so a
      // seller who has never been tracked would never match the inequality alone.
      OR: [{ defaultAuctionPlatformId: null }, { defaultAuctionPlatformId: { not: platformId } }],
    },
    data: { defaultAuctionPlatformId: platformId },
  });
}
