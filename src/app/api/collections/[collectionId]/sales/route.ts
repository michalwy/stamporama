import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { listSalesPaginated } from "@/lib/sales/sale-list";
import { isSaleRecordStatus } from "@/lib/sale-status";
import { parseSearchFields, readListSearchParams, SEARCH_FIELDS_PARAM } from "@/lib/search-fields";
import { CATALOG_SCOPE_PARAM, parseCatalogScope } from "@/lib/catalog-search-scope";
import { SALE_SEARCH_FIELD_KEYS } from "@/lib/sale-search-fields";
import { routeError } from "@/lib/platform/route-error";

// Paginated sales list for the Sales screen (ADR-0012, #166). Filters by platform, buyer (#1708),
// fulfillment status (#392), free text, whether a set is still to be chosen (#697), and whether the
// sale waits for the collector to confirm what the agent API recorded (#1948).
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
  const buyerId = sp.get("buyerId") || undefined;
  // A comma-separated set since the chips became multi-select (#475). It stays one now that they
  // are exclusive again (#972): a link written under #475 carries several and still has to mean
  // what it said, which is #735's rule for the offers list. An unrecognised status is
  // dropped rather than refused — a stale link narrows to nothing otherwise, and the chips are the
  // authority on what exists.
  const statuses = (sp.get("status") || "").split(",").filter(isSaleRecordStatus);
  const { search, searchExact } = readListSearchParams(sp);
  // The fields that search matches, ticked beside the box (#2243) — absent is every field.
  const searchFields = parseSearchFields(sp.get(SEARCH_FIELDS_PARAM), SALE_SEARCH_FIELD_KEYS);
  // The catalogues a number is searched in (#2529) — absent is every one.
  const catalogScope = parseCatalogScope(sp.get(CATALOG_SCOPE_PARAM));
  // "Only the sales still waiting on which set went" (#697). Present-and-`1` rather than any truthy
  // value, so a link carrying `setChoice=0` reads as off rather than as on.
  const setChoicePending = sp.get("setChoice") === "1";
  // "Only the sales the agent API recorded and nobody has confirmed" (#1948), read the same way.
  const toReview = sp.get("toReview") === "1";

  try {
    const result = await listSalesPaginated(session.user.id, collectionId, {
      offset,
      platformId,
      buyerId,
      statuses,
      search,
      searchExact,
      searchFields,
      catalogScope,
      setChoicePending,
      toReview,
      pageSize: 50,
    });
    return NextResponse.json(result);
  } catch (error) {
    return routeError(error);
  }
}
