import { NextRequest, NextResponse } from "next/server";
import { CATALOG_SCOPE_PARAM, parseCatalogScope } from "@/lib/catalog-search-scope";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { listStampNumberFacets, listStampYearFacets } from "@/lib/shell/stamp-reads";
import { stampAttributeFiltersFromParams } from "@/lib/stamp-attribute-kinds";
import { GAP_PARAM, readGapFilter } from "@/lib/collecting-goal-gap-rules";
import { readGoalFilterParams } from "@/lib/collecting-goal-mark-rules";
import { tagFilterFromParams } from "@/lib/tag-filter";
import { parseSearchFields, readListSearchParams, SEARCH_FIELDS_PARAM } from "@/lib/search-fields";
import { STAMP_SEARCH_FIELD_KEYS } from "@/lib/stamp-search-fields";
import { routeError } from "@/lib/platform/route-error";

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
  const areaIdsParam = sp.get("areaIds");
  const areaIds = areaIdsParam ? areaIdsParam.split(",") : undefined;
  const { search, searchExact } = readListSearchParams(sp);
  // The fields the search box was narrowed to beside it (#2240); absent is every field.
  const searchFields = parseSearchFields(sp.get(SEARCH_FIELDS_PARAM), STAMP_SEARCH_FIELD_KEYS);
  const catalogVendorId = sp.get("catalogVendorId") || undefined;
  const catalogScope = parseCatalogScope(sp.get(CATALOG_SCOPE_PARAM));
  const catalogNumber = sp.get("catalogNumber") || undefined;
  const issueId = sp.get("issueId") || undefined;

  try {
    const filters = {
      areaIds,
      search,
      searchExact,
      searchFields,
      catalogVendorId,
      catalogScope,
      catalogNumber,
      issueId,
      // The attribute filters narrow the year counts too (#737): they are filters, not display
      // axes like the condition and format switchers, so the counts have to answer for them.
      ...stampAttributeFiltersFromParams(sp),
      // The collector's own labels (#1182) — a filter like any other, so the list and both
      // facet rails narrow by it and their counts answer for it.
      ...tagFilterFromParams(sp),
      // The Goal filter (#3128), beside the rail's area and years.
      goal: readGoalFilterParams(sp),
      // The stamps of a goal's scope on no counted checklist (#3619).
      gap: readGapFilter(sp.get(GAP_PARAM)),
    };
    // `by=number`: the ranges of catalogue numbers instead of the years (#3822).
    return NextResponse.json(
      sp.get("by") === "number"
        ? { numbers: await listStampNumberFacets(session.user.id, collectionId, filters) }
        : { years: await listStampYearFacets(session.user.id, collectionId, filters) }
    );
  } catch (error) {
    return routeError(error);
  }
}
