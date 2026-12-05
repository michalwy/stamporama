"use client";

import { useEffect } from "react";
import { Icon } from "@/app/icons";
import type { SidebarPinRecordKind } from "@/lib/sidebar-pin-rules";
import { DETAIL_BUTTON } from "./detail-page";
import { Tooltip } from "./tooltip";
import { useSidebarPins } from "./use-sidebar-pins";

const ICON_ONLY: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0.25rem",
  border: "1px solid transparent",
  borderRadius: "0.375rem",
  background: "transparent",
  color: "var(--color-text-muted)",
  cursor: "pointer",
};

const ICON_ONLY_PINNED: React.CSSProperties = {
  ...ICON_ONLY,
  color: "var(--color-accent)",
  background: "var(--color-accent-soft, transparent)",
};

/**
 * *Pin to sidebar* in a record's header (#2504): puts the record in the sidebar's Pinned section, for
 * the one an opening balance or an offer the collector works on for weeks at a time. Pressed again,
 * it takes the pin away.
 *
 * The name the pin goes by is the one this screen gives it, so the sidebar and the screen cannot
 * disagree about what the record is called — and opening the screen after a rename brings the pin's
 * name up to date.
 */
export function PinToSidebarButton({
  collectionId,
  kind,
  id,
  href,
  label,
  iconOnly = false,
}: {
  collectionId: string;
  kind: SidebarPinRecordKind;
  /** The record's own id. */
  id: string;
  /** This screen's address under the collection — `/purchases/…`, never with `/c/[slug]` in front. */
  href: string;
  /** What the record goes by, such as *Opening balance #3 · Klaser 1*. */
  label: string;
  /** Drawn as a bare pin beside the record's name rather than a labelled button (#2800): a header
   *  that keeps its buttons for the tools proper. Accent-coloured while pinned. */
  iconOnly?: boolean;
}) {
  const { pins, loaded, isPinned, pin, unpin, refresh } = useSidebarPins(collectionId);
  const pinned = isPinned(kind, id);
  const stored = pins.find((p) => p.kind === kind && p.target === id);
  const stale = loaded && stored !== undefined && !stored.id.startsWith("pending:") &&
    (stored.label !== label || stored.href !== href);

  useEffect(() => {
    if (stale) void refresh({ kind, target: id, href, label });
  }, [stale, refresh, kind, id, href, label]);

  return (
    <Tooltip
      content={
        pinned
          ? "Take this off the Pinned section of the sidebar"
          : "Keep this in the Pinned section at the top of the sidebar, on every device"
      }
    >
      <button
        type="button"
        aria-pressed={pinned}
        aria-label={iconOnly ? (pinned ? "Unpin from sidebar" : "Pin to sidebar") : undefined}
        style={iconOnly ? (pinned ? ICON_ONLY_PINNED : ICON_ONLY) : DETAIL_BUTTON}
        disabled={!loaded}
        onClick={() =>
          pinned ? void unpin(kind, id) : void pin({ kind, target: id, href, label })
        }
      >
        {iconOnly ? (
          <Icon name="pin" size="sm" />
        ) : (
          <>
            <Icon name={pinned ? "unpin" : "pin"} size="sm" /> {pinned ? "Unpin" : "Pin to sidebar"}
          </>
        )}
      </button>
    </Tooltip>
  );
}
