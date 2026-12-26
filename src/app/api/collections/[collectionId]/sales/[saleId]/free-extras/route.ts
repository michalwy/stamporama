import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { listFreeExtraCandidates } from "@/lib/sales/sale-line-pickers";
import { SaleActionBlockedError } from "@/lib/sales/sale-core";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { readFreeExtraFilterQuery } from "@/lib/free-extra-filters";
import { routeError } from "@/lib/platform/route-error";

// The copies a sale may give away as free extras (#2408), ranked cheapest first with their values in
// the sale's currency — whole complete sets apart from the loose copies above them (#2422). The dialog
// proposes from them as the limits are typed. The query string carries the dialog's filters (#2423):
// area, year, condition, certificate and format.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; saleId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId, saleId } = await params;
  try {
    // Which checklists count as series is the screens' switch (#1617), as for complete-set offers.
    return NextResponse.json(
      await listFreeExtraCandidates(
        session.user.id,
        collectionId,
        saleId,
        await readIncludeSpecialised(collectionId),
        readFreeExtraFilterQuery(request.nextUrl.searchParams)
      )
    );
  } catch (e) {
    if (e instanceof SaleActionBlockedError) {
      return NextResponse.json({ error: e.message }, { status: 422 });
    }
    return routeError(e);
  }
}
