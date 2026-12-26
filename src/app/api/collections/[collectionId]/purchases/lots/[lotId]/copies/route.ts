import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getLotIntakePage, type LotCopySort } from "@/lib/intake/intake-copies";
import { parseDispositionFilter, parseLotCopyFilter } from "@/lib/intake-filter-params";
import { parseTilePhotoRoles } from "@/lib/tile-photo-roles";
import { routeError } from "@/lib/platform/route-error";

const VALID_SORT = new Set<LotCopySort>(["added", "year", "catalog", "price", "name"]);
const VALID_SORT_DIR = new Set(["asc", "desc"]);

/** One page of a lot's copies for the paginated intake view (#172). Ordered/filtered
 * server-side so scrolling never silently drops copies past a 1000-item cap. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; lotId: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { collectionId, lotId } = await params;
  const sp = request.nextUrl.searchParams;

  const offsetParam = sp.get("offset");
  const offset = offsetParam && /^\d+$/.test(offsetParam) ? parseInt(offsetParam, 10) : undefined;
  const sortParam = sp.get("sort") as LotCopySort | null;
  const sort = sortParam && VALID_SORT.has(sortParam) ? sortParam : undefined;
  const filter = parseLotCopyFilter(sp.get("filter"));
  const sortDirParam = sp.get("sortDir");
  const sortDir =
    sortDirParam && VALID_SORT_DIR.has(sortDirParam)
      ? (sortDirParam as "asc" | "desc")
      : undefined;
  // What the copies are kept for (#622) — a second, orthogonal filter axis, so it is read
  // alongside `filter` rather than folded into it.
  const disposition = parseDispositionFilter(sp.get("disposition"));
  const issueKey = sp.get("issueKey") || undefined;
  // The area and year headings a grouped view pages within (#1189). Validated no further than
  // this: they are matched against a derived reading of each copy, so an unknown key simply
  // matches nothing rather than widening the read.
  const areaKey = sp.get("areaKey") || undefined;
  const yearKey = sp.get("yearKey") || undefined;
  // Which photo slots a scan tile needs free, for its assign list (#567). Parsed through the shared
  // encoding, so what the list asked for and what the read filters on cannot disagree; anything
  // unrecognised drops out, and an absent param means no constraint at all.
  const freePhotoSlots = parseTilePhotoRoles(sp.get("freePhotoSlots"));

  try {
    const result = await getLotIntakePage(session.user.id, collectionId, lotId, {
      sort,
      sortDir,
      filter,
      disposition,
      freePhotoSlots,
      issueKey,
      areaKey,
      yearKey,
      offset,
      pageSize: 50,
    });
    return NextResponse.json(result);
  } catch (error) {
    return routeError(error);
  }
}
