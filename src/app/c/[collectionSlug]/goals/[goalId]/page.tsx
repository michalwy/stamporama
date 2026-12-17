import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getCollectionAreas } from "@/lib/areas";
import { listCollectingGoals } from "@/lib/collecting-goals";
import { Screen } from "@/app/screen";
import { GoalDetailPanel } from "./goal-detail-panel";

interface GoalPageProps {
  params: Promise<{ collectionSlug: string; goalId: string }>;
}

/** The goal, or null when it is not one of this collection's. A collection holds a handful of
 *  goals, so they are read whole rather than by a lookup of their own. */
async function findGoal(ownerId: string, collectionId: string, goalId: string) {
  const goals = await listCollectingGoals(ownerId, collectionId);
  return goals.find((g) => g.id === goalId) ?? null;
}

export async function generateMetadata({ params }: GoalPageProps): Promise<Metadata> {
  const { collectionSlug, goalId } = await params;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return {};
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) return {};
  const goal = await findGoal(session.user.id, collection.id, goalId);
  return goal ? { title: goal.name } : {};
}

/**
 * A collecting goal's own page (#3170): what the goal measures and how far it has got. It reads; the
 * goal is edited in the Goals list's dialog, opened from here by *Edit*. The figures and the goal
 * itself come through the client queries the list uses, so a save in the dialog shows at once; the
 * server only checks the goal is this collection's.
 */
export default async function GoalPage({ params }: GoalPageProps) {
  const { collectionSlug, goalId } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const goal = await findGoal(session.user.id, collection.id, goalId);
  if (!goal) notFound();
  const areas = await getCollectionAreas(session.user.id, collection.id);

  return (
    <Screen height="flow">
      <GoalDetailPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        baseCurrency={collection.baseCurrency}
        areas={areas}
        goalId={goal.id}
      />
    </Screen>
  );
}
