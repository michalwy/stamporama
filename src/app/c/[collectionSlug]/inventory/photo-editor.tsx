"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import type { PhotoChangeSet, PhotoSummary } from "@/lib/photos";
import {
  SLOT_ROLE_META as ROLE_META,
  isSlotRole,
  type SlotRole,
} from "./photo-slot-meta";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { Icon } from "@/app/icons";
import { useAnchoredPlacement } from "@/app/use-anchored-placement";
// The upload bar lives in `@/app/progress-bar` since #590, where the card-scan upload draws the
// same treatment: it began here, and a second one drawn beside it would be the divergence.
import { ProgressBar } from "@/app/progress-bar";
import { THUMB_OBJECT_FIT } from "./photo-thumb";
import { turnBy, type QuarterTurn } from "@/lib/tile-turn";
import { PHOTO_SOURCE_MAX_LENGTH } from "@/lib/photo-source";
import { derivePhotoChangeSet } from "./photo-change-set";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import {
  PhotoScalePicker,
  useScanningSetup,
} from "@/app/c/[collectionSlug]/shared/photo-scale-picker";
import {
  defaultPhotoScale,
  draftFromScale,
  scaleFromDraft,
  type PhotoScaleDraft,
} from "@/lib/photo-scale";

// Inline photo editor for the copy dialog (#112) and the stamp dialog (#137). One flat,
// horizontally-scrolling strip of photo cards sits above a single full-width dropzone. Each card
// carries its own controls: reserved-slot toggles (copies: Front/Back; stamps: a single Main —
// each a singleton, assigning one clears any previous holder), an optional free-text title,
// remove, and drag-to-reorder. The slot layout is chosen by the `roleMode` prop. Files upload
// eagerly on drop to a staging area; the editor keeps a pending change-set (adds of staged
// uploads + removals/role-changes/reorders/retitles of committed photos) and reports it upward
// so Save applies it in one action. Nothing is persisted until Save; Cancel discards.

/** Photo the copy already has, when editing (add mode passes none). The source is only read by an
 * editor that records it (#1001). */
export type CommittedPhoto = PhotoSummary & { sourceUrl?: string | null };

export type PhotoRole = SlotRole | null;
type EntryStatus = "uploading" | "done" | "error";

/** Which role-mode a photo editor runs in: copies get front/back reserved slots; stamps (#137)
 * get a single `main` slot. Drives the auto-assign order, the per-card toggles, and labels. */
export type RoleMode = "front-back" | "main";

const SLOT_ROLES: Record<RoleMode, SlotRole[]> = {
  "front-back": ["front", "back"],
  main: ["main"],
};


interface Entry {
  /** Stable React key + local identity. */
  localId: string;
  source: "committed" | "staged";
  /** Committed photos carry their persisted id (for removals/updates). */
  photoId?: string;
  /** Staged uploads carry their staging id once the upload finishes. */
  uploadId?: string;
  previewUrl: string;
  /** Object URLs we created and must revoke. */
  ownsPreviewUrl: boolean;
  role: PhotoRole;
  title: string;
  /** Where the picture came from (#1001), as typed. */
  sourceUrl: string;
  status: EntryStatus;
  errorMsg?: string;
  /** Upload progress 0..1 (staged uploads only; committed photos are always 1). */
  progress: number;
  /** File size in bytes — weights this upload's share of the aggregate bar. */
  size: number;
  /** A quarter-turn to apply on Save (#1006) — staged uploads only. Previewed here by turning the
   * card's picture and written to the bytes by the save, so turning back and forth costs nothing. */
  turn: QuarterTurn;
}

export interface PhotoEditorValue {
  changeSet: PhotoChangeSet;
  /** True while any staged upload is still in flight — Save should wait. */
  uploading: boolean;
  /** True while the photos being added are given a typed resolution that is not one (#2061) — Save
   *  should wait for it rather than add them with no scale. */
  invalidScale?: boolean;
}

/** One picture on the strip, addressed for looking at (#1207). `src` is the local preview for an
 * upload — the file itself, so it can be enlarged before the bytes are saved anywhere. */
export interface PhotoEditorPreview {
  key: string;
  src: string;
  label: string;
  /** The quarter-turn the save will write, in degrees — the strip's own preview of it. */
  turn: QuarterTurn;
}

/** Result of a promote-to-stamp attempt (#137). */
export interface PromoteResult {
  ok: boolean;
  error?: string;
}

interface PhotoEditorProps {
  collectionId: string;
  initialPhotos: CommittedPhoto[];
  disabled?: boolean;
  /** Reserved-slot layout: `front-back` (copies, default) or `main` (stamps, #137). */
  roleMode?: RoleMode;
  /** Offer a free-text source on every card — where the picture came from (#1001). The stamp editor
   * sets it, since that is where reference photos live; without it the source is neither shown nor
   * sent. */
  recordSource?: boolean;
  /** Ask what the photos being added were scanned with (#2061) — a copy's editor, whose photos go
   * into offer collages. Prefilled with the collection's default profile. */
  recordScale?: boolean;
  onChange: (value: PhotoEditorValue) => void;
  /** The pictures on the strip as the shared viewer takes them, in strip order and with any turn
   * still to be saved (#1207) — for the intake step, which shows the photos just added beside the
   * copies already held. Addresses only: what gets saved is still `onChange`'s change-set. */
  onPreviewsChange?: (previews: PhotoEditorPreview[]) => void;
  /** When provided (copy editor, #137), each already-committed photo can be *promoted* to its
   * copy's stamp — creating an independent duplicated stamp photo. The copy's own photo is never
   * touched. Whether it applies at once or with the Save is the caller's (#1878), and
   * `promoteTarget` says which. */
  onPromotePhoto?: (
    photoId: string,
    target: { role: PhotoRole; title: string | null }
  ) => Promise<PromoteResult>;
  /** The stamp a promotion goes to, named in its popover so a wrong one is visible (#1878), and
   * whether it is carried out on Save rather than at once. */
  promoteTarget?: { label: string; onSave: boolean };
  /** Photos whose promotion is held for the Save (#1878): their button shows it, and their popover
   * offers to drop it through `onDropPromotion`. */
  heldPromotions?: ReadonlySet<string>;
  onDropPromotion?: (photoId: string) => void;
}

let localSeq = 0;
function nextLocalId(): string {
  localSeq += 1;
  return `pe-${localSeq}`;
}

function thumbUrl(collectionId: string, photoId: string): string {
  return `/api/collections/${collectionId}/photos/${photoId}/thumb`;
}

function committedToEntry(
  collectionId: string,
  p: CommittedPhoto,
  slots: SlotRole[]
): Entry {
  return {
    localId: `committed-${p.id}`,
    source: "committed",
    photoId: p.id,
    previewUrl: thumbUrl(collectionId, p.id),
    ownsPreviewUrl: false,
    // Keep the role only if it's a reserved slot for this mode; anything else is an extra.
    role: isSlotRole(p.role) && slots.includes(p.role) ? p.role : null,
    title: p.title ?? "",
    sourceUrl: p.sourceUrl ?? "",
    status: "done",
    progress: 1,
    size: 0,
    turn: 0,
  };
}

/** Initial strip order: reserved slots (in mode order), then extras by sortOrder — matches the
 * read-side order. */
function buildInitialEntries(
  collectionId: string,
  photos: CommittedPhoto[],
  slots: SlotRole[]
): Entry[] {
  const slotPhotos = slots
    .map((r) => photos.find((p) => p.role === r))
    .filter((p): p is CommittedPhoto => !!p);
  const extras = photos
    .filter((p) => !(isSlotRole(p.role) && slots.includes(p.role)))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return [...slotPhotos, ...extras].map((p) =>
    committedToEntry(collectionId, p, slots)
  );
}

const ACCEPT = "image/jpeg,image/png,image/webp";

/** A card's total height: 8.5rem thumbnail + 1.9rem footer + ~2px borders. Also the reserved
 * min-height of the (possibly empty) strip so the dialog height stays put. */
const CARD_HEIGHT = "10.5rem";

export function PhotoEditor({
  collectionId,
  initialPhotos,
  disabled = false,
  roleMode = "front-back",
  recordSource = false,
  recordScale = false,
  onChange,
  onPreviewsChange,
  onPromotePhoto,
  promoteTarget,
  heldPromotions,
  onDropPromotion,
}: PhotoEditorProps) {
  const slots = SLOT_ROLES[roleMode];
  const [entries, setEntries] = useState<Entry[]>(() =>
    buildInitialEntries(collectionId, initialPhotos, slots)
  );

  // Revoke object URLs we created, on unmount.
  const objectUrls = useRef<Set<string>>(new Set());
  useEffect(() => {
    const urls = objectUrls.current;
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, []);

  // --- What the photos being added were scanned with (#2061) ---
  // One choice for everything added in this sitting, opened on the collection's default profile once
  // the profiles have loaded. Until then nothing is sent, which the save reads as no scale — but the
  // picker shows only once they have loaded, so a Save cannot get ahead of it unseen.
  const scanning = useScanningSetup(collectionId, recordScale);
  const [scaleDraft, setScaleDraft] = useState<PhotoScaleDraft | null>(null);
  const scaleSetup = recordScale ? scanning.data : undefined;
  if (scaleSetup && scaleDraft === null) setScaleDraft(draftFromScale(defaultPhotoScale(scaleSetup)));
  const addScale = useMemo(
    () => (recordScale && scaleDraft ? scaleFromDraft(scaleDraft) : null),
    [recordScale, scaleDraft]
  );
  const invalidScale = recordScale && scaleDraft !== null && addScale === null;

  // --- Derive + report the change-set whenever the strip changes ---
  useEffect(() => {
    const changeSet = derivePhotoChangeSet(entries, initialPhotos, slots, recordSource, addScale);
    const uploading = entries.some((e) => e.status === "uploading");
    const adding = entries.some((e) => e.source === "staged" && e.status !== "error");
    onChange({ changeSet, uploading, invalidScale: invalidScale && adding });
  }, [entries, initialPhotos, onChange, slots, recordSource, addScale, invalidScale]);

  // --- Report the pictures themselves, for a caller that shows them elsewhere (#1207) ---
  // A failed upload is left out: it will not be saved, so it is not a picture of the copy.
  useEffect(() => {
    if (!onPreviewsChange) return;
    onPreviewsChange(
      entries
        .filter((e) => e.status !== "error")
        .map((e) => ({
          key: e.localId,
          src: e.previewUrl,
          label:
            e.role === "front" ? "Front" : e.role === "back" ? "Back" : e.title.trim() || "Photo",
          turn: e.turn,
        }))
    );
  }, [entries, onPreviewsChange]);

  const markPreviewUrl = useCallback((url: string) => {
    objectUrls.current.add(url);
  }, []);

  // --- Upload a file; patches the matching entry's progress/status as it goes ---
  // Uses XMLHttpRequest (not fetch) because only XHR exposes upload progress events in the
  // browser, which drive both the per-card bar and the aggregate bar.
  const uploadFile = useCallback(
    (file: File, localId: string) => {
      const form = new FormData();
      form.append("file", file);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/collections/${collectionId}/photos/uploads`);

      xhr.upload.addEventListener("progress", (ev) => {
        if (!ev.lengthComputable) return;
        const fraction = ev.total > 0 ? ev.loaded / ev.total : 0;
        setEntries((es) =>
          es.map((e) =>
            e.localId === localId && e.status === "uploading"
              ? { ...e, progress: Math.min(fraction, 1) }
              : e
          )
        );
      });

      const fail = (message: string) => {
        setEntries((es) =>
          es.map((e) =>
            e.localId === localId
              ? { ...e, status: "error", errorMsg: message }
              : e
          )
        );
      };

      xhr.addEventListener("load", () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          let staged: { id?: string } = {};
          try {
            staged = JSON.parse(xhr.responseText) as { id?: string };
          } catch {
            /* fall through to the missing-id error below */
          }
          if (!staged.id) {
            fail("Upload failed.");
            return;
          }
          setEntries((es) =>
            es.map((e) =>
              e.localId === localId
                ? { ...e, uploadId: staged.id, status: "done", progress: 1 }
                : e
            )
          );
        } else {
          let body: { error?: string } = {};
          try {
            body = JSON.parse(xhr.responseText) as { error?: string };
          } catch {
            /* keep the default message */
          }
          fail(body.error || "Upload failed.");
        }
      });

      xhr.addEventListener("error", () => fail("Upload failed."));
      xhr.addEventListener("abort", () => fail("Upload cancelled."));

      xhr.send(form);
    },
    [collectionId]
  );

  const addFiles = useCallback(
    (files: File[]) => {
      // Side effects (object URLs, uploads) happen here; role assignment is done purely in the
      // state updater so it sees the real current entries.
      const fresh: Entry[] = files.map((file) => {
        const localId = nextLocalId();
        const previewUrl = URL.createObjectURL(file);
        markPreviewUrl(previewUrl);
        uploadFile(file, localId);
        return {
          localId,
          source: "staged" as const,
          previewUrl,
          ownsPreviewUrl: true,
          role: null,
          title: "",
          sourceUrl: "",
          status: "uploading" as const,
          progress: 0,
          size: file.size,
          turn: 0 as const,
        };
      });
      setEntries((es) => {
        // Auto-fill the reserved slots in order (front→back, or just main): each fresh photo
        // takes the next still-empty slot; the rest are extras.
        const filled = new Set(es.map((e) => e.role).filter(isSlotRole));
        const withRoles = fresh.map((e) => {
          const free = slots.find((r) => !filled.has(r));
          if (free) {
            filled.add(free);
            return { ...e, role: free };
          }
          return e;
        });
        return [...es, ...withRoles];
      });
    },
    [markPreviewUrl, uploadFile, slots]
  );

  const removeEntry = useCallback((localId: string) => {
    setEntries((es) => es.filter((e) => e.localId !== localId));
  }, []);

  /** A quarter to the right, on a photo being added (#1006). Round the clock and back to upright on
   * the fourth press, so there is one control rather than two. */
  const turnEntry = useCallback((localId: string) => {
    setEntries((es) =>
      es.map((e) => (e.localId === localId ? { ...e, turn: turnBy(e.turn, 1) } : e))
    );
  }, []);

  const setTitle = useCallback((localId: string, title: string) => {
    setEntries((es) =>
      es.map((e) => (e.localId === localId ? { ...e, title } : e))
    );
  }, []);

  const setSourceUrl = useCallback((localId: string, sourceUrl: string) => {
    setEntries((es) =>
      es.map((e) => (e.localId === localId ? { ...e, sourceUrl } : e))
    );
  }, []);

  /** Toggle a reserved-slot role on a card. Assigning a role clears any previous holder, so each
   * slot stays a singleton; clicking the active role again clears it. */
  const toggleRole = useCallback((localId: string, role: SlotRole) => {
    setEntries((es) => {
      const target = es.find((e) => e.localId === localId);
      if (!target) return es;
      const turningOff = target.role === role;
      return es.map((e) => {
        if (e.localId === localId) return { ...e, role: turningOff ? null : role };
        if (!turningOff && e.role === role) return { ...e, role: null };
        return e;
      });
    });
  }, []);

  const dragIndex = useRef<number | null>(null);
  const reorder = useCallback((from: number, to: number) => {
    setEntries((es) => {
      if (from === to || from < 0 || to < 0 || from >= es.length || to >= es.length) {
        return es;
      }
      const next = [...es];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }, []);

  // Aggregate upload progress across everything still in flight, weighted by file size so a big
  // photo doesn't get the same say as a tiny one. Falls back to a plain average if sizes are
  // unknown (0). The bar shows only while at least one upload is running.
  const uploadingEntries = entries.filter((e) => e.status === "uploading");
  const totalBytes = uploadingEntries.reduce((s, e) => s + e.size, 0);
  const aggregateFraction =
    uploadingEntries.length === 0
      ? 0
      : totalBytes > 0
        ? uploadingEntries.reduce((s, e) => s + e.size * e.progress, 0) / totalBytes
        : uploadingEntries.reduce((s, e) => s + e.progress, 0) / uploadingEntries.length;

  return (
    <div>
      {/* The upload's progress rides the heading's row (#2879), shown only while one is in flight:
          a band of its own above the photos stood empty the rest of the time, between the heading
          and what it heads. Only its visibility toggles, so the dialog does not jump either way. */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.75rem",
          marginBottom: SECTION_LABEL.marginBottom,
        }}
      >
        <span style={{ ...SECTION_LABEL, marginBottom: 0 }}>Photos</span>
        <div
          style={{
            marginLeft: "auto",
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            fontSize: "0.75rem",
            color: "var(--color-text-secondary)",
            visibility: uploadingEntries.length > 0 ? "visible" : "hidden",
          }}
          aria-hidden={uploadingEntries.length === 0}
        >
          <span>
            Uploading {uploadingEntries.length}{" "}
            {uploadingEntries.length === 1 ? "photo" : "photos"}…{" "}
            {Math.round(aggregateFraction * 100)}%
          </span>
          <div style={{ width: "6rem" }}>
            <ProgressBar fraction={aggregateFraction} />
          </div>
        </div>
      </div>

      {/* With no photos yet, the dropzone expands to fill the whole reserved photo area, making a
          big, easy drop target (#260). Once at least one photo exists, the strip grid returns above
          a normal-height dropzone. The reserved height is the same either way (a card's height plus
          the standalone dropzone), so adding the first photo doesn't make the dialog jump. */}
      {entries.length === 0 ? (
        <Dropzone disabled={disabled} onFiles={addFiles} fill />
      ) : (
        <>
          <div
            style={{
              display: "flex",
              gap: "0.75rem",
              overflowX: "auto",
              paddingBottom: "0.5rem",
              marginBottom: "0.75rem",
              minHeight: CARD_HEIGHT,
            }}
          >
            {entries.map((entry, index) => (
              <PhotoCard
                key={entry.localId}
                entry={entry}
                disabled={disabled}
                slots={slots}
                onToggleRole={(role) => toggleRole(entry.localId, role)}
                onSetTitle={(title) => setTitle(entry.localId, title)}
                onSetSource={
                  recordSource ? (source) => setSourceUrl(entry.localId, source) : undefined
                }
                onRemove={() => removeEntry(entry.localId)}
                // Only a photo being added. One already saved is a picture other things may be
                // showing already, and a sideways scan is put right the moment it is added — which
                // is when it is noticed.
                onTurn={entry.source === "staged" ? () => turnEntry(entry.localId) : undefined}
                // Promotion is only for already-committed copy photos, and only when a handler is
                // wired (the copy editor, not the stamp editor). Staged uploads must Save first.
                onPromote={
                  onPromotePhoto && entry.source === "committed" && entry.photoId
                    ? (target) => onPromotePhoto(entry.photoId!, target)
                    : undefined
                }
                promoteTarget={promoteTarget}
                promotionHeld={!!entry.photoId && !!heldPromotions?.has(entry.photoId)}
                onDropPromotion={
                  onDropPromotion && entry.photoId
                    ? () => onDropPromotion(entry.photoId!)
                    : undefined
                }
                onDragStart={() => {
                  dragIndex.current = index;
                }}
                onDropOn={() => {
                  if (dragIndex.current !== null) {
                    reorder(dragIndex.current, index);
                    dragIndex.current = null;
                  }
                }}
              />
            ))}
          </div>

          <Dropzone disabled={disabled} onFiles={addFiles} />
          {/* Only while photos are being added: a saved photo's scale is set on the copy's page,
              and asking here about pictures nobody is adding would be asking the wrong question. */}
          {scaleSetup && scaleDraft && entries.some((e) => e.source === "staged") && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                marginTop: "0.5rem",
                fontSize: "0.8125rem",
                color: "var(--color-text-secondary)",
              }}
            >
              <Tooltip content="What the photos being added were scanned with, so offer collages can draw every stamp at the same scale. Choose No scale for a picture that is not a flat scan, such as a phone photo.">
                <span>Scanned with</span>
              </Tooltip>
              <PhotoScalePicker
                setup={scaleSetup}
                draft={scaleDraft}
                onChange={setScaleDraft}
                allowNone
                disabled={disabled}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

// --- One photo card ---

function PhotoCard({
  entry,
  disabled,
  slots,
  onToggleRole,
  onSetTitle,
  onSetSource,
  onRemove,
  onTurn,
  onPromote,
  promoteTarget,
  promotionHeld,
  onDropPromotion,
  onDragStart,
  onDropOn,
}: {
  entry: Entry;
  disabled: boolean;
  slots: SlotRole[];
  onToggleRole: (role: SlotRole) => void;
  onSetTitle: (title: string) => void;
  /** Present only where the editor records sources (#1001). */
  onSetSource?: (source: string) => void;
  onRemove: () => void;
  onTurn?: () => void;
  onPromote?: (target: {
    role: PhotoRole;
    title: string | null;
  }) => Promise<{ ok: boolean; error?: string }>;
  promoteTarget?: { label: string; onSave: boolean };
  promotionHeld: boolean;
  onDropPromotion?: () => void;
  onDragStart: () => void;
  onDropOn: () => void;
}) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [editingSource, setEditingSource] = useState(false);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const promoteBtnRef = useRef<HTMLButtonElement>(null);
  const hasRole = isSlotRole(entry.role);
  // Delicate, distinct tints per slot (theme-aware): front = blue, back = violet, main = accent.
  const roleColor = hasRole ? ROLE_META[entry.role as SlotRole].color : null;

  const dragLocked = disabled || editingTitle || editingSource || promoteOpen;
  const source = entry.sourceUrl.trim();

  return (
    <div
      draggable={!dragLocked}
      onDragStart={onDragStart}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onDropOn();
      }}
      style={{
        position: "relative",
        width: "8.5rem",
        flexShrink: 0,
        borderRadius: "0.5rem",
        border: `1px solid ${roleColor ?? "var(--color-border)"}`,
        background: "var(--color-bg-elevated)",
        overflow: "hidden",
        cursor: dragLocked ? "default" : "grab",
      }}
    >
      {/* Thumbnail + overlay controls */}
      <div
        style={{
          position: "relative",
          height: "8.5rem",
          background: "var(--color-bg-page)",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={entry.previewUrl}
          alt={entry.title || entry.role || "Photo"}
          draggable={false}
          style={{
            width: "100%",
            height: "100%",
            objectFit: THUMB_OBJECT_FIT,
            opacity: entry.status === "uploading" ? 0.5 : 1,
            // The turn the save will write (#1006). The card is square, so a contained picture turned
            // inside it still fits whole.
            transform: entry.turn ? `rotate(${entry.turn}deg)` : undefined,
          }}
        />
        {entry.status === "uploading" && (
          <>
            <div style={STATUS_OVERLAY}>{Math.round(entry.progress * 100)}%</div>
            <div style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}>
              <ProgressBar fraction={entry.progress} rounded={false} />
            </div>
          </>
        )}
        {entry.status === "error" && (
          <div style={{ ...STATUS_OVERLAY, color: "var(--color-error)" }}>
            {entry.errorMsg ?? "Failed"}
          </div>
        )}

        {/* Role toggle — top-left: one button per reserved slot (front/back, or just main) */}
        <div style={{ position: "absolute", top: "0.3rem", left: "0.3rem", display: "flex", gap: "0.25rem" }}>
          {slots.map((slot) => (
            <RoleButton
              key={slot}
              label={
                ROLE_META[slot].icon ? (
                  <Icon name={ROLE_META[slot].icon!} size="xs" />
                ) : (
                  ROLE_META[slot].short
                )
              }
              title={ROLE_META[slot].title}
              color={ROLE_META[slot].color}
              soft={ROLE_META[slot].soft}
              active={entry.role === slot}
              disabled={disabled}
              onClick={() => onToggleRole(slot)}
            />
          ))}
        </div>

        {/* Actions — top-right: promote-to-stamp (committed copy photos only) then remove */}
        {!disabled && (
          <div
            style={{
              position: "absolute",
              top: "0.3rem",
              right: "0.3rem",
              display: "flex",
              gap: "0.25rem",
            }}
          >
            {onPromote && (
              <Tooltip
                content={
                  promotionHeld && promoteTarget
                    ? `Goes to ${promoteTarget.label} when you save`
                    : "Promote to stamp"
                }
              >
                <button
                  ref={promoteBtnRef}
                  type="button"
                  aria-label="Promote photo to stamp"
                  aria-pressed={promoteOpen}
                  onClick={() => setPromoteOpen((o) => !o)}
                  style={{
                    width: "1.375rem",
                    height: "1.375rem",
                    borderRadius: "999px",
                    border: "none",
                    // A promotion held for the Save (#1878) is marked on its own button.
                    background: promotionHeld ? "var(--color-accent)" : "var(--color-bg-elevated)",
                    color: promotionHeld ? "#fff" : "var(--color-text-secondary)",
                    fontSize: "0.75rem",
                    lineHeight: 1,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
                  }}
                >
                  <Icon name="promote" size="sm" />
                </button>
              </Tooltip>
            )}
            {onTurn && (
              <Tooltip content="Turn a quarter to the right — the photo is saved the way it shows here">
                <button
                  type="button"
                  aria-label="Turn photo"
                  onClick={onTurn}
                  style={{
                    width: "1.375rem",
                    height: "1.375rem",
                    borderRadius: "999px",
                    border: "none",
                    background: "var(--color-bg-elevated)",
                    color: "var(--color-text-secondary)",
                    fontSize: "0.75rem",
                    lineHeight: 1,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
                  }}
                >
                  <Icon name="turnRight" size="sm" />
                </button>
              </Tooltip>
            )}
            <button
              type="button"
              aria-label="Remove photo"
              onClick={onRemove}
              style={{
                width: "1.375rem",
                height: "1.375rem",
                borderRadius: "999px",
                border: "none",
                background: "var(--color-bg-elevated)",
                color: "var(--color-text-secondary)",
                fontSize: "0.75rem",
                lineHeight: 1,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
              }}
            >
              <Icon name="close" size="sm" />
            </button>
          </div>
        )}

        {onPromote && promoteOpen && (
          <PromotePopover
            anchorRef={promoteBtnRef}
            onClose={() => setPromoteOpen(false)}
            onPromote={onPromote}
            target={promoteTarget}
            held={promotionHeld}
            onDrop={onDropPromotion}
          />
        )}
      </div>

      {/* Footer: role label for a slot, otherwise a title toggle/editor — and, where the editor
          records sources (#1001), a source toggle beside it that takes the whole footer to edit. */}
      <div
        style={{
          height: "1.9rem",
          display: "flex",
          alignItems: "center",
          gap: "0.25rem",
          padding: "0 0.375rem",
          borderTop: "1px solid var(--color-border)",
        }}
      >
        {onSetSource && editingSource ? (
          <TextInput
            autoFocus
            value={entry.sourceUrl}
            placeholder="Source — link or citation"
            aria-label="Photo source"
            maxLength={PHOTO_SOURCE_MAX_LENGTH}
            disabled={disabled}
            onChange={(e) => onSetSource(e.target.value)}
            onBlur={() => setEditingSource(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") setEditingSource(false);
            }}
            style={FOOTER_INPUT}
          />
        ) : (
          <>
            <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center" }}>
              <TitleFooter
                entry={entry}
                hasRole={hasRole}
                roleColor={roleColor}
                disabled={disabled}
                editingTitle={editingTitle}
                setEditingTitle={setEditingTitle}
                onSetTitle={onSetTitle}
              />
            </div>
            {onSetSource && !editingTitle && (
              <Tooltip
                content={
                  source ? (
                    <span style={{ overflowWrap: "anywhere" }}>{source}</span>
                  ) : (
                    "Add where this photo came from"
                  )
                }
                align="end"
                maxWidth="20rem"
              >
                <button
                  type="button"
                  aria-label={source ? "Edit photo source" : "Add photo source"}
                  aria-pressed={!!source}
                  disabled={disabled}
                  onClick={() => setEditingSource(true)}
                  style={{
                    width: "1.25rem",
                    height: "1.25rem",
                    flexShrink: 0,
                    padding: 0,
                    borderRadius: "0.25rem",
                    border: "none",
                    background: source ? "var(--color-accent-soft)" : "transparent",
                    color: source ? "var(--color-accent)" : "var(--color-text-muted)",
                    cursor: disabled ? "default" : "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="link" size="xs" />
                </button>
              </Tooltip>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** A card footer's left side: the slot's label, or the extra's title and its inline editor. */
function TitleFooter({
  entry,
  hasRole,
  roleColor,
  disabled,
  editingTitle,
  setEditingTitle,
  onSetTitle,
}: {
  entry: Entry;
  hasRole: boolean;
  roleColor: string | null;
  disabled: boolean;
  editingTitle: boolean;
  setEditingTitle: (editing: boolean) => void;
  onSetTitle: (title: string) => void;
}) {
  if (hasRole) {
    return (
      <span
        style={{
          fontSize: "0.75rem",
          fontWeight: 700,
          textTransform: "uppercase",
          letterSpacing: "0.03em",
          color: roleColor!,
        }}
      >
        {entry.role}
      </span>
    );
  }
  if (editingTitle) {
    return (
      <TextInput
        autoFocus
        value={entry.title}
        placeholder="Title"
        disabled={disabled}
        onChange={(e) => onSetTitle(e.target.value)}
        onBlur={() => setEditingTitle(false)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") setEditingTitle(false);
        }}
        style={FOOTER_INPUT}
      />
    );
  }
  return (
    <Tooltip content="Add a title" align="start" style={{ width: "100%" }}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setEditingTitle(true)}
        style={{
          width: "100%",
          textAlign: "left",
          border: "none",
          background: "transparent",
          cursor: disabled ? "default" : "pointer",
          fontSize: "0.75rem",
          color: entry.title ? "var(--color-text-primary)" : "var(--color-text-muted)",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          padding: 0,
        }}
      >
        {entry.title || (
          <>
            <Icon name="add" size="xs" /> Title
          </>
        )}
      </button>
    </Tooltip>
  );
}

const PROMOTE_POPOVER_WIDTH = 192; // 12rem

/** Small popover to promote a copy photo to its stamp (#137): pick where it lands on the stamp
 * — the single `main` slot (replaces any incumbent) or an extra with an optional title — then
 * apply, at once or with the Save as `target` says (#1878). It names the stamp it goes to. The
 * copy's own photo is never touched.
 *
 * Rendered in a portal with `position: fixed`, anchored to the trigger button, so the
 * horizontally-scrolling photo strip (`overflow-x: auto`, which also clips vertically) can't
 * crop it. Repositions on scroll/resize; closes on Escape or an outside click. */
function PromotePopover({
  anchorRef,
  onClose,
  onPromote,
  target,
  held,
  onDrop,
}: {
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onPromote: (target: {
    role: PhotoRole;
    title: string | null;
  }) => Promise<{ ok: boolean; error?: string }>;
  target?: { label: string; onSave: boolean };
  held: boolean;
  onDrop?: () => void;
}) {
  const [role, setRole] = useState<PhotoRole>("main");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const popRef = useRef<HTMLDivElement>(null);

  // Under the trigger button, right edge aligned — or over it when there is more room there —
  // always inside the window (#1765).
  const { style: placement } = useAnchoredPlacement({
    open: true,
    anchor: anchorRef,
    floatingRef: popRef,
    align: "end",
  });

  // Close on Escape or a click outside the popover / its trigger.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    function onDown(e: MouseEvent) {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || anchorRef.current?.contains(t)) return;
      onClose();
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown, true);
    };
  }, [anchorRef, onClose]);

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await onPromote({
      role,
      title: role === null ? title.trim() || null : null,
    });
    setBusy(false);
    if (result.ok) onClose();
    else setError(result.error ?? "Failed to promote photo.");
  }

  // Stamps use a single `main` slot (#137), so promotion targets Main or an Extra.
  const roleOptions: { value: PhotoRole; label: string }[] = [
    { value: "main", label: "Main" },
    { value: null, label: "Extra" },
  ];

  return createPortal(
    <div
      ref={popRef}
      onClick={(e) => e.stopPropagation()}
      style={{
        ...placement,
        overflowY: "auto",
        overscrollBehavior: "contain",
        zIndex: 2000,
        width: `${PROMOTE_POPOVER_WIDTH}px`,
        padding: "0.625rem",
        borderRadius: "0.5rem",
        border: "1px solid var(--color-border-strong)",
        background: "var(--color-bg-elevated)",
        boxShadow: "0 6px 24px rgba(0,0,0,0.25)",
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
        cursor: "default",
      }}
    >
      <div
        style={{
          fontSize: "0.6875rem",
          fontWeight: 700,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
          color: "var(--color-text-muted)",
        }}
      >
        Promote to stamp
      </div>
      {target && (
        <div
          style={{
            fontSize: "0.75rem",
            color: "var(--color-text-secondary)",
            overflowWrap: "anywhere",
          }}
        >
          To <strong>{target.label}</strong>
          {target.onSave && " when you save"}
        </div>
      )}
      <div style={{ display: "flex", gap: "0.25rem" }}>
        {roleOptions.map((opt) => {
          const active = role === opt.value;
          return (
            <button
              key={opt.label}
              type="button"
              disabled={busy}
              onClick={() => setRole(opt.value)}
              style={{
                flex: 1,
                padding: "0.3rem 0",
                borderRadius: "0.3rem",
                border: `1px solid ${active ? "var(--color-accent)" : "var(--color-border-strong)"}`,
                background: active ? "var(--color-accent-soft)" : "var(--color-bg-page)",
                color: active ? "var(--color-accent)" : "var(--color-text-secondary)",
                fontSize: "0.6875rem",
                fontWeight: 600,
                cursor: busy ? "default" : "pointer",
              }}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
      {role === null && (
        <TextInput
          value={title}
          placeholder="Title (optional)"
          disabled={busy}
          onChange={(e) => setTitle(e.target.value)}
          style={{
            width: "100%",
            padding: "0.3rem 0.4rem",
            border: "1px solid var(--color-border-strong)",
            borderRadius: "0.3rem",
            background: "var(--color-bg-page)",
            color: "var(--color-text-primary)",
            fontSize: "0.75rem",
            boxSizing: "border-box",
          }}
        />
      )}
      {error && (
        <div style={{ fontSize: "0.6875rem", color: "var(--color-error)" }}>{error}</div>
      )}
      <div style={{ display: "flex", gap: "0.375rem", justifyContent: "flex-end" }}>
        {held && onDrop && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onDrop();
              onClose();
            }}
            style={{
              marginRight: "auto",
              padding: "0.3rem 0",
              border: "none",
              background: "none",
              color: "var(--color-text-secondary)",
              fontSize: "0.75rem",
              cursor: busy ? "default" : "pointer",
            }}
          >
            Don&apos;t promote
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          style={{
            padding: "0.3rem 0.6rem",
            borderRadius: "0.3rem",
            border: "1px solid var(--color-border-strong)",
            background: "var(--color-bg-page)",
            color: "var(--color-text-secondary)",
            fontSize: "0.75rem",
            cursor: busy ? "default" : "pointer",
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={submit}
          style={{
            padding: "0.3rem 0.6rem",
            borderRadius: "0.3rem",
            border: "none",
            background: "var(--color-accent)",
            color: "#fff",
            fontSize: "0.75rem",
            fontWeight: 600,
            cursor: busy ? "default" : "pointer",
          }}
        >
          {busy ? "Promoting…" : "Promote"}
        </button>
      </div>
    </div>,
    document.body
  );
}

function RoleButton({
  label,
  title,
  color,
  soft,
  active,
  disabled,
  onClick,
}: {
  label: React.ReactNode;
  title: string;
  color: string;
  soft: string;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  // Active reads as a delicate soft-tinted chip (coloured text + border on a pale fill),
  // not a loud solid fill; inactive stays neutral.
  return (
    <Tooltip content={title}>
      <button
        type="button"
        aria-label={title}
        aria-pressed={active}
        disabled={disabled}
        onClick={onClick}
        style={{
          width: "1.375rem",
          height: "1.375rem",
          borderRadius: "0.3rem",
          border: `1px solid ${active ? color : "var(--color-border-strong)"}`,
          background: active ? soft : "var(--color-bg-elevated)",
          color: active ? color : "var(--color-text-secondary)",
          fontSize: "0.6875rem",
          fontWeight: 700,
          lineHeight: 1,
          cursor: disabled ? "default" : "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 1px 2px rgba(0,0,0,0.15)",
        }}
      >
        {label}
      </button>
    </Tooltip>
  );
}


// --- Full-width dropzone ---

function Dropzone({
  disabled,
  onFiles,
  fill = false,
}: {
  disabled: boolean;
  onFiles: (files: File[]) => void;
  /** Expand to fill the whole reserved photo area (used when there are no photos yet, #260). */
  fill?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    setDragOver(false);
    if (disabled) return;
    const files = Array.from(e.dataTransfer.files ?? []).filter((f) =>
      f.type.startsWith("image/")
    );
    if (files.length) onFiles(files);
  }

  return (
    <>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => !disabled && inputRef.current?.click()}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label="Add photos — drop or click"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          // When it's the sole (empty-state) target, fill the space a card strip + standalone
          // dropzone would otherwise occupy, so the dialog height doesn't shift on first add (#260).
          minHeight: fill ? "13.75rem" : undefined,
          padding: "1.75rem 1rem",
          borderRadius: "0.5rem",
          border: `1px dashed ${dragOver ? "var(--color-accent)" : "var(--color-border-strong)"}`,
          background: dragOver ? "var(--color-accent-soft)" : "var(--color-bg-page)",
          color: "var(--color-text-secondary)",
          fontSize: "0.8125rem",
          textAlign: "center",
          cursor: disabled ? "not-allowed" : "pointer",
        }}
      >
        <Icon name="add" size="sm" /> Add photos — drop files here or click to browse
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) onFiles(files);
          e.target.value = "";
        }}
      />
    </>
  );
}

/** A card footer's inline text field — the title's and the source's. */
const FOOTER_INPUT: React.CSSProperties = {
  width: "100%",
  border: "none",
  outline: "none",
  background: "transparent",
  fontSize: "0.75rem",
  color: "var(--color-text-primary)",
  padding: 0,
};

const SECTION_LABEL: React.CSSProperties = {
  display: "block",
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "var(--color-text-muted)",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  marginBottom: "0.5rem",
};

const STATUS_OVERLAY: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "var(--color-text-primary)",
  background: "rgba(0,0,0,0.15)",
  textAlign: "center",
  padding: "0 0.25rem",
};
