"use client";

import { useEffect, useState } from "react";
import { scanPreviewSize } from "@/lib/scan-preview";
import { findPieceBoxes } from "@/lib/scan-piece-boxes";
import { readScan, type RecognisedSide } from "@/lib/scan-side-recognition";
import type { ScannedSide } from "@/lib/scan-back-turnover";

/** What a file turned out to be: its picture's address, or null when the browser could not draw it,
 * the side of the stamps it shows (#3778), and where its pieces lie (#3786), null when it could not be
 * drawn. Absent while it is still being read. */
export interface ScanPreview {
  src: string | null;
  side: RecognisedSide;
  pieces: ScannedSide | null;
}

/**
 * Small pictures of scans still on this computer (#2599), made in the browser before anything is
 * uploaded.
 *
 * Each scan is decoded **one at a time**, drawn at {@link scanPreviewSize} and let go, so a stack of
 * forty full-size scans never sits decoded in memory at once — the picture kept is a few tens of
 * kilobytes. One that cannot be drawn has no address, and the caller shows a plain frame instead; the
 * pairs list works the same either way. The addresses are released when the files change or the
 * caller goes away.
 *
 * The same small picture says which side of the stamps the scan shows (#3778) and where its pieces lie
 * (#3786): the pixels are there, and reading them costs a few hundredths of a second beside the second or
 * so of the decode. A scan
 * that cannot be drawn is `unsure`. **Read in the order given**, which is the order of the list, so the
 * cards appear from the first on. `dpi` is the scanner's resolution, when it is known.
 */
export function useScanPreviews(
  files: readonly File[],
  dpi: number | null
): ReadonlyMap<File, ScanPreview> {
  const [previews, setPreviews] = useState<ReadonlyMap<File, ScanPreview>>(() => new Map());

  useEffect(() => {
    let cancelled = false;
    const made: string[] = [];
    (async () => {
      for (const file of files) {
        if (cancelled) return;
        let preview: ScanPreview;
        try {
          preview = await readFile(file, dpi);
        } catch {
          preview = { src: null, side: "unsure", pieces: null };
        }
        if (cancelled) {
          if (preview.src) URL.revokeObjectURL(preview.src);
          return;
        }
        if (preview.src) made.push(preview.src);
        setPreviews((prev) => new Map(prev).set(file, preview));
      }
    })();
    return () => {
      cancelled = true;
      for (const url of made) URL.revokeObjectURL(url);
    };
  }, [files, dpi]);

  return previews;
}

async function readFile(file: File, dpi: number | null): Promise<ScanPreview> {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = scanPreviewSize(bitmap.width, bitmap.height);
    if (width === 0) throw new Error("empty image");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);
    const mmPerPixel = dpi ? ((25.4 / dpi) * bitmap.width) / width : null;
    const picture = ctx.getImageData(0, 0, width, height);
    const { side, card } = readScan(picture, mmPerPixel);
    // In the scan's own pixels: a front and its back are rarely cropped alike, so they are not drawn
    // at one scale here.
    const scale = bitmap.width / width;
    const pieces: ScannedSide = {
      width: bitmap.width,
      height: bitmap.height,
      boxes: findPieceBoxes(picture, card).map((b) => ({
        x: b.x * scale,
        y: b.y * scale,
        w: b.w * scale,
        h: b.h * scale,
      })),
    };
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85)
    );
    if (!blob) throw new Error("no picture");
    return { src: URL.createObjectURL(blob), side, pieces };
  } finally {
    bitmap.close();
  }
}
