import { NextRequest, NextResponse } from "next/server";
import { ISSUE_FORMAT_FILTER_PARAM, parseIssueFormatIds } from "@/lib/issue-format-filter";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { readYearFilter } from "@/lib/list-area-year-filter";
import { listOfferableCopies } from "@/lib/trade-lines";
import { readCopyPickerSearchParams } from "@/lib/copy-picker-search";
import { routeError } from "@/lib/platform/route-error";

/** The copies this trade could still promise (#637) — in hand, unsold, not already committed to a
 * live trade. Scoped by area and **searched** here (#2963) with the Copies list's own search
 * parameters, so the bound cuts the matches rather than the pool; the year is the picker's own.
 *
 * `forTrade` defaults to **on**: the disposition is where a collector files what they are willing
 * to part with, and it is the right list to open on — but the picker can turn it off, because a
 * partner routinely asks for a copy by name that was never marked. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; tradeId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId, tradeId } = await params;
  const sp = request.nextUrl.searchParams;
  const areaIds = sp.getAll("areaId");

  try {
    const { items, truncated } = await listOfferableCopies(session.user.id, collectionId, tradeId, {
      areaIds: areaIds.length > 0 ? areaIds : null,
      // The text, unquoted, and whether it was typed in double quotes (#2545), as the Copies list reads it.
      ...readCopyPickerSearchParams(sp),
      // One year, No year, or a span of them (#2258) — the one parser every list route reads it with.
      ...readYearFilter(sp.get("year")),
      forTradeOnly: sp.get("forTrade") !== "false",
      notOnOpenOffer: sp.get("notOnOpenOffer") === "true",
      issueFormatIds: parseIssueFormatIds(sp.get(ISSUE_FORMAT_FILTER_PARAM)),
    });
    return NextResponse.json({ items, truncated });
  } catch (error) {
    return routeError(error);
  }
}
