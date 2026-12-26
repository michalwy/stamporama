import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getIntakeIssueIds } from "@/lib/intake/intake-copies";
import { getLotSetCompleteness } from "@/lib/lot-set-completeness";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { routeError } from "@/lib/platform/route-error";

/** The same figure for the order-level *by issue* view, whose groups are merged across every lot of
 * the purchase (#563) — so *from here* means "arrived in this parcel" rather than "in this lot",
 * which is what that view is grouped by. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ collectionId: string; purchaseId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId, purchaseId } = await params;
  try {
    const issueIds = await getIntakeIssueIds(session.user.id, collectionId, { purchaseId });
    const byIssue = await getLotSetCompleteness(
      session.user.id,
      collectionId,
      issueIds,
      { purchaseId },
      await readIncludeSpecialised(collectionId)
    );
    return NextResponse.json(byIssue);
  } catch (error) {
    return routeError(error);
  }
}
