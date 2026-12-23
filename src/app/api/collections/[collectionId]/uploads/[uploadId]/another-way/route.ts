import { NextRequest, NextResponse } from "next/server";
import { sendAnotherWay } from "@/lib/browser-uploads";
import { answerFileUpload } from "@/lib/file-upload-route";

/** Nothing of a file gets through (#3592, #3579): how to send it instead. */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; uploadId: string }> }
) {
  const { collectionId, uploadId } = await params;
  return answerFileUpload(async (userId) => NextResponse.json(await sendAnotherWay(userId, collectionId, uploadId)));
}
