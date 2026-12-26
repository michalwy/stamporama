import "server-only";
import type { PostPhotoSettingsPatch } from "./facebook-post-photo-settings-rules";
import { collectionDb } from "./db-handles";
import { getLotGroupPhotoSettings, updateLotGroupPhotoSettings, type LotGroupPhotoSettings } from "./offer-lot-groups";
import { NotFoundError } from "./platform/not-found";

// A post's *Photo settings…* (#2032): every lot's photo settings changed in one go from the post's
// screen, while the post is not yet up. The post holds no settings of its own — each lot is an offer
// keeping its own, written exactly as its own dialog writes them (`updateOfferPhotoConfig`) — so a
// lot added later keeps whatever it had. Once the post is up its photos are the ones posted, and the
// dialog is refused. A proposal's lots are worked on the same way (#2313): the implementation is
// `offer-lot-groups.ts`, and this is the post's door into it. Pure rules in
// `facebook-post-photo-settings-rules.ts`.

/** What the post's dialog opens on. */
export type FacebookPostPhotoSettings = LotGroupPhotoSettings;

/** The post is the collection's, and the collection the owner's, or this throws. */
async function assertOwnPost(ownerId: string, collectionId: string, postId: string): Promise<void> {
  const found = await collectionDb(collectionId).facebookPost.count({
    where: { id: postId, collectionId, collection: { ownerId } },
  });
  if (found === 0) throw new NotFoundError("Post not found.");
}

/** Every lot's photo settings, as one dialog shows them: shared, or differing by lot. */
export async function getFacebookPostPhotoSettings(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<FacebookPostPhotoSettings> {
  await assertOwnPost(ownerId, collectionId, postId);
  return getLotGroupPhotoSettings(ownerId, collectionId, { kind: "post", id: postId });
}

/** Write the changed settings to every lot of the post; answers the lots whose settings changed. */
export async function updateFacebookPostPhotoSettings(
  ownerId: string,
  collectionId: string,
  postId: string,
  patch: PostPhotoSettingsPatch
): Promise<string[]> {
  await assertOwnPost(ownerId, collectionId, postId);
  return updateLotGroupPhotoSettings(ownerId, collectionId, { kind: "post", id: postId }, patch);
}
