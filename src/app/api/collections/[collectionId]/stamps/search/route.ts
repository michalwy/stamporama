import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { searchStampsForPicker } from "@/lib/stamps";
import { readSearchParam } from "@/lib/text-input";
import { CATALOG_SCOPE_PARAM, parseCatalogScope } from "@/lib/catalog-search-scope";
import { routeError } from "@/lib/platform/route-error";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId } = await params;
  const query = readSearchParam(request.nextUrl.searchParams, "q") ?? "";
  // The catalogues a number is searched in (#2529) — the pickers' shared choice; absent is every one.
  const catalogScope = parseCatalogScope(request.nextUrl.searchParams.get(CATALOG_SCOPE_PARAM));

  try {
    const items = await searchStampsForPicker(session.user.id, collectionId, query, { catalogScope });
    return NextResponse.json({ items });
  } catch (error) {
    return routeError(error);
  }
}
