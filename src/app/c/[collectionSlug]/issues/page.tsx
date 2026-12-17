import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getCollectionAreas } from "@/lib/areas";
import { IssuesListPanel } from "./issues-list-panel";
import { Screen } from "@/app/screen";

export const metadata = { title: "Issues" };

interface IssuesPageProps {
  params: Promise<{ collectionSlug: string }>;
}

export default async function IssuesPage({ params }: IssuesPageProps) {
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
        Issues
      </h2>
      <IssuesListPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        areas={areas}
        baseCurrency={collection.baseCurrency}
      />
    </Screen>
  );
}
