"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";

const picturesOf = (data: DataTransfer | null) => [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/"));

/**
 * Pictures dropped on a screen or pasted anywhere on it (#3817). `over` says that something is being dragged
 * over it, and `dropProps` go on the element that takes the drop. Off while `enabled` is false: a dialog over
 * the screen has the clipboard for its own fields.
 */
export function usePictureDrop({ enabled, onPictures, onNothing }: {
  enabled: boolean;
  onPictures: (files: File[]) => void;
  /** What was dropped held no picture, such as a link dragged off a page. */
  onNothing: () => void;
}) {
  const [over, setOver] = useState(false);
  const take = useRef(onPictures);
  useEffect(() => {
    take.current = onPictures;
  });
  useEffect(() => {
    if (!enabled) return;
    const paste = (e: ClipboardEvent) => {
      const files = picturesOf(e.clipboardData);
      if (files.length === 0) return;
      e.preventDefault();
      take.current(files);
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [enabled]);

  return {
    over: over && enabled,
    dropProps: {
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!enabled) return;
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!enabled) return;
        e.preventDefault();
        setOver(false);
        const files = picturesOf(e.dataTransfer);
        if (files.length > 0) onPictures(files);
        else onNothing();
      },
    },
  };
}
