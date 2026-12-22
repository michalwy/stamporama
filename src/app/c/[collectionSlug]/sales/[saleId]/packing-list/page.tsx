import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getSaleDetail, listSaleCopies } from "@/lib/sales/sale-core";
import { packingLookAlikes } from "@/lib/sales/packing-look-alikes";
import { getCollectionAreas } from "@/lib/areas";
import { getLocations } from "@/lib/locations";
import { getStampFormats } from "@/lib/stamp-formats";
import { getStampIssueFormats } from "@/lib/stamp-issue-formats";
import { buildAreaVendorMaps } from "@/lib/area-vendor";
import { loadIssuePrefixMap } from "@/lib/issue-prefix";
import {
  buildPackingList,
  packingFormatSummary,
  packingLocationLegend,
  packingSetOrder,
  salePackingCopiesLabel,
  type PackingLegendEntry,
  type PackingSet,
} from "@/lib/packing-list";
import { formatEntityNo } from "@/lib/quick-jump";
import { saleLinePackingHeading } from "@/lib/sale-line-name";
import { saleStatusMeta } from "../../sale-status";
import { PrintButton } from "@/app/c/[collectionSlug]/shared/print-button";
import { SalePackingSheet } from "./sale-packing-sheet";
import { SalePrintFooter } from "../sale-print-footer";
import { Icon } from "@/app/icons";
import { Screen } from "@/app/screen";

interface PackingListPageProps {
  params: Promise<{ collectionSlug: string; saleId: string }>;
}

export async function generateMetadata({ params }: PackingListPageProps): Promise<Metadata> {
  const { collectionSlug, saleId } = await params;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return {};
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) return {};
  const sale = await getSaleDetail(session.user.id, collection.id, saleId);
  if (!sale) return {};
  return { title: `Packing list ${formatEntityNo(sale.saleNo)} — ${sale.platformName}` };
}

/** The sale date is a **calendar date**, not an instant (`soldAt` is `@db.Date`, read back as UTC
 * midnight), so it is printed off the UTC fields exactly as stored — reading it through a zone is
 * what would move it a day. The generated *timestamp* is a real instant and belongs to the
 * collector's zone instead; that one is `GeneratedAt` (#503). */
function formatDate(d: Date): string {
  return new Date(d).toISOString().slice(0, 10);
}

/**
 * Printable packing list for a sale (#330): the sold copies as a paper checklist, sectioned by
 * storage location so the sheet is a walk-order through the shelves — or by sold set (#2187), so a
 * parcel of several sets is packed with its sets apart — or not divided at all (#2838). The free
 * extras are a section of their own, last, on every one of them, and the rows inside a section read
 * in the order the collector picks. Everything is server-rendered — no filters,
 * no lazy loading — because the artifact is the printout; the interactive packing view lives on the
 * sale detail screen. All three divisions are built here and the sheet's switch only picks one, so
 * switching is not a round trip. App chrome (`.no-print`) drops out on paper.
 *
 * Locations print as their full codes (#2192, #2235): the sheet goes into the parcel, and the paths
 * are the collector's own storage names. They are explained by a legend shown above the sheet and
 * printed on its own (`PrintButton`'s `part`), never with the sheet.
 */
export default async function PackingListPage({ params }: PackingListPageProps) {
  const { collectionSlug, saleId } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const sale = await getSaleDetail(session.user.id, collection.id, saleId);
  if (!sale) notFound();

  const [areas, issuePrefixes, locations, saleCopies, issueFormats, formats] = await Promise.all([
    getCollectionAreas(session.user.id, collection.id),
    loadIssuePrefixMap(collection.id),
    getLocations(session.user.id, collection.id),
    listSaleCopies(session.user.id, collection.id, saleId),
    getStampIssueFormats(session.user.id, collection.id),
    getStampFormats(session.user.id, collection.id),
  ]);

  const maps = buildAreaVendorMaps(areas, issuePrefixes);
  // Other copies of the same stamp left on a copy's ref (#3383): the pieces not to pull by mistake.
  const lookAlikes = await packingLookAlikes(collection.id, saleCopies);
  const copies = saleCopies.map((c) => ({ ...c, lookAlikes: lookAlikes.get(c.id) ?? [] }));
  // The free extras (#2408) are a section of their own on every division (#2838), printed last.
  const list = buildPackingList(copies, areas, locations, maps, { locationLabel: "code", freeExtrasApart: true });
  const undivided = buildPackingList(copies, areas, locations, maps, {
    grouping: "none",
    locationLabel: "code",
    freeExtrasApart: true,
  });
  const legend = packingLocationLegend(copies, locations);
  // The parcel's pieces by issue format (#2571), over every copy of the sale.
  const formatSummary = packingFormatSummary(
    copies,
    issueFormats.map((f) => f.id),
    new Map(formats.map((f) => [f.id, f.pieceKind]))
  );
  // Each set named as the sale screen names its line (#2189): the offer and its title, the set's
  // numbers under it, the price — but without which of the offer's sets it is (#2593).
  const positions = packingSetOrder(sale.lines);
  const sets = new Map<string, PackingSet>(
    sale.lines.map((line) => [
      line.id,
      {
        id: line.id,
        title: saleLinePackingHeading(line.name),
        numbers: line.name.numbers,
        onNoOffer: line.offerSetId === null,
        freeExtra: line.freeExtra,
        price: line.freeExtra ? "free" : `${line.price} ${sale.currency}`,
        position: positions.get(line.id) ?? 0,
      },
    ])
  );
  const bySet = buildPackingList(
    copies.map((c) => ({ ...c, set: sets.get(c.saleLineId) ?? null })),
    areas,
    locations,
    maps,
    { grouping: "set", locationLabel: "code", freeExtrasApart: true }
  );
  const status = saleStatusMeta(sale.status);
  // Free extras (#2408) are a line, but not a set the buyer bought: the header counts their copies
  // apart (#2420 puts them all on one line), as a part of the total (#2573). Counted off the sheet's
  // own divisions, so the parts add up to the total it prints.
  const freeLines = sale.lines.filter((l) => l.freeExtra);
  const freeExtras = bySet.groups.reduce((n, g) => n + g.rows.filter((r) => r.freeExtra).length, 0);
  const soldSets = sale.lines.length - freeLines.length;

  return (
    <Screen cap="sheet" className="print-sheet">
      {/* Screen-only controls */}
      <div
        className="no-print"
        style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginBottom: "1.25rem" }}
      >
        <Link
          href={`/c/${collectionSlug}/sales/${saleId}`}
          style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)", textDecoration: "none" }}
        >
          ← Sale {formatEntityNo(sale.saleNo)}
        </Link>
        {/* Browsers won't render CSS page numbers, but their own print header/footer does — so
            point at it rather than pretend the sheet can number its pages itself. */}
        <span style={{ marginLeft: "auto", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          For page numbers, enable “Headers and footers” in the print dialog.
        </span>
        {legend.length > 0 && (
          <PrintButton
            part={{
              label: "Print legend",
              documentTitle: `Location legend ${formatEntityNo(sale.saleNo)}`,
            }}
          />
        )}
        <PrintButton />
      </div>

      <LocationLegend saleNo={sale.saleNo} soldAt={sale.soldAt} entries={legend} />

      {/* Sheet header — who and what this parcel is */}
      <header style={{ borderBottom: "2px solid var(--color-border-strong)", paddingBottom: "0.75rem" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: "0.75rem", flexWrap: "wrap" }}>
          {/* The sale's own number (#432) rides in the title (#474): it is this collection's name
              for the transaction, so it identifies the sheet before anything else on it — and it is
              the reference quoted back on paper. `Order` below is the *marketplace's* number, which
              is a different thing and stays where it was. */}
          <h1 style={{ margin: 0, fontSize: "1.375rem", fontWeight: 700, color: "var(--color-text-primary)" }}>
            Packing list {formatEntityNo(sale.saleNo)}
          </h1>
          <span style={{ fontSize: "1rem", color: "var(--color-text-secondary)" }}>
            {sale.platformName}
            {sale.buyerName ? ` — ${sale.buyerName}` : ""}
          </span>
        </div>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.375rem 1.5rem",
            margin: "0.625rem 0 0",
            fontSize: "0.8125rem",
            color: "var(--color-text-secondary)",
          }}
        >
          <Meta label="Sold" value={formatDate(sale.soldAt)} />
          {sale.externalRef && <Meta label="Order" value={sale.externalRef} />}
          <Meta label="Buyer" value={sale.buyerName ?? "unknown"} />
          {/* How the parcel goes out (#468) — printed only when the buyer's choice is recorded,
              since an empty "Shipping: —" tells the packer nothing they can act on. It sits beside
              the buyer because it is the other half of "where this parcel is going". */}
          {sale.shippingOptionName && <Meta label="Shipping" value={sale.shippingOptionName} />}
          <Meta label="Status" value={status.label} />
          <Meta
            label="Copies"
            value={salePackingCopiesLabel(list.totalCopies, soldSets, freeExtras)}
          />
          <Meta label="Packed" value={`${list.packedCopies} of ${list.totalCopies}`} />
          {/* Found missing at the packing table (#3162); each such row says MISSING too. */}
          {sale.missingItemCount > 0 && <Meta label="Missing" value={String(sale.missingItemCount)} />}
        </div>
      </header>

      <SalePackingSheet
        collectionId={collection.id}
        byLocation={list}
        bySet={bySet}
        undivided={undivided}
        formatSummary={formatSummary}
      />

      {/* The legend closes the document — it is read once, after the last row, so it stays in the
          flow rather than repeating at the foot of every page. */}
      <footer
        style={{
          marginTop: "1.5rem",
          paddingTop: "0.625rem",
          borderTop: "1px solid var(--color-border)",
          fontSize: "0.6875rem",
          color: "var(--color-text-muted)",
        }}
      >
        A ticked box (<Icon name="check" size="xs" />) is a copy already marked packed in Stamporama; empty boxes are for ticking
        by hand as you pack.
      </footer>

      <SalePrintFooter sale={sale} copyCount={list.totalCopies} collectionName={collection.name} />
    </Screen>
  );
}

/** What the sheet's location codes stand for (#2192) — the collector's, kept out of the parcel. On
 *  screen it sits above the sheet; on paper it is a page of its own (`.print-part`), headed so it
 *  can be matched to its packing list. */
function LocationLegend({
  saleNo,
  soldAt,
  entries,
}: {
  saleNo: number;
  soldAt: Date;
  entries: PackingLegendEntry[];
}) {
  if (entries.length === 0) return null;
  return (
    <section
      className="print-part"
      style={{
        marginBottom: "1.25rem",
        padding: "0.75rem 1rem",
        border: "1px solid var(--color-border)",
        borderRadius: "0.5rem",
      }}
    >
      <h2
        style={{
          margin: "0 0 0.5rem",
          display: "flex",
          alignItems: "baseline",
          gap: "0.75rem",
          flexWrap: "wrap",
          fontSize: "0.9375rem",
          fontWeight: 600,
          color: "var(--color-text-primary)",
        }}
      >
        <span>Location legend {formatEntityNo(saleNo)}</span>
        <span style={{ fontSize: "0.8125rem", fontWeight: 500, color: "var(--color-text-secondary)" }}>
          Sold {formatDate(soldAt)}
        </span>
      </h2>
      <table style={{ borderCollapse: "collapse" }}>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.code}>
              <td
                style={{
                  padding: "0.125rem 1.25rem 0.125rem 0",
                  fontSize: "0.8125rem",
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  color: "var(--color-text-primary)",
                }}
              >
                {entry.code}
              </td>
              <td style={{ padding: "0.125rem 0", fontSize: "0.8125rem", color: "var(--color-text-primary)" }}>
                {entry.path}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <span style={{ whiteSpace: "nowrap" }}>
      <span style={{ fontWeight: 600, color: "var(--color-text-muted)" }}>{label}: </span>
      <span style={{ color: "var(--color-text-primary)" }}>{value}</span>
    </span>
  );
}
