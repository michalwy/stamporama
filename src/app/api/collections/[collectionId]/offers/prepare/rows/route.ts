import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { readListingRows } from "@/lib/offers/prepare";
import { readListingRowIds } from "@/lib/listing-row-settle";
import { routeError } from "@/lib/platform/route-error";

// Some of the Listing screen's rows, by offer id (#3398): `ids` comma-separated, at most a page's
// worth. What a step of a run on the screen reads back — an offer marked ready, its photos made, a
// chunk of a bulk pricing run — instead of the whole list. Only offers still preparing or ready are
// answered; one that has left both is absent, and the screen takes its row out.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;
  const ids = readListingRowIds(request.nextUrl.searchParams.get("ids"));

  try {
    return NextResponse.json({ rows: await readListingRows(session.user.id, collectionId, ids) });
  } catch (error) {
    return routeError(error);
  }
}
