import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { listStockCopiesForSale } from "@/lib/sales";
import { ISSUE_FORMAT_FILTER_PARAM, parseIssueFormatIds } from "@/lib/issue-format-filter";
import { readListSearchParams } from "@/lib/search-fields";
import { CATALOG_SCOPE_PARAM, parseCatalogScope } from "@/lib/catalog-search-scope";

// The copies in stock a set on no offer can be picked from (#2021) — in hand, unsold, not traded
// away or disposed of. Scoped by area and **searched** here (#2960) with the Copies list's own search
// parameters, so the bound cuts the matches rather than the stock; the year is the picker's own.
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
  const areaIds = sp.getAll("areaId");

  try {
    const { items, truncated } = await listStockCopiesForSale(session.user.id, collectionId, {
      areaIds: areaIds.length > 0 ? areaIds : null,
      notOnOpenOffer: sp.get("notOnOpenOffer") === "true",
      issueFormatIds: parseIssueFormatIds(sp.get(ISSUE_FORMAT_FILTER_PARAM)),
      // The text, unquoted, and whether it was typed in double quotes (#2545), as the Copies list reads it.
      ...readListSearchParams(sp),
      catalogVendorId: sp.get("catalogVendorId") || undefined,
      catalogNumber: sp.get("catalogNumber") || undefined,
      catalogScope: parseCatalogScope(sp.get(CATALOG_SCOPE_PARAM)),
    });
    return NextResponse.json({ items, truncated });
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
