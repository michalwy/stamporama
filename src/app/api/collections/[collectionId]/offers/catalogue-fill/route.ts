import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getOffersCatalogueFill } from "@/lib/facebook-post-catalogue-fill";
import { routeError } from "@/lib/platform/route-error";

// These offers' copies as *Fill catalogue values* lines (#2840), keyed by offer id — what a Listing
// row's Catalogue `—` opens the window with. `ids` is comma-separated; offers of another collection
// are left out.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;
  const ids = (request.nextUrl.searchParams.get("ids") ?? "").split(",").filter(Boolean).slice(0, 200);
  try {
    const offers = await getOffersCatalogueFill(session.user.id, collectionId, ids);
    return NextResponse.json({ offers });
  } catch (error) {
    return routeError(error);
  }
}
