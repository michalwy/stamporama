"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/app/icons";
import { Tooltip } from "./tooltip";

// *Parent is also the main type* (#2877; the owner, 2026-12-08): the umbrella option of #2873, offered
// where a variant is added, so the collector says it at once instead of reopening the parent after
// its first variant. One box for the Add stamp dialog adding under a parent and the Add variant range
// dialog.
//
// Shown only when the parent will be an umbrella once the save is done — it is one already, or the
// new stamp is a variant — and only once the parent's own option has loaded: it opens on that state,
// and a save made before then, or with the box hidden, sends nothing and leaves the option alone.

export function ParentMainTypeCheckbox({
  collectionId,
  parentStampId,
  newStampIsVariant,
  disabled,
}: {
  collectionId: string;
  parentStampId: string | null;
  /** Whether the stamp being added acts as a variant (its subtype, or the override). */
  newStampIsVariant: boolean;
  disabled?: boolean;
}) {
  const [loaded, setLoaded] = useState<{
    parentStampId: string;
    isUmbrella: boolean;
    canBeMainType: boolean;
  } | null>(null);

  useEffect(() => {
    if (!parentStampId) return;
    let cancelled = false;
    import("@/app/actions/stamps")
      .then((m) => m.getStampMainTypeOptionAction(collectionId, parentStampId))
      .then((option) => {
        if (!cancelled) setLoaded({ parentStampId, ...option });
      })
      // Unread, the box stays hidden and the option untouched — the parent's editor still has it.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [collectionId, parentStampId]);

  // A different parent picked since the last read is not answered by it.
  const option = loaded && loaded.parentStampId === parentStampId ? loaded : null;
  if (!option || !(option.isUmbrella || newStampIsVariant)) return null;

  return (
    <div style={{ marginTop: "0.75rem" }}>
      <input type="hidden" name="parentCanBeMainType" value={option.canBeMainType ? "true" : "false"} />
      <label style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
        <input
          type="checkbox"
          checked={option.canBeMainType}
          onChange={(e) => setLoaded({ ...option, canBeMainType: e.target.checked })}
          disabled={disabled}
        />
        Parent is also the main type
        <Tooltip content="Sets the parent's “Can also be the main type” option: for a catalogue that prices the parent number as a stamp of its own beside its variants (Fischer 768 and 768a). Its own prices are then the main type's, so they are kept. Copies already filed under it stay unsettled.">
          <span style={{ color: "var(--color-text-muted)", display: "inline-flex" }}>
            <Icon name="info" size="sm" />
          </span>
        </Tooltip>
      </label>
    </div>
  );
}
