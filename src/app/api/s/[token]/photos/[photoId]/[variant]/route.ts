import { NextRequest, NextResponse } from "next/server";
import { clientAddress } from "@/lib/rate-limit";
import { rateLimit } from "@/lib/rate-limit-store";
import { verifySaleShareToken } from "@/lib/sale-share";
import { canServeSaleSharePhoto } from "@/lib/sale-share-choice";
import { getPhotoForServing } from "@/lib/photos";
import { getStorage, toWebStream, variantKey } from "@/lib/storage";
import type { PhotoVariant } from "@/lib/storage";
import { routeError } from "@/lib/platform/route-error";
import { missingFileAsNotFound } from "@/lib/storage/missing-file";

// Scans on the buyer's page (#699).
//
// A route of its own rather than a widening of the collection-scoped one, `/api/t/…`'s reasoning:
// the photo route the app already has authorises by *collection* — a session or an Assistant token
// acting as the owner — and what is needed here is the opposite shape, a credential that authorises
// **one sale** and, through it, exactly the pictures of the copies it is asking about. Teaching the
// collection route a second kind of caller would put a token check on the hot path of every
// thumbnail in the app, and one mistake in it would be a mistake about the whole collection.
//
// The scoping question is asked by `canServeSaleSharePhoto`, in the domain, beside the read that
// puts the ids on the page. Nothing here trusts the id in the URL: an id for a photo of a copy that
// is not a candidate on this order 404s exactly as an invented one does.
//
// The pictures are the page's whole point — what separates two copies of one stamp is a thin, a
// corner perf, the cancel, and none of that is legible without them.

const VALID_VARIANTS = new Set<PhotoVariant>(["full", "thumb"]);

/** Higher than the page's, because one page is many pictures: three candidates with fronts and backs
 *  on a couple of lines is a burst of a dozen, and a limit that stopped that would be a limit on
 *  looking at the stamps. */
const PHOTO_LIMIT = 400;
const PHOTO_WINDOW_MS = 60_000;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string; photoId: string; variant: string }> }
) {
  const { token, photoId, variant } = await params;

  const limited = await rateLimit(
    `sale-share-photo:${clientAddress(request.headers)}`,
    PHOTO_LIMIT,
    PHOTO_WINDOW_MS
  );
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } }
    );
  }

  // Not touched: the visit is the page, and a receipt written once per thumbnail would say more
  // about how many scans a listing carries than about anyone having read the question.
  const verified = await verifySaleShareToken(token, { touch: false });
  if (!verified.ok) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (!VALID_VARIANTS.has(variant as PhotoVariant)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!(await canServeSaleSharePhoto(verified.access, photoId))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const photo = await getPhotoForServing(verified.access.collectionId, photoId);
  // The scoping check above already proved the photo is on a copy of this order's own listings; this
  // second check is the same belt-and-braces the collection route wears — the sale's own collection
  // must be the one the picture belongs to, whatever a future edit to either query does.
  if (!photo || photo.collectionId !== verified.access.collectionId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const storage = getStorage(photo.storageBackend);
  const key = variantKey(photo.storageKey, variant as PhotoVariant, photo.mime);

  // `?inline=1`: the bytes from this origin rather than a redirect to the bucket (#2898), as the
  // collection route serves them to the measuring viewer (#614) — a picture from another origin
  // taints the canvas the perforation count and the watermark view read pixels out of. Asked once per
  // measurement, never per thumbnail, so the proxy hop is the cheap side.
  if (request.nextUrl.searchParams.get("inline") !== null) {
    let object;
    try {
      object = await storage.get(key, photo.mime, "delivery");
    } catch (error) {
      return routeError(missingFileAsNotFound(error));
    }
    return new Response(toWebStream(object.stream), {
      status: 200,
      headers: {
        "X-Content-Type-Options": "nosniff",
        "Content-Type": object.mime,
        "Content-Length": String(object.sizeBytes),
        "Cache-Control": "private, max-age=3600",
      },
    });
  }

  let resolved;
  try {
    resolved = await storage.resolveUrl(key, photo.mime);
  } catch (error) {
    return routeError(missingFileAsNotFound(error));
  }

  if (resolved.kind === "redirect") {
    return NextResponse.redirect(resolved.url);
  }

  return new Response(toWebStream(resolved.object.stream), {
    status: 200,
    headers: {
      "Content-Type": resolved.object.mime,
      "Content-Length": String(resolved.object.sizeBytes),
      // Bytes are immutable per key, so a long cache is safe — and **private**, because the token
      // gates every request and a shared cache holding these would be a second copy with no token
      // on it.
      "Cache-Control": "private, max-age=3600",
    },
  });
}
