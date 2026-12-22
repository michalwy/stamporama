"use client";

import type { CSSProperties } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { getGoalAlbumsAction, getGoalAlbumSheetsAction } from "@/app/actions/collecting-goals";
import { NEW_ALBUM_GOAL_PARAM, albumYearsLabel } from "@/lib/album-goal-rules";
import { goalListHref } from "@/lib/collecting-goal-mark-rules";
import { languageLabel } from "@/lib/languages";
import { DETAIL_BUTTON, DetailCard } from "@/app/c/[collectionSlug]/shared/detail-page";
import { collectingGoalsKey } from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { Icon } from "@/app/icons";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";

// The **Albums** card of a goal's page (#3263): where the goal is mounted. One row per album made
// from the goal — its years, language, entries and sheets — with what it is waiting for, and under
// them the goal's stamps that are in none of the albums.
//
// It reads; an album is gathered, linked and edited on its own screens, which every figure here
// opens. Each figure is that screen's own, read by that screen's rule (`goal-albums.ts`).

const TH: CSSProperties = {
  textAlign: "left",
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--color-text-muted)",
  padding: "0 0.5rem 0.375rem",
  borderBottom: "1px solid var(--color-border)",
};

const TD: CSSProperties = {
  padding: "0.5rem",
  borderBottom: "1px solid var(--color-border)",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  verticalAlign: "middle",
};

const MUTED: CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };

const CHIP: CSSProperties = {
  display: "inline-block",
  fontSize: "0.75rem",
  padding: "0.0625rem 0.4rem",
  borderRadius: "0.3rem",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  textDecoration: "none",
  whiteSpace: "nowrap",
};

const WAITING_CHIP: CSSProperties = {
  ...CHIP,
  borderColor: "var(--color-warning-border)",
  background: "var(--color-warning-soft)",
  color: "var(--color-warning)",
};

const LINK: CSSProperties = { color: "var(--color-accent)", textDecoration: "none" };

/** The keys sit under the goals' key, so every save, pause and delete of a goal re-reads the card.
 *  An album changes on other screens — gathered, linked, printed — so nothing here is kept fresh:
 *  coming back to the page reads it again. */
function useGoalAlbums(collectionId: string, goalId: string) {
  return useQuery({
    queryKey: [...collectingGoalsKey(collectionId), "albums", goalId],
    queryFn: () => getGoalAlbumsAction(collectionId, goalId),
    staleTime: 0,
  });
}

function useGoalAlbumSheets(collectionId: string, goalId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...collectingGoalsKey(collectionId), "albums", goalId, "sheets"],
    queryFn: () => getGoalAlbumSheetsAction(collectionId, goalId),
    enabled,
    staleTime: 0,
  });
}

export function GoalAlbumsCard({
  collectionId,
  collectionSlug,
  goalId,
  hasScope,
}: {
  collectionId: string;
  collectionSlug: string;
  goalId: string;
  /** Whether the goal has a line of its own: without one there is nothing to make an album of. */
  hasScope: boolean;
}) {
  const { data } = useGoalAlbums(collectionId, goalId);
  const albums = data?.albums ?? [];
  const { data: sheets } = useGoalAlbumSheets(collectionId, goalId, albums.length > 0);
  // Held back until it is read, so the card appears once, with its contents (`DetailCard`).
  if (!data) return null;

  const newAlbum = hasScope ? (
    <Link
      href={`/c/${collectionSlug}/albums?${new URLSearchParams({ [NEW_ALBUM_GOAL_PARAM]: goalId }).toString()}`}
      style={{ ...DETAIL_BUTTON, textDecoration: "none" }}
    >
      <Icon name="add" size="sm" /> New album for this goal
    </Link>
  ) : null;
  const inNoAlbumHref = goalListHref(`/c/${collectionSlug}/stamps`, {
    goalId,
    status: "any",
    noAlbum: true,
  });

  return (
    <DetailCard title="Albums" count={albums.length > 0 ? albums.length : null} actions={newAlbum}>
      {albums.length === 0 ? (
        <span style={MUTED} data-testid="goal-albums-empty">
          No album is made from this goal yet.
        </span>
      ) : (
        <>
          <table data-testid="goal-albums" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={TH}>Album</th>
                <th style={TH}>Years</th>
                <th style={TH}>Language</th>
                <th style={{ ...TH, textAlign: "right" }}>Entries</th>
                <th style={TH}>Sheets</th>
                <th style={TH} aria-label="Waiting" />
              </tr>
            </thead>
            <tbody>
              {albums.map((album) => {
                const href = `/c/${collectionSlug}/albums/${album.id}`;
                const years = albumYearsLabel(album.yearFrom, album.yearTo);
                const planned = sheets?.[album.id];
                return (
                  <tr key={album.id}>
                    <td style={{ ...TD, fontWeight: 500 }}>
                      <Link href={href} style={LINK}>
                        {album.name}
                      </Link>
                    </td>
                    <td style={{ ...TD, whiteSpace: "nowrap", color: years ? undefined : "var(--color-text-muted)" }}>
                      {years ?? "All years"}
                    </td>
                    <td style={TD}>{languageLabel(album.language)}</td>
                    <td style={{ ...TD, textAlign: "right" }}>{album.entries}</td>
                    <td style={{ ...TD, whiteSpace: "nowrap" }}>
                      {planned ? (
                        <>
                          {planned.sheets}
                          <span style={{ color: "var(--color-text-muted)" }}> · {planned.printed} printed</span>
                        </>
                      ) : (
                        <span style={{ color: "var(--color-text-muted)" }}>…</span>
                      )}
                    </td>
                    <td style={{ ...TD, textAlign: "right" }}>
                      <span style={{ display: "inline-flex", gap: "0.375rem", flexWrap: "wrap", justifyContent: "flex-end" }}>
                        {album.waiting > 0 && (
                          <Tooltip content="The goal names checklists this album does not hold yet. Gather them on the album's Entries tab.">
                            <Link href={`${href}?tab=entries`} style={WAITING_CHIP}>
                              {album.waiting} new {album.waiting === 1 ? "checklist" : "checklists"} to gather
                            </Link>
                          </Tooltip>
                        )}
                        {album.outside > 0 && (
                          <Tooltip content="The album holds entries it would not gather today. They stay and print until you remove them on its Entries tab.">
                            <Link href={`${href}?tab=entries`} style={CHIP}>
                              {album.outside} {album.outside === 1 ? "entry" : "entries"} outside the goal
                            </Link>
                          </Tooltip>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {data.stampsInNoAlbum > 0 && (
            <p style={{ ...MUTED, margin: "0.75rem 0 0" }} data-testid="goal-albums-gap">
              Stamps of the goal in no album:{" "}
              <strong style={{ color: "var(--color-text-primary)" }}>{data.stampsInNoAlbum}</strong>{" "}
              ·{" "}
              <Link href={inNoAlbumHref} style={LINK}>
                Open the Stamps list
              </Link>
            </p>
          )}
        </>
      )}
    </DetailCard>
  );
}
