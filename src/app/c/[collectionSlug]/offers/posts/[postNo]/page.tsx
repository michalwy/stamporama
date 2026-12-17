import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { findFacebookPostId } from "@/lib/facebook-posts";
import { parseFacebookPostNo } from "@/lib/facebook-post-rules";
import { FacebookPostPanel } from "./facebook-post-panel";
import { Screen } from "@/app/screen";
import { getCollectionAreas } from "@/lib/areas";
import { getLocations } from "@/lib/locations";
import { getStampConditions } from "@/lib/conditions";
import { getCertificateStatuses } from "@/lib/certificate-statuses";

// A multi-lot Facebook post's own screen (#1842): every lot with its state, the post kit and the moves
// the post makes as one. Under the list of posts (#1850), so the sidebar's Marketplaces → Facebook entry
// is the one lit here, as Allegro's is on its worklist — addressed by the post's short number, the one *Post #N · lot M* names on each lot's row. The static `posts`
// segment takes precedence over `[offerId]`, so no offer can be shadowed by it.

interface FacebookPostPageProps {
  params: Promise<{ collectionSlug: string; postNo: string }>;
}

export async function generateMetadata({ params }: FacebookPostPageProps) {
  const { postNo } = await params;
  return { title: `Post #${postNo}` };
}

export default async function FacebookPostPage({ params }: FacebookPostPageProps) {
  const { collectionSlug, postNo: rawPostNo } = await params;
  const postNo = parseFacebookPostNo(rawPostNo);
  if (postNo === undefined) notFound();

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const [postId, areas, locations, conditions, certificateStatuses] = await Promise.all([
    findFacebookPostId(session.user.id, collection.id, postNo),
    // The catalogue chips of *Fill catalogue values* (#2220), drawn from the areas' vendor maps.
    getCollectionAreas(session.user.id, collection.id),
    // *New lot…*'s copy picker and new-item form (#2291).
    getLocations(session.user.id, collection.id),
    getStampConditions(session.user.id, collection.id),
    getCertificateStatuses(session.user.id, collection.id),
  ]);
  if (!postId) notFound();

  // "Today" at request time, for *Sell*'s new-sale step — as the offer screen passes it.
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Screen height="column">
      <FacebookPostPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        baseCurrency={collection.baseCurrency}
        areas={areas}
        locations={locations}
        conditions={conditions}
        certificateStatuses={certificateStatuses}
        postId={postId}
        today={today}
      />
    </Screen>
  );
}
