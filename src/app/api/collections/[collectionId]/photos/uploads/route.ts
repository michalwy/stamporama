import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { PhotoAuthError, PhotoValidationError } from "@/lib/photos";
import { takeUploadedPhoto } from "@/lib/picture-jobs";
import { MAX_UPLOAD_BYTES } from "@/lib/photos/process";
import { logError } from "@/lib/platform/server-log";

// Eager, pre-Save photo upload (#112): the file is the body, whatever its size, and goes to storage as it
// comes in; the photo is made of it in the background (#3577). A route handler and not a server action, as
// the other binary boundaries are. The dialog references the returned upload id in its pending change-set
// until Save.
//
// 201 with the staged upload, or 202 with a job to ask about (`picture-jobs/[jobId]`) when making it takes
// longer than a request should.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;

  if (Number(request.headers.get("content-length")) > MAX_UPLOAD_BYTES * 1.01) {
    return NextResponse.json({ error: "Image is too large (max 200 MB)." }, { status: 413 });
  }
  const body = await pictureIn(request);
  if (!body) {
    return NextResponse.json({ error: "No file provided." }, { status: 400 });
  }

  try {
    const answer = await takeUploadedPhoto(session.user.id, collectionId, body);
    if (answer.status === "waiting") return NextResponse.json({ jobId: answer.jobId }, { status: 202 });
    if (answer.status === "error") return NextResponse.json({ error: answer.message }, { status: 400 });
    return NextResponse.json(answer.result, { status: 201 });
  } catch (err) {
    if (err instanceof PhotoAuthError) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (err instanceof PhotoValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    logError("[pictures] taking an uploaded photo failed", err);
    return NextResponse.json({ error: "Failed to process image." }, { status: 500 });
  }
}

/**
 * The uploaded picture. A page that was open when the server was updated still sends a form, which is read
 * for as long as such pages may be about; nothing here sends one any more.
 */
async function pictureIn(request: NextRequest): Promise<AsyncIterable<Uint8Array> | null> {
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) return request.body;
  const file = await request.formData().then(
    (form) => form.get("file"),
    () => null
  );
  return file instanceof File ? file.stream() : null;
}
