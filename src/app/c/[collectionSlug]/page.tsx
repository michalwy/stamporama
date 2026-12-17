import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getCollectionAreas } from "@/lib/areas";
import { getOverviewAreaIds } from "@/lib/overview-areas";
import { OverviewPanel } from "./overview-panel";
import { Screen } from "@/app/screen";

export const metadata = { title: "Overview" };

interface CollectionPageProps {
  params: Promise<{ collectionSlug: string }>;
}

// The collection's Overview (#649; decided in #397): a financial and progress picture, replacing
// the placeholder this route shipped as. The figures are client queries — the shell renders at
// once and each section loads on its own.
export default async function CollectionPage({ params }: CollectionPageProps) {
  const { collectionSlug } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  // The area tree and the saved choice for the breakdown control (#1330); the figures stay queries.
  const [areas, overviewAreaIds] = await Promise.all([
    getCollectionAreas(session.user.id, collection.id),
    getOverviewAreaIds(session.user.id, collection.id),
  ]);

  return (
    <Screen>
      <h2
        style={{
          margin: "0 0 1.5rem",
          fontSize: "1.25rem",
          fontWeight: 600,
          color: "var(--color-text-primary)",
        }}
      >
        Overview
      </h2>
      <OverviewPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        areas={areas}
        initialAreaIds={overviewAreaIds}
      />
    </Screen>
  );
}
