import { NextRequest, NextResponse } from "next/server";
import { planUpload } from "@/lib/browser-uploads";
import { answerFileUpload } from "@/lib/file-upload-route";

/** The parts of a file that are still to be sent, and where to (#3579). Asked before the first one, after
 * one that failed, and when an upload is taken up again. */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; uploadId: string }> }
) {
  const { collectionId, uploadId } = await params;
  return answerFileUpload(async (userId) => NextResponse.json(await planUpload(userId, collectionId, uploadId)));
}
