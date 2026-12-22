import "server-only";
import type { DbTransaction } from "./db";
import { collectionDb, personDb } from "./db-handles";
import { isTagColor, nextTagColor, type TagColor } from "./tag-colors";
import { findTagByName, type TagEntry } from "./tag-entry";

/**
 * User-defined tags (#152) — the collector's own labels for what the fixed schema does not name:
 * *to check*, *for expertising*, *birds*, *from the box grandfather left*.
 *
 * This module is the dictionary and the four places a tag hangs: an **issue**, a **stamp**, a
 * **copy** (#1181) and an **auction lot** (#1625). Narrowing a list *by* tag is not here at all: it
 * is `tag-filter.ts` (#1182),
 * which is pure because the panel, the route and the three list modules all have to agree about one
 * spelling of it — what this module left for it was the join tables' `tagId` indexes, which it reads
 * in the direction they were added for.
 *
 * **Nothing is inherited.** A tag on an issue is not on its stamps, a tag on a parent stamp is not
 * on its variants, a tag on a variant is not on its parent, and a tag on a stamp is not on the
 * copies of it — the answer ADR-0010 gives for catalogue attributes, because a variant is its own
 * stamp and a copy is a physical object rather than a catalogue entry. So there is no resolution to
 * write: every read here is the rows literally stored against the thing asked about.
 *
 * **A copy is written two ways, and that is the one asymmetry in the module.** The copy's edit
 * dialog replaces the set ({@link setItemTagEntries}, the issue's and the stamp's rule), while the Copies
 * list's bulk edit **adds** named tags and **removes** named tags ({@link applyItemTagChanges}),
 * leaving every tag it did not name alone. Copies arrive by the drawerful and a selection is
 * routinely mixed, so a replace over one would flatten forty copies onto whatever the dialog
 * happened to show. An **auction lot** follows the copy exactly (#1625): its edit dialog replaces
 * ({@link setAuctionLotTagEntries}), and the lots list's ticked lots take an add and a remove
 * ({@link applyAuctionLotTagChanges}).
 */

/** A tag as every surface that draws one needs it. There is nothing else on the row worth
 *  carrying: a tag is a name and a colour. */
export interface TagSummary {
  id: string;
  name: string;
  /** The chip colour (#728), or null for the neutral chip. */
  color: TagColor | null;
}

/** A tag in Settings: the summary plus what carries it, which is what the delete confirmation
 *  states and what tells a tag in use from one the collector has finished with. */
export interface TagData extends TagSummary {
  /** Issues carrying it. */
  issueCount: number;
  /** Stamps carrying it. */
  stampCount: number;
  /** Copies carrying it (#1181). Counted beside the other two rather than folded into them: a
   *  delete takes the label off all three, and a tag that is on no stamp but on ninety copies is
   *  exactly the one a collector would otherwise delete believing it unused. */
  copyCount: number;
  /** Auction lots carrying it (#1625), counted beside the rest for the same reason. */
  lotCount: number;
}

export class TagNameTakenError extends Error {
  constructor() {
    super("A tag with this name already exists.");
    this.name = "TagNameTakenError";
  }
}

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await personDb(ownerId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** Refuse a tag that is not one of the caller's own collection. */
async function assertTag(ownerId: string, collectionId: string, tagId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const tag = await collectionDb(collectionId).tag.findFirst({
    where: { id: tagId, collectionId },
    select: { id: true },
  });
  if (!tag) throw new Error("Tag not found.");
}

/**
 * Read order is the **name**, case-insensitively, and there is deliberately no `sortOrder` column
 * behind it. Every other dictionary here is dragged into shape in Settings, because it holds a
 * handful of grades whose order is itself a statement. A tag list is the collector's whole invented
 * vocabulary and grows without limit, so the only order that stays useful as it grows is the one
 * nobody has to maintain.
 */
function byName<T extends { name: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

function toSummary(row: { id: string; name: string; color: string | null }): TagSummary {
  return { id: row.id, name: row.name, color: isTagColor(row.color) ? row.color : null };
}

/** The collection's tag dictionary with what each tag carries — Settings' own read. */
export async function getTags(ownerId: string, collectionId: string): Promise<TagData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).tag.findMany({
    where: { collectionId },
    select: {
      id: true,
      name: true,
      color: true,
      _count: { select: { issues: true, stamps: true, copies: true, auctionLots: true } },
    },
  });
  return byName(rows).map((t) => ({
    ...toSummary(t),
    issueCount: t._count.issues,
    stampCount: t._count.stamps,
    copyCount: t._count.copies,
    lotCount: t._count.auctionLots,
  }));
}

/** The dictionary without the counts — what the pickers on the two detail screens offer. */
export async function listTags(ownerId: string, collectionId: string): Promise<TagSummary[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).tag.findMany({
    where: { collectionId },
    select: { id: true, name: true, color: true },
  });
  return byName(rows).map(toSummary);
}

export async function createTag(
  ownerId: string,
  collectionId: string,
  data: { name: string; color: TagColor | null }
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  // Checked here so the collector reads *that name is taken* rather than *failed to create*, and
  // enforced by `tag_collectionId_name_key` so a concurrent write cannot slip past the check.
  const clash = await collectionDb(collectionId).tag.findFirst({
    where: { collectionId, name: data.name },
    select: { id: true },
  });
  if (clash) throw new TagNameTakenError();
  await collectionDb(collectionId).tag.create({
    data: { collectionId, name: data.name, color: data.color ?? null },
  });
}

/** Rename and recolour are one write: the dialog edits both fields and there is no case where one
 *  is meaningful without the other being submitted. */
export async function updateTag(
  ownerId: string,
  collectionId: string,
  tagId: string,
  data: { name: string; color: TagColor | null }
): Promise<void> {
  await assertTag(ownerId, collectionId, tagId);
  const clash = await collectionDb(collectionId).tag.findFirst({
    where: { collectionId, name: data.name, id: { not: tagId } },
    select: { id: true },
  });
  if (clash) throw new TagNameTakenError();
  await collectionDb(collectionId).tag.update({
    where: { id: tagId },
    data: { name: data.name, color: data.color ?? null },
  });
}

/**
 * Deleting a tag takes it off everything carrying it — the join rows go with it by
 * `ON DELETE CASCADE`, which is where these tables part company with every other dictionary
 * reference here (`onDelete: Restrict`, because a colour in use is a fact about the stamp). There
 * is therefore **no in-use check and no refusal**: the confirmation states the count (see
 * {@link getTagUsage}) and the collector's *yes* is the whole guard.
 */
export async function deleteTag(ownerId: string, collectionId: string, tagId: string): Promise<void> {
  await assertTag(ownerId, collectionId, tagId);
  await collectionDb(collectionId).tag.delete({ where: { id: tagId } });
}

/** What a tag is on, read at the moment the delete confirmation is opened rather than off the
 *  list's own copy: the counts are what the collector is being asked to agree to. */
export async function getTagUsage(
  ownerId: string,
  collectionId: string,
  tagId: string
): Promise<{ issueCount: number; stampCount: number; copyCount: number; lotCount: number }> {
  await assertTag(ownerId, collectionId, tagId);
  return collectionDb(collectionId).$transaction(async (tx) => ({
    issueCount: await tx.issueTag.count({ where: { tagId } }),
    stampCount: await tx.stampTag.count({ where: { tagId } }),
    copyCount: await tx.itemTag.count({ where: { tagId } }),
    lotCount: await tx.auctionLotTag.count({ where: { tagId } }),
  }));
}

/**
 * The tag ids a dialog's chips stand for, creating the tags that do not exist yet (#1192) — inside
 * the caller's transaction, so a tag is only ever born together with the thing that carries it.
 *
 * A chip naming an existing tag by id attaches it. A chip with no id, or with an id that is no
 * longer this collection's tag (deleted in Settings while the dialog was open), is resolved by
 * **name, ignoring case** — the rule the field already applied while it was typed, re-applied here
 * against the dictionary as it is now, so a tag somebody created in the meantime is attached rather
 * than duplicated. What is still unmatched is created in the colour its chip was showing, or in
 * `nextTagColor`'s free hue when the request carried none.
 *
 * Ids from another collection are dropped rather than refused, as they always were: the field
 * cannot offer one, so a request naming it is not something the collector did.
 */
async function resolveTagEntries(
  tx: DbTransaction,
  collectionId: string,
  entries: readonly TagEntry[]
): Promise<string[]> {
  if (entries.length === 0) return [];
  const dictionary = await tx.tag.findMany({
    where: { collectionId },
    select: { id: true, name: true, color: true },
  });
  const ids: string[] = [];
  for (const entry of entries) {
    if (entry.id && dictionary.some((t) => t.id === entry.id)) {
      ids.push(entry.id);
      continue;
    }
    if (!entry.name) continue;
    const match = findTagByName(dictionary, entry.name);
    if (match) {
      ids.push(match.id);
      continue;
    }
    const created = await tx.tag.create({
      data: {
        collectionId,
        name: entry.name,
        color: entry.color ?? nextTagColor(dictionary.map((t) => t.color)),
      },
      select: { id: true, name: true, color: true },
    });
    dictionary.push(created);
    ids.push(created.id);
  }
  return [...new Set(ids)];
}

/** Tag ids as entries, for the callers that name only tags that already exist. */
function idEntries(tagIds: string[]): TagEntry[] {
  return tagIds.map((id) => ({ id, name: "", color: null }));
}

/**
 * Replace the set of tags on one issue with what its edit dialog's chips say (#1192), creating the
 * tags among them that do not exist yet.
 *
 * A **replace** rather than an add and a remove, because the field shows the whole set: what it
 * holds is the answer, and two verbs over one control would be two ways for the dialog and the row
 * to disagree. Resolving and writing are one transaction — a new tag the join rows then fail to
 * reach is a tag nothing carries.
 */
export async function setIssueTagEntries(
  ownerId: string,
  collectionId: string,
  issueId: string,
  entries: readonly TagEntry[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    const issue = await tx.issue.findFirst({ where: { id: issueId, collectionId }, select: { id: true } });
    if (!issue) throw new Error("Issue not found.");
    const valid = await resolveTagEntries(tx, collectionId, entries);
    await tx.issueTag.deleteMany({ where: { issueId, tagId: { notIn: valid } } });
    await tx.issueTag.createMany({
      data: valid.map((tagId) => ({ issueId, tagId })),
      skipDuplicates: true,
    });
  });
}

/** {@link setIssueTagEntries} for tags that already exist, named by id. */
export async function setIssueTags(
  ownerId: string,
  collectionId: string,
  issueId: string,
  tagIds: string[]
): Promise<void> {
  await setIssueTagEntries(ownerId, collectionId, issueId, idEntries(tagIds));
}

/** Replace the set of tags on one stamp — {@link setIssueTagEntries}'s rules exactly, one level
 *  down. Nothing propagates to the stamp's parent, its variants or its issue. */
export async function setStampTagEntries(
  ownerId: string,
  collectionId: string,
  stampId: string,
  entries: readonly TagEntry[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    const stamp = await tx.stamp.findFirst({ where: { id: stampId, collectionId }, select: { id: true } });
    if (!stamp) throw new Error("Stamp not found.");
    const valid = await resolveTagEntries(tx, collectionId, entries);
    await tx.stampTag.deleteMany({ where: { stampId, tagId: { notIn: valid } } });
    await tx.stampTag.createMany({
      data: valid.map((tagId) => ({ stampId, tagId })),
      skipDuplicates: true,
    });
  });
}

/** {@link setStampTagEntries} for tags that already exist, named by id. */
export async function setStampTags(
  ownerId: string,
  collectionId: string,
  stampId: string,
  tagIds: string[]
): Promise<void> {
  await setStampTagEntries(ownerId, collectionId, stampId, idEntries(tagIds));
}

/**
 * Replace the set of tags on one copy (#1181) — {@link setIssueTagEntries}'s rules, on the physical
 * piece, from the copy's edit dialog. The Copies list's bulk edit does not write this way — see
 * {@link applyItemTagChanges} for why a selection is never replaced wholesale.
 *
 * Nothing propagates to the stamp this copy is linked to, and a copy carrying several stamps
 * (ADR-0044) takes its own tags rather than any of theirs.
 */
export async function setItemTagEntries(
  ownerId: string,
  collectionId: string,
  itemId: string,
  entries: readonly TagEntry[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    const item = await tx.item.findFirst({ where: { id: itemId, collectionId }, select: { id: true } });
    if (!item) throw new Error("Copy not found.");
    const valid = await resolveTagEntries(tx, collectionId, entries);
    await tx.itemTag.deleteMany({ where: { itemId, tagId: { notIn: valid } } });
    await tx.itemTag.createMany({
      data: valid.map((tagId) => ({ itemId, tagId })),
      skipDuplicates: true,
    });
  });
}

/**
 * Give copies **just created by identifying scan tiles** their tags (#1599) — each copy its own chips,
 * since a run's tiles can add tags of their own and drop shared ones. One transaction, resolving as the
 * copy dialog does: a name the dictionary does not hold becomes a tag once, and the next copy naming
 * it finds it.
 *
 * Ownership is the caller's: the copies were created a moment ago from tiles it has checked, in
 * `collectionId`. Never a replace — a new copy has no tags to keep or lose.
 */
export async function giveNewCopiesTags(
  collectionId: string,
  perCopy: readonly { itemId: string; entries: readonly TagEntry[] }[]
): Promise<void> {
  const wanted = perCopy.filter((c) => c.entries.length > 0);
  if (wanted.length === 0) return;
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const { itemId, entries } of wanted) {
      const tagIds = await resolveTagEntries(tx, collectionId, entries);
      if (tagIds.length === 0) continue;
      await tx.itemTag.createMany({
        data: tagIds.map((tagId) => ({ itemId, tagId })),
        skipDuplicates: true,
      });
    }
  });
}

/** {@link setItemTagEntries} for tags that already exist, named by id. */
export async function setItemTags(
  ownerId: string,
  collectionId: string,
  itemId: string,
  tagIds: string[]
): Promise<void> {
  await setItemTagEntries(ownerId, collectionId, itemId, idEntries(tagIds));
}

/**
 * Replace the set of tags on one auction lot (#1625) — {@link setItemTagEntries}'s rules, from the
 * lot's edit dialog, whose chips are the whole answer. The lots list's ticked lots are never
 * replaced wholesale — see {@link applyAuctionLotTagChanges}.
 *
 * **Not refused on a settled lot**, unlike every other edit to one (`assertLotEditable`): a tag is a
 * label and not part of what settlement transcribed into the purchase, so nothing it changes can
 * disagree with the record. Nothing propagates to the lot's sale or to the copies it settled into.
 */
export async function setAuctionLotTagEntries(
  ownerId: string,
  collectionId: string,
  lotId: string,
  entries: readonly TagEntry[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    const lot = await tx.auctionLot.findFirst({
      where: { id: lotId, auctionSale: { collectionId } },
      select: { id: true },
    });
    if (!lot) throw new Error("Lot not found.");
    await replaceAuctionLotTagsTx(tx, collectionId, lotId, entries);
  });
}

/**
 * {@link setAuctionLotTagEntries}' replace, inside a transaction the caller already holds — the agent
 * API's writes (#1627), whose tags must land in the same transaction as the lot and the *to review*
 * marker. Ownership is the caller's: `lotId` must already be proved a lot of `collectionId`.
 */
export async function replaceAuctionLotTagsTx(
  tx: DbTransaction,
  collectionId: string,
  lotId: string,
  entries: readonly TagEntry[]
): Promise<void> {
  const valid = await resolveTagEntries(tx, collectionId, entries);
  await tx.auctionLotTag.deleteMany({ where: { auctionLotId: lotId, tagId: { notIn: valid } } });
  await tx.auctionLotTag.createMany({
    data: valid.map((tagId) => ({ auctionLotId: lotId, tagId })),
    skipDuplicates: true,
  });
}

/** {@link setAuctionLotTagEntries} for tags that already exist, named by id. */
export async function setAuctionLotTags(
  ownerId: string,
  collectionId: string,
  lotId: string,
  tagIds: string[]
): Promise<void> {
  await setAuctionLotTagEntries(ownerId, collectionId, lotId, idEntries(tagIds));
}

/**
 * Add and remove named tags across the lots ticked on the lots list (#1625) — {@link
 * applyItemTagChanges}'s rules exactly, and for its reason: a selection is routinely mixed, so the
 * pass names what to put on and what to take off and leaves every other tag on each lot alone.
 * Remove runs before add.
 *
 * Its own transaction and its own ownership check, since unlike the copies' pass it rides on no
 * other write. **Lots that are not this collection's are dropped rather than refused**, as foreign
 * tag ids are: the list cannot tick one, so a request naming it is not something the collector did.
 * Returns how many lots the pass reached.
 */
export async function applyAuctionLotTagChanges(
  ownerId: string,
  collectionId: string,
  lotIds: string[],
  changes: ItemTagChanges
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  if (lotIds.length === 0 || !hasItemTagChanges(changes)) return 0;
  return collectionDb(collectionId).$transaction(async (tx) => {
    const lots = await tx.auctionLot.findMany({
      where: { id: { in: [...new Set(lotIds)] }, auctionSale: { collectionId } },
      select: { id: true },
    });
    const ids = lots.map((l) => l.id);
    if (ids.length === 0) return 0;
    const [add, remove] = await Promise.all([
      validTagIdsWith(tx, collectionId, changes.addTagIds ?? []),
      validTagIdsWith(tx, collectionId, changes.removeTagIds ?? []),
    ]);
    if (remove.length > 0) {
      await tx.auctionLotTag.deleteMany({
        where: { auctionLotId: { in: ids }, tagId: { in: remove } },
      });
    }
    if (add.length > 0) {
      await tx.auctionLotTag.createMany({
        data: ids.flatMap((auctionLotId) => add.map((tagId) => ({ auctionLotId, tagId }))),
        skipDuplicates: true,
      });
    }
    return ids.length;
  });
}

/** The tags on one stamp, for the stamp dialog to seed its field with. Fetched by id, the way that
 *  dialog loads a stamp's attributes, translations and photos, so none of its callers' row shapes
 *  has to carry them. */
export async function getStampTags(ownerId: string, collectionId: string, stampId: string): Promise<TagSummary[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const stamp = await collectionDb(collectionId).stamp.findFirst({
    where: { id: stampId, collectionId },
    select: { tags: TAG_SUMMARY_SELECT },
  });
  if (!stamp) throw new Error("Stamp not found.");
  return orderTagSummaries(stamp.tags);
}

/** What a bulk pass does to the tags on a set of copies (#1181). Both sides are optional and an
 *  empty one writes nothing at all — *leave as is*, the rule every other half of that dialog
 *  already follows. */
export interface ItemTagChanges {
  /** Tags put **on** every targeted copy. Already-tagged copies are left as they are. */
  addTagIds?: string[];
  /** Tags taken **off** every targeted copy. A copy not carrying one is left as it is. */
  removeTagIds?: string[];
}

/** Whether {@link ItemTagChanges} says anything at all. */
export function hasItemTagChanges(changes: ItemTagChanges): boolean {
  return (changes.addTagIds?.length ?? 0) > 0 || (changes.removeTagIds?.length ?? 0) > 0;
}

/**
 * Add and remove named tags across a set of copies, inside a caller's transaction (#1181).
 *
 * **Never a replace.** The bulk editor names the tags to put on and the tags to take off, and every
 * tag it did not name is left exactly as it is on each copy — the same *leave as is* rule the
 * dialog's location, disposition and identity halves already follow. A replace would make one pass
 * over a mixed drawer flatten forty copies onto whatever the dialog happened to be showing, and
 * that is the one thing bulk editing must not be able to do quietly.
 *
 * **Remove runs before add**, so a tag named on both sides ends up *on*. The dialog cannot express
 * that — a tag ticked to be added is not offered to be removed — so this rule exists only to make
 * the write total rather than to be relied on: an order, not a feature.
 *
 * Tag ids that are not this collection's are dropped rather than refused, exactly as
 * {@link setIssueTagEntries} drops them: the picker cannot offer one, so a request naming it is not
 * something the collector did.
 */
export async function applyItemTagChanges(
  tx: DbTransaction,
  collectionId: string,
  itemIds: string[],
  changes: ItemTagChanges
): Promise<void> {
  if (itemIds.length === 0 || !hasItemTagChanges(changes)) return;
  const [add, remove] = await Promise.all([
    validTagIdsWith(tx, collectionId, changes.addTagIds ?? []),
    validTagIdsWith(tx, collectionId, changes.removeTagIds ?? []),
  ]);
  if (remove.length > 0) {
    await tx.itemTag.deleteMany({ where: { itemId: { in: itemIds }, tagId: { in: remove } } });
  }
  if (add.length > 0) {
    await tx.itemTag.createMany({
      // A copy already carrying the tag is not an error and not a second row: the pass says
      // *these copies carry this label now*, and a drawer where half of them already did is the
      // normal case.
      data: itemIds.flatMap((itemId) => add.map((tagId) => ({ itemId, tagId }))),
      skipDuplicates: true,
    });
  }
}

/** The submitted ids that really are this collection's tags, deduplicated, read through the bulk
 *  write's own client so they are checked **inside** the transaction it is about to write in rather
 *  than against the state before it. `collectionId` scopes every read here as it does everywhere
 *  else — a tag id from another collection is not a tag. */
async function validTagIdsWith(
  client: DbTransaction,
  collectionId: string,
  tagIds: string[]
): Promise<string[]> {
  const unique = [...new Set(tagIds)];
  if (unique.length === 0) return [];
  const rows = await client.tag.findMany({
    where: { collectionId, id: { in: unique } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * Order the tag rows a read model carries. The join tables have no order of their own, so this is
 * the one rule every surface reads them through — the same alphabetical order the dictionary is
 * listed in, so a chip line and the Settings list agree.
 */
export function orderTagSummaries(
  rows: { tag: { id: string; name: string; color: string | null } }[]
): TagSummary[] {
  return byName(rows.map((r) => toSummary(r.tag)));
}

/** The Prisma select every read model uses to carry a thing's tags. A tag is a name and a colour,
 *  and both are drawn on the chip, so they ride on the row rather than being looked up per chip the
 *  way a condition's colour is (#728) — there the row already carries the label and only the tint
 *  is resolved, while a tag chip with no dictionary yet loaded would have nothing to say at all. */
export const TAG_SUMMARY_SELECT = {
  select: { tag: { select: { id: true, name: true, color: true } } },
} as const;
