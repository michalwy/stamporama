import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getLocations } from "@/lib/locations";
import { getRefSchemes } from "@/lib/ref-schemes";
import { LocationsPanel } from "./locations-panel";
import { Screen } from "@/app/screen";

export const metadata = { title: "Locations" };

interface LocationsPageProps {
  params: Promise<{ collectionSlug: string }>;
}

export default async function LocationsPage({ params }: LocationsPageProps) {
  const { collectionSlug } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const [locations, refSchemes] = await Promise.all([
    getLocations(session.user.id, collection.id),
    getRefSchemes(session.user.id, collection.id),
  ]);

  return (
    <Screen>
      <h2
        style={{
          margin: "0 0 0.5rem",
          fontSize: "1.25rem",
          fontWeight: 600,
          color: "var(--color-text-primary)",
        }}
      >
        Locations
      </h2>
      <p
        style={{
          margin: "0 0 1.5rem",
          fontSize: "0.9375rem",
          color: "var(--color-text-muted)",
          maxWidth: "42rem",
          lineHeight: 1.6,
        }}
      >
        Where your copies physically live — cabinets, stockbooks, albums, boxes. Nest
        them however your storage is organized; mark the ones that actually hold copies
        as assignable, then file inventory copies into them.
      </p>
      <LocationsPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        initialLocations={locations}
        refSchemes={refSchemes.map(({ id, name, stripsPerPage, cardCount }) => ({
          id,
          name,
          stripsPerPage,
          cardCount,
        }))}
      />
    </Screen>
  );
}
