import { NextRequest, NextResponse } from "next/server";
import { completePhotoUpload } from "@/lib/browser-uploads";
import { answerFileUpload } from "@/lib/file-upload-route";

/** All of a photo is in storage (#3579): make the photo of it. Answers as `POST photos/uploads` does, 201
 * with the staged upload or 202 with a job to ask about, and the same again when asked again. */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; uploadId: string }> }
) {
  const { collectionId, uploadId } = await params;
  return answerFileUpload(async (userId) => {
    const answer = await completePhotoUpload(userId, collectionId, uploadId);
    if (answer.status === "waiting") return NextResponse.json({ jobId: answer.jobId }, { status: 202 });
    if (answer.status === "error") return NextResponse.json({ error: answer.message }, { status: 400 });
    return NextResponse.json(answer.result, { status: 201 });
  });
}
