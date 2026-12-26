import { NextRequest, NextResponse } from "next/server";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { AuctionActionBlockedError } from "@/lib/auctions";
import { parseSavedLotLines, saveAuctionLotReadLines } from "@/lib/ai-suggestions/lot-ai";
import { routeError } from "@/lib/platform/route-error";

// **Save lines** from the Assistant's capture window (#3266): the lines the collector accepted from a
// read, written as the lot's lines (replacing any it had) — the same write as `set_auction_lot_lines`,
// started by the collector's own press. Session or Assistant token, as the capture.

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; lotId: string }> }
) {
  const { collectionId, lotId } = await params;
  const ownerId = await resolveCollectionOwner(request, collectionId);
  if (!ownerId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as { lines?: unknown };
  const lines = parseSavedLotLines(body.lines);
  if (!lines) return NextResponse.json({ error: "The lines could not be read." }, { status: 400 });
  try {
    await saveAuctionLotReadLines(ownerId, collectionId, lotId, lines);
    return NextResponse.json({ saved: lines.length });
  } catch (e) {
    if (e instanceof AuctionActionBlockedError) {
      return NextResponse.json({ error: e.message, reason: e.reason }, { status: 409 });
    }
    return routeError(e);
  }
}
