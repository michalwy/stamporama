import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { aiActionsAvailable } from "@/lib/ai-suggestions/structured-call";
import { getPhotoRead, listPhotoReads } from "@/lib/ai-suggestions/photo-identify";
import { PhoneScreen } from "@/app/phone-screen";
import { PhoneIdentify } from "./phone-identify";

export const metadata = { title: "What stamp is this?" };

interface PhoneIdentifyPageProps {
  params: Promise<{ collectionSlug: string }>;
  searchParams: Promise<{ read?: string | string[] }>;
}

// **"What stamp is this?"** (#3267; ADR-0089 §13): a photo taken on the phone, cropped to the stamp,
// read by the AI into a shortlist with what the collection says of each stamp — held, the goals'
// mark, the catalogue value and open offers. The read shown is the page's `read`, so a reload (or
// the back gesture) shows it again. Offered only with an AI key saved and suggestions on.
export default async function PhoneIdentifyPage({ params, searchParams }: PhoneIdentifyPageProps) {
  const { collectionSlug } = await params;
  const { read } = await searchParams;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const available = await aiActionsAvailable(collection.id);
  const readId = typeof read === "string" ? read : null;
  const [current, earlier] = available
    ? await Promise.all([
        readId ? getPhotoRead(session.user.id, collection.id, readId) : Promise.resolve(null),
        listPhotoReads(session.user.id, collection.id),
      ])
    : [null, []];

  return (
    <PhoneScreen title="What stamp is this?" fullAppHref={`/c/${collectionSlug}/settings?tab=ai-suggestions`}>
      {available ? (
        <PhoneIdentify
          key={current?.id ?? "new"}
          collectionId={collection.id}
          collectionSlug={collectionSlug}
          initialRead={current}
          earlier={earlier}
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
