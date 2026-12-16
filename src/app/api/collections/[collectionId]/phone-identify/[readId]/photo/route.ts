import { NextRequest, NextResponse } from "next/server";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { getPhotoReadThumbnail } from "@/lib/ai-suggestions/photo-identify";

// The photo of a "What stamp is this?" read (#3267), as kept: a small WebP thumbnail.

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; readId: string }> }
) {
  const { collectionId, readId } = await params;
  const ownerId = await resolveCollectionOwner(request, collectionId);
  if (!ownerId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const bytes = await getPhotoReadThumbnail(ownerId, collectionId, readId);
  if (!bytes) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return new NextResponse(new Uint8Array(bytes), {
    headers: { "content-type": "image/webp", "cache-control": "private, max-age=86400" },
  });
}
