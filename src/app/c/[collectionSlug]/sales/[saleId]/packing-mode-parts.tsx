"use client";

import { Icon } from "@/app/icons";
import { THUMB_OBJECT_FIT, ThumbPreview } from "@/app/photo-viewer";
import { photoFullUrl, photoThumbUrl } from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import { CHIP } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import type { PackingModeCopy } from "@/lib/sales/packing-mode-read";

// The small pieces Packing mode (#3718) and its end screen share.

export const SECTION_CAPTION: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--color-text-secondary)",
};

export const PLAIN_BUTTON: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  cursor: "pointer",
  font: "inherit",
  textAlign: "left",
  color: "inherit",
};

export function copies(n: number): string {
  return `${n} ${n === 1 ? "copy" : "copies"}`;
}

/** Missing or damaged, in the error colours: the copy is not in the parcel. */
export function LeftOutChip({ state }: { state: "missing" | "damaged" }) {
  return (
    <span
      style={{
        ...CHIP,
        color: "var(--color-error)",
        borderColor: "var(--color-error-border)",
        background: "var(--color-error-soft)",
      }}
    >
      {state === "missing" ? "Missing" : "Damaged"}
    </span>
  );
}

/** A copy's picture, small; resting on it enlarges it. */
export function CopyThumb({
  collectionId,
  photoId,
  label,
  size = "2.25rem",
}: {
  collectionId: string;
  photoId: string | null | undefined;
  /** What the enlarged picture is called. */
  label: string;
  size?: string;
}) {
  if (!photoId) return <span aria-hidden style={{ width: size, height: size, flexShrink: 0 }} />;
  return (
    <ThumbPreview
      src={photoFullUrl(collectionId, photoId)}
      thumbSrc={photoThumbUrl(collectionId, photoId)}
      label={label}
      style={{ width: size, height: size, flexShrink: 0 }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photoThumbUrl(collectionId, photoId)}
        alt=""
        loading="lazy"
        style={{ width: "100%", height: "100%", objectFit: THUMB_OBJECT_FIT, borderRadius: "0.1875rem" }}
      />
    </ThumbPreview>
  );
}

/** One copy in a list: its picture, what it is called, and `detail` under it. With `onPick` the row is
 *  a button; `end` stands after it. */
export function CopyLine({
  collectionId,
  copy,
  detail,
  current = false,
  faded = false,
  hint,
  onPick,
  end,
}: {
  collectionId: string;
  copy: PackingModeCopy;
  detail: React.ReactNode;
  current?: boolean;
  faded?: boolean;
  hint?: string;
  onPick?: () => void;
  end?: React.ReactNode;
}) {
  const body = (
    <>
      <CopyThumb collectionId={collectionId} photoId={copy.photos[0]?.id} label={copy.catalog} />
      <span style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1, fontSize: "0.75rem" }}>
        <span
          style={{
            fontWeight: 600,
            color: "var(--color-text-primary)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {copy.catalog}
        </span>
        <span style={{ color: "var(--color-text-muted)" }}>{detail}</span>
      </span>
    </>
  );
  const line: React.CSSProperties = { display: "flex", alignItems: "center", gap: "0.5rem", width: "100%", minWidth: 0 };
  const button = onPick && (
    <button type="button" onClick={onPick} style={{ ...PLAIN_BUTTON, ...line }}>
      {body}
    </button>
  );
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        padding: "0.25rem 0.5rem",
        border: `1px solid ${current ? "var(--color-warning)" : "var(--color-border)"}`,
        borderRadius: "0.375rem",
        background: "var(--color-bg-page)",
        opacity: faded ? 0.65 : 1,
        flexShrink: 0,
      }}
    >
      {button ? (
        hint ? (
          <Tooltip content={hint} style={{ display: "flex", flex: 1, minWidth: 0 }}>
            {button}
          </Tooltip>
        ) : (
          button
        )
      ) : (
        <span style={line}>{body}</span>
      )}
      {end}
    </div>
  );
}

/** A bare icon button at the end of a line. */
export function LineButton({
  label,
  hint,
  disabled = false,
  onClick,
}: {
  label: string;
  hint: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip content={hint}>
      <button
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        style={{ ...PLAIN_BUTTON, display: "inline-flex", padding: "0.25rem", color: "var(--color-text-muted)" }}
      >
        <Icon name="close" size="sm" />
      </button>
    </Tooltip>
  );
}
