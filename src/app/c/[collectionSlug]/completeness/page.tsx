import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getCollectionAreas } from "@/lib/areas";
import { CompletenessPanel } from "./completeness-panel";
import { Screen } from "@/app/screen";

export const metadata = { title: "Completeness" };

interface CompletenessPageProps {
  params: Promise<{ collectionSlug: string }>;
}

/**
 * How complete a collecting goal is (#3146) — the goal, or one of its lines, counted by the goal's
 * own rules, with each incomplete checklist's gap. Completeness exists only for goals (the owner,
 * 2026-12-13): an area no goal covers has none.
 */
export default async function CompletenessPage({ params }: CompletenessPageProps) {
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
        Completeness
      </h2>
      <CompletenessPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        areas={areas}
      />
    </Screen>
  );
}
