import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { ScanAuthError } from "@/lib/scan-sheets";
import { sendInSmallerParts } from "@/lib/scan-uploads";

/**
 * Send this upload in smaller parts (#3592): its first one did not get past a proxy. Answers how the
 * upload is to be sent from here, the same as opening it does, and unchanged where nothing changes.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; uploadId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId, uploadId } = await params;
  try {
    return NextResponse.json(await sendInSmallerParts(session.user.id, collectionId, uploadId));
  } catch (err) {
    if (err instanceof ScanAuthError) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ error: "Failed to change how the scan is sent." }, { status: 500 });
  }
}
