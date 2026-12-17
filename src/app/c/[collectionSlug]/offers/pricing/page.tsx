import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { Screen } from "@/app/screen";
import { PricingStrategiesPanel } from "./pricing-strategies-panel";

// Pricing strategies (#2952; ADR-0085): where the collector builds the rules that price an offer —
// saved under a name, tried on a real offer before anything is run. The Listing screen runs them
// (#2953). The static `pricing` segment takes precedence over `[offerId]`, as `listing` does, so no
// offer can be shadowed by it.

export const metadata = { title: "Pricing strategies" };

interface PricingStrategiesPageProps {
  params: Promise<{ collectionSlug: string }>;
}

export default async function PricingStrategiesPage({ params }: PricingStrategiesPageProps) {
  const { collectionSlug } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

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
        Pricing strategies
      </h2>
      <PricingStrategiesPanel collectionId={collection.id} />
    </Screen>
  );
}
