"use client";

import { useState, useSyncExternalStore } from "react";
import { FILES_AT_ONCE, turns } from "./upload-limits";
import { UploadProgress, type OnProgress, type Transfer, type WholeTransfer } from "./upload-progress";

/**
 * Send a batch of files from a screen or a dialog, a few at a time (#3725), with how far each one and all of
 * them are. Drawn by `UploadsProgress`. Card scans have a queue of their own (`scan-upload-queue.ts`), which
 * outlives the screen.
 *
 * One file that fails does not hold back the others, and **the answers are in the order the files were
 * chosen**, whichever came in first.
 */

export interface UploadingFile extends Transfer {
  key: string;
  name: string;
}

/** What is on its way; null when nothing is. */
export interface UploadsView {
  files: UploadingFile[];
  whole: WholeTransfer;
}

export type Uploaded<T> = { file: File; value: T } | { file: File; error: string };

let nextKey = 0;

export class UploadRun {
  private readonly turn = turns(FILES_AT_ONCE);
  private readonly listeners = new Set<() => void>();
  private readonly names = new Map<string, string>();
  private view: UploadsView | null = null;
  private readonly progress = new UploadProgress(() => {
    const files = [...this.names].flatMap(([key, name]) => {
      const transfer = this.progress.file(key);
      return transfer ? [{ key, name, ...transfer }] : [];
    });
    this.view = this.progress.open ? { files, whole: this.progress.whole } : null;
    for (const listener of this.listeners) listener();
  });

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  read = () => this.view;

  /**
   * Send `files`. `upload` sends one, and is told its place in the batch. `onEach` hears of each as it ends.
   * `keys` names them, for a screen that draws each file itself.
   */
  send = async <T>(
    files: readonly File[],
    upload: (file: File, onProgress: OnProgress, index: number) => Promise<T>,
    { keys, onEach }: { keys?: readonly string[]; onEach?: (result: Uploaded<T>, index: number) => void } = {}
  ): Promise<Uploaded<T>[]> => {
    const keyOf = files.map((_, i) => keys?.[i] ?? `upload-${++nextKey}`);
    files.forEach((file, i) => this.names.set(keyOf[i], file.name));
    this.progress.add(files.map((file, i) => ({ key: keyOf[i], bytes: file.size })));
    return Promise.all(
      files.map((file, i) =>
        this.turn(async () => {
          const key = keyOf[i];
          let result: Uploaded<T>;
          try {
            if (!this.names.has(key)) throw new Error("Upload cancelled.");
            this.progress.begin(key);
            const value = await upload(file, (fraction, there) => this.progress.report(key, fraction, there), i);
            result = { file, value };
          } catch (err) {
            result = { file, error: err instanceof Error ? err.message : `"${file.name}" could not be uploaded.` };
          }
          this.names.delete(key);
          // Before the bar goes, so that a screen never shows neither the upload nor what became of it.
          onEach?.(result, i);
          if ("value" in result) this.progress.finish(key);
          else this.progress.leave(key);
          return result;
        })
      )
    );
  };

  /** A file nobody wants any more: not sent if it still waits, and no longer counted. */
  drop = (key: string) => {
    this.names.delete(key);
    this.progress.leave(key);
  };
}

export function useUploads() {
  const [run] = useState(() => new UploadRun());
  const view = useSyncExternalStore(run.subscribe, run.read, () => null);
  return { view, send: run.send, drop: run.drop };
}

/** The first thing that went wrong in a batch, in the order the files were chosen. */
export function firstError(results: readonly Uploaded<unknown>[]): string | null {
  for (const result of results) if ("error" in result) return result.error;
  return null;
}
