import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { listFacebookPostGroups } from "@/lib/facebook-posts";
import { getFacebookPlatform } from "@/lib/facebook";
import { FacebookPostsListPanel } from "./facebook-posts-list-panel";
import { Screen } from "@/app/screen";

// The list of Facebook posts (#1850) — the sidebar's Marketplaces → Facebook, beside the Allegro and
// Delcampe screens: what was put up in the groups, read back. A post is otherwise reached only through
// one of its lots. Every Facebook offer that went up is in a post, one posted alone in a post of one lot
// (#1989), and the Facebook offers not yet in one are listed above the posts. The static `posts`
// segment takes precedence over `[offerId]`.

export const metadata = { title: "Facebook posts" };

interface FacebookPostsPageProps {
  params: Promise<{ collectionSlug: string }>;
}

export default async function FacebookPostsPage({ params }: FacebookPostsPageProps) {
  const { collectionSlug } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  // The groups posts were made in, for the group filter — a handful, read once like the trades
  // list's catalog vendors.
  const groups = await listFacebookPostGroups(session.user.id, collection.id);
  // *New post…* (#2291) makes a post in one of its groups — offered while Facebook is switched on.
  const facebook = await getFacebookPlatform(session.user.id, collection.id);

  return (
    <Screen height="column">
      <h2
        style={{
          margin: "0 0 1.5rem",
          fontSize: "1.25rem",
          fontWeight: 600,
          color: "var(--color-text-primary)",
        }}
      >
        Facebook posts
      </h2>
      <FacebookPostsListPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        groups={groups}
        facebookPlatformId={facebook?.id ?? null}
      />
    </Screen>
  );
}
