import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { aiActionsAvailable } from "@/lib/ai-suggestions/structured-call";
import { getLotCheck, listLotChecks } from "@/lib/ai-suggestions/lot-check";
import { getCollectionAreas } from "@/lib/areas";
import { getStampConditions } from "@/lib/conditions";
import { Screen } from "@/app/screen";
import { DeskLotCheck } from "./desk-lot-check";

export const metadata = { title: "Worth buying?" };

interface LotCheckPageProps {
  params: Promise<{ collectionSlug: string }>;
  searchParams: Promise<{ check?: string | string[] }>;
}

// **"Worth buying?" at the desk** (#3817; ADR-0089 §18): the phone's check, for a lot seen online. The check
// shown is the page's `check`, so the one made on the phone opens here too.
export default async function LotCheckPage({ params, searchParams }: LotCheckPageProps) {
  const { collectionSlug } = await params;
  const { check } = await searchParams;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  if (!(await aiActionsAvailable(collection.id))) {
    return (
      <Screen>
        <h2 style={{ margin: "0 0 1.5rem", fontSize: "1.25rem", fontWeight: 600, color: "var(--color-text-primary)" }}>Worth buying?</h2>
        <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
          This needs AI suggestions: add an API key and switch them on under{" "}
          <Link href={`/c/${collectionSlug}/settings?tab=ai-suggestions`} style={{ color: "var(--color-accent)" }}>
            Settings → AI suggestions
          </Link>
          .
        </p>
      </Screen>
    );
  }
  const [current, earlier, conditions, areas] = await Promise.all([
    typeof check === "string" ? getLotCheck(session.user.id, collection.id, check) : null,
    listLotChecks(session.user.id, collection.id),
    getStampConditions(session.user.id, collection.id),
    getCollectionAreas(session.user.id, collection.id),
  ]);
  return (
    <DeskLotCheck
      collectionId={collection.id}
      collectionSlug={collectionSlug}
      initial={current}
      earlier={earlier}
      conditions={conditions.map(({ id, name, abbreviation }) => ({ id, name, abbreviation }))}
      areas={areas}
      // Worked out here, so the purchase's form does not read the clock while it is drawn.
      today={new Date().toISOString().slice(0, 10)}
    />
  );
}
