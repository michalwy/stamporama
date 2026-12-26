import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getOverviewProgress } from "@/lib/overview";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { routeError } from "@/lib/platform/route-error";

// The Overview screen's Progress section (#651): coverage by collecting goal (#3156), checklist
// completeness and growth. Its own route beside `overview/value` so each section loads — and shows
// its skeleton — on its own (#649).
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;

  try {
    return NextResponse.json(await getOverviewProgress(
        session.user.id,
        collectionId,
        await readIncludeSpecialised(collectionId)
      ));
  } catch (error) {
    return routeError(error);
  }
}
