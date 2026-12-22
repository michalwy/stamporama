import { cache } from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { formatEntityNo } from "@/lib/quick-jump";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getCollectionAreas } from "@/lib/areas";
import { getStampListItem, getStampRelatives } from "@/lib/shell/stamp-reads";
import { getIssueListItem } from "@/lib/shell/issue-reads";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { listStampCopyPhotos } from "@/lib/copy-photos";
import { RecordRecentVisit } from "@/app/c/[collectionSlug]/shared/record-recent-visit";
import { StampDetailPanel } from "./stamp-detail-panel";
import { Screen } from "@/app/screen";

interface StampDetailPageProps {
  params: Promise<{ collectionSlug: string; stampId: string }>;
}

/** The stamp, read once for the title and the screen. */
const readStamp = cache(async (ownerId: string, collectionId: string, stampId: string) =>
  getStampListItem(ownerId, collectionId, stampId, {
    includeSpecialised: await readIncludeSpecialised(collectionId),
  })
);

export async function generateMetadata({ params }: StampDetailPageProps): Promise<Metadata> {
  const { collectionSlug, stampId } = await params;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return {};
  try {
    const collection = await getCollectionBySlug(session.user.id, collectionSlug);
    if (!collection) return {};
    const stamp = await readStamp(session.user.id, collection.id, stampId);
    return {
      title: `Stamp ${formatEntityNo(stamp.stampNo)} — ${stamp.name ?? stamp.catalogNumbers[0]?.number ?? "untitled"}`,
    };
  } catch {
    return {};
  }
}

/**
 * One stamp, whole (#518): its identity and catalog numbers, its photos, what every catalog says
 * it is worth, where it sits in the variant tree, which issue it belongs to, and the copies and
 * offers behind it. The edit dialogs stay where they are — every field is written through the
 * dialog that already owned it, including the variant tree's own operations (#630).
 */
export default async function StampDetailPage({ params }: StampDetailPageProps) {
  const { collectionSlug, stampId } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  // The specialised-checklists switch (#1617), for every read below that names the stamp's checklists.
  const includeSpecialised = await readIncludeSpecialised(collection.id);
  let stamp;
  try {
    stamp = await readStamp(session.user.id, collection.id, stampId);
  } catch {
    notFound();
  }
  // Another of this owner's collections is somebody else's screen as far as this slug is concerned.
  if (stamp.collectionId !== collection.id) notFound();

  const [areas, relatives, copyPhotos] = await Promise.all([
    getCollectionAreas(session.user.id, collection.id),
    getStampRelatives(session.user.id, collection.id, stampId, { includeSpecialised }),
    listStampCopyPhotos(session.user.id, collection.id, stampId),
  ]);
  // The issue the Variants card writes against (#630), read through the Issues list' own
  // enrichment so the add dialog offers the checklists and the range prompt it offers there.
  const treeIssue = relatives.treeIssueId
    ? await getIssueListItem(session.user.id, collection.id, relatives.treeIssueId, {
        includeSpecialised,
      })
    : null;

  return (
    <Screen height="column">
      <RecordRecentVisit
        collectionId={collection.id}
        kind="stamp"
        id={stamp.id}
        href={`/c/${collectionSlug}/stamps/${stamp.id}`}
        // Named the way the page's own title names it: the stamp's name, and its first catalog
        // number when it has none.
        label={stamp.name ?? stamp.catalogNumbers[0]?.number ?? "Untitled stamp"}
        sublabel={stamp.issuedYear ? String(stamp.issuedYear) : undefined}
      />
      <StampDetailPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        baseCurrency={collection.baseCurrency}
        stamp={stamp}
        relatives={relatives}
        treeIssue={treeIssue}
        areas={areas}
        copyPhotos={copyPhotos}
      />
    </Screen>
  );
}
