import { NextRequest, NextResponse } from "next/server";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { ColnectOrderError, recordColnectBuyerRating } from "@/lib/colnect-order";
import { routeError } from "@/lib/platform/route-error";

// Record the rating the collector gave a Colnect transaction's buyer (#2788).
//
// The Assistant calls this after the transaction page states the rating as given — which happens
// only once the collector pressed **Colnect's own** submit button: the Assistant fills Colnect's form
// and stops, and never submits it (the owner, 2026-12-04). The page's words arrive verbatim and
// `buyer-rating-rules.ts` decides what they are, as the import beside this one leaves every reading
// to its rules module.
//
// Session **or** Assistant token (`resolveCollectionOwner`): the extension reaches us cross-site from
// colnect.com, like the lookup and the import.

interface RatingBody {
  orderId?: unknown;
  ratingText?: unknown;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const { collectionId } = await params;
  const ownerId = await resolveCollectionOwner(request, collectionId);
  if (!ownerId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as RatingBody;
  const orderId = text(body.orderId);
  const ratingText = text(body.ratingText);
  if (!orderId || !ratingText) {
    return NextResponse.json({ error: "A transaction id and the rating's text are required." }, { status: 400 });
  }

  try {
    return NextResponse.json(await recordColnectBuyerRating(ownerId, collectionId, orderId, ratingText));
  } catch (e) {
    if (e instanceof ColnectOrderError) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    return routeError(e);
  }
}
