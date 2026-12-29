import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getCarriers } from "@/lib/carriers";
import { getSuppliesStock } from "@/lib/packing-supplies";
import { listPostagePurchases } from "@/lib/postage-stamps";
import { getPostageStampUse, listPastLetters } from "@/lib/sales/letters";
import { Screen } from "@/app/screen";
import { SuppliesPanel } from "./supplies-panel";

export const metadata = { title: "Packing supplies" };

interface SuppliesPageProps {
  params: Promise<{ collectionSlug: string }>;
}

// The packing supplies' stock (#1897, ADR-0068). The batches are written on their orders, the
// supplies named in Settings and what sales used (#1898) on the sales; what is used without a sale
// (#1900) is recorded here, so the screen is a client panel over the stock read on the server. **Every tab
// is read at once**, so switching between them asks nothing (`use-supplies-view.ts`, #3756).

export default async function SuppliesPage({ params }: SuppliesPageProps) {
  const { collectionSlug } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const [stock, postageStamps, postagePurchases, pastLetters, carriers] = await Promise.all([
    getSuppliesStock(session.user.id, collection.id),
    getPostageStampUse(session.user.id, collection.id),
    listPostagePurchases(session.user.id, collection.id),
    listPastLetters(session.user.id, collection.id),
    // What a postage stamp without a printed value can be worth (#3746).
    getCarriers(session.user.id, collection.id),
  ]);
  // Computed at request time, so a use's date defaults to today without the client's clock.
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Screen>
      <SuppliesPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        stock={stock}
        postageStamps={postageStamps}
        postagePurchases={postagePurchases}
        pastLetters={pastLetters}
        carriers={carriers}
        today={today}
      />
    </Screen>
  );
}
