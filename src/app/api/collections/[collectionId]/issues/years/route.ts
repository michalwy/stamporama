import { NextRequest, NextResponse } from "next/server";
import { CATALOG_SCOPE_PARAM, parseCatalogScope } from "@/lib/catalog-search-scope";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { listIssueYearFacets } from "@/lib/issues";
import { GOAL_PARAM, GOAL_STATUS_PARAM, readGoalFilter } from "@/lib/collecting-goal-mark-rules";
import { tagFilterFromParams } from "@/lib/tag-filter";
import { ISSUE_FORMAT_FILTER_PARAM, parseIssueFormatIds } from "@/lib/issue-format-filter";
import { parseSearchFields, readListSearchParams, SEARCH_FIELDS_PARAM } from "@/lib/search-fields";
import { ISSUE_SEARCH_FIELD_KEYS } from "@/lib/issue-search-fields";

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
  const searchCatalogVendorId = sp.get("searchCatalogVendorId") || undefined;
  const searchCatalogNumber = sp.get("searchCatalogNumber") || undefined;
  // The fields the search box was narrowed to beside it (#2239); absent is every field.
  const searchFields = parseSearchFields(sp.get(SEARCH_FIELDS_PARAM), ISSUE_SEARCH_FIELD_KEYS);
  const catalogVendorId = sp.get("catalogVendorId") || undefined;
  const catalogScope = parseCatalogScope(sp.get(CATALOG_SCOPE_PARAM));
  const catalogNumber = sp.get("catalogNumber") || undefined;

  try {
    const years = await listIssueYearFacets(session.user.id, collectionId, {
      areaIds,
      search,
      searchExact,
      searchCatalogVendorId,
      searchCatalogNumber,
      searchFields,
      catalogVendorId,
      catalogScope,
      catalogNumber,
      // The collector's own labels (#1182) — a filter like any other, so the list and both
      // facet rails narrow by it and their counts answer for it.
      ...tagFilterFromParams(sp),
      // The Goal filter (#3128), beside the rail's area and years.
      goal: readGoalFilter(sp.get(GOAL_PARAM), sp.get(GOAL_STATUS_PARAM)),
      // The issue format (#2440): issues holding a stamp in one of the ticked formats.
      issueFormatIds: parseIssueFormatIds(sp.get(ISSUE_FORMAT_FILTER_PARAM)),
    });
    return NextResponse.json({ years });
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
