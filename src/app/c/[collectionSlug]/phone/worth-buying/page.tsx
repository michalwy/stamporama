import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { aiActionsAvailable } from "@/lib/ai-suggestions/structured-call";
import { getLotCheck, listLotChecks } from "@/lib/ai-suggestions/lot-check";
import { getStampConditions } from "@/lib/conditions";
import { PhoneScreen } from "@/app/phone-screen";
import { PhoneLotCheck } from "./phone-lot-check";

export const metadata = { title: "Worth buying?" };

interface PhoneLotCheckPageProps {
  params: Promise<{ collectionSlug: string }>;
  searchParams: Promise<{ check?: string | string[] }>;
}

// **"Worth buying?"** (#3816; ADR-0089 §18): photos of a lot at a fair, each of its stamps held against the
// collection and its goals, and the price asked against what they are worth. The check shown is the page's
// `check`, so a reload (or coming back from a stamp) shows it again. Offered only with an AI key saved and
// suggestions on.
export default async function PhoneLotCheckPage({ params, searchParams }: PhoneLotCheckPageProps) {
  const { collectionSlug } = await params;
  const { check } = await searchParams;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const available = await aiActionsAvailable(collection.id);
  const checkId = typeof check === "string" ? check : null;
  const [current, earlier, conditions] = available
    ? await Promise.all([
        checkId ? getLotCheck(session.user.id, collection.id, checkId) : null,
        listLotChecks(session.user.id, collection.id),
        getStampConditions(session.user.id, collection.id),
      ])
    : [null, [], []];

  const atTheDesk = `/c/${collectionSlug}/worth-buying`;
  return (
    <PhoneScreen title="Worth buying?" fullAppHref={current ? `${atTheDesk}?check=${current.id}` : atTheDesk}>
      {available ? (
        <PhoneLotCheck
          collectionId={collection.id}
          collectionSlug={collectionSlug}
          initial={current}
          earlier={earlier}
          conditions={conditions.map(({ id, name, abbreviation }) => ({ id, name, abbreviation }))}
        />
      ) : (
        <p style={{ margin: 0, fontSize: "0.9375rem", color: "var(--color-text-muted)" }}>
          This needs AI suggestions: add an API key and switch them on in the full app, under Settings → AI
          suggestions.
        </p>
      )}
    </PhoneScreen>
  );
}
