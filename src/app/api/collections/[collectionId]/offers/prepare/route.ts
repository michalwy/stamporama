import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { listPreparingOffers, type PrepareListState, type PrepareOfferFilters } from "@/lib/offers/prepare";
import { readGatherPageSize } from "@/lib/listing-runs";
import { readListingColnectFilter } from "@/lib/listing-colnect-filter";
import { routeError } from "@/lib/platform/route-error";

// The Listing screen's offers (#1894, #2811), a page at a time: what each holds, its price table's
// figures and what still blocks Ready. `state` is the tab — `preparing` (the default), `ready`,
// `both`, `listable` (Ready for listing, #2822) or `review` (Price review, #3046); `year` is the rail's year value. `areaIds` is the area selection already expanded to its
// subtree on the client, comma-separated like the stamps list's. `pageSize` is asked only when the
// screen gathers the rest of the list (#3093); the list itself reads its own page size.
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
  // A larger page for gathering the whole filtered list (#3093), never past the cap.
  const pageSize = readGatherPageSize(sp.get("pageSize"));
  const areaIdsParam = sp.get("areaIds");
  const stateParam = sp.get("state");
  // The Price review tab (#3046): `reviewReason` and `reviewRead` narrow it.
  const reviewReason = sp.get("reviewReason");
  const reviewRead = sp.get("reviewRead");
  const review: PrepareOfferFilters["review"] =
    stateParam === "review"
      ? {
          reason: reviewReason === "period" || reviewReason === "strategy" ? reviewReason : undefined,
          read: reviewRead === "fresh" || reviewRead === "stale" ? reviewRead : undefined,
        }
      : undefined;
  const states: PrepareListState[] =
    stateParam === "ready"
      ? ["ready"]
      : stateParam === "both" || stateParam === "listable"
        ? ["preparing", "ready"]
        : ["preparing"];

  try {
    const result = await listPreparingOffers(session.user.id, collectionId, {
      offset: offsetParam ? parseInt(offsetParam, 10) : undefined,
      pageSize,
      platformId: sp.get("platformId") || undefined,
      facebookGroupId: sp.get("groupId") || undefined,
      areaIds: areaIdsParam ? areaIdsParam.split(",").filter(Boolean) : undefined,
      noPrice: sp.get("noPrice") === "1",
      states,
      listable: stateParam === "listable",
      review,
      year: sp.get("year") || undefined,
      links: sp.get("links") === "linked" || sp.get("links") === "missing" ? (sp.get("links") as "linked" | "missing") : undefined,
      colnect: readListingColnectFilter(sp.get("colnect")),
    });
    return NextResponse.json(result);
  } catch (error) {
    return routeError(error);
  }
}
