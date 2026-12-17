import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getCollectionAreas } from "@/lib/areas";
import { ListingPanel } from "./listing-panel";
import { Screen } from "@/app/screen";

// The Listing screen (#2811): Prepare (#1894) and Bulk listing (#322) as one — the offers on their way
// to being posted, Preparing and Ready, priced, readied and listed in one sitting. It took over Bulk
// listing's address, so bookmarks to it still land here; `/offers/prepare` redirects. The static
// `listing` segment takes precedence over `[offerId]`, so no offer can be shadowed by it.

export const metadata = { title: "Listing" };

interface ListingPageProps {
  params: Promise<{ collectionSlug: string }>;
}

export default async function ListingPage({ params }: ListingPageProps) {
  const { collectionSlug } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const areas = await getCollectionAreas(session.user.id, collection.id);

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
        Listing
      </h2>
      <ListingPanel collectionId={collection.id} collectionSlug={collectionSlug} areas={areas} />
    </Screen>
  );
}
