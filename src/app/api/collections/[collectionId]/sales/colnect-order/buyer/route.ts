import { NextRequest, NextResponse } from "next/server";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { ColnectOrderError, recordColnectBuyerUserId } from "@/lib/colnect-order";
import { routeError } from "@/lib/platform/route-error";

// Record the buyer's Colnect user id that a recorded transaction's page states (#2918).
//
// The backfill for sales imported before the import read the id: the order lookup answers
// `buyerUserIdWanted` for a sale whose buyer has none, and the Assistant, standing on that
// transaction's page, reports the id it reads off Colnect's own "send message" link. Nothing is sent
// to Colnect; this only reads its page.
//
// Session **or** Assistant token (`resolveCollectionOwner`): the extension reaches us cross-site from
// colnect.com, like the lookup, the import and the rating beside this one.

interface BuyerBody {
  orderId?: unknown;
  buyerUserId?: unknown;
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

  const body = (await request.json().catch(() => ({}))) as BuyerBody;
  const orderId = text(body.orderId);
  const buyerUserId = text(body.buyerUserId);
  if (!orderId || !buyerUserId) {
    return NextResponse.json({ error: "A transaction id and the buyer's Colnect user id are required." }, { status: 400 });
  }

  try {
    return NextResponse.json(await recordColnectBuyerUserId(ownerId, collectionId, orderId, buyerUserId));
  } catch (e) {
    if (e instanceof ColnectOrderError) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    return routeError(e);
  }
}
