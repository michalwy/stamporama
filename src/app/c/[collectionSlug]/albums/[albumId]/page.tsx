import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { albumPlanContext, albumPlanOverview, planAlbumFrom } from "@/lib/album-plan";
import { getAlbumPrintedReport } from "@/lib/album-printing";
import { albumSheetSummaries } from "@/lib/album-editor";
import { getAlbumGathering } from "@/lib/albums";
import { getAlbumChapters } from "@/lib/album-chapter-edits";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { AlbumScreen } from "./album-screen";

export const metadata = { title: "Album" };

interface AlbumPageProps {
  params: Promise<{ collectionSlug: string; albumId: string }>;
}

export default async function AlbumDetailPage({ params }: AlbumPageProps) {
  const { collectionSlug, albumId } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  // One read plans the whole album: entries, boxes and sheets all come out of it, and planning twice
  // would be two answers to a question that has one. The context is kept because the sheets' rows
  // (#1430) are drawn from it the way the page editor draws them.
  const context = await albumPlanContext(session.user.id, collection.id, albumId);
  if (!context || context.album.collectionId !== collection.id) notFound();
  const plan = planAlbumFrom(context);

  // The comparison against paper (#778). A second read, and it has to be: it plans each printed card
  // again on its own, from its own entries, which is not something the album's plan produces — the
  // live plan steps over a printed sheet rather than laying it out.
  //
  // Where the album's contents come from (#3261) is a third: its goal, how many checklists *Gather
  // new checklists* would add, and the entries the goal no longer names. The per-browser switch is
  // read for an album with no goal only.
  //
  // The album's chapters by area (#3262) are a fourth — what each holds, its prefix, and what it could
  // be split into, for the Sheets list's headings and the Chapters… dialog.
  const [printedReport, sheets, gathering, chapters] = await Promise.all([
    getAlbumPrintedReport(session.user.id, collection.id, albumId),
    albumSheetSummaries(context, plan),
    getAlbumGathering(session.user.id, collection.id, albumId, await readIncludeSpecialised(collection.id)),
    getAlbumChapters(session.user.id, collection.id, albumId),
  ]);
  if (!gathering || !chapters) notFound();

  return (
    <AlbumScreen
      collectionSlug={collectionSlug}
      album={plan.album}
      entries={plan.entries}
      initialOverview={albumPlanOverview(plan)}
      sheets={sheets}
      printedReport={printedReport}
      nameSuggestion={plan.nameSuggestion}
      gathering={gathering}
      chapters={chapters}
    />
  );
}
