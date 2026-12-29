import { cache } from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { formatEntityNo } from "@/lib/quick-jump";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getStampConditions } from "@/lib/conditions";
import { getCertificateStatuses } from "@/lib/certificate-statuses";
import { getCollectionAreas } from "@/lib/areas";
import { getLocations } from "@/lib/locations";
import { getIssueHeadersByIds, type IssueHeader } from "@/lib/issues";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { getPurchaseDetail, getPurchaseIssueIds } from "@/lib/lots";
import { listPackingSupplies } from "@/lib/packing-supplies";
import { getCarriers } from "@/lib/carriers";
import { listPostageStamps } from "@/lib/postage-stamps";
import { listPurchaseNotedStamps } from "@/lib/purchase-noted-stamps";
import { listPurchasePhotos } from "@/lib/photos";
import { RecordRecentVisit } from "@/app/c/[collectionSlug]/shared/record-recent-visit";
import { intakeDocumentName } from "@/lib/purchase-kind";
import { PurchaseDetailPanel } from "./purchase-detail-panel";
import { Screen } from "@/app/screen";

interface PurchaseDetailPageProps {
  params: Promise<{ collectionSlug: string; purchaseId: string }>;
}

/** The document, read once for the title and the screen. */
const readPurchase = cache(getPurchaseDetail);

/** The header of every issue the document has copies of, for the list grouped by issue: the copies
 * themselves stream into the lot cards (#172). */
async function readIssueHeaders(ownerId: string, collectionId: string, purchaseId: string) {
  const [issueIds, includeSpecialised] = await Promise.all([
    getPurchaseIssueIds(collectionId, purchaseId),
    readIncludeSpecialised(collectionId),
  ]);
  const found = await getIssueHeadersByIds(ownerId, collectionId, issueIds, includeSpecialised);
  return Object.fromEntries(found.map((h) => [h.id, h])) as Record<string, IssueHeader>;
}

export async function generateMetadata({
  params,
}: PurchaseDetailPageProps): Promise<Metadata> {
  const { collectionSlug, purchaseId } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return {};

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) return {};
  const purchase = await readPurchase(session.user.id, collection.id, purchaseId);
  if (!purchase) return {};

  const no = formatEntityNo(purchase.purchaseNo);
  if (purchase.kind === "opening_balance") return { title: `Opening balance ${no} — ${purchase.title}` };
  return { title: `Purchase ${no} — ${purchase.contactName ?? purchase.purchasedAt}` };
}

export default async function PurchaseDetailPage({ params }: PurchaseDetailPageProps) {
  const { collectionSlug, purchaseId } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const purchase = await readPurchase(session.user.id, collection.id, purchaseId);
  if (!purchase) notFound();

  const [
    conditions,
    certificateStatuses,
    areas,
    locations,
    packingSupplies,
    postageStamps,
    carriers,
    notedStamps,
    photos,
    issueHeaderById,
  ] = await Promise.all([
    getStampConditions(session.user.id, collection.id),
    getCertificateStatuses(session.user.id, collection.id),
    getCollectionAreas(session.user.id, collection.id),
    getLocations(session.user.id, collection.id),
    listPackingSupplies(session.user.id, collection.id),
    // What a postage line names (#3753), and the services a stamp without a printed value is worth.
    listPostageStamps(session.user.id, collection.id),
    getCarriers(session.user.id, collection.id),
    // The stamps the phone noted when it started this purchase (#2006).
    listPurchaseNotedStamps(session.user.id, collection.id, purchase.id),
    // Its photos (#2011): what was bought, as a whole.
    listPurchasePhotos(session.user.id, collection.id, purchase.id),
    readIssueHeaders(session.user.id, collection.id, purchase.id),
  ]);

  // Today at request time, the way the Purchases list page computes it (#120): the header dialog
  // this screen now opens (#752) takes it as the new-order date default, and an SSR clock read
  // inside a client component would disagree with the server's.
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Screen height="column">
      <RecordRecentVisit
        collectionId={collection.id}
        kind="purchase"
        id={purchase.id}
        href={`/c/${collectionSlug}/purchases/${purchase.id}`}
        // Who it was bought from is what a purchase is remembered by; the date tells two orders
        // from the same dealer apart. An opening balance is remembered by its title (#1323).
        label={intakeDocumentName(purchase) ?? "Purchase"}
        sublabel={purchase.purchasedAt}
      />
      <PurchaseDetailPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        // What this collection scans at (#598) — the scale the ruler and the perforation gauge in
        // the tile viewer convert with. One integer, loaded with the collection it belongs to.
        scanning={collection.scanning}
        today={today}
        purchase={purchase}
        issueHeaderById={issueHeaderById}
        areas={areas}
        locations={locations}
        conditions={conditions}
        certificateStatuses={certificateStatuses}
        packingSupplies={packingSupplies}
        postageStamps={postageStamps}
        carriers={carriers}
        notedStamps={notedStamps}
        photoIds={photos.map((p) => p.id)}
      />
    </Screen>
  );
}
