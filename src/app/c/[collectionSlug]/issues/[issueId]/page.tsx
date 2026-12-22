import { cache } from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getCollectionAreas } from "@/lib/areas";
import { getIssueListItem, listIssueMembers } from "@/lib/shell/issue-reads";
import { getIssueCompleteness } from "@/lib/checklist-completeness";
import { formatEntityNo } from "@/lib/quick-jump";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { RecordRecentVisit } from "@/app/c/[collectionSlug]/shared/record-recent-visit";
import { IssueDetailPanel } from "./issue-detail-panel";
import { Screen } from "@/app/screen";

interface IssueDetailPageProps {
  params: Promise<{ collectionSlug: string; issueId: string }>;
}

/** The issue, read once for the title and the screen. */
const readIssue = cache(async (ownerId: string, collectionId: string, issueId: string) =>
  getIssueListItem(ownerId, collectionId, issueId, {
    includeSpecialised: await readIncludeSpecialised(collectionId),
  })
);

export async function generateMetadata({ params }: IssueDetailPageProps): Promise<Metadata> {
  const { collectionSlug, issueId } = await params;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return {};
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) return {};
  const issue = await readIssue(session.user.id, collection.id, issueId);
  if (!issue) return {};
  return {
    title: [`Issue ${formatEntityNo(issue.issueNo)}`, [issue.year, issue.name].filter(Boolean).join(", ")]
      .filter(Boolean)
      .join(" — "),
  };
}

/**
 * One issue, whole (#519): its declared catalog range, how complete it is against the copies
 * actually held, what the required stamps are worth, the full stamp tree with room to read it, and
 * the copies and offers behind it. The list's expandable row (#54) stays as it is — this is the
 * screen for when the row is not enough.
 */
export default async function IssueDetailPage({ params }: IssueDetailPageProps) {
  const { collectionSlug, issueId } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  // The specialised-checklists switch (#1617): the header, the tree and the completeness cards all
  // read the issue's checklists, and all three by the same answer.
  const includeSpecialised = await readIncludeSpecialised(collection.id);
  const issue = await readIssue(session.user.id, collection.id, issueId);
  if (!issue) notFound();

  const [areas, members, completeness] = await Promise.all([
    getCollectionAreas(session.user.id, collection.id),
    listIssueMembers(session.user.id, collection.id, issueId, undefined, null, includeSpecialised),
    getIssueCompleteness(session.user.id, collection.id, issueId, includeSpecialised),
  ]);

  return (
    <Screen height="column">
      <RecordRecentVisit
        collectionId={collection.id}
        kind="issue"
        id={issue.id}
        href={`/c/${collectionSlug}/issues/${issue.id}`}
        label={`Issue ${formatEntityNo(issue.issueNo)}`}
        sublabel={[issue.year, issue.name].filter(Boolean).join(", ") || undefined}
      />
      <IssueDetailPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        baseCurrency={collection.baseCurrency}
        issue={issue}
        members={members}
        completeness={completeness}
        areas={areas}
      />
    </Screen>
  );
}
