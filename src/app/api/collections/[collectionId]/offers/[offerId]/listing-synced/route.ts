import { NextRequest, NextResponse } from "next/server";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { markOfferListingSynced } from "@/lib/offers/update";
import { OfferActionBlockedError } from "@/lib/offers/errors";
import { routeError } from "@/lib/platform/route-error";

// A live listing was updated in place by the Assistant (#462) and saved on its platform, and no
// offer page was still following the answer (#2806). The offer page normally clears the "changed
// since listed" flag itself (#542, `markOfferListingSyncedAction`); this is the **fallback** the
// extension calls instead, exactly as `/listed` is the fallback for a new listing (#412).
//
// Session **or** Assistant bearer token, like `/listed`: the extension reaches us from the
// marketplace's tab, where the session cookie is not sent. `markOfferListingSynced` is idempotent —
// an offer carrying no flag is left alone — so the page and this route both arriving is a no-op.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; offerId: string }> }
) {
  const { collectionId, offerId } = await params;
  const ownerId = await resolveCollectionOwner(request, collectionId);
  if (!ownerId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    await markOfferListingSynced(ownerId, collectionId, offerId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    // The one refusal (#1277): a listed offer with no sets cannot be in step with any listing.
    if (e instanceof OfferActionBlockedError) {
      return NextResponse.json({ error: e.message, reason: e.reason }, { status: 409 });
    }
    return routeError(e);
  }
}
