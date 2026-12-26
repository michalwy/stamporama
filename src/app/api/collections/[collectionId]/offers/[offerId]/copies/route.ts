import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { listOfferCopies } from "@/lib/offers/detail";
import { routeError } from "@/lib/platform/route-error";

// Every enriched copy across an offer's sets, for the rich sets view (ADR-0013).
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; offerId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId, offerId } = await params;
  try {
    const items = await listOfferCopies(session.user.id, collectionId, offerId);
    return NextResponse.json({ items });
  } catch (error) {
    return routeError(error);
  }
}
