"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ActionItemGroup, ActionItemGroupId, ActionItemSeverity, ActionItemsResult } from "@/lib/action-items";
import { Icon } from "@/app/icons";
import { useAnchoredPlacement } from "@/app/use-anchored-placement";
import { Tooltip } from "./shared/tooltip";
import { takeQuietInvalidation } from "./action-items-refresh";
import { formatInstant, formatRelative } from "./auctions/auction-format";
import { countBubbleStyle } from "./sidebar-rail-style";

/**
 * The **notification centre** (#367): one indicator in the app's only chrome saying that something
 * is waiting, and a panel listing what.
 *
 * It reports nothing of its own — every group is an existing derivation (`src/lib/action-items.ts`)
 * read through the same function its own screen reads it through, and every row links to the entity
 * it is about, with the group heading linking to that screen filtered to exactly the same set. The
 * panel is a *doorway*, so nothing is acted on here: an action taken in a popover is one taken
 * without the context that makes it the right one.
 *
 * It lives in the sidebar's top row, beside the collection's name: that is the only chrome this app
 * has (there is no top bar), and it is where the eye already goes. An **icon with a count
 * bubble** rather than a nav entry of its own — it is not a destination, and a full-width labelled
 * row put a permanent fifteenth item in a list of places to go for something that is usually empty.
 *
 * The panel **portals to `<body>`**: the sidebar scrolls, so it sets `overflow-y`, and a box that
 * is not `visible` on one axis is not visible on the other either — an absolutely positioned panel
 * wide enough to read would be clipped at the sidebar's edge. Same reasoning, and the same fixed
 * placement, as `RowActionsMenu`. It is a **popover, not a dialog**, so it keeps its own Escape and
 * outside-click listeners rather than joining the escape stack (#361) — nothing can open above it.
 */
/**
 * Severity → the semantic token that carries it. One map, read by the bell and by every group
 * heading, so the badge cannot grade a list one way and the panel under it another.
 *
 * These are the app's existing intents, deliberately: red already means *act now* everywhere else
 * (the needs-action chip, the over-ceiling tint), amber already means a deadline that can still be
 * met, and blue already means "noted, nothing is on fire". Nothing new to learn.
 */
const SEVERITY_TOKEN: Record<ActionItemSeverity, string> = {
  critical: "error",
  warning: "warning",
  info: "info",
};

/** First segment of this query's key, so the cache subscription below can recognise its own. */
export const ACTION_ITEMS_KEY = "action-items";

/**
 * Re-read the action items whenever **any other screen refreshes itself**.
 *
 * Every mutation in this app is a server action followed by an `invalidateQueries` on whatever the
 * screen shows — recording a lot's outcome, selling a copy, withdrawing a listing. None of them
 * knows the notification centre exists, and requiring them to would undo the point of the provider
 * registry: a new source would mean hunting down every mutation that could feed it. So the panel
 * listens instead. Recording an outcome empties a group, and the badge has to follow immediately —
 * a stale count is worse than no count, because it sends the collector to a screen that no longer
 * has anything on it.
 *
 * Debounced: one screen's refresh invalidates a whole family of keys, and that is one event per key.
 */
function useRefreshOnAnyInvalidation(collectionId: string) {
  const queryClient = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "invalidate") return;
      // Our own invalidation, including the one this very handler schedules.
      if (event.query.queryKey[0] === ACTION_ITEMS_KEY) return;
      // A save that knows it cannot change anything counted here (#2426).
      if (takeQuietInvalidation(event.query.queryHash)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: [ACTION_ITEMS_KEY, collectionId] });
      }, 250);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [queryClient, collectionId]);
}

const actionItemsQuery = (collectionId: string) => ({
  queryKey: [ACTION_ITEMS_KEY, collectionId],
  queryFn: async (): Promise<ActionItemsResult> => {
    const res = await fetch(`/api/collections/${collectionId}/action-items`);
    if (!res.ok) throw new Error("Failed to load action items");
    return res.json();
  },
});

/** How many things one of the bell's groups holds, for an entry of the sidebar that shows its own (#3640).
 *  It reads what the bell has read, and when it is read again stays the bell's to say. */
export function useWaitingCount(collectionId: string, group: ActionItemGroupId): number {
  const { data } = useQuery({
    ...actionItemsQuery(collectionId),
    select: ({ groups }) => groups.find(({ id }) => id === group)?.count ?? 0,
  });
  return data ?? 0;
}

export function ActionItemsBell({
  collectionId,
  collectionSlug,
  rail = false,
}: {
  collectionId: string;
  collectionSlug: string;
  /** On the folded sidebar's rail (#2505): its hint stands beside it, not under the next icon. */
  rail?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Beside the sidebar, not below the trigger: the sidebar is the full height of the window, so
  // there is nothing under the row and everything to the right of it. Kept inside the window
  // vertically, scrolling inside itself when the list is longer than it (#1765).
  const { style: placement } = useAnchoredPlacement({
    open,
    anchor: triggerRef,
    floatingRef: panelRef,
    side: "right",
  });

  useRefreshOnAnyInvalidation(collectionId);

  const { data, isLoading, refetch } = useQuery({
    ...actionItemsQuery(collectionId),
    // A closing time is a deadline someone else set, so the badge has to move without being asked;
    // a five-minute beat is well inside the narrowest window this reports (a lot closing within the
    // day) and costs one bounded read. Focus is the other moment worth re-reading: coming back to
    // the tab is when the collector next looks.
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
  });

  const total = data?.total ?? 0;
  // The badge is graded by the **worst** thing waiting, never by the count: three ended lots are
  // not more urgent than one copy sold out from under a live listing, and a bell that reddens for
  // everything says only that the list is non-empty.
  const tint = data?.severity ? `var(--color-${SEVERITY_TOKEN[data.severity]})` : null;

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onResize() {
      setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  return (
    <>
      <Tooltip
        content={total > 0 ? `Action items — ${total} waiting` : "Action items — nothing waiting"}
        placement={rail ? "right" : "bottom"}
        align="end"
      >
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={
            total > 0 ? `Action items: ${total} waiting` : "Action items: nothing waiting"
          }
          style={{
            position: "relative",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: rail ? "2.25rem" : "1.85rem",
            height: rail ? "2.25rem" : "1.85rem",
            padding: 0,
            border: "none",
            borderRadius: "0.375rem",
            background: open ? "var(--color-bg-muted)" : "transparent",
            color: tint ?? "var(--color-text-muted)",
            cursor: "pointer",
            flexShrink: 0,
          }}
        >
          <Icon name="notifications" />
          {/* No bubble at zero, and none while the first fetch is in flight — a control that
              flashes a zero teaches the collector to stop reading it. It sits **on** the bell
              rather than beside it: the trigger is an icon in a header row, and a pill in the flow
              would move the row's other contents every time the count appeared. */}
          {!isLoading && total > 0 && (
            <span style={countBubbleStyle(tint ?? "var(--color-error)")}>
              {total}
            </span>
          )}
        </button>
      </Tooltip>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Action items"
            style={{
              ...placement,
              width: "22rem",
              overflowY: "auto",
              overscrollBehavior: "contain",
              background: "var(--color-bg-elevated)",
              border: "1px solid var(--color-border)",
              borderRadius: "0.5rem",
              boxShadow: "0 8px 24px rgb(0 0 0 / 0.16)",
              zIndex: 200,
              padding: "0.5rem",
            }}
          >
            <PanelBody
              data={data}
              isLoading={isLoading}
              onRetry={() => void refetch()}
              base={`/c/${collectionSlug}`}
              onNavigate={() => setOpen(false)}
            />
          </div>,
          document.body
        )}
    </>
  );
}

function PanelBody({
  data,
  isLoading,
  onRetry,
  base,
  onNavigate,
}: {
  /** Missing while it is read, and after a read that failed. */
  data: ActionItemsResult | undefined;
  isLoading: boolean;
  onRetry: () => void;
  base: string;
  onNavigate: () => void;
}) {
  if (isLoading && !data) return <PanelNote>Loading…</PanelNote>;
  if (!data) {
    return (
      <LoadFailed onRetry={onRetry} style={{ padding: "0.75rem", fontSize: "0.8125rem" }}>
        What needs your attention could not be loaded.
      </LoadFailed>
    );
  }
  if (data.groups.length === 0) {
    return <PanelNote>Nothing needs your attention.</PanelNote>;
  }
  // One clock for the whole panel, taken at render: the rows say "in 3 hours", and two rows of one
  // list reading their times a millisecond apart would be the only thing that could make them
  // disagree.
  const now = new Date();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      {data.groups.map((group) => (
        <Group key={group.id} group={group} base={base} now={now} onNavigate={onNavigate} />
      ))}
    </div>
  );
}

function PanelNote({ children }: { children: React.ReactNode }) {
  return (
    <p
      style={{
        margin: 0,
        padding: "0.75rem",
        fontSize: "0.8125rem",
        color: "var(--color-text-muted)",
      }}
    >
      {children}
    </p>
  );
}

function Group({
  group,
  base,
  now,
  onNavigate,
}: {
  group: ActionItemGroup;
  base: string;
  now: Date;
  onNavigate: () => void;
}) {
  // A collapsed group opens **in place** (#581) rather than only through its screen: the rows are
  // already here, and being told six things are waiting without being able to see which is a summary
  // that has to be left to find out anything. Local state, so it resets with the panel — a group
  // opened yesterday is not still open the next time the bell is clicked.
  const [expanded, setExpanded] = useState(false);
  const showItems = !group.collapsed || expanded;
  const rest = group.count - group.items.length;
  const tint = `var(--color-${SEVERITY_TOKEN[group.severity]})`;

  const heading = (
    <>
      <h3
        style={{
          margin: 0,
          fontSize: "0.6875rem",
          fontWeight: 700,
          // The heading carries the grade, not the rows: a list of names is read, and tinting
          // every line of it would make the panel harder to read rather than easier to triage.
          color: tint,
          textTransform: "uppercase",
          letterSpacing: "0.05em",
        }}
      >
        {group.title}
      </h3>
      <span
        style={{
          fontSize: "0.6875rem",
          fontWeight: 600,
          color: tint,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {group.count}
      </span>
    </>
  );

  return (
    <section>
      {group.collapsed ? (
        // The whole summary is one row: the toggle takes the width so it is hit wherever the eye
        // lands, and the link to the group's own screen sits at its end — the panel is a doorway,
        // and a group too big to list is exactly the one whose screen is worth going to.
        <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            style={{
              flex: 1,
              minWidth: 0,
              display: "flex",
              alignItems: "center",
              gap: "0.375rem",
              padding: "0.25rem 0.5rem",
              border: "none",
              borderRadius: "0.375rem",
              background: "transparent",
              textAlign: "left",
              cursor: "pointer",
              color: tint,
            }}
          >
            <Icon name={expanded ? "collapse" : "expand"} size="xs" />
            {heading}
          </button>
          <Link
            href={`${base}/${group.href}`}
            onClick={onNavigate}
            style={{
              padding: "0.25rem 0.5rem",
              fontSize: "0.6875rem",
              fontWeight: 600,
              color: "var(--color-accent)",
              textDecoration: "none",
              whiteSpace: "nowrap",
            }}
          >
            See all →
          </Link>
        </div>
      ) : (
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            gap: "0.5rem",
            padding: "0.25rem 0.5rem",
          }}
        >
          {heading}
        </div>
      )}

      {/* A rule down the group's left edge in the same tint. Colour is never the only signal — the
          panel is already ordered worst-first — but it is what makes the split visible at a glance
          when a critical group and an informational one are on screen together. */}
      {showItems && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.125rem",
            borderLeft: `2px solid ${tint}`,
            paddingLeft: "0.375rem",
            marginLeft: "0.125rem",
          }}
        >
          {group.items.map((item) => (
            <Link
              key={item.key}
              href={`${base}/${item.href}`}
              onClick={onNavigate}
              style={{
                display: "block",
                padding: "0.4rem 0.5rem",
                borderRadius: "0.375rem",
                textDecoration: "none",
                color: "var(--color-text-primary)",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "var(--color-bg-row-hover)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
              }}
            >
              <span
                style={{
                  display: "block",
                  fontSize: "0.8125rem",
                  fontWeight: 500,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
                // The one place the app still uses a native `title` (#291): it repeats a string that
                // is already on screen but ellipsized, which is the browser's own overflow
                // affordance rather than a hint.
                title={item.label}
              >
                {item.label}
              </span>
              <span
                style={{
                  display: "block",
                  fontSize: "0.75rem",
                  color: "var(--color-text-muted)",
                }}
              >
                {item.detail}
                {item.at && (
                  <>
                    {item.detail ? " · " : null}
                    <span title={formatInstant(item.at)}>{formatRelative(item.at, now)}</span>
                  </>
                )}
              </span>
            </Link>
          ))}
        </div>
      )}

      {/* Only once the group has more than it showed: "see all 3" beside three visible rows is a
          link back to what is already on screen. A collapsed group carries the link in its summary
          row instead, so it is reachable without opening the group first. */}
      {showItems && !group.collapsed && rest > 0 && (
        <Link
          href={`${base}/${group.href}`}
          onClick={onNavigate}
          style={{
            display: "block",
            padding: "0.3rem 0.5rem",
            fontSize: "0.75rem",
            fontWeight: 600,
            color: "var(--color-accent)",
            textDecoration: "none",
          }}
        >
          {rest} more →
        </Link>
      )}
    </section>
  );
}

