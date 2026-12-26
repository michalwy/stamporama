import { NextRequest, NextResponse } from "next/server";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { startPhotoRead } from "@/lib/ai-suggestions/photo-identify";
import { MAX_PHOTO_BYTES, isPhotoType } from "@/lib/ai-suggestions/photo-identify-rules";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// **"What stamp is this?"** (#3267; ADR-0089 §13): the phone sends a photo it cropped to the stamp,
// and an optional hint; the read starts in the background and its id comes back at once, for the
// screen to follow (`[readId]`). A route rather than a server action because a phone photo can be
// larger than an action's body limit.

export async function POST(request: NextRequest, { params }: { params: Promise<{ collectionId: string }> }) {
  const { collectionId } = await params;
  const ownerId = await resolveCollectionOwner(request, collectionId);
  if (!ownerId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "The form could not be read." }, { status: 400 });
  const photo = form.get("photo");
  if (!photo || typeof photo !== "object" || !("arrayBuffer" in photo)) {
    return NextResponse.json({ error: "Take a photo first." }, { status: 400 });
  }
  if (photo.type && !isPhotoType(photo.type)) {
    return NextResponse.json({ error: "That file is not a photo." }, { status: 400 });
  }
  if (photo.size > MAX_PHOTO_BYTES) return NextResponse.json({ error: "The photo is too large." }, { status: 400 });

  const started = await startPhotoRead(ownerId, collectionId, {
    bytes: Buffer.from(await photo.arrayBuffer()),
    hint: form.get("hint"),
  });
  if (!started.ok) return NextResponse.json({ error: started.message }, { status: 409 });
  countUse(collectionId, used("ai_help_used", { kind: "photo_identified" }));
  return NextResponse.json({ readId: started.readId });
}
