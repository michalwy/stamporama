import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getLocations } from "@/lib/locations";
import { getPurchaseDetail } from "@/lib/lots";
import { intakeDocumentName } from "@/lib/purchase-kind";
import { formatEntityNo } from "@/lib/quick-jump";
import { signInPath } from "@/lib/sign-in-redirect";
import { Screen } from "@/app/screen";
import { SortSummarySheet } from "../sort-summary";

interface SortSummaryPageProps {
  params: Promise<{ collectionSlug: string; purchaseId: string }>;
  searchParams: Promise<{ thumbnails?: string }>;
}

export async function generateMetadata({ params }: SortSummaryPageProps): Promise<Metadata> {
  const { collectionSlug, purchaseId } = await params;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return {};
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) return {};
  const purchase = await getPurchaseDetail(session.user.id, collection.id, purchaseId);
  if (!purchase) return {};
  return { title: `Sort session — purchase ${formatEntityNo(purchase.purchaseNo)}` };
}

/**
 * The printable summary of a Sort mode session (#3026): the refs the session filled, grouped by
 * location, what it put on each and what each holds now, with a blank *Counted* box per ref — for
 * counting the strips straight after sorting. The session itself lives in the browser that sorted
 * (#3024), so the sheet is drawn there, from the same entry; the server supplies only the order's
 * name and the collection's locations.
 */
export default async function SortSummaryPage({ params, searchParams }: SortSummaryPageProps) {
  const { collectionSlug, purchaseId } = await params;
  const { thumbnails } = await searchParams;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const purchase = await getPurchaseDetail(session.user.id, collection.id, purchaseId);
  if (!purchase) notFound();

  const locations = await getLocations(session.user.id, collection.id);
  const no = formatEntityNo(purchase.purchaseNo);
  const name = intakeDocumentName(purchase);

  return (
    <Screen cap="sheet" className="print-sheet">
      <div className="no-print" style={{ marginBottom: "0.75rem" }}>
        <Link
          href={`/c/${collectionSlug}/purchases/${purchase.id}`}
          style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)", textDecoration: "none" }}
        >
          ← Purchase {no}
        </Link>
      </div>
      <SortSummarySheet
        collectionId={collection.id}
        purchaseId={purchase.id}
        purchaseLabel={name ? `purchase ${no}, ${name}` : `purchase ${no}`}
        locations={locations}
        initialThumbnails={thumbnails === "1"}
      />
    </Screen>
  );
}
