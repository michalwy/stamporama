import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { routeError } from "@/lib/platform/route-error";
import { readPackingMode } from "@/lib/sales/packing-mode-read";

/** What Packing mode shows (#3718): the sale's copies, its cards, and what the next card can be. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; saleId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId, saleId } = await params;
  try {
    return NextResponse.json(await readPackingMode(session.user.id, collectionId, saleId));
  } catch (error) {
    return routeError(error);
  }
}
