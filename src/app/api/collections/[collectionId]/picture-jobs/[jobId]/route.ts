import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { assertCollectionOwner, PhotoAuthError } from "@/lib/photos";
import { pictureJobAnswer } from "@/lib/picture-jobs";

// What came of work on a picture that took longer than the request which asked for it (#3577). Waits a
// while itself, so the page asks again at once.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ collectionId: string; jobId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { collectionId, jobId } = await params;
  try {
    await assertCollectionOwner(session.user.id, collectionId);
  } catch (err) {
    if (err instanceof PhotoAuthError) return NextResponse.json({ error: "Not found" }, { status: 404 });
    throw err;
  }
  const answer = await pictureJobAnswer(collectionId, jobId);
  if (!answer) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(answer);
}
