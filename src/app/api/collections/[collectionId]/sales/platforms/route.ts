import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { listSalePlatforms } from "@/lib/sales/sale-list";
import { routeError } from "@/lib/platform/route-error";

// Distinct platforms with at least one sale, for the Sales list filter dropdown (#166).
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
    const items = await listSalePlatforms(session.user.id, collectionId);
    return NextResponse.json({ items });
  } catch (error) {
    return routeError(error);
  }
}
