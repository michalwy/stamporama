import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getCollectionAreas } from "@/lib/areas";
import { Screen } from "@/app/screen";
import { GoalsPanel } from "./goals-panel";

export const metadata = { title: "Collecting goals" };

interface GoalsPageProps {
  params: Promise<{ collectionSlug: string }>;
}

/**
 * What is collected, and to what standard (#3125; ADR-0087): the collecting goals — each a range of
 * the catalogue (areas, years, kinds of checklist), the condition priorities its copies are ranked
 * by and the certificates asked for by value. This screen defines them; what they say about a copy
 * is read on other screens.
 */
export default async function GoalsPage({ params }: GoalsPageProps) {
  const { collectionSlug } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const areas = await getCollectionAreas(session.user.id, collection.id);

  return (
    <Screen height="flow">
      <GoalsPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        baseCurrency={collection.baseCurrency}
        areas={areas}
      />
    </Screen>
  );
}
