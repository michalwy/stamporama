"use client";

import type { MeasureScale, ScanningSetup } from "@/lib/scanning-profile";
import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  ConfirmDialog,
  DIALOG_MAX_HEIGHT,
  DIALOG_MAX_WIDTH,
  DialogShell,
} from "@/app/dialog-shell";
import { useToast } from "@/app/toast-provider";
import { setMeasuredStampSizeAction } from "@/app/actions/photo-measure";
import type { PhotoSummary } from "@/lib/photos";
import {
  formatSizeMm,
  formatStampSize,
  parseCorrectedSize,
  parseSizeMm,
  type StampSize,
  type StampSizeFields,
} from "@/lib/stamp-size";
import { TileZoomView } from "@/app/c/[collectionSlug]/shared/tile-zoom-view";
import { ScanToolButton } from "@/app/c/[collectionSlug]/shared/scan-tool-button";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";

/**
 * What the viewer is told about a photo so that it can be measured (#1290) — asked of the server by
 * the lightbox it is opened from (#1592), or handed over by the page editor (#1309).
 *
 * The scale is one of the collection's scanning profiles (#1443) — the default, switchable in the
 * viewer for the sitting, or a resolution typed when no profile fits a picture that was never
 * scanned here. The stamp is the one a measured size is written to — the photo's stamp, or its
 * copy's — and null where a picture is of no one stamp (a piece carrying several, an offer's
 * composed image), which keeps the measuring and drops the writing.
 */
export interface PhotoMeasureContext {
  scanning: ScanningSetup;
  stampId: string | null;
  /** The profile the picture says it was scanned with (#2061), opened on in place of the default. */
  scanningProfileId?: string | null;
}

/** Above any dialog a lightbox can be opened from (the intake step's comparison is at 110, a picker
 * over a dialog at 120), below the viewer's own windows over it (250, and the snapshot at 300). */
const MEASURE_Z_INDEX = 200;

/**
 * A photo, large, with the tile viewer's tools on it (#1290, #674) — the ruler, the size, the
 * perforation gauge and the watermark view, plus the marks and the snapshot.
 *
 * It **is** the tile viewer rather than a second one: a photo is handed over as a single side whose
 * frame is its upload's own pixels (`photo-measure-frame.ts`) in place of a box on a card, and every
 * rule the viewer already keeps — a figure never without its scale, the scale edited here for this
 * sitting only, no tools where the frame cannot be known — holds unchanged.
 *
 * The one thing this adds is the write the issue asks for: a size read off the picture can be set as
 * the stamp's, and a size the stamp already states is replaced only once the collector has seen it
 * and said so. The server asks the question; this dialog only relays it.
 *
 * **The figures can be corrected before they are set** (#1299). A ruler's ends are hard to put exactly
 * on a stamp's edges, and the collector often knows the true size to the tenth; so the width and the
 * height are fields prefilled with the measurement, with the measurement and its scale left standing
 * beside them to read a correction against. What is written is the corrected size, and it is still a
 * size taken at that scale — the correction refines the measurement rather than replacing it (#763).
 */
export function PhotoMeasureDialog({
  collectionId,
  photo,
  label,
  context,
  onClose,
}: {
  collectionId: string;
  photo: PhotoSummary;
  label: string;
  context: PhotoMeasureContext;
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [reading, setReading] = useState<{ size: StampSize; scale: MeasureScale } | null>(null);
  /** The width and height as they stand in the fields (#1299), and the measurement they were filled
   * from. A new measurement refills them — adjusted while rendering, so the fields never show one
   * frame of the previous figures beside the new reading. */
  const readingKey = reading
    ? `${reading.size.widthMm}×${reading.size.heightMm}@${reading.scale.label}`
    : null;
  const [fields, setFields] = useState<{ key: string | null; width: string; height: string }>({
    key: null,
    width: "",
    height: "",
  });
  if (fields.key !== readingKey) {
    setFields({
      key: readingKey,
      width: reading ? formatSizeMm(reading.size.widthMm) : "",
      height: reading ? formatSizeMm(reading.size.heightMm) : "",
    });
  }
  const corrected = parseCorrectedSize(fields.width, fields.height);
  const [confirm, setConfirm] = useState<{
    size: StampSize;
    scale: MeasureScale;
    current: StampSizeFields;
  } | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();

  const stampId = context.stampId;

  function writeSize(target: { size: StampSize; scale: MeasureScale }, replace: boolean) {
    if (!stampId) return;
    setError(undefined);
    startTransition(async () => {
      const state = await setMeasuredStampSizeAction(
        collectionId,
        stampId,
        target.size.widthMm,
        target.size.heightMm,
        replace,
        // What the stamp records the size as measured with (#1443) — nothing for a typed resolution.
        target.scale.profileId
      );
      if (state.status === "error") {
        setError(state.message);
        return;
      }
      if (state.status === "confirm") {
        setConfirm({ size: state.size, scale: target.scale, current: state.current });
        return;
      }
      setConfirm(null);
      if (state.status === "same") {
        toast({ message: `The stamp already states ${formatStampSize(state.size)}`, tone: "info" });
        return;
      }
      toast({
        message: `Stamp size set to ${formatStampSize(state.size)}, measured with ${target.scale.label}`,
      });
      router.refresh();
    });
  }

  if (typeof document === "undefined") return null;
  // Portalled for the lightbox's own reason: opened from a picture inside a dialog, the panel's
  // `transform` would otherwise hold this dialog's fixed layout inside that panel.
  return createPortal(
    <>
    <DialogShell
      title={label}
      onClose={pending ? () => {} : onClose}
      // All the room the window has, up to the shell's margin, in both directions (#1388): placing a
      // ruler's ends, counting teeth and drawing marks are all as precise as the picture is large.
      // The toolbar and the readout keep their own size, so what is gained goes to the picture — and
      // as a size of the window, it follows the window when that is resized.
      maxWidth={DIALOG_MAX_WIDTH}
      height={DIALOG_MAX_HEIGHT}
      zIndexBase={MEASURE_Z_INDEX}
      dismissable={!confirm}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          flex: 1,
          minHeight: 0,
          padding: "1rem 1.25rem",
          gap: "0.625rem",
        }}
      >
        <TileZoomView
          collectionId={collectionId}
          sides={[
            {
              side: "front",
              label,
              photoId: photo.id,
              box: null,
              frame: photo.measureFrame ?? null,
              turn: 0,
              sheetId: null,
              // What the picture says it was scanned with (#2061), else the collection's default
              // profile (#1443) — a photo added before scales, or with none, says nothing.
              scanningProfileId: context.scanningProfileId ?? null,
            },
          ]}
          position={0}
          scanning={context.scanning}
          subject="photo"
          onSize={setReading}
          onSnapshotSaved={() => router.refresh()}
          largeWindow
        />

        {/* The write (#1290), under the viewer and only while a size stands on it: measuring and
            setting the size are one act, and a button offering a figure nobody has taken would be
            the app proposing a size of its own. */}
        {stampId && reading && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.75rem",
              flexWrap: "wrap",
              padding: "0.5rem 0.75rem",
              border: "1px solid var(--color-accent-border)",
              borderRadius: "0.375rem",
              background: "var(--color-accent-soft)",
              fontSize: "0.8125rem",
            }}
          >
            <span style={{ fontVariantNumeric: "tabular-nums" }}>
              <span style={{ color: "var(--color-text-muted)" }}>Measured </span>
              <strong>{formatStampSize(reading.size)}</strong> — {reading.scale.label}
            </span>
            <span style={{ flex: 1 }} />
            {/* The correction (#1299): the measured figures, editable, beside the measurement they
                came from — so a changed tenth is always read against what the picture said. */}
            <label style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
              <SizeField
                value={fields.width}
                label="Width in millimetres"
                onChange={(width) => setFields((f) => ({ ...f, width }))}
              />
              <span style={{ color: "var(--color-text-muted)" }}>×</span>
              <SizeField
                value={fields.height}
                label="Height in millimetres"
                onChange={(height) => setFields((f) => ({ ...f, height }))}
              />
              <span style={{ color: "var(--color-text-muted)" }}>mm</span>
            </label>
            {error && <span style={{ color: "var(--color-error)" }}>{error}</span>}
            <ScanToolButton
              label={pending ? "Saving…" : "Set as the stamp's size"}
              hint={
                corrected
                  ? "Write this width and height onto the stamp — if it already states a size, you are asked before it is replaced"
                  : "Give both a width and a height, in millimetres"
              }
              disabled={pending || !corrected}
              onClick={() => corrected && writeSize({ size: corrected, scale: reading.scale }, false)}
            />
          </div>
        )}
      </div>
    </DialogShell>

      {/* Beside the dialog rather than inside it: the panel's `transform` would otherwise hold the
          confirmation's fixed layout inside the panel. Later in the document, so it paints above. */}
      {confirm && (
        <ConfirmDialog
          title="Replace the stamp's size?"
          message={
            <>
              The stamp states <strong>{formatStampSize(confirm.current)}</strong> now. Replace it
              with <strong>{formatStampSize(confirm.size)}</strong>, measured with {confirm.scale.label}?
            </>
          }
          actionLabel="Replace"
          pendingLabel="Replacing…"
          variant="primary"
          isPending={pending}
          error={error}
          zIndexBase={MEASURE_Z_INDEX + 10}
          onConfirm={() => writeSize(confirm, true)}
          onClose={() => setConfirm(null)}
        />
      )}
    </>,
    document.body
  );
}

/** One of the two size fields (#1299) — a comma or a full stop, as every number field here (#233). */
function SizeField({
  value,
  label,
  onChange,
}: {
  value: string;
  label: string;
  onChange: (value: string) => void;
}) {
  const parsed = parseSizeMm(value);
  // Blank is marked too: a size set from a measurement is the whole of it.
  const bad = !parsed.ok || parsed.mm === null;
  return (
    <TextInput
      value={value}
      onChange={(e) => onChange(e.target.value)}
      inputMode="decimal"
      aria-label={label}
      style={{
        width: "4rem",
        padding: "0.25rem 0.375rem",
        border: `1px solid ${bad ? "var(--color-error-border)" : "var(--color-border-strong)"}`,
        borderRadius: "0.375rem",
        fontFamily: "inherit",
        fontSize: "0.8125rem",
        color: "var(--color-text-primary)",
        background: "var(--color-bg-page)",
        textAlign: "right",
        fontVariantNumeric: "tabular-nums",
      }}
    />
  );
}
