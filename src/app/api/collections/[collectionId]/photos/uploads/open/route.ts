import { NextRequest, NextResponse } from "next/server";
import { openPhotoUpload } from "@/lib/browser-uploads";
import { answerFileUpload } from "@/lib/file-upload-route";

/** Begin sending a photo to storage (#3579), described and not sent, so that what the app would not take is
 * refused first. `through: "app"` where the storage takes nothing from a browser: then the file is the body
 * of `POST photos/uploads`. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ collectionId: string }> }) {
  const { collectionId } = await params;
  const { mime, totalBytes } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  return answerFileUpload(async (userId) => {
    const file = { mime: String(mime), totalBytes: Number(totalBytes) };
    const opened = await openPhotoUpload(userId, collectionId, file);
    return NextResponse.json(opened ?? { through: "app" }, { status: opened ? 201 : 200 });
  });
}
