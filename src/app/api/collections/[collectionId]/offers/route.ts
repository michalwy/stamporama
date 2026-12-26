import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { listOffersPaginated } from "@/lib/offers/list";
import { isOfferState } from "@/lib/offer-rules";
import { parseSearchFields, readListSearchParams, SEARCH_FIELDS_PARAM } from "@/lib/search-fields";
import { CATALOG_SCOPE_PARAM, parseCatalogScope } from "@/lib/catalog-search-scope";
import { OFFER_SEARCH_FIELD_KEYS } from "@/lib/offer-search-fields";
import { parseFacebookPostNo } from "@/lib/facebook-post-rules";
import { routeError } from "@/lib/platform/route-error";

// Paginated offers list for the Offers screen (ADR-0013). Filters by platform + state, or the
// derived "needs action" overlay (active offers holding a set sold elsewhere).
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

  const offsetParam = sp.get("offset");
  const offset = offsetParam ? parseInt(offsetParam, 10) : undefined;
  const platformId = sp.get("platformId") || undefined;
  // A comma-separated set since the state chips became multi-select (#475); unknown tokens are
  // dropped rather than refused, the chips being the authority on what exists.
  const states = (sp.get("state") || "").split(",").filter(isOfferState);
  const needsAction = sp.get("needsAction") === "1";
  const bidding = sp.get("bidding") === "1";
  // Ended auctions with a bid on them, waiting to be resolved (#490).
  const endedAuction = sp.get("endedAuction") === "1";
  const listingOutOfDate = sp.get("listingOutOfDate") === "1";
  // Active quick buys past their platform's refresh threshold (#1718).
  const needsRefresh = sp.get("needsRefresh") === "1";
  // Listings sold on a connected platform with no sale recorded here yet (#499).
  const platformSale = sp.get("platformSale") === "1";
  const { search, searchExact } = readListSearchParams(sp);
  const includeClosed = sp.get("includeClosed") === "1";

  try {
    const result = await listOffersPaginated(session.user.id, collectionId, {
      offset,
      platformId,
      states,
      needsAction,
      bidding,
      endedAuction,
      listingOutOfDate,
      needsRefresh,
      platformSale,
      search,
      searchExact,
      // The fields the box was narrowed to beside it (#2242); absent is every field.
      searchFields: parseSearchFields(sp.get(SEARCH_FIELDS_PARAM), OFFER_SEARCH_FIELD_KEYS),
      catalogScope: parseCatalogScope(sp.get(CATALOG_SCOPE_PARAM)),
      includeClosed,
      facebookPostNo: parseFacebookPostNo(sp.get("post")),
      pageSize: 50,
    });
    return NextResponse.json(result);
  } catch (error) {
    return routeError(error);
  }
}
