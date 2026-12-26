import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { withCompletenessSwitch } from "@/lib/specialised-checklists-preference";
import { listItemYearFacets } from "@/lib/holdings/copy-list";
import { readYearFacetFilters } from "../item-filters";
import { routeError } from "@/lib/platform/route-error";

/** The year rail's counts (#142) — the list's own filters less the year, read through the list's
 *  parser so the rail cannot lag behind a filter the list learns (#1404). */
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
    const years = await listItemYearFacets(
      session.user.id,
      collectionId,
      await withCompletenessSwitch(collectionId, readYearFacetFilters(request.nextUrl.searchParams))
    );
    return NextResponse.json({ years });
  } catch (error) {
    return routeError(error);
  }
}
