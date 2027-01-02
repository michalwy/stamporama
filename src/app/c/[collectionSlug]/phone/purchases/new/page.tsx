import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getLotCheck } from "@/lib/ai-suggestions/lot-check";
import { boughtLot } from "@/lib/ai-suggestions/lot-check-view";
import { phonePurchasePath } from "@/lib/phone";
import { PHONE_PURCHASE_STAMP_LIMIT } from "@/lib/phone-purchase-rules";
import { PhoneScreen } from "@/app/phone-screen";
import { PhonePurchaseForm } from "./phone-purchase-form";

export const metadata = { title: "Start a purchase" };

interface PhonePurchaseNewPageProps {
  params: Promise<{ collectionSlug: string }>;
  searchParams: Promise<{ lot?: string | string[] }>;
}

// Starting a purchase on the phone (#2006, ADR-0072 §5): seller, amount and currency, date, and
// optionally the stamps bought and a description — completed at the desk. *Full app* goes to the
// desk's purchase list, where it will be marked. From *Worth buying?* (#3816) it comes with `lot`, the check
// it was: its price, its stamps and its photos are filled in.
export default async function PhonePurchaseNewPage({ params, searchParams }: PhonePurchaseNewPageProps) {
  const { collectionSlug } = await params;
  const { lot: lotId } = await searchParams;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const check = typeof lotId === "string" ? await getLotCheck(session.user.id, collection.id, lotId) : null;
  if (check?.purchaseId) redirect(phonePurchasePath(collectionSlug, check.purchaseId));

  // Today on the server, as the desk's purchase dialog takes it — a client clock read during the
  // server render would disagree with it.
  const today = new Date().toISOString().slice(0, 10);

  return (
    <PhoneScreen title="Start a purchase" fullAppHref={`/c/${collectionSlug}/purchases`}>
      <PhonePurchaseForm
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        baseCurrency={collection.baseCurrency}
        today={today}
        lot={check ? boughtLot(check, PHONE_PURCHASE_STAMP_LIMIT) : null}
      />
    </PhoneScreen>
  );
}
