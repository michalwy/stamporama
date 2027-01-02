"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  addLotCheckPhotosAction,
  correctLotCheckStampAction,
  readLotPhotoAgainAction,
  removeLotPhotoAction,
  startLotCheckAction,
  updateLotCheckAction,
  type LotCheckActionState,
} from "@/app/actions/lot-checks";
import type { LotCheckView, LotTerms } from "@/lib/ai-suggestions/lot-check";
import { LOT_CHECK_POLL_MS, MAX_LOT_CHECK_PHOTOS, lotCheckProgress } from "@/lib/ai-suggestions/lot-check-rules";
import { lotPlaceId } from "./lot-check-photo";
import { stagePhoto } from "./stage-photo";
import { firstError, useUploads, type UploadsView } from "./use-uploads";

export interface LotCheckScreen {
  check: LotCheckView | null;
  /** Goes up when the server's answer replaced the terms this screen was opened with. */
  loaded: number;
  /** A change is on its way to the server. */
  saving: boolean;
  uploads: UploadsView | null;
  error: string | null;
  /** Resolves when every change made so far is saved. */
  settled: () => Promise<unknown>;
  /** Send photos: the first start the check, later ones join it. */
  addPhotos: (files: readonly File[]) => Promise<void>;
  setTerms: (terms: LotTerms) => void;
  correct: (entryId: string, change: { stampId?: string | null; leftOut?: boolean; countedApart?: boolean }) => void;
  readAgain: (checkPhotoId: string) => void;
  removePhoto: (checkPhotoId: string) => void;
}

/**
 * One lot check as its screen holds it (#3816, #3817): the check, followed while a photo is being read, and
 * everything that changes it. `onStarted` gets the id of a new one, for the page's address.
 */
export function useLotCheck(
  collectionId: string,
  initial: LotCheckView | null,
  onStarted: (checkId: string) => void
): LotCheckScreen {
  const [check, setCheck] = useState(initial);
  const [opened, setOpened] = useState(initial?.id ?? null);
  const [loaded, setLoaded] = useState(0);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const uploads = useUploads();
  // Another check in the page's address, or none: the one started here is already on the screen.
  if ((initial?.id ?? null) !== opened) {
    setOpened(initial?.id ?? null);
    if (initial?.id !== check?.id) {
      setCheck(initial);
      setError(null);
    }
  }
  // Changes go one after another, each answer being the whole check, so that an older one never comes last.
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const changes = useRef(0);

  const change = useCallback((act: () => Promise<LotCheckActionState>): Promise<LotCheckView | null> => {
    setPending((n) => n + 1);
    changes.current += 1;
    const done = line.current.then(async () => {
      try {
        const answer = await act();
        if (answer.status === "error") {
          setError(answer.message);
          return null;
        }
        setError(null);
        setCheck(answer.check);
        return answer.check;
      } catch {
        setError("The server could not be reached. Please try again.");
        return null;
      } finally {
        setPending((n) => n - 1);
      }
    });
    line.current = done;
    return done;
  }, []);

  const checkId = check?.id ?? null;
  const progress = check ? lotCheckProgress(check.photos) : "";
  const reading = check?.reading ?? false;

  /** The check as the server has it, unless it is still as `known`; null when there is nothing newer to show. */
  const ask = useCallback(
    async (id: string, known: string): Promise<LotCheckView | null> => {
      const before = changes.current;
      try {
        const res = await fetch(
          `/api/collections/${encodeURIComponent(collectionId)}/lot-checks/${encodeURIComponent(id)}?known=${encodeURIComponent(known)}`,
          { cache: "no-store" }
        );
        if (!res.ok) return null;
        const answer = (await res.json()) as { check?: LotCheckView };
        // What was asked before a change does not undo it on the screen.
        return answer.check && changes.current === before ? answer.check : null;
      } catch {
        // Out of signal, which at a fair is ordinary: the next one asks again.
        return null;
      }
    },
    [collectionId]
  );

  useEffect(() => {
    if (!reading || checkId === null) return;
    let asking = false;
    const timer = setInterval(async () => {
      if (asking || document.visibilityState === "hidden") return;
      asking = true;
      const newer = await ask(checkId, progress);
      asking = false;
      if (newer) setCheck(newer);
    }, LOT_CHECK_POLL_MS);
    return () => clearInterval(timer);
  }, [ask, checkId, progress, reading]);

  // Coming back to the screen shows the page as it was first loaded, without what was put right since.
  const first = useRef(initial);
  useEffect(() => {
    const was = first.current;
    if (!was) return;
    let gone = false;
    void ask(was.id, "").then((newer) => {
      if (!newer || gone) return;
      setCheck(newer);
      if (newer.price.asked !== was.price.asked) setLoaded((n) => n + 1);
    });
    return () => {
      gone = true;
    };
  }, [ask]);

  async function addPhotos(files: readonly File[]) {
    const room = MAX_LOT_CHECK_PHOTOS - (check?.photos.length ?? 0);
    if (files.length > room) {
      setError(`A lot takes up to ${MAX_LOT_CHECK_PHOTOS} photos.`);
      return;
    }
    setError(null);
    const sent = await uploads.send(files, (file, onProgress) => stagePhoto(collectionId, file, onProgress));
    const uploadIds = sent.flatMap((s) => ("value" in s ? [s.value.id] : []));
    const failed = firstError(sent);
    if (uploadIds.length > 0) {
      const started = await change(() =>
        checkId === null ? startLotCheckAction(collectionId, uploadIds, {}) : addLotCheckPhotosAction(collectionId, checkId, uploadIds)
      );
      if (started && checkId === null) onStarted(started.id);
    }
    if (failed) setError(failed);
  }

  const onCheck = (act: (id: string) => Promise<LotCheckActionState>) => {
    if (checkId !== null) void change(() => act(checkId));
  };
  return {
    check,
    loaded,
    saving: pending > 0,
    uploads: uploads.view,
    error,
    settled: () => line.current,
    addPhotos,
    setTerms: (terms) => onCheck((id) => updateLotCheckAction(collectionId, id, terms)),
    correct: (entryId, to) => onCheck((id) => correctLotCheckStampAction(collectionId, id, entryId, to)),
    readAgain: (photoId) => onCheck((id) => readLotPhotoAgainAction(collectionId, id, photoId)),
    removePhoto: (photoId) => onCheck((id) => removeLotPhotoAction(collectionId, id, photoId)),
  };
}

/** The stamp picked on the photo or in the list; a new object for every press, so the same one can be picked twice. */
export interface PickedLotStamp {
  entryId: string;
  /** Where the screen went for it. */
  to: "row" | "photo";
}

/**
 * Which photo is shown and which stamp is picked, each leading to the other. A row leads to its photo, or
 * with `toPlace` to the stamp on it: at the desk the photo scrolls beside the list, and is taller than the window.
 */
export function useLotPicking(check: LotCheckView | null, toPlace = false) {
  const [photoId, setPhotoId] = useState<string | null>(null);
  const [picked, setPicked] = useState<PickedLotStamp | null>(null);
  const shown = check?.photos.find((p) => p.id === photoId) ?? check?.photos[0] ?? null;

  const rowOf = check?.stamps.find((s) => s.id === picked?.entryId);
  // One counted on another photo has no row of its own: it is named on that one's.
  const rowId = rowOf && rowOf.sameAs !== null && !rowOf.leftOut ? rowOf.sameAs : rowOf?.id;
  useEffect(() => {
    if (!picked || !rowId) return;
    const toPhoto = picked.to === "photo" && !toPlace;
    const target = picked.to === "row" ? `lot-stamp-${rowId}` : toPhoto ? LOT_PHOTO_ID : lotPlaceId(picked.entryId);
    document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: toPhoto ? "start" : "center" });
    // Once for every press: a row that changes its place later does not take the screen with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);

  return {
    shown,
    picked,
    showPhoto: (id: string) => {
      setPhotoId(id);
      setPicked(null);
    },
    pickOnPhoto: (entryId: string) => setPicked({ entryId, to: "row" }),
    /** From a row back to the photo it was read on. */
    pickInList: (entryId: string) => {
      const entry = check?.stamps.find((s) => s.id === entryId);
      if (entry) setPhotoId(entry.checkPhotoId);
      setPicked({ entryId, to: "photo" });
    },
  };
}

export type LotPicking = ReturnType<typeof useLotPicking>;

/** The element the photo is drawn in. */
export const LOT_PHOTO_ID = "lot-photo";
