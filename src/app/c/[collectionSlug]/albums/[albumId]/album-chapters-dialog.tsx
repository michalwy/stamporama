"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  DialogBody,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogShell,
} from "@/app/dialog-shell";
import {
  addAlbumChaptersForOutsideAction,
  mergeAlbumChaptersAction,
  removeAlbumChapterAction,
  reorderAlbumChaptersAction,
  setAlbumChapterTitlePageAction,
  splitAlbumChapterAction,
  type AlbumActionState,
} from "@/app/actions/albums";
import type { AlbumChapterView, AlbumChaptersView } from "@/lib/album-chapter-edits";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  DragGrip,
  InsertionLine,
  dragStyle,
  showLineAt,
  useReorderList,
} from "@/app/c/[collectionSlug]/shared/reorder-list";

// The album's **Chapters…** dialog (#3262): the chapters in the order the album prints them, and the
// gestures that change them — drag to reorder, tick to merge, split, *Title page* per chapter.
//
// Every gesture is saved as it is made, as everything else on the album's screen is, and the list
// is the server's own after each: the dialog reads `chapters` from the screen, which is refreshed.
// Nothing here files a checklist in a chapter — a checklist's chapter is the area its issue is in.

const MUTED: React.CSSProperties = {
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
};

const ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.625rem",
  padding: "0.5rem 0.75rem",
  background: "var(--color-bg-elevated)",
  borderBottom: "1px solid var(--color-border)",
};

const NUMBER: React.CSSProperties = {
  flex: "0 0 1.5rem",
  textAlign: "right",
  fontVariantNumeric: "tabular-nums",
  ...MUTED,
};

const LINK_BTN: React.CSSProperties = {
  padding: 0,
  border: "none",
  background: "transparent",
  color: "var(--color-accent)",
  fontSize: "0.8125rem",
  cursor: "pointer",
};

function checklists(n: number): string {
  return n === 1 ? "1 checklist" : `${n} checklists`;
}

/** What a chapter says about itself under its name: its prefix, how much it holds, and its years. */
function chapterFacts(chapter: AlbumChapterView): string {
  return [
    chapter.prefix,
    chapter.entries === 0 ? "no checklists yet" : checklists(chapter.entries),
    chapter.years,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function AlbumChaptersDialog({
  collectionId,
  albumId,
  albumName,
  chapters,
  onClose,
}: {
  collectionId: string;
  albumId: string;
  albumName: string;
  chapters: AlbumChaptersView;
  onClose: () => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  // The order as dragged, shown at once; the server's own takes over when it comes back.
  const [items, setItems] = useState(chapters.chapters);
  const [syncedFrom, setSyncedFrom] = useState(chapters.chapters);
  if (syncedFrom !== chapters.chapters) {
    setSyncedFrom(chapters.chapters);
    setItems(chapters.chapters);
  }

  function run(action: () => Promise<AlbumActionState>, after?: () => void) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await action();
      if (result.status === "error") {
        setError(result.message);
        setItems(chapters.chapters);
        return;
      }
      setNotice(result.status === "success" ? (result.message ?? null) : null);
      after?.();
      router.refresh();
    });
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setItems(next);
    run(() =>
      reorderAlbumChaptersAction(
        collectionId,
        albumId,
        next.map((c) => c.id)
      )
    );
  }

  const explicit = chapters.explicit;
  const drag = useReorderList(explicit && !isPending && items.length > 1, move);
  // Only chapters still in the album can be merged — a tick left on one merged away is dropped.
  const merging = items.filter((c) => picked.has(c.id)).map((c) => c.id);

  function toggle(id: string) {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }

  function actions(chapter: AlbumChapterView, at: number): RowAction[] {
    return [
      {
        key: "up",
        label: "Move up",
        icon: "stepUp",
        disabled: at === 0,
        onSelect: () => move(at, at - 1),
      },
      {
        key: "down",
        label: "Move down",
        icon: "stepDown",
        disabled: at === items.length - 1,
        onSelect: () => move(at, at + 1),
      },
      {
        key: "split",
        label:
          chapter.splitInto === null
            ? "Split"
            : `Split into ${chapter.splitInto} ${chapter.splitInto === 1 ? "chapter" : "chapters"}`,
        icon: "splitRows",
        separatorBefore: true,
        disabled: chapter.splitInto === null,
        hint:
          chapter.splitInto === null
            ? "There is no area under this chapter's to split it into"
            : chapter.areaIds.length > 1
              ? "One chapter per area again, each with its own title page and prefix"
              : "Each area under it becomes a chapter with its own title page and prefix",
        onSelect: () => run(() => splitAlbumChapterAction(collectionId, albumId, chapter.id)),
      },
      {
        key: "remove",
        label: "Remove chapter",
        icon: "delete",
        danger: true,
        separatorBefore: true,
        disabled: chapter.titlePageOnCard,
        hint: chapter.titlePageOnCard
          ? "Its title page is on a printed card"
          : chapter.entries === 0
            ? "It holds no checklist"
            : `Its ${checklists(chapter.entries)} stay in the album, after the last chapter`,
        onSelect: () => run(() => removeAlbumChapterAction(collectionId, albumId, chapter.id)),
      },
    ];
  }

  return (
    <DialogShell title={`Chapters — ${albumName}`} onClose={() => !isPending && onClose()} maxWidth="46rem">
      <DialogBody>
        <p style={{ ...MUTED, margin: "0 0 1rem", lineHeight: 1.6 }}>
          A chapter is one area of the album, or several merged. It starts a new sheet, opens with its
          own title page, prints its years as headings and names its sheets under its own prefix. A
          checklist is in the chapter of the area its issue is filed in. Changing chapters re-plans
          the sheets that are not printed yet; a printed card stays as it is, and Printed cards says
          what differs.
        </p>

        {!explicit && (
          <p
            style={{
              ...MUTED,
              margin: "0 0 1rem",
              padding: "0.625rem 0.75rem",
              border: "1px solid var(--color-border)",
              borderRadius: "0.5rem",
              lineHeight: 1.6,
            }}
          >
            This album is <strong>one chapter</strong> of its own area: it reads by year and names every
            sheet under one prefix, with no title page made for it.{" "}
            {items[0]?.splitInto
              ? "Splitting it gives each area under it a chapter of its own."
              : "There is no area under it to split it into."}
          </p>
        )}

        <div
          {...(drag?.containerProps ?? {})}
          style={{
            border: "1px solid var(--color-border)",
            borderBottom: "none",
            borderRadius: "0.5rem",
            overflow: "hidden",
          }}
          data-testid="album-chapters"
        >
          {items.map((chapter, at) => (
            <div key={chapter.id || "own"}>
              {showLineAt(drag, at) && <InsertionLine />}
              <div {...(drag?.itemProps(at) ?? {})} style={{ ...ROW, ...dragStyle(drag, at) }}>
                {explicit && (
                  <input
                    type="checkbox"
                    aria-label={`Choose ${chapter.name} to merge`}
                    checked={picked.has(chapter.id)}
                    disabled={isPending}
                    onChange={() => toggle(chapter.id)}
                  />
                )}
                {explicit && items.length > 1 && <DragGrip label="Drag to reorder the chapters" />}
                <span style={NUMBER}>{at + 1}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span
                    style={{
                      display: "block",
                      fontSize: "0.9375rem",
                      fontWeight: 600,
                      color: "var(--color-text-primary)",
                    }}
                  >
                    {chapter.title}
                    {chapter.title !== chapter.name && (
                      <span style={{ ...MUTED, fontWeight: 400 }}> {chapter.name}</span>
                    )}
                  </span>
                  <span style={{ ...MUTED, display: "block" }}>{chapterFacts(chapter)}</span>
                </span>
                {explicit ? (
                  <Tooltip
                    align="end"
                    content={
                      chapter.titlePageOnCard
                        ? "This chapter's title page is on a printed card, so it stays in the album."
                        : chapter.titlePage
                          ? "The chapter opens with its title page. Untick for no title page — the page is kept and comes back as you left it."
                          : "No title page: the chapter starts with its first sheet of stamps."
                    }
                  >
                    <label
                      style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem", ...MUTED }}
                    >
                      <input
                        type="checkbox"
                        checked={chapter.titlePage}
                        disabled={isPending || (chapter.titlePage && chapter.titlePageOnCard)}
                        onChange={(e) => {
                          const on = e.target.checked;
                          run(() => setAlbumChapterTitlePageAction(collectionId, albumId, chapter.id, on));
                        }}
                      />
                      Title page
                    </label>
                  </Tooltip>
                ) : (
                  chapter.splitInto !== null && (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => run(() => splitAlbumChapterAction(collectionId, albumId, chapter.id))}
                      style={{ ...LINK_BTN, cursor: isPending ? "default" : "pointer" }}
                    >
                      Split into {chapter.splitInto} {chapter.splitInto === 1 ? "chapter" : "chapters"}
                    </button>
                  )
                )}
                {explicit && <RowActionsMenu ariaLabel="Chapter actions" actions={actions(chapter, at)} />}
              </div>
            </div>
          ))}
          {showLineAt(drag, items.length) && <InsertionLine />}
        </div>

        {chapters.outside > 0 && (
          <p style={{ ...MUTED, margin: "0.75rem 0 0", lineHeight: 1.6 }}>
            {chapters.outside === 1
              ? "1 checklist is in no chapter: its area is not one of the chapters'. It prints after the last chapter."
              : `${chapters.outside} checklists are in no chapter: their areas are not among the chapters'. They print after the last chapter.`}{" "}
            <button
              type="button"
              disabled={isPending}
              onClick={() => run(() => addAlbumChaptersForOutsideAction(collectionId, albumId))}
              style={{ ...LINK_BTN, cursor: isPending ? "default" : "pointer" }}
            >
              Make chapters for {chapters.outside === 1 ? "it" : "them"}
            </button>
          </p>
        )}
        {notice && <p style={{ ...MUTED, margin: "0.75rem 0 0" }}>{notice}</p>}
      </DialogBody>
      <DialogFooter error={error ?? undefined}>
        {explicit && (
          <Tooltip content="Tick two or more chapters to merge them into one. The merged chapter is put in catalog order — by year — and gets one title page; printed title pages stay.">
            <DialogSecondaryButton
              disabled={isPending || merging.length < 2}
              onClick={() =>
                run(
                  () => mergeAlbumChaptersAction(collectionId, albumId, merging),
                  () => setPicked(new Set())
                )
              }
            >
              {merging.length < 2 ? "Merge…" : `Merge ${merging.length} chapters`}
            </DialogSecondaryButton>
          </Tooltip>
        )}
        <DialogPrimaryButton type="button" disabled={isPending} onClick={onClose}>
          Done
        </DialogPrimaryButton>
      </DialogFooter>
    </DialogShell>
  );
}
