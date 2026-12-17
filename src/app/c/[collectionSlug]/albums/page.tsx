import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getAlbumGoalChoices, getAlbums } from "@/lib/albums";
import { NEW_ALBUM_GOAL_PARAM } from "@/lib/album-goal-rules";
import { getAlbumTemplates } from "@/lib/album-templates";
import { getCollectionAreas } from "@/lib/areas";
import { AlbumsPanel } from "./albums-panel";
import { Screen } from "@/app/screen";

export const metadata = { title: "Albums" };

interface AlbumsPageProps {
  params: Promise<{ collectionSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AlbumsPage({ params, searchParams }: AlbumsPageProps) {
  const { collectionSlug } = await params;
  // A goal's page asking for a new album of that goal (#3263).
  const asked = (await searchParams)[NEW_ALBUM_GOAL_PARAM];
  const newAlbumGoalId = typeof asked === "string" ? asked : undefined;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const [albums, templates, areas, goals] = await Promise.all([
    getAlbums(session.user.id, collection.id),
    getAlbumTemplates(session.user.id, collection.id),
    getCollectionAreas(session.user.id, collection.id),
    getAlbumGoalChoices(session.user.id, collection.id),
  ]);

  return (
    <Screen>
      <h2
        style={{
          margin: "0 0 0.5rem",
          fontSize: "1.25rem",
          fontWeight: 600,
          color: "var(--color-text-primary)",
        }}
      >
        Albums
      </h2>
      <p
        style={{
          margin: "0 0 1.5rem",
          fontSize: "0.9375rem",
          color: "var(--color-text-muted)",
          maxWidth: "42rem",
          lineHeight: 1.6,
        }}
      >
        An album is a set of pages to print, mount and file. It takes its contents from a collecting
        goal — or, with none, from one area — gathers the checklists that belong to it in catalog order, and
        plans them onto sheets: a box for every slot, whether or not you own a copy, so a page is a
        want list until it is full. How a page looks comes from an album template in Settings, copied
        onto the album when you make it: editing the template afterwards never reaches a page you have
        already printed.
      </p>
      <AlbumsPanel
        collectionId={collection.id}
        collectionSlug={collectionSlug}
        defaultLanguage={collection.defaultLanguage}
        initialAlbums={albums}
        templates={templates}
        areas={areas}
        goals={goals}
        // Only a goal of this collection opens the dialog; anything else is an ordinary visit.
        newAlbumGoalId={goals.some((goal) => goal.id === newAlbumGoalId) ? newAlbumGoalId : undefined}
      />
    </Screen>
  );
}
