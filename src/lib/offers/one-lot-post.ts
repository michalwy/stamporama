import "server-only";
import type { DbTransaction } from "../db";
import { collectionDb, forEachNotClosed, instanceTaskDb } from "../db-handles";
import { makeOfferLabeller, type OfferLabeller } from "../offer-labels";
import { allocateEntityNumber } from "../platform/entity-numbers";
import { OFFER_SETS_ORDER_BY, OFFER_SETS_SELECT } from "./set-rows";

// The Facebook post of one lot (#2116): an offer in no post is given a post of its own, and that
// post's title follows the offer's (#2068). Split out of `offers.ts` (#3303).

/**
 * Give a Facebook offer in no post its post of one lot (#2116, amending #1989 and ADR-0061 §2): every
 * Facebook offer is in a post from the moment it is made, so a post of one lot and a post of several
 * differ only in their templates — the same screen, number, title, moves and placeholders. Titled
 * with the offer's own title (#2068) and following it (`syncFollowingPostTitles`) until the post is
 * renamed by hand or gains a second lot. Run on creation, on a move onto Facebook, and on every move
 * up as a safety net. A no-op for an offer already in a post and off Facebook.
 */
export async function placeInOneLotFacebookPost(
  collectionId: string,
  offerId: string
): Promise<void> {
  const titles = await readOfferPostTitles(collectionId, [offerId]);
  await collectionDb(collectionId).$transaction(async (tx) => {
    const offer = await tx.offer.findUnique({
      where: { id: offerId, collectionId },
      select: { collectionId: true, facebookGroupId: true, facebookPostId: true },
    });
    if (!offer?.facebookGroupId || offer.facebookPostId) return;
    await writePostOfOne(tx, { id: offerId, ...offer, facebookGroupId: offer.facebookGroupId }, titles.get(offerId) ?? null);
  });
}

/** Lot 1 of a new post of one in the offer's group, inside the caller's transaction (#2116): numbered
 *  from the collection's counter, titled `title` — the offer's, read by the caller through
 *  `readOfferPostTitles` — and following the offer's title from then on. The offer must be in no post. */
export async function writePostOfOne(
  tx: DbTransaction,
  offer: { id: string; collectionId: string; facebookGroupId: string },
  title: string | null
): Promise<string> {
  const postNo = await allocateEntityNumber(tx, offer.collectionId, "facebookPost");
  const post = await tx.facebookPost.create({
    data: { collectionId: offer.collectionId, postNo, groupId: offer.facebookGroupId, title, titleFollowsOffer: true },
    select: { id: true },
  });
  await tx.offer.update({ where: { id: offer.id }, data: { facebookPostId: post.id, facebookLotNo: 1 } });
  return post.id;
}

/**
 * Bring the title of every post of one that follows its offer's (#2116) back in step with that
 * offer's title — after anything that can change it: its stored title (`patchOffer`), its generated
 * texts (`syncGeneratedTexts`, which every change to its sets runs), and at boot, through
 * {@link syncEveryFollowingPostTitle}, for what changed out of sight (an area renamed under a derived
 * label) and for the posts the migration made. `offerIds`
 * narrows it to those offers' posts; omitted, every following post. An offer with no title leaves its
 * post untitled (#1692). Returns how many titles it changed.
 */
export async function syncFollowingPostTitles(
  collectionId: string,
  offerIds?: readonly string[]
): Promise<number> {
  if (offerIds?.length === 0) return 0;
  const posts = await collectionDb(collectionId).facebookPost.findMany({
    where: { titleFollowsOffer: true, ...(offerIds ? { lots: { some: { id: { in: [...offerIds] } } } } : {}) },
    select: { id: true, title: true, lots: { select: { id: true }, take: 2 } },
  });
  const ofOne = posts.filter((p) => p.lots.length === 1);
  if (ofOne.length === 0) return 0;
  const titles = await readOfferPostTitles(collectionId, ofOne.map((p) => p.lots[0].id));
  let changed = 0;
  for (const post of ofOne) {
    const title = titles.get(post.lots[0].id) ?? null;
    if (title === post.title) continue;
    const { count } = await collectionDb(collectionId).facebookPost.updateMany({
      where: { id: post.id, collectionId, titleFollowsOffer: true },
      data: { title },
    });
    changed += count;
  }
  return changed;
}

/** {@link syncFollowingPostTitles} for every collection, one at a time: what the start of the app runs. */
export async function syncEveryFollowingPostTitle(): Promise<number> {
  const collections = await instanceTaskDb("background_work").collection.findMany({ select: { id: true } });
  let changed = 0;
  await forEachNotClosed(collections, async ({ id }) => {
    changed += await syncFollowingPostTitles(id);
  });
  return changed;
}

/**
 * The title a post of one offer takes from it (#2068): the offer's display title — its stored title,
 * else the label derived from its sets — the reading the post's kit names the lot by. Keyed by offer
 * id; an offer with neither is left out, so its post stays untitled rather than take a stand-in
 * (#1692). The area tree is read only for a collection holding an offer with no stored title.
 */
export async function readOfferPostTitles(
  collectionId: string,
  offerIds: readonly string[]
): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  if (offerIds.length === 0) return titles;
  const rows = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: [...offerIds] }, collectionId },
    select: {
      id: true,
      collectionId: true,
      name: true,
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const labellers = new Map<string, OfferLabeller>();
  for (const row of rows) {
    const name = row.name?.trim();
    if (name) {
      titles.set(row.id, name);
      continue;
    }
    if (row.sets.length === 0) continue;
    let labeller = labellers.get(row.collectionId);
    if (!labeller) {
      labeller = await makeOfferLabeller(row.collectionId);
      labellers.set(row.collectionId, labeller);
    }
    const label = labeller.offer(row.sets).trim();
    if (label) titles.set(row.id, label);
  }
  return titles;
}
