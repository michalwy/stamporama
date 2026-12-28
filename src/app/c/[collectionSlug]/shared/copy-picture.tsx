"use client";

import { useState } from "react";
import { Icon } from "@/app/icons";
import { CHIP } from "./intake-condition-dialog";
import { Tooltip } from "./tooltip";

// One copy, large — what Sort mode (#3024) and Packing mode (#3718) put on screen — and the key
// hints both draw on their buttons.

/** The key that does what its button says. */
export function KeyHint({ children }: { children: React.ReactNode }) {
  return (
    <span
      aria-hidden
      style={{
        marginLeft: "0.25rem",
        fontSize: "0.625rem",
        border: "1px solid currentColor",
        borderRadius: "0.1875rem",
        padding: "0 0.25rem",
        opacity: 0.7,
      }}
    >
      {children}
    </span>
  );
}

/** The copy's picture, as large as the column allows, with its back a click away and a magnifier
 *  that follows the pointer — the stamp often has to be looked at closely to be told from the one
 *  beside it on the card. */
export function CopyPicture({
  collectionId,
  photos,
}: {
  collectionId: string;
  photos: readonly { id: string; role: string | null }[];
}) {
  const front =
    photos.find((p) => p.role === "front") ?? photos[0] ?? null;
  const backPhoto = photos.find((p) => p.role === "back") ?? null;
  const [side, setSide] = useState<"front" | "back">("front");
  const [zoom, setZoom] = useState(false);
  const [origin, setOrigin] = useState("50% 50%");
  const photo = side === "back" && backPhoto ? backPhoto : front;

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        position: "relative",
        borderRadius: "0.5rem",
        background: "var(--color-bg-page)",
        border: "1px solid var(--color-border)",
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/collections/${collectionId}/photos/${photo.id}/full`}
          alt={side === "back" ? "Back" : "Front"}
          onClick={() => setZoom((z) => !z)}
          onMouseMove={(e) => {
            if (!zoom) return;
            const r = e.currentTarget.getBoundingClientRect();
            setOrigin(
              `${(100 * (e.clientX - r.left)) / r.width}% ${(100 * (e.clientY - r.top)) / r.height}%`,
            );
          }}
          style={{
            maxWidth: "94%",
            maxHeight: "94%",
            objectFit: "contain",
            cursor: zoom ? "zoom-out" : "zoom-in",
            transform: zoom ? "scale(2.5)" : undefined,
            transformOrigin: origin,
            transition: "transform 120ms ease-out",
          }}
        />
      ) : (
        <span
          style={{ color: "var(--color-text-muted)", fontSize: "0.875rem" }}
        >
          No photo
        </span>
      )}
      <div
        style={{
          position: "absolute",
          top: "0.625rem",
          right: "0.625rem",
          display: "flex",
          gap: "0.375rem",
        }}
      >
        {backPhoto && (
          <>
            <SideButton on={side === "front"} onClick={() => setSide("front")}>
              Front
            </SideButton>
            <SideButton on={side === "back"} onClick={() => setSide("back")}>
              Back
            </SideButton>
          </>
        )}
        {photo && (
          <Tooltip
            content={
              zoom
                ? "Back to the whole stamp"
                : "Magnify — move the pointer over the stamp"
            }
          >
            <SideButton on={zoom} onClick={() => setZoom((z) => !z)}>
              <Icon name={zoom ? "zoomOut" : "zoomIn"} size="sm" /> Zoom
            </SideButton>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

function SideButton({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      style={{
        ...CHIP,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        gap: "0.25rem",
        fontWeight: on ? 600 : 500,
        color: on ? "var(--color-accent)" : "var(--color-text-secondary)",
        borderColor: on ? "var(--color-accent)" : "var(--color-border)",
        background: "var(--color-bg-elevated)",
      }}
    >
      {children}
    </button>
  );
}
