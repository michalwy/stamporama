import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { withCompletenessSwitch } from "@/lib/specialised-checklists-preference";
import { listItemNumberFacets, listItemYearFacets } from "@/lib/holdings/copy-list";
import { readYearFacetFilters } from "../item-filters";
import { routeError } from "@/lib/platform/route-error";

/** The year rail's counts (#142) — the list's own filters less the year, read through the list's
 *  parser so the rail cannot lag behind a filter the list learns (#1404). `by=number` answers with the
 *  ranges of catalogue numbers instead (#3822). */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;

  try {
    const sp = request.nextUrl.searchParams;
    const filters = await withCompletenessSwitch(collectionId, readYearFacetFilters(sp));
    return NextResponse.json(
      sp.get("by") === "number"
        ? { numbers: await listItemNumberFacets(session.user.id, collectionId, filters) }
        : { years: await listItemYearFacets(session.user.id, collectionId, filters) }
    );
  } catch (error) {
    return routeError(error);
  }
}
