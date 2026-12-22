"use client";

import { type CSSProperties, useSyncExternalStore } from "react";
import { baseBtn } from "@/app/button-style";
import { Icon } from "@/app/icons";
import { isPageStale, subscribeToStalePage } from "@/app/stale-page";

const reloadBtn: CSSProperties = {
  ...baseBtn,
  background: "var(--color-action-primary)",
  color: "#fff",
  fontWeight: 600,
};

/** Above the toasts (1000), and so above every dialog: the action was most likely taken in one. */
const Z_INDEX = 1100;

/**
 * *Stamporama was updated* (#3458): shown once the page has asked for something only its own
 * version had, and not before, since an update is no news to a page that still works.
 *
 * Not a toast: a toast goes away, and this stays true until the page is loaded again. It has one
 * button and no way to close it, and it never reloads by itself, because what was typed is still on
 * the screen and may be worth copying first.
 */
export function UpdateNotice() {
  const stale = useSyncExternalStore(subscribeToStalePage, isPageStale, () => false);

  return (
    <div
      // The region is there before its message, or a screen reader does not announce it.
      role="alert"
      className="no-print"
      style={{
        position: "fixed",
        top: "1rem",
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: Z_INDEX,
        width: "max-content",
        maxWidth: "calc(100vw - 2rem)",
        pointerEvents: "none",
      }}
    >
      {stale && (
        <div
          style={{
            pointerEvents: "auto",
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
            padding: "0.625rem 0.75rem",
            borderRadius: "0.5rem",
            border: "1px solid var(--color-border)",
            borderLeft: "3px solid var(--color-info)",
            background: "var(--color-bg-elevated)",
            boxShadow: "0 6px 20px rgba(0, 0, 0, 0.18)",
            fontSize: "0.875rem",
            lineHeight: 1.5,
            color: "var(--color-text-primary)",
          }}
        >
          <span aria-hidden style={{ color: "var(--color-info)" }}>
            <Icon name="suggestion" size="sm" />
          </span>
          <span>Stamporama was updated. Reload the page to go on.</span>
          <button type="button" onClick={() => window.location.reload()} style={reloadBtn}>
            Reload
          </button>
        </div>
      )}
    </div>
  );
}
