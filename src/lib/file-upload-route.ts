import "server-only";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "./auth";
import { FileUploadError, NoSuchFileUploadError } from "./file-uploads";
import { PhotoAuthError, PhotoValidationError } from "./photos";
import { ScanAuthError, ScanValidationError } from "./scan-sheets";
import { logError } from "./platform/server-log";

/** What the routes of a file a browser sends by itself (#3579) have in common: who asks, and what a refusal
 * looks like. */
export async function answerFileUpload(work: (userId: string) => Promise<NextResponse>): Promise<NextResponse> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return await work(session.user.id);
  } catch (err) {
    if (err instanceof PhotoAuthError || err instanceof ScanAuthError) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (err instanceof NoSuchFileUploadError) return NextResponse.json({ error: err.message }, { status: 404 });
    if (err instanceof FileUploadError || err instanceof PhotoValidationError || err instanceof ScanValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    logError("[uploads] a file on its way to storage failed", err);
    return NextResponse.json({ error: "Upload failed." }, { status: 500 });
  }
}
