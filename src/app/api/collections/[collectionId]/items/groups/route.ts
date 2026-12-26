import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { withCompletenessSwitch } from "@/lib/specialised-checklists-preference";
import { listItemDuplicateGroups } from "@/lib/holdings/copy-list-groups";
import { readItemFilters } from "../item-filters";
import { routeError } from "@/lib/platform/route-error";

/**
 * The Copies list collapsed to one row per duplicate key (#372). A static segment ahead of
 * `[itemId]`, like the offers list's own sub-routes. Takes the flat list's whole filter set — the
 * same copies, grouped — plus which optional axes join the key.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;
  const sp = request.nextUrl.searchParams;
  const offsetParam = sp.get("offset");

  try {
    const result = await listItemDuplicateGroups(session.user.id, collectionId, {
      ...(await withCompletenessSwitch(collectionId, readItemFilters(sp))),
      axes: {
        condition: sp.get("groupByCondition") === "true",
        format: sp.get("groupByFormat") === "true",
        certificate: sp.get("groupByCertificate") === "true",
      },
      offset: offsetParam ? parseInt(offsetParam, 10) : undefined,
      pageSize: 50,
    });
    return NextResponse.json(result);
  } catch (error) {
    return routeError(error);
  }
}
