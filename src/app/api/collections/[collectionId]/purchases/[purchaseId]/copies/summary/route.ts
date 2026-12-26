import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getPurchaseIntakeSummary } from "@/lib/intake/intake-copies";
import {
  parseDispositionFilter,
  parseLotCopyFilter,
  parseLotStateFilter,
} from "@/lib/intake-filter-params";
import { parseIntakeGroupAxes } from "@/lib/intake-groups";
import { routeError } from "@/lib/platform/route-error";

/** Whole-purchase aggregates for the order-level intake view (#172): the per-lot cost-estimate
 * denominator and the group headings merged across every lot (#1189) — the groups over the
 * copies the list's filters show (#622/#623), the denominator over the whole lot whatever is
 * filtered. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; purchaseId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId, purchaseId } = await params;
  const sp = request.nextUrl.searchParams;
  try {
    const summary = await getPurchaseIntakeSummary(session.user.id, collectionId, purchaseId, {
      filter: parseLotCopyFilter(sp.get("filter")),
      disposition: parseDispositionFilter(sp.get("disposition")),
      // Open or closed lots only (#1394): the headings are over what the list shows (#623).
      lotState: parseLotStateFilter(sp.get("lotState")),
      // How the view is piled up (#1189) — the headings are not paged, so only the summary can
      // name them. Anything unrecognised drops out and the level is simply not grouped.
      groupBy: parseIntakeGroupAxes(sp.get("groupBy")),
    });
    return NextResponse.json(summary);
  } catch (error) {
    return routeError(error);
  }
}
