import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { withCompletenessSwitch } from "@/lib/specialised-checklists-preference";
import { listItemAreaFacets } from "@/lib/holdings/copy-list";
import { readAreaFacetFilters } from "../item-filters";
import { routeError } from "@/lib/platform/route-error";

/** The area rail's counts (#843) — the mirror of `../years`: the list's own filters, except that
 *  this one keeps `year` and drops the area selection, so each row says what selecting it would
 *  list. Both rails read the list's parser, so a filter the list learns reaches them too (#1404). */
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
    const areas = await listItemAreaFacets(
      session.user.id,
      collectionId,
      await withCompletenessSwitch(collectionId, readAreaFacetFilters(request.nextUrl.searchParams))
    );
    return NextResponse.json({ areas });
  } catch (error) {
    return routeError(error);
  }
}
