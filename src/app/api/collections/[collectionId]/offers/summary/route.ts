import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { offersSummary } from "@/lib/offers/summary";
import { isOfferState } from "@/lib/offer-rules";
import { parseSearchFields, readListSearchParams, SEARCH_FIELDS_PARAM } from "@/lib/search-fields";
import { CATALOG_SCOPE_PARAM, parseCatalogScope } from "@/lib/catalog-search-scope";
import { OFFER_SEARCH_FIELD_KEYS } from "@/lib/offer-search-fields";
import { parseFacebookPostNo } from "@/lib/facebook-post-rules";
import { routeError } from "@/lib/platform/route-error";

// Aggregate figures for the offer list's summary bar (#317). Takes the same params as the list
// route so the totals cover exactly the offers being shown, not the whole collection.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;
  const sp = request.nextUrl.searchParams;
  // A comma-separated set since the state chips became multi-select (#475); unknown tokens are
  // dropped rather than refused, the chips being the authority on what exists.
  const states = (sp.get("state") || "").split(",").filter(isOfferState);

  try {
    const summary = await offersSummary(session.user.id, collectionId, {
      platformId: sp.get("platformId") || undefined,
      states,
      ...readListSearchParams(sp),
      searchFields: parseSearchFields(sp.get(SEARCH_FIELDS_PARAM), OFFER_SEARCH_FIELD_KEYS),
      catalogScope: parseCatalogScope(sp.get(CATALOG_SCOPE_PARAM)),
      needsAction: sp.get("needsAction") === "1",
      bidding: sp.get("bidding") === "1",
      endedAuction: sp.get("endedAuction") === "1",
      listingOutOfDate: sp.get("listingOutOfDate") === "1",
      needsRefresh: sp.get("needsRefresh") === "1",
      platformSale: sp.get("platformSale") === "1",
      includeClosed: sp.get("includeClosed") === "1",
      facebookPostNo: parseFacebookPostNo(sp.get("post")),
    });
    return NextResponse.json(summary);
  } catch (error) {
    return routeError(error);
  }
}
