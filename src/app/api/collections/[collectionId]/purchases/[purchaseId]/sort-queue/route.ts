import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getPurchaseSortQueue } from "@/lib/sort-queue";
import { parseDispositionFilter, parseLotStateFilter } from "@/lib/intake-filter-params";
import { routeError } from "@/lib/platform/route-error";

/** Sort mode's queue (#3024): the order's to-sort copies under the screen's *Kept for* and *Lot
 *  state* filters, with the card scans they lie on. */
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
  const disposition = parseDispositionFilter(sp.get("disposition"));
  const lotState = parseLotStateFilter(sp.get("lotState"));

  try {
    const queue = await getPurchaseSortQueue(session.user.id, collectionId, purchaseId, {
      disposition,
      lotState,
    });
    return NextResponse.json(queue);
  } catch (error) {
    return routeError(error);
  }
}
