import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { tileAiReads } from "@/lib/scan-sheets";
import { parseFollowedTileIds } from "@/lib/ai-suggestions/follow-reads";
import { routeError } from "@/lib/platform/route-error";

/**
 * The shortlist and AI read of a few tiles of an order (#3191) — `?tiles=a,b`. What the tile dialog
 * asks for every second while its tiles are being read, with the line saying what each read is
 * doing; the order's own read (`../route.ts`) is the whole order, and is not what the dialog waits on.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; purchaseId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId, purchaseId } = await params;
  const tileIds = parseFollowedTileIds(request.nextUrl.searchParams.get("tiles"));
  try {
    return NextResponse.json(await tileAiReads(session.user.id, { collectionId, purchaseId }, tileIds));
  } catch (error) {
    return routeError(error);
  }
}
