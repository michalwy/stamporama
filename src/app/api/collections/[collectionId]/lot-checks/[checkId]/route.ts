import { NextRequest, NextResponse } from "next/server";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { getLotCheck, lotCheckProgressOf } from "@/lib/ai-suggestions/lot-check";

// One lot check as its screens show it (#3816, #3817). A screen asks every two seconds while a photo is being
// read and sends what it has seen (`known`): judging a lot again is work, so until a photo has moved on the
// answer is only that nothing has.

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; checkId: string }> }
) {
  const { collectionId, checkId } = await params;
  const ownerId = await resolveCollectionOwner(request, collectionId);
  if (!ownerId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const noStore = { headers: { "cache-control": "no-store" } };
  const known = request.nextUrl.searchParams.get("known");
  if (known !== null && known === (await lotCheckProgressOf(ownerId, collectionId, checkId))) {
    return NextResponse.json({ unchanged: true }, noStore);
  }
  const check = await getLotCheck(ownerId, collectionId, checkId);
  if (!check) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ check }, noStore);
}
