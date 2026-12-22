import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { readGenerationProgress } from "@/lib/offer-generation-progress";
import { isGenerationRunId } from "@/lib/offer-generation-progress-rules";

// How far a confirmed pass of the offer generator has got (#3394), polled by the dialog while
// `generateOffersAction` runs. Read for the signed-in collector, so a run id alone reads nothing of
// anyone else's; `null` when there is no such pass (not started yet, or already over).
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { collectionId } = await params;
  const runId = request.nextUrl.searchParams.get("run");
  if (!isGenerationRunId(runId)) {
    return NextResponse.json({ error: "Name the run." }, { status: 400 });
  }
  return NextResponse.json(
    { progress: await readGenerationProgress(session.user.id, collectionId, runId) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
