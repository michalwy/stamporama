import { NextRequest, NextResponse } from "next/server";
import { CATALOG_SCOPE_PARAM, parseCatalogScope } from "@/lib/catalog-search-scope";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { readYearFilter } from "@/lib/list-area-year-filter";
import { listStampsPaginated } from "@/lib/shell/stamp-reads";
import { type StampSortBy } from "@/lib/stamps";
import { stampAttributeFiltersFromParams } from "@/lib/stamp-attribute-kinds";
import { GAP_PARAM, readGapFilter } from "@/lib/collecting-goal-gap-rules";
import { readGoalFilterParams } from "@/lib/collecting-goal-mark-rules";
import { tagFilterFromParams } from "@/lib/tag-filter";
import { parseSearchFields, readListSearchParams, SEARCH_FIELDS_PARAM } from "@/lib/search-fields";
import { STAMP_SEARCH_FIELD_KEYS } from "@/lib/stamp-search-fields";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { routeError } from "@/lib/platform/route-error";

const VALID_SORT_BY = new Set<StampSortBy>(["issueDate", "catalogNumber", "name", "issueName"]);
const VALID_SORT_DIR = new Set(["asc", "desc"]);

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
  const areaIdsParam = sp.get("areaIds");
  const areaIds = areaIdsParam ? areaIdsParam.split(",") : undefined;
  const { search, searchExact } = readListSearchParams(sp);
  // The fields the search box was narrowed to beside it (#2240); absent is every field.
  const searchFields = parseSearchFields(sp.get(SEARCH_FIELDS_PARAM), STAMP_SEARCH_FIELD_KEYS);
  const catalogVendorId = sp.get("catalogVendorId") || undefined;
  const catalogScope = parseCatalogScope(sp.get(CATALOG_SCOPE_PARAM));
  const catalogNumber = sp.get("catalogNumber") || undefined;
  const issueId = sp.get("issueId") || undefined;
  const attributeFilters = stampAttributeFiltersFromParams(sp);
  const displayConditionId = sp.get("displayConditionId") || undefined;
  const displayFormatId = sp.get("displayFormatId") || undefined;
  const sortByParam = sp.get("sortBy") as StampSortBy | null;
  const sortBy = sortByParam && VALID_SORT_BY.has(sortByParam) ? sortByParam : undefined;
  const sortDirParam = sp.get("sortDir");
  const sortDir = sortDirParam && VALID_SORT_DIR.has(sortDirParam) ? (sortDirParam as "asc" | "desc") : undefined;

  try {
    const result = await listStampsPaginated(session.user.id, collectionId, {
      includeSpecialised: await readIncludeSpecialised(collectionId),
      offset,
      areaIds,
      search,
      searchExact,
      searchFields,
      catalogVendorId,
      catalogScope,
      catalogNumber,
      issueId,
      ...attributeFilters,
      // The collector's own labels (#1182) — a filter like any other, so the list and both
      // facet rails narrow by it and their counts answer for it.
      ...tagFilterFromParams(sp),
      // The Goal filter (#3128), beside the rail's area and years.
      goal: readGoalFilterParams(sp),
      // The stamps of a goal's scope on no counted checklist (#3619).
      gap: readGapFilter(sp.get(GAP_PARAM)),
      // One year, No year, or a span of them (#2258) — the one parser every list route reads it with.
      ...readYearFilter(sp.get("year")),
      displayConditionId,
      displayFormatId,
      sortBy,
      sortDir,
      pageSize: 50,
    });
    return NextResponse.json(result);
  } catch (error) {
    return routeError(error);
  }
}
