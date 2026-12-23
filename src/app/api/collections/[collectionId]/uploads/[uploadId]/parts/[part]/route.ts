import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import { NextRequest, NextResponse } from "next/server";
import { receiveUploadPart } from "@/lib/browser-uploads";
import { answerFileUpload } from "@/lib/file-upload-route";

/** The app's own address for a part (#3579), where the storage has none to give. The body is the part, and
 * goes on as it comes in. */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; uploadId: string; part: string }> }
) {
  const { collectionId, uploadId, part } = await params;
  return answerFileUpload(async (userId) => {
    const body = request.body ? Readable.fromWeb(request.body as ReadableStream) : Readable.from([]);
    await receiveUploadPart(userId, collectionId, uploadId, Number(part), body);
    return new NextResponse(null, { status: 204 });
  });
}
