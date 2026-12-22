"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  LabelWithError,
  ConfirmDialog,
} from "@/app/dialog-shell";
import {
  countAlbumGoalChecklistsAction,
  createAlbumAction,
  deleteAlbumAction,
  linkAlbumToGoalAction,
  reseedAlbumAction,
  updateAlbumAction,
  type AlbumActionState,
} from "@/app/actions/albums";
import type { AlbumGoalOffer, AlbumSummary } from "@/lib/albums";
import { albumYearsLabel, albumYearsText, goalLinesSummary } from "@/lib/album-goal-rules";
import { checklistKindsLabel } from "@/lib/collecting-goal-summaries";
import type { AlbumTemplateData } from "@/lib/album-templates";
import type { CollectionAreaData } from "@/lib/areas";
import { albumTemplateSummary } from "@/lib/album-template-rules";
import { COMMON_LANGUAGES, languageLabel } from "@/lib/languages";
import { suggestAlbumName } from "@/lib/album-name";
import { AreaTreeSelect, buildAreaTree } from "@/app/area-tree-select";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { Icon } from "@/app/icons";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { useDebouncedValue } from "@/app/c/[collectionSlug]/shared/autocomplete";
import { formControl } from "@/app/control-style";

// The album list (#767) — the hawid-stock panel's list-and-dialog scaffolding, one level up.
//
// Two things this screen has to say out loud, because getting either wrong is paper:
//
// - the **template is copied**, not linked, so editing it afterwards changes nothing here (#308);
// - the **language is the album's own**, and it changes the page plan rather than just the words
//   (#755) — headings are longer in some languages, longer headings wrap, and wrapping moves where a
//   page breaks.
//
// **Where an album's contents come from** (#3261) is the list's *Contents* column: a collecting
// goal, with the album's years inside it, or — for an album not linked to one — its area, exactly as
// before. An album on an area some goal covers is offered **Link**, and only ever linked by that
// press: nothing links an album for the collector (the owner, 2026-12-15).

const INPUT_STYLE: React.CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0.5rem 0.75rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

const FORM_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  flex: 1,
  minHeight: 0,
  overflow: "hidden",
};

const HINT_STYLE: React.CSSProperties = {
  display: "block",
  marginTop: "0.25rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
};

const TH: React.CSSProperties = {
  textAlign: "left",
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--color-text-muted)",
  padding: "0.5rem 1rem",
  borderBottom: "1px solid var(--color-border)",
  background: "var(--color-bg-page)",
};

const TD: React.CSSProperties = {
  padding: "0.625rem 1rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  verticalAlign: "middle",
};

/** What a goal will give a new album, under the goal picker. */
const SUMMARY_BOX: React.CSSProperties = {
  marginTop: "0.375rem",
  padding: "0.5rem 0.75rem",
  border: "1px solid var(--color-border)",
  borderRadius: "0.375rem",
  background: "var(--color-bg-page)",
  fontSize: "0.8125rem",
  color: "var(--color-text-secondary)",
  lineHeight: 1.5,
};

/** A chapter a new album starts with (#3262): its area and the prefix its sheets are named under. */
const CHAPTER_CHIP: React.CSSProperties = {
  padding: "0.0625rem 0.5rem",
  fontSize: "0.75rem",
  borderRadius: "999px",
  border: "1px solid var(--color-border-strong)",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
  whiteSpace: "nowrap",
};

/** *Goal … covers it · Link* on an album still gathering from its area. */
const LINK_OFFER: React.CSSProperties = {
  padding: "0.0625rem 0.5rem",
  fontSize: "0.75rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-accent)",
  background: "transparent",
  color: "var(--color-accent)",
  whiteSpace: "nowrap",
  cursor: "pointer",
};

interface AlbumsPanelProps {
  collectionId: string;
  collectionSlug: string;
  defaultLanguage: string;
  initialAlbums: AlbumSummary[];
  templates: AlbumTemplateData[];
  areas: CollectionAreaData[];
  /** The collection's collecting goals, as *New album* offers them (#3261). */
  goals: AlbumGoalOffer[];
  /** A goal whose page asked for a new album (#3263, `?newAlbumGoal=`): *New album* opens at once,
   *  with that goal chosen. */
  newAlbumGoalId?: string;
}

type DialogState =
  | { kind: "none" }
  /** `goalId`: the goal *New album* opens on — a goal's page sends its own (#3263). */
  | { kind: "add"; goalId?: string }
  | { kind: "edit"; album: AlbumSummary }
  | { kind: "template"; album: AlbumSummary }
  | { kind: "link"; album: AlbumSummary; goal: { id: string; name: string } }
  | { kind: "delete"; album: AlbumSummary };

/** The picker's value for an album with no goal — one that gathers from an area. */
const NO_GOAL = "";

/** The language options: the shared picker list, plus the collection's own default if it is not in
 *  it — a collection writing its entities in a language outside the list must still be able to print
 *  an album in it. */
function languageOptions(defaultLanguage: string): { code: string; label: string }[] {
  const known = COMMON_LANGUAGES.some((l) => l.code === defaultLanguage);
  return known
    ? COMMON_LANGUAGES
    : [{ code: defaultLanguage, label: languageLabel(defaultLanguage) }, ...COMMON_LANGUAGES];
}

/**
 * What a goal will give a new album (#3261): its lines, the kinds of checklist it counts, and how
 * many checklists that is under the years typed — counted on the server by the rule that gathers,
 * before the album exists.
 */
function GoalSummary({
  collectionId,
  goal,
  years,
  areas,
}: {
  collectionId: string;
  goal: AlbumGoalOffer;
  years: string;
  areas: CollectionAreaData[];
}) {
  const typed = useDebouncedValue(years.trim(), 300);
  const { data } = useQuery({
    queryKey: ["album-goal-checklists", collectionId, goal.id, typed],
    queryFn: () => countAlbumGoalChecklistsAction(collectionId, goal.id, typed),
    staleTime: 30_000,
  });
  const areaName = (areaId: string) => areas.find((a) => a.id === areaId)?.name ?? "—";
  const own = goal.lines.filter((line) => !line.except).length;
  return (
    <div style={SUMMARY_BOX} data-testid="album-goal-summary">
      {goal.areaId === null ? (
        <>This goal has no scope line yet, so there is nothing to make an album of.</>
      ) : (
        <>
          <div>
            <strong>{own === 1 ? "1 line" : `${own} lines`}:</strong> {goalLinesSummary(goal.lines, areaName)}
          </div>
          <div>
            Checklists: {checklistKindsLabel(goal.checklistKinds)} (as the goal counts)
            {data?.status === "counted" && (
              <>
                {" · "}
                <strong>{data.count === 1 ? "1 checklist" : `${data.count} checklists`}</strong> to gather
              </>
            )}
          </div>
          {data?.status === "error" && <div style={{ color: "var(--color-error)" }}>{data.message}</div>}
        </>
      )}
    </div>
  );
}

function AlbumForm({
  collectionId,
  album,
  areas,
  goals,
  templates,
  defaultLanguage,
  isPending,
  creating,
  initialGoalId,
}: {
  collectionId: string;
  album?: AlbumSummary;
  areas: CollectionAreaData[];
  goals: AlbumGoalOffer[];
  templates: AlbumTemplateData[];
  defaultLanguage: string;
  isPending: boolean;
  /** A new album chooses its source and template; an existing one keeps both. */
  creating: boolean;
  /** The goal a new album opens on; absent, the collection's first. */
  initialGoalId?: string;
}) {
  const areaTree = useMemo(() => (creating ? buildAreaTree(areas) : []), [creating, areas]);
  // Controlled throughout (#797). The area was the one controlled field since #788, and a suggested
  // name has to be *set* while the source and language are watched — so the whole form is state now
  // rather than one more exception. The posted names (`name`, `goalId`, `years`, `collectionAreaId`,
  // `language`, `templateId`) are all the server action learns of any of this.
  //
  // A collection with goals starts on its first one (#3261); one with none is asked for an area, as
  // before, and *No goal* keeps that choice open beside the goals.
  const [goalId, setGoalId] = useState(
    creating
      ? ((goals.find((g) => g.id === initialGoalId) ?? goals[0])?.id ?? NO_GOAL)
      : NO_GOAL
  );
  const [years, setYears] = useState(
    album?.goal ? (albumYearsText(album.yearFrom, album.yearTo) ?? "") : ""
  );
  const [selectedAreaId, setSelectedAreaId] = useState(album?.collectionAreaId ?? "");
  const [language, setLanguage] = useState(album?.language ?? defaultLanguage);
  const [templateId, setTemplateId] = useState("");
  const [typedName, setTypedName] = useState(album?.name ?? "");
  // Whether the name still follows the source and the language. Create only: an existing album has
  // a name that is already on paper, and the edit dialog has no source to follow anyway.
  const [suggesting, setSuggesting] = useState(creating);

  const goal = goals.find((g) => g.id === goalId) ?? null;
  // The area the name is suggested from: the one the goal's lines share, or the one chosen.
  const sourceAreaId = goal ? goal.areaId : selectedAreaId;
  const suggested = useMemo(
    () => (creating ? suggestAlbumName(areas, sourceAreaId, language) : ""),
    [creating, areas, sourceAreaId, language]
  );
  // Derived, not synced: the suggestion is what the field *shows* until the collector types, and
  // typing flips the source for good. There is no effect writing into the input, so nothing can
  // overwrite a typed name later — the failure this feature is most able to cause is a name silently
  // replaced, and this is what makes it unreachable rather than merely unlikely.
  const nameValue = suggesting ? suggested : typedName;
  const withYears = creating ? goal !== null : !!album?.goal;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div>
        <LabelWithError htmlFor="f-album-name">Name</LabelWithError>
        <TextInput
          id="f-album-name"
          name="name"
          value={nameValue}
          onChange={(e) => {
            setTypedName(e.target.value);
            setSuggesting(false);
          }}
          disabled={isPending}
          style={INPUT_STYLE}
        />
        <span style={HINT_STYLE}>
          Printed at the top of every page, and what a footer can name.
          {suggesting &&
            (goal
              ? " Suggested from the area the goal's lines share, in the album's language — type to replace it."
              : " Suggested from the area, in the album's language — type to replace it.")}
        </span>
      </div>

      {creating && goals.length > 0 && (
        <div>
          <LabelWithError htmlFor="f-album-goal">Collecting goal</LabelWithError>
          <select
            id="f-album-goal"
            name="goalId"
            value={goalId}
            onChange={(e) => setGoalId(e.target.value)}
            disabled={isPending}
            style={INPUT_STYLE}
          >
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
            <option value={NO_GOAL}>No goal — gather from one area</option>
          </select>
          {goal && <GoalSummary collectionId={collectionId} goal={goal} years={years} areas={areas} />}
        </div>
      )}

      {creating && !goal && (
        <div>
          <LabelWithError htmlFor="collectionAreaId-button">Area</LabelWithError>
          {/* No `onlyAssignableSelectable`: an album gathers from its area and everything under it
              (#767), so a grouping-only area (#263) is a perfectly good anchor. */}
          <AreaTreeSelect
            areas={areas}
            areaTree={areaTree}
            name="collectionAreaId"
            selectedId={selectedAreaId}
            onSelectedIdChange={setSelectedAreaId}
            disabled={isPending}
            noneOptionLabel={areas.length === 0 ? "— No areas yet —" : "— Choose an area…"}
          />
          <span style={HINT_STYLE}>
            Entries are gathered from this area and everything under it.
          </span>
        </div>
      )}

      {withYears && (
        <div>
          <LabelWithError htmlFor="f-album-years">
            Years in this album <span style={{ fontWeight: 400, color: "var(--color-text-muted)" }}>(optional)</span>
          </LabelWithError>
          <TextInput
            id="f-album-years"
            name="years"
            value={years}
            onChange={(e) => setYears(e.target.value)}
            placeholder="All the goal's years"
            disabled={isPending}
            style={INPUT_STYLE}
          />
          <span style={HINT_STYLE}>
            {creating
              ? "For a goal that fills more than one binder: 1918-1926 here and 1927-1939 in a second album of the same goal."
              : "Narrows the goal for this album. Changing it moves nothing: entries the years leave out stay, marked outside the goal."}
          </span>
        </div>
      )}

      {creating && goal && goal.chapters.length > 0 && (
        // The chapters the album starts with (#3262): one per area of the goal. Shown, not chosen —
        // merging, splitting and reordering them is done on the album, where the sheets are.
        <div>
          <LabelWithError>Chapters</LabelWithError>
          <div style={{ ...SUMMARY_BOX, marginTop: 0 }} data-testid="album-goal-chapters">
            <div style={{ display: "flex", gap: "0.375rem", flexWrap: "wrap" }}>
              {goal.chapters.map((chapter) => (
                <span key={chapter.areaId} style={CHAPTER_CHIP}>
                  {chapter.name}
                  {chapter.prefix ? ` · ${chapter.prefix}` : ""}
                </span>
              ))}
            </div>
            <span style={HINT_STYLE}>
              {goal.chapters.length === 1
                ? "One chapter: the album reads by year, as an album on one area does, and opens with a title page made for it. "
                : "One chapter per area of the goal, each starting a new sheet with its own title page, its years as headings and its page ranges under its own prefix. "}
              Merge, split or reorder them under Chapters… on the album.
            </span>
          </div>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: creating ? "1fr 1fr" : "1fr", gap: "1rem" }}>
        <div>
          <LabelWithError htmlFor="f-album-language">Language</LabelWithError>
          <select
            id="f-album-language"
            name="language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            disabled={isPending}
            style={INPUT_STYLE}
          >
            {languageOptions(defaultLanguage).map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
          <span style={HINT_STYLE}>
            One language per album{" "}
            <InfoHint>
              The album is printed in one language, and it changes more than the words: longer headings
              wrap, and wrapping moves where a page breaks. Names with no translation fall back to the
              collection&apos;s own.
            </InfoHint>
          </span>
        </div>

        {creating && (
          <div>
            <LabelWithError htmlFor="f-album-template">Template</LabelWithError>
            <select
              id="f-album-template"
              name="templateId"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              disabled={isPending}
              style={INPUT_STYLE}
            >
              <option value="">Default page (A4, the measured defaults)</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} — {albumTemplateSummary(t)}
                </option>
              ))}
            </select>
            <span style={HINT_STYLE}>
              Its values are copied{" "}
              <InfoHint>
                The template&apos;s values are <strong>copied</strong> onto the album. Editing the template
                afterwards changes nothing here — which is the point, because a page may already be in a
                binder.
              </InfoHint>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function AlbumsPanel({
  collectionId,
  collectionSlug,
  defaultLanguage,
  initialAlbums,
  templates,
  areas,
  goals,
  newAlbumGoalId,
}: AlbumsPanelProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [dialog, setDialog] = useState<DialogState>(
    newAlbumGoalId ? { kind: "add", goalId: newAlbumGoalId } : { kind: "none" }
  );
  // The request is answered by opening the dialog once; the address is put back plain so a reload
  // or the browser's Back does not open it again.
  useEffect(() => {
    if (newAlbumGoalId) router.replace(pathname, { scroll: false });
  }, [newAlbumGoalId, pathname, router]);
  const [actionState, setActionState] = useState<AlbumActionState>({ status: "idle" });
  const [isPending, startTransition] = useTransition();

  function openDialog(d: DialogState) {
    setActionState({ status: "idle" });
    setDialog(d);
  }

  function closeDialog() {
    if (!isPending) setDialog({ kind: "none" });
  }

  function handleSuccess() {
    setDialog({ kind: "none" });
    router.refresh();
  }

  function submitAction(
    action: (fd: FormData) => Promise<AlbumActionState>,
    e: React.FormEvent<HTMLFormElement>
  ) {
    e.preventDefault();
    startTransition(async () => {
      const result = await action(new FormData(e.currentTarget));
      setActionState(result);
      if (result.status === "success") handleSuccess();
    });
  }

  function submitPlain(action: () => Promise<AlbumActionState>) {
    startTransition(async () => {
      const result = await action();
      setActionState(result);
      if (result.status === "success") handleSuccess();
    });
  }

  const error = actionState.status === "error" ? actionState.message : undefined;
  const listError =
    actionState.status === "error" && dialog.kind === "none" ? actionState.message : undefined;

  return (
    <>
      <div style={{ marginBottom: "1rem" }}>
        <button
          type="button"
          onClick={() => openDialog({ kind: "add" })}
          style={{
            padding: "0.5rem 1rem",
            background: "var(--color-action-primary)",
            color: "#fff",
            border: "none",
            borderRadius: "0.375rem",
            fontSize: "0.875rem",
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          + New album
        </button>
      </div>

      {listError && (
        <p style={{ color: "var(--color-error)", fontSize: "0.8125rem", marginBottom: "1rem" }}>
          {listError}
        </p>
      )}

      {initialAlbums.length === 0 && (
        <p style={{ color: "var(--color-text-muted)", fontSize: "0.9375rem" }}>
          No albums yet. Make one on a collecting goal and it gathers that goal&apos;s checklists
          straight away.
        </p>
      )}

      {initialAlbums.length > 0 && (
        <div style={{ border: "1px solid var(--color-border)", borderRadius: "0.75rem", overflow: "hidden" }}>
          <table data-testid="albums-list" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={TH}>Album</th>
                <th style={TH}>Contents</th>
                <th style={TH}>Language</th>
                <th style={{ ...TH, textAlign: "right" }}>Entries</th>
                <th style={TH} aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {initialAlbums.map((album, i) => {
                const cell: React.CSSProperties = {
                  ...TD,
                  borderBottom: i < initialAlbums.length - 1 ? "1px solid var(--color-border)" : "none",
                };
                const years = albumYearsLabel(album.yearFrom, album.yearTo);
                return (
                  <tr key={album.id}>
                    <td style={cell}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.625rem" }}>
                        <span aria-hidden style={{ color: "var(--color-text-muted)", display: "inline-flex" }}>
                          <Icon name="albums" size="sm" />
                        </span>
                        <Link
                          href={`/c/${collectionSlug}/albums/${album.id}`}
                          style={{
                            fontSize: "0.9375rem",
                            color: "var(--color-text-primary)",
                            fontWeight: 500,
                            textDecoration: "none",
                          }}
                        >
                          {album.name}
                        </Link>
                      </span>
                    </td>
                    <td style={cell}>
                      {album.goal ? (
                        <>
                          <span style={{ color: "var(--color-text-muted)" }}>Goal </span>
                          <Link
                            href={`/c/${collectionSlug}/goals/${album.goal.id}`}
                            style={{ color: "var(--color-accent)", textDecoration: "none" }}
                          >
                            {album.goal.name}
                          </Link>
                          {years && <> · {years}</>}
                        </>
                      ) : (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                          <span>
                            <span style={{ color: "var(--color-text-muted)" }}>Area </span>
                            {album.areaName}
                          </span>
                          {album.linkGoals.map((goal) => (
                            <Tooltip
                              key={goal.id}
                              content="Take this album's contents from the goal instead of the area. It only adds the goal's checklists the album lacks; nothing is removed and no printed card changes."
                            >
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => openDialog({ kind: "link", album, goal })}
                                style={LINK_OFFER}
                              >
                                Goal {goal.name} covers it · Link
                              </button>
                            </Tooltip>
                          ))}
                        </span>
                      )}
                    </td>
                    <td style={cell}>{languageLabel(album.language)}</td>
                    <td style={{ ...cell, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                      {album.entryCount}
                    </td>
                    <td style={{ ...cell, width: "1%", textAlign: "right" }}>
                      <RowActionsMenu
                        ariaLabel="Album actions"
                        actions={[
                          {
                            key: "edit",
                            label: album.goal ? "Rename, change language or years" : "Rename or change language",
                            icon: "edit",
                            onSelect: () => openDialog({ kind: "edit", album }),
                          },
                          {
                            key: "template",
                            label: "Apply a template",
                            icon: "copy",
                            onSelect: () => openDialog({ kind: "template", album }),
                          },
                          {
                            key: "delete",
                            label: "Delete",
                            icon: "delete",
                            danger: true,
                            separatorBefore: true,
                            onSelect: () => openDialog({ kind: "delete", album }),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Dialogs ── */}

      {dialog.kind === "add" && (
        <DialogShell title="New album" onClose={closeDialog}>
          <form
            style={FORM_STYLE}
            onSubmit={(e) => submitAction((fd) => createAlbumAction(collectionId, fd), e)}
          >
            <DialogBody>
              <AlbumForm
                collectionId={collectionId}
                areas={areas}
                goals={goals}
                templates={templates}
                defaultLanguage={defaultLanguage}
                isPending={isPending}
                creating
                initialGoalId={dialog.goalId}
              />
            </DialogBody>
            <DialogActions
              error={error}
              onCancel={closeDialog}
              actionLabel="Create album"
              disabled={isPending}
            />
          </form>
        </DialogShell>
      )}

      {dialog.kind === "edit" && (
        <DialogShell title={`Edit ${dialog.album.name}`} onClose={closeDialog}>
          <form
            style={FORM_STYLE}
            onSubmit={(e) => submitAction((fd) => updateAlbumAction(collectionId, dialog.album.id, fd), e)}
          >
            <DialogBody>
              <AlbumForm
                collectionId={collectionId}
                album={dialog.album}
                areas={areas}
                goals={goals}
                templates={templates}
                defaultLanguage={defaultLanguage}
                isPending={isPending}
                creating={false}
              />
            </DialogBody>
            <DialogActions
              error={error}
              onCancel={closeDialog}
              actionLabel="Save"
              disabled={isPending}
            />
          </form>
        </DialogShell>
      )}

      {dialog.kind === "template" && (
        <DialogShell title={`Apply a template to ${dialog.album.name}`} onClose={closeDialog}>
          <form
            style={FORM_STYLE}
            onSubmit={(e) => {
              e.preventDefault();
              const templateId = (
                new FormData(e.currentTarget).get("templateId") as string | null
              )?.trim();
              if (!templateId) {
                setActionState({ status: "error", message: "Choose a template." });
                return;
              }
              submitPlain(() => reseedAlbumAction(collectionId, dialog.album.id, templateId));
            }}
          >
            <DialogBody>
              <p
                style={{
                  margin: "0 0 1rem",
                  fontSize: "0.875rem",
                  color: "var(--color-text-muted)",
                  lineHeight: 1.6,
                }}
              >
                The template&apos;s values are copied onto this album, replacing the ones it has now.
                Nothing is linked afterwards: the album keeps its own copy, and the template can
                change without touching it.
              </p>
              <LabelWithError htmlFor="f-album-reseed">Template</LabelWithError>
              <select
                id="f-album-reseed"
                name="templateId"
                defaultValue=""
                disabled={isPending}
                style={INPUT_STYLE}
              >
                <option value="">Choose a template…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} — {albumTemplateSummary(t)}
                  </option>
                ))}
              </select>
            </DialogBody>
            <DialogActions
              error={error}
              onCancel={closeDialog}
              actionLabel="Apply"
              disabled={isPending}
            />
          </form>
        </DialogShell>
      )}

      {dialog.kind === "link" && (
        <ConfirmDialog
          title="Link album to a goal"
          message={
            <>
              Take the contents of <strong>{dialog.album.name}</strong> from the goal{" "}
              <strong>{dialog.goal.name}</strong> instead of the area {dialog.album.areaName}? The goal&apos;s
              checklists the album lacks are gathered now. Nothing is removed and no printed card changes;
              an entry the goal does not cover stays, marked outside the goal.
            </>
          }
          actionLabel="Link"
          pendingLabel="Linking…"
          error={error}
          isPending={isPending}
          onClose={closeDialog}
          onConfirm={() => submitPlain(() => linkAlbumToGoalAction(collectionId, dialog.album.id, dialog.goal.id))}
        />
      )}

      {dialog.kind === "delete" && (
        <ConfirmDialog
          title="Delete album"
          message={`Delete "${dialog.album.name}"? Its entries and any order you set go with it. The checklists themselves are untouched.`}
          actionLabel="Delete"
          variant="destructive"
          error={error}
          isPending={isPending}
          onClose={closeDialog}
          onConfirm={() => submitPlain(() => deleteAlbumAction(collectionId, dialog.album.id))}
        />
      )}
    </>
  );
}
