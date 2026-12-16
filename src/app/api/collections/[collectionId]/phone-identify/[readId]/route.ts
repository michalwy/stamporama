import { NextRequest, NextResponse } from "next/server";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { getPhotoRead } from "@/lib/ai-suggestions/photo-identify";

// One "What stamp is this?" read as the phone screen shows it (#3267): its state, and once done the
// shortlist with what the collection says of each stamp. The screen asks every second and a half
// while the read is going.

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; readId: string }> }
) {
  const { collectionId, readId } = await params;
  const ownerId = await resolveCollectionOwner(request, collectionId);
  if (!ownerId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const read = await getPhotoRead(ownerId, collectionId, readId);
  if (!read) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(read, { headers: { "cache-control": "no-store" } });
}
