import { NextRequest, NextResponse } from "next/server";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { getCollectionPhotoStorageBytes } from "@/lib/photos";
import { logError } from "@/lib/platform/server-log";

// **What the collection holds in storage**, for Settings → Photos & storage (#3799). A route of its own
// because measuring walks every stored file: the page asks for it once it is open.

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const { collectionId } = await params;
  const ownerId = await resolveCollectionOwner(request, collectionId);
  if (!ownerId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ bytes: await getCollectionPhotoStorageBytes(ownerId, collectionId) });
  } catch (err) {
    logError(`[storage] could not measure collection ${collectionId}`, err);
    return NextResponse.json({ error: "The space used could not be measured." }, { status: 503 });
  }
}
