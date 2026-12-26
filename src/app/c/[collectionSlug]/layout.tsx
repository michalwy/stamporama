import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { externalProvider } from "@/lib/auth-source";
import { allCollectionsHref } from "@/lib/desk-collection";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { BrowserErrorMarker } from "@/app/browser-error-marker";
import { QueryProvider } from "@/app/query-provider";
import { collectionFeedbackAdds } from "@/lib/feedback-server-adds";
import { feedbackEnabled } from "@/lib/feedback-setting";
import { getAppReleaseDate, getAppVersionLabel } from "@/lib/version";
import { CollectionSidebar } from "./collection-sidebar";
import { CollectionFrame } from "./collection-frame";
import { ScanUploadsPanel } from "./scan-uploads-panel";
import { UmbrellaPricesQuestionProvider } from "./shared/umbrella-prices-question";
import { SpecialisedChecklistsProvider } from "./shared/specialised-checklists";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { listSearchableCatalogVendors } from "@/lib/areas";
import { CatalogSearchScopeProvider } from "./shared/catalog-search-scope";
import { ClientLinksProvider } from "./shared/client-links";
import { policyLinks } from "@/lib/policy-links";
import { clientLinksOrigin } from "@/lib/client-links-setting";

interface CollectionLayoutProps {
  children: React.ReactNode;
  params: Promise<{ collectionSlug: string }>;
}

// Scope browser tab titles to the current collection: child views set their own
// short title (e.g. "Purchases") and it renders as "Purchases — <Collection>" (#140).
export async function generateMetadata({
  params,
}: {
  params: Promise<{ collectionSlug: string }>;
}): Promise<Metadata> {
  const { collectionSlug } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return {};

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) return {};

  return {
    title: {
      default: `${collection.name} — Stamporama`,
      template: `%s — ${collection.name} — Stamporama`,
    },
  };
}

export default async function CollectionLayout({
  children,
  params,
}: CollectionLayoutProps) {
  const { collectionSlug } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  // The sidebar names one collection and links to the collections page for the rest, so this layout
  // no longer loads the owner's other collections on every screen.
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();
  // The specialised-checklists switch (#1617), read from the same cookie every route reads, so the
  // toggles' first paint agrees with the data drawn under them.
  const includeSpecialised = await readIncludeSpecialised(collection.id);
  // The catalogues a number search can be narrowed to (#2529), for the one choice every list and
  // picker shares.
  const catalogVendors = await listSearchableCatalogVendors(collection.id);

  return (
    // The provider wraps the **whole** shell rather than only the page: the sidebar's notification
    // centre (#367) is a query too, and one client is also one cache — a screen and the badge above
    // it read the same collection.
    <QueryProvider>
      <BrowserErrorMarker />
      <SpecialisedChecklistsProvider collectionId={collection.id} initial={includeSpecialised}>
        {/* #1573's question, asked from whichever screen gives a priced stamp its first variant. */}
        <UmbrellaPricesQuestionProvider>
          <CatalogSearchScopeProvider collectionId={collection.id} vendors={catalogVendors}>
            {/* The sidebar beside the screen, or no sidebar on a phone screen (#2002). */}
            <CollectionFrame
              collectionSlug={collectionSlug}
              sidebar={
                <CollectionSidebar
                  collectionSlug={collectionSlug}
                  collectionId={collection.id}
                  collectionName={collection.name}
                  appVersion={getAppVersionLabel()}
                  appReleaseDate={getAppReleaseDate()}
                  accountUrl={externalProvider()?.accountUrl ?? null}
                  allCollectionsHref={allCollectionsHref(externalProvider())}
                  feedback={
                    feedbackEnabled()
                      ? collectionFeedbackAdds(session.user, { name: collection.name, slug: collectionSlug })
                      : null
                  }
                  policies={policyLinks()}
                />
              }
              corner={<ScanUploadsPanel collectionId={collection.id} collectionSlug={collectionSlug} />}
            >
              <ClientLinksProvider origin={clientLinksOrigin()}>{children}</ClientLinksProvider>
            </CollectionFrame>
          </CatalogSearchScopeProvider>
        </UmbrellaPricesQuestionProvider>
      </SpecialisedChecklistsProvider>
    </QueryProvider>
  );
}
