import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import {
  checkSpecificationLanguage,
  readOfferSpecification,
  readSpecificationLanguages,
} from "@/lib/offer-specification";
import { formatEntityNo } from "@/lib/quick-jump";
import { specificationLabels } from "@/lib/offer-specification-labels";
import { PrintButton } from "@/app/c/[collectionSlug]/shared/print-button";
import { SpecificationDocument, specificationThumbs } from "./specification-document";
import { SpecificationPageLanguage } from "./specification-page-language";
import { Screen } from "@/app/screen";

interface PageProps {
  params: Promise<{ collectionSlug: string; offerId: string }>;
  searchParams: Promise<{ language?: string | string[] }>;
}

/** The language the page is asked for (#2605) — `?language=`, one of the specification's choices — or
 *  null for the offer's own, which is also what an address naming any other language gets. */
async function askedLanguage(
  ownerId: string,
  collectionId: string,
  offerId: string,
  searchParams: PageProps["searchParams"]
): Promise<string | null> {
  const { language } = await searchParams;
  return checkSpecificationLanguage(ownerId, collectionId, offerId, typeof language === "string" ? language : null).catch(
    () => null
  );
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { collectionSlug, offerId } = await params;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return {};
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) return {};
  const language = await askedLanguage(session.user.id, collection.id, offerId, searchParams);
  const spec = await readOfferSpecification(session.user.id, collection.id, offerId, language);
  if (!spec) return {};
  // The tab title is what the browser offers as the PDF's file name, so it leads with the number —
  // and it is the buyer's file, so it is named in its language (#1760, #2605).
  const word = specificationLabels(spec.language).specification;
  return { title: `${word} ${formatEntityNo(spec.offerNo)} — ${spec.title}` };
}

/**
 * An offer's **specification** for buyers (#1758): every copy the offer holds, with what a buyer
 * asks about it, as a page the browser prints or saves as a PDF.
 *
 * Printed through the browser (`@media print` in `globals.css`), as the packing list and the parcel
 * enclosure are. **Everything on it is for the buyer**: the offer's number and title, and the
 * copies. Nothing about the collector, the platform, the price, the value, packing or the sale — so
 * no generated-at footer naming the collection either, which the collector's own sheets carry.
 */
export default async function OfferSpecificationPage({ params, searchParams }: PageProps) {
  const { collectionSlug, offerId } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const language = await askedLanguage(session.user.id, collection.id, offerId, searchParams);
  const [spec, choices] = await Promise.all([
    readOfferSpecification(session.user.id, collection.id, offerId, language),
    readSpecificationLanguages(session.user.id, collection.id, offerId),
  ]);
  if (!spec || !choices || spec.collectionId !== collection.id) notFound();

  return (
    <Screen cap="specification" className="print-sheet">
      {/* Screen-only controls */}
      <div
        className="no-print"
        style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginBottom: "1.25rem" }}
      >
        <Link
          href={`/c/${collectionSlug}/offers/${offerId}`}
          style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)", textDecoration: "none" }}
        >
          ← Offer {formatEntityNo(spec.offerNo)}
        </Link>
        <SpecificationPageLanguage
          language={spec.language}
          offerLanguage={choices.offerLanguage}
          languages={choices.languages}
        />
        <span style={{ marginLeft: "auto", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          To keep it as a PDF, choose “Save as PDF” in the print dialog.
        </span>
        <PrintButton />
      </div>

      <SpecificationDocument
        spec={spec}
        thumbSrc={specificationThumbs(
          spec,
          (photoId) => `/api/collections/${spec.collectionId}/photos/${photoId}/thumb`
        )}
      />
    </Screen>
  );
}
