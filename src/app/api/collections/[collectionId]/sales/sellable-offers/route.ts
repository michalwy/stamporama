import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { listSellableOffers } from "@/lib/sales/sale-line-pickers";
import { routeError } from "@/lib/platform/route-error";

// Sellable-offer picker for the record-sale dialog (ADR-0012, #166): active/paused offers with
// their still-available units, optionally scoped to one platform — or, with `salePlatformId`, what a
// sale on that platform can take from every platform (#2343).
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;
  const platformId = request.nextUrl.searchParams.get("platformId") || undefined;
  const salePlatformId = request.nextUrl.searchParams.get("salePlatformId") || undefined;

  try {
    const items = await listSellableOffers(session.user.id, collectionId, { platformId, salePlatformId });
    return NextResponse.json({ items });
  } catch (error) {
    return routeError(error);
  }
}
