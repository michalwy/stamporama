import { NextRequest, NextResponse } from "next/server";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { getOfferListingKit } from "@/lib/listing-kit";
import { routeError } from "@/lib/platform/route-error";
import { OfferPhotoGenerationError } from "@/lib/offer-photo-generation";

// The offer's listing kit (#405, part of #155): everything one offer wants filled into a marketplace
// sale form, in a single read-only call — catalog item-IDs, graded conditions, quantity, price, the
// two texts and the photo plan in upload order.
//
// Session **or** Assistant bearer token, like the matcher endpoints (#250): the extension reaches us
// cross-site from colnect.com, where the session cookie is not sent. Nothing is written here; the
// write-back (listing URL, activation) is its own issue (#412).
//
// `?mode=update` asks for the same kit for a listing that is **already live** (#462). It is a
// parameter rather than a second endpoint because the payload is identical — what differs is only
// which offer may be served, and that is a precondition like every other one below.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; offerId: string }> }
) {
  const { collectionId, offerId } = await params;
  const ownerId = await resolveCollectionOwner(request, collectionId);
  if (!ownerId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Anything other than the one word is the ordinary listing: a mistyped parameter must not quietly
  // ask for a different act on somebody's live listing.
  const mode = request.nextUrl.searchParams.get("mode") === "update" ? "update" : "create";

  let kit;
  try {
    kit = await getOfferListingKit(ownerId, collectionId, offerId, mode);
  } catch (error) {
    // "Offer not found." in the words of the photo generator, as its archives answer it.
    if (error instanceof OfferPhotoGenerationError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    return routeError(error);
  }
  if (!kit) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // A failing precondition is a **refusal**, not a payload with holes in it (#406): posting a wrong
  // grade or a quantity over sets that are not interchangeable misdescribes the goods. The reasons
  // travel with the 409 so the caller can show them without a vocabulary of its own.
  if (kit.blockers.length > 0) {
    return NextResponse.json(
      { error: "preconditions", blockers: kit.blockers },
      { status: 409 }
    );
  }

  // The platform's own refusals, on the same terms (#493). Allegro's sale form asks for a category,
  // a delivery profile and a title it will take, and a task that cannot answer those is refused here
  // rather than filled in halfway on somebody's live selling account. They are reported in the very
  // shape #406's are, so the caller still needs no vocabulary of its own.
  if (kit.allegro && kit.allegro.blockers.length > 0) {
    return NextResponse.json(
      {
        error: "preconditions",
        blockers: kit.allegro.blockers.map((blocker) => ({ ...blocker, subjects: [], stampIds: [] })),
      },
      { status: 409 }
    );
  }

  return NextResponse.json(kit);
}
