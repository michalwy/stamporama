"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Icon, type IconName } from "@/app/icons";
import { useAnchoredPlacement } from "@/app/use-anchored-placement";
import { Tooltip } from "./tooltip";

/** One entry in a row's action menu. `onSelect` runs after the menu closes, so it
 * may open a dialog that lives at the row level (see the dialog-opener hooks). */
export interface RowAction {
  key: string;
  label: string;
  /** Leading icon for discoverability, named from the app's vocabulary (#459). The menu sizes and
   * colours it, so every row menu in the app looks alike. */
  icon?: IconName;
  /**
   * Where the entry **goes**, for the entries that go somewhere in the app (#557). An entry with
   * one is drawn as a real `<a href>` — here and, when it is promoted onto the row, as the icon
   * button too — so cmd/ctrl+click, the middle button and the browser's own *Open link in new tab*
   * all work, which an `onSelect` calling `router.push` gives none of.
   *
   * Give this **instead of** `onSelect` for a navigation: the two together would navigate twice.
   * `onSelect` stays what every other kind of entry uses — opening a dialog, running a mutation,
   * opening a marketplace page in a new window — since none of those is a place with an address.
   *
   * A `disabled` entry falls back to the plain button: an anchor cannot be disabled, and a link
   * that is styled dead but still followed is worse than no link.
   */
  href?: string;
  onSelect?: () => void;
  /** Renders in the error color (used for delete). */
  danger?: boolean;
  disabled?: boolean;
  /** Muted second line under the label. Written for a `disabled` entry, to say *why* it is
   * unavailable — a greyed-out row with no explanation is the mystery #273 is about. Shown
   * in place of a tooltip because a disabled control never receives hover events. Also carries
   * the *object* of an enabled navigation, where the label alone would not say where it goes
   * ("Go to purchase" naming the order, #387). */
  hint?: string;
  /** Draw a divider line above this item (used to set destructive actions apart). */
  separatorBefore?: boolean;
  /** A small muted caption above this item, naming the run of entries it starts (#3004: *How the
   * backs were scanned* over the three answers). */
  heading?: string;
  /** One answer of a choice the menu holds (#3004): `true` draws a tick where the icon goes, `false`
   * keeps the slot empty so the answers line up. Left out on an ordinary entry. */
  checked?: boolean;
}

const triggerStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "1.85rem",
  height: "1.85rem",
  padding: 0,
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  background: "var(--color-bg-page)",
  color: "var(--color-text-primary)",
  cursor: "pointer",
  lineHeight: 1,
  flexShrink: 0,
};

const menuStyle: React.CSSProperties = {
  position: "fixed",
  minWidth: "11rem",
  padding: "0.3rem",
  background: "var(--color-bg-elevated)",
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  boxShadow: "0 8px 24px rgb(0 0 0 / 0.16)",
  display: "flex",
  flexDirection: "column",
  gap: "0.05rem",
  // A menu longer than the window leaves it scrolls inside itself (#1765), and the wheel stops at
  // its ends rather than moving the page — which would close it.
  overflowY: "auto",
  overscrollBehavior: "contain",
};

const itemBaseStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.55rem",
  width: "100%",
  padding: "0.4rem 0.55rem",
  border: "none",
  borderRadius: "0.3rem",
  background: "transparent",
  color: "var(--color-text-primary)",
  fontSize: "0.8125rem",
  fontWeight: 500,
  textAlign: "left",
  cursor: "pointer",
  whiteSpace: "nowrap",
  flexShrink: 0,
};

const iconStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "center",
  width: "1rem",
  flexShrink: 0,
};

/** Where the portaled menu ranks by default — above the app's own chrome, below a dialog. */
const DEFAULT_MENU_Z_INDEX = 200;

/** A single `⋮` trigger that opens a dropdown of row actions. The dropdown is
 * portaled to `document.body` with fixed positioning so it is never clipped by the
 * `overflow: hidden` list containers. It always fits inside the window (#1765): it
 * opens above the trigger when there is more room there, and a menu taller than
 * either side scrolls inside itself — see `useAnchoredPlacement`. Renders nothing
 * when there are no actions. */
export function RowActionsMenu({
  actions,
  ariaLabel = "Row actions",
  zIndex = DEFAULT_MENU_Z_INDEX,
  onOpenChange,
  trigger,
  align = "end",
}: {
  actions: RowAction[];
  ariaLabel?: string;
  /** Rank of the portaled menu. A menu on rows **inside a dialog** must be raised above that
   * dialog's own `zIndexBase + 1`, or it opens behind the panel: invisible, with the click that
   * should have picked an entry landing on the backdrop instead. */
  zIndex?: number;
  /** Raised whenever the menu opens or closes. A dialog holding these rows sets its `dismissable`
   * from it: the menu has its own Escape listener and is not an escape layer, so one Escape would
   * otherwise close the menu *and* the dialog under it (#361). */
  onOpenChange?: (open: boolean) => void;
  /**
   * A trigger that is **not** the row's own `⋮` (#991): a different glyph, an accent tint, and a
   * smaller box for the checkbox gutter it sits in. A `⋮` acting on rows other than its own would be
   * the one ambiguity this menu must never carry, so a second kind of menu says so on its face.
   */
  trigger?: {
    icon: IconName;
    accent?: boolean;
    size?: string;
    /**
     * A **labelled** trigger (#2800): a header button that names its group (*Print*, *Buyer*) and
     * opens the group's entries, drawn with a caret after the label. `style` is the button style of
     * the header it sits in, so the menu button looks like its neighbours; the tooltip then carries
     * `hint` only, since the label already says what the button is.
     */
    label?: string;
    style?: React.CSSProperties;
    hint?: string;
  };
  /** Which edge of the trigger the menu hangs from. `end` (the default) extends it leftwards from a
   * trigger at a row's right end; `start` extends it rightwards from one at the left edge, which
   * would otherwise open off screen. */
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { style: placement } = useAnchoredPlacement({
    open,
    anchor: triggerRef,
    floatingRef: menuRef,
    align,
  });

  useEffect(() => {
    onOpenChange?.(open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    // A fixed box does not follow its trigger, so the page moving under it closes it — but not a
    // scroll inside the menu itself, which is how a menu cut short by the window is read (#1765).
    function onScroll(e: Event) {
      const t = e.target;
      if (t instanceof Node && menuRef.current?.contains(t)) return;
      setOpen(false);
    }
    function onResize() {
      setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    // Capture-phase catches scrolling inside inner list containers too.
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  if (actions.length === 0) return null;

  const labelled = trigger?.label !== undefined;
  // The `border` shorthand is split into its parts: the hover and open states set `borderColor`, and
  // React warns when a longhand and its shorthand meet on one element.
  const labelledStyle: React.CSSProperties = { ...trigger?.style };
  const labelledBackground = labelledStyle.background;
  delete labelledStyle.border;
  delete labelledStyle.background;
  const restBorder = trigger?.accent ? "var(--color-accent)" : "var(--color-border-strong)";
  const restBackground = trigger?.accent
    ? "var(--color-bg-elevated)"
    : labelled && typeof labelledBackground === "string"
      ? labelledBackground
      : "var(--color-bg-page)";

  return (
    <>
      <Tooltip content={labelled ? (trigger?.hint ?? "") : ariaLabel} align={align}>
        <button
          ref={triggerRef}
          type="button"
          aria-label={ariaLabel}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          onMouseEnter={(e) => {
            if (!open) {
              e.currentTarget.style.background = "var(--color-bg-row-hover)";
              e.currentTarget.style.borderColor = "var(--color-border-hover)";
            }
          }}
          onMouseLeave={(e) => {
            if (!open) {
              e.currentTarget.style.background = restBackground;
              e.currentTarget.style.borderColor = restBorder;
            }
          }}
          style={{
            ...(labelled
              ? {
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.375rem",
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  ...labelledStyle,
                  borderStyle: "solid",
                  borderWidth: "1px",
                }
              : triggerStyle),
            ...(trigger?.size ? { width: trigger.size, height: trigger.size } : {}),
            ...(trigger?.accent ? { color: "var(--color-accent)" } : {}),
            background: open ? "var(--color-bg-row-hover)" : restBackground,
            borderColor: open ? "var(--color-border-hover)" : restBorder,
          }}
        >
          <Icon name={trigger?.icon ?? "rowActions"} size={trigger ? "sm" : "lg"} />
          {labelled && (
            <>
              {trigger?.label}
              <Icon name="caret" size="sm" />
            </>
          )}
        </button>
      </Tooltip>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ ...menuStyle, ...placement, zIndex }}
            onClick={(e) => e.stopPropagation()}
          >
            {actions.map((a) => {
              const itemStyle: React.CSSProperties = {
                ...itemBaseStyle,
                color: a.danger ? "var(--color-error)" : "var(--color-text-primary)",
                opacity: a.disabled ? 0.5 : 1,
                cursor: a.disabled ? "not-allowed" : "pointer",
              };
              const hover = {
                onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
                  if (!a.disabled)
                    e.currentTarget.style.background = a.danger
                      ? "var(--color-error-soft)"
                      : "var(--color-bg-row-hover)";
                },
                onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
                  e.currentTarget.style.background = "transparent";
                },
              };
              const body = (
                <>
                  {a.checked !== undefined ? (
                    <span style={{ ...iconStyle, color: "var(--color-action-primary)" }}>
                      {a.checked && <Icon name="check" size="sm" />}
                    </span>
                  ) : (
                    a.icon != null && (
                      <span style={iconStyle}>
                        <Icon name={a.icon} size="sm" />
                      </span>
                    )
                  )}
                  <span style={{ flex: 1 }}>
                    {a.label}
                    {a.hint && (
                      <span
                        style={{
                          display: "block",
                          marginTop: "0.15rem",
                          fontSize: "0.6875rem",
                          fontWeight: 400,
                          color: "var(--color-text-muted)",
                          whiteSpace: "normal",
                          maxWidth: "14rem",
                        }}
                      >
                        {a.hint}
                      </span>
                    )}
                  </span>
                </>
              );
              return (
                <Fragment key={a.key}>
                  {a.separatorBefore && (
                    <div
                      role="separator"
                      style={{
                        height: 1,
                        flexShrink: 0,
                        background: "var(--color-border)",
                        margin: "0.2rem 0.15rem",
                      }}
                    />
                  )}
                  {a.heading && (
                    <div
                      style={{
                        padding: "0.35rem 0.55rem 0.15rem",
                        fontSize: "0.6875rem",
                        fontWeight: 600,
                        textTransform: "uppercase",
                        letterSpacing: "0.04em",
                        color: "var(--color-text-muted)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {a.heading}
                    </div>
                  )}
                  {/* An entry that goes somewhere is a real link (#557), so the browser's own
                      new-tab affordances work on it. The click still closes the menu — a
                      cmd-click leaves the menu open over a page that did not move otherwise —
                      but it is not stopped, or the anchor would never be followed. */}
                  {a.href && !a.disabled ? (
                    <Link
                      href={a.href}
                      role="menuitem"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpen(false);
                        a.onSelect?.();
                      }}
                      style={{ ...itemStyle, textDecoration: "none" }}
                      {...hover}
                    >
                      {body}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      role={a.checked !== undefined ? "menuitemradio" : "menuitem"}
                      aria-checked={a.checked}
                      disabled={a.disabled}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpen(false);
                        a.onSelect?.();
                      }}
                      style={itemStyle}
                      {...hover}
                    >
                      {body}
                    </button>
                  )}
                </Fragment>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
