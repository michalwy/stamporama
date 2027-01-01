import { cache } from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getSaleDetail, getSaleIssueIds } from "@/lib/sales/sale-core";
import { getCollectionAreas } from "@/lib/areas";
import { getLocations } from "@/lib/locations";
import { getIssueHeadersByIds, type IssueHeader } from "@/lib/issues";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { getCarriers } from "@/lib/carriers";
import { listPackingSuppliesOnHand } from "@/lib/packing-supplies";
import { listPostageStamps } from "@/lib/postage-stamps";
import { readEnvelopeSettings } from "@/lib/envelope-settings";
import { readSuppliesOnSale } from "@/lib/sales/packing-cards";
import { readSaleBuyerMessage } from "@/lib/sale-buyer-message";
import { listSaleAttachments } from "@/lib/sale-attachments";
import { formatEntityNo } from "@/lib/quick-jump";
import { RecordRecentVisit } from "@/app/c/[collectionSlug]/shared/record-recent-visit";
import { SaleDetailPanel } from "./sale-detail-panel";
import { CancelledSaleView } from "./cancelled-sale-view";
import { isSaleCancelled } from "@/lib/sale-status";
import { Screen } from "@/app/screen";

interface SaleDetailPageProps {
  params: Promise<{ collectionSlug: string; saleId: string }>;
}

/** The sale, read once for the title and the screen: it can value a whole open lot (#3772). */
const readSale = cache(getSaleDetail);

export async function generateMetadata({ params }: SaleDetailPageProps): Promise<Metadata> {
  const { collectionSlug, saleId } = await params;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return {};
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) return {};
  const sale = await readSale(session.user.id, collection.id, saleId);
  if (!sale) return {};
  return { title: `Sale ${formatEntityNo(sale.saleNo)} — ${sale.platformName}` };
}

export default async function SaleDetailPage({ params }: SaleDetailPageProps) {
  const { collectionSlug, saleId } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const sale = await readSale(session.user.id, collection.id, saleId);
  if (!sale) notFound();

  // Supporting data for the sold-unit copy rows (packing view). Copies themselves stream in per
  // unit via client queries, so the page only preloads the small, shared lookups.
  const [areas, locations, issueIds, carriers, packingSupplies, buyerMessage, attachments, envelopeSettings, suppliesOnSale, postageStamps] = await Promise.all([
    getCollectionAreas(session.user.id, collection.id),
    getLocations(session.user.id, collection.id),
    getSaleIssueIds(collection.id, saleId),
    // Short list, and the shipment dialog needs it the moment the header renders (#491).
    getCarriers(session.user.id, collection.id),
    // What the parcel's supply lines can name (#1898) — a short dictionary, with what is on hand
    // (#2229).
    listPackingSuppliesOnHand(session.user.id, collection.id),
    // Rendered on every load (#1815), so it is the sale as it stands after any edit's refresh.
    readSaleBuyerMessage(session.user.id, collection.id, saleId),
    // The sale's own files (#2198) — shipment photos, receipts; a handful.
    listSaleAttachments(session.user.id, collection.id, saleId),
    // What the *Envelope* dialog prints with (#3722), and whether the sale has its envelope already.
    readEnvelopeSettings(session.user.id, collection.id),
    readSuppliesOnSale(session.user.id, collection.id, saleId),
    // What the *Franking* card suggests from (#3746): a short list.
    listPostageStamps(session.user.id, collection.id),
  ]);
  const issueHeaders = await getIssueHeadersByIds(
    session.user.id,
    collection.id,
    issueIds,
    await readIncludeSpecialised(collection.id)
  );
  const issueHeaderById: Record<string, IssueHeader> = {};
  for (const h of issueHeaders) issueHeaderById[h.id] = h;

  return (
    <Screen height="column">
      <RecordRecentVisit
        collectionId={collection.id}
        kind="sale"
        id={sale.id}
        href={`/c/${collectionSlug}/sales/${sale.id}`}
        label={`Sale ${formatEntityNo(sale.saleNo)}`}
        sublabel={sale.buyerName ?? sale.platformName}
      />
      {/* A cancelled sale is a record (#2500): its own read-only screen, not the editor. */}
      {isSaleCancelled(sale.status) ? (
        <CancelledSaleView collectionId={collection.id} sale={sale} attachments={attachments ?? []} />
      ) : (
        <SaleDetailPanel
          collectionId={collection.id}
          sale={sale}
          carriers={carriers}
          packingSupplies={packingSupplies}
          envelopeSettings={envelopeSettings}
          suppliesOnSale={suppliesOnSale}
          postageStamps={postageStamps}
          buyerMessage={buyerMessage}
          areas={areas}
          locations={locations}
          issueHeaderById={issueHeaderById}
          attachments={attachments ?? []}
        />
      )}
    </Screen>
  );
}
