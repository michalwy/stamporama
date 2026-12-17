"use client";

import { useState } from "react";
import { DialogActions, DialogBody, DialogShell } from "@/app/dialog-shell";
import { Icon, type IconName } from "@/app/icons";
import type { OfferListItem } from "@/lib/offers/list";
import {
  FOLD_GROUP_OVER,
  groupFixes,
  groupLeftAlone,
  splitListingTitle,
  type LeftAlone,
  type OfferFix,
  type PlannedFix,
} from "@/lib/offer-fix-everything";
import { isLiveState } from "@/lib/offer-rules";
import { formatEntityNo } from "@/lib/quick-jump";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";

/**
 * The confirmations behind the selection bar's *Remove sets sold elsewhere from N* and *Fix
 * everything (N)* (#2581): what each covered offer gets, and the ticked offers left alone with why.
 * Laid out by action, one line per offer, long groups folded (#2946, from a mockup the owner approved
 * on 2026-12-09): as one bullet per offer with its full title, fifty closes ran for several screens.
 * Titles wrap in full and a left-alone reason is said once over its offers (#2964, mockup approved
 * 2026-12-10): cut titles and a three-line reason on every row left the lists unreadable.
 */

/** Wide enough that most listing titles fit one line; a longer one wraps rather than being cut. */
const DIALOG_WIDTH = "44rem";

const INTRO: React.CSSProperties = {
  margin: "0 0 0.875rem",
  display: "flex",
  alignItems: "center",
  gap: "0.375rem",
  fontSize: "0.8125rem",
  lineHeight: 1.5,
  color: "var(--color-text-secondary)",
};
const GROUP: React.CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  overflow: "hidden",
  marginBottom: "0.625rem",
};
const GROUP_HEADER: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.5rem",
  width: "100%",
  padding: "0.5rem 0.75rem",
  background: "var(--color-bg-subtle)",
  border: "none",
  color: "var(--color-text-primary)",
  font: "inherit",
  fontSize: "0.875rem",
  fontWeight: 600,
  textAlign: "left",
};
const ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: "0.625rem",
  padding: "0.25rem 0.75rem",
  fontSize: "0.8125rem",
  lineHeight: 1.5,
  borderTop: "1px solid var(--color-border)",
};
const ROW_NO: React.CSSProperties = {
  flex: "none",
  minWidth: "2.75rem",
  color: "var(--color-text-muted)",
  fontVariantNumeric: "tabular-nums",
};
const ROW_TITLE: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  overflowWrap: "anywhere",
  color: "var(--color-text-secondary)",
};
const ROW_NOTE: React.CSSProperties = {
  display: "block",
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
};
const REASON: React.CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: "0.5rem",
  padding: "0.4375rem 0.75rem",
  borderTop: "1px solid var(--color-border)",
  background: "color-mix(in srgb, var(--color-warning) 7%, transparent)",
  color: "var(--color-warning)",
  fontSize: "0.8125rem",
  lineHeight: 1.5,
};

function setsOf(o: OfferListItem): number {
  return o.soldElsewhere?.setIds.length ?? 0;
}

function setsWord(n: number): string {
  return n === 1 ? "1 set" : `${n} sets`;
}

/** "on Colnect" where every offer of a group is on one platform, otherwise "via the Assistant". */
function where(offers: OfferListItem[]): string {
  const names = [...new Set(offers.map((o) => o.platformName))];
  return names.length === 1 ? `on ${names[0]}` : "via the Assistant";
}

const GROUP_LOOK: Record<OfferFix | "left", { icon: IconName; color: string }> = {
  close: { icon: "close", color: "var(--color-error)" },
  update: { icon: "refresh", color: "var(--color-accent)" },
  remove: { icon: "remove", color: "var(--color-text-secondary)" },
  withdraw: { icon: "withdraw", color: "var(--color-error)" },
  left: { icon: "warning", color: "var(--color-warning)" },
};

function groupTitle(fix: OfferFix, offers: OfferListItem[]): { title: string; sub?: string } {
  switch (fix) {
    case "close":
      return { title: `Close ${where(offers)}` };
    case "update":
      return { title: `Update ${where(offers)}` };
    case "remove":
      return {
        title: "Remove sets sold elsewhere",
        sub: setsWord(offers.reduce((n, o) => n + setsOf(o), 0)),
      };
    case "withdraw":
      return { title: "Withdraw", sub: "never listed, nothing left" };
  }
}

/** The short note a row carries beside its title, where the group's name does not say it all. */
function rowNote(o: OfferListItem, fix: OfferFix): string | null {
  switch (fix) {
    case "update":
      return setsOf(o) > 0 ? `−${setsWord(setsOf(o))} first` : null;
    case "remove":
      return isLiveState(o.state)
        ? `−${setsWord(setsOf(o))} · update ${o.platformName} by hand`
        : `−${setsWord(setsOf(o))}`;
    default:
      return null;
  }
}

function OfferLine({ offer, note }: { offer: OfferListItem; note: string | null }) {
  const { lead, rest } = splitListingTitle(offer.name ?? offer.label);
  return (
    <div style={ROW}>
      <span style={ROW_NO}>{formatEntityNo(offer.offerNo)}</span>
      <span style={ROW_TITLE}>
        {lead && (
          <strong style={{ color: "var(--color-text-primary)", fontWeight: 600, whiteSpace: "nowrap" }}>{lead}</strong>
        )}
        {lead && rest ? " · " : ""}
        {rest}
        {note && <span style={ROW_NOTE}>{note}</span>}
      </span>
    </div>
  );
}

function Group({
  look,
  title,
  sub,
  count,
  children,
}: {
  look: { icon: IconName; color: string };
  title: string;
  sub?: string;
  count: number;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(count <= FOLD_GROUP_OVER);
  return (
    <div style={GROUP}>
      <button
        type="button"
        style={{ ...GROUP_HEADER, cursor: "pointer" }}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span style={{ display: "inline-flex", color: "var(--color-text-muted)" }}>
          <Icon name={open ? "collapse" : "expand"} size="xs" />
        </span>
        <Icon name={look.icon} size="sm" color={look.color} />
        <span>{title}</span>
        {sub && (
          <span style={{ fontWeight: 400, fontSize: "0.75rem", color: "var(--color-text-muted)" }}>· {sub}</span>
        )}
        <span style={{ marginLeft: "auto", fontVariantNumeric: "tabular-nums", color: "var(--color-text-secondary)" }}>
          {count}
        </span>
      </button>
      {open && children}
    </div>
  );
}

function LeftAloneGroup({
  leftAlone,
  ticked = true,
}: {
  leftAlone: LeftAlone<OfferListItem>[];
  /** False over all filtered offers (#3028): nothing was ticked, so nothing stays ticked. */
  ticked?: boolean;
}) {
  if (leftAlone.length === 0) return null;
  return (
    <Group look={GROUP_LOOK.left} title={ticked ? "Left alone, still ticked" : "Left alone"} count={leftAlone.length}>
      {groupLeftAlone(leftAlone).map(({ reason, offers }) => (
        <div key={reason}>
          <div style={REASON}>
            <span>{reason}</span>
            <span
              style={{
                marginLeft: "auto",
                flex: "none",
                fontSize: "0.75rem",
                fontVariantNumeric: "tabular-nums",
                color: "var(--color-text-muted)",
              }}
            >
              {offers.length}
            </span>
          </div>
          {offers.map((o) => (
            <OfferLine key={o.id} offer={o} note={null} />
          ))}
        </div>
      ))}
    </Group>
  );
}

export function RemoveSoldElsewhereBulkDialog({
  run,
  leftAlone,
  isPending,
  error,
  onClose,
  onConfirm,
}: {
  run: OfferListItem[];
  leftAlone: LeftAlone<OfferListItem>[];
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const n = run.length;
  const sets = run.reduce((sum, o) => sum + setsOf(o), 0);
  const live = run.some((o) => isLiveState(o.state));
  return (
    <DialogShell
      title={`Remove sets sold elsewhere from ${n} ${n === 1 ? "offer" : "offers"}`}
      maxWidth={DIALOG_WIDTH}
      onClose={onClose}
    >
      <DialogBody>
        <p style={INTRO}>
          <span>Only sets sold through another offer come off; their copies stay in your inventory.</span>
          <InfoHint>
            Sets sold through the offer itself and sets still for sale stay.
            {live ? " A live listing is then out of date — update it on its platform." : ""}
          </InfoHint>
        </p>
        {n > 0 && (
          <Group look={GROUP_LOOK.remove} title="Remove sets sold elsewhere" sub={setsWord(sets)} count={n}>
            {run.map((o) => (
              <OfferLine key={o.id} offer={o} note={rowNote(o, "remove")} />
            ))}
          </Group>
        )}
        <LeftAloneGroup leftAlone={leftAlone} />
      </DialogBody>
      <DialogActions
        actionLabel={
          isPending
            ? "Removing…"
            : `Remove ${sets} ${sets === 1 ? "set" : "sets"} from ${n} ${n === 1 ? "offer" : "offers"}`
        }
        variant="destructive"
        disabled={isPending}
        error={error}
        onCancel={onClose}
        onAction={onConfirm}
      />
    </DialogShell>
  );
}

/** The button: named after the one action when every fix is the same, *Fix N* for a mix. */
function fixActionLabel(groups: { fix: OfferFix; offers: OfferListItem[] }[], n: number): string {
  if (groups.length !== 1) return `Fix ${n}`;
  const { fix, offers } = groups[0];
  switch (fix) {
    case "close":
      return `Close ${n} ${where(offers)}`;
    case "update":
      return `Update ${n} ${where(offers)}`;
    case "remove":
      return `Remove sets from ${n}`;
    case "withdraw":
      return `Withdraw ${n}`;
  }
}

export function FixEverythingDialog({
  fixes,
  leftAlone,
  queueBusy,
  isPending,
  error,
  allFiltered,
  onClose,
  onConfirm,
}: {
  fixes: PlannedFix<OfferListItem>[];
  leftAlone: LeftAlone<OfferListItem>[];
  queueBusy: boolean;
  /** Set when nothing was ticked and the plan covers every offer the filters match, on every page
   *  (#3028): how many were gathered. */
  allFiltered?: number;
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const n = fixes.length;
  const groups = groupFixes(fixes);
  const viaAssistant = fixes.some((f) => f.fix === "close" || f.fix === "update");
  const here = fixes.some((f) => f.fix === "remove" || f.fix === "withdraw");
  const destructive = fixes.some((f) => f.fix === "close" || f.fix === "withdraw");
  const intro =
    viaAssistant && here
      ? "Removals and withdrawals happen at once; closes and updates run in the Assistant queue."
      : viaAssistant
        ? "Runs in the Assistant queue, one listing at a time."
        : "Happens at once.";
  return (
    <DialogShell title={`Fix ${n} ${n === 1 ? "offer" : "offers"}`} maxWidth={DIALOG_WIDTH} onClose={onClose}>
      <DialogBody>
        {allFiltered !== undefined && (
          <p style={{ ...INTRO, color: "var(--color-text-primary)" }}>
            <span>
              {allFiltered === 1
                ? "The 1 offer matching the filters."
                : `All ${allFiltered} offers matching the filters, on every page — not only those loaded.`}
            </span>
          </p>
        )}
        <p style={INTRO}>
          <span>{intro}</span>
          <InfoHint>
            {here ? "Removed sets' copies stay in your inventory; withdrawn is final. " : ""}
            {viaAssistant
              ? `Closes and updates go through the Assistant queue, one listing at a time — each update waits for you to save its form on Colnect.${queueBusy ? " They join the end of the queue already running." : ""}`
              : ""}
          </InfoHint>
        </p>
        {groups.map(({ fix, offers }) => {
          const { title, sub } = groupTitle(fix, offers);
          return (
            <Group key={fix} look={GROUP_LOOK[fix]} title={title} sub={sub} count={offers.length}>
              {offers.map((o) => (
                <OfferLine key={o.id} offer={o} note={rowNote(o, fix)} />
              ))}
            </Group>
          );
        })}
        <LeftAloneGroup leftAlone={leftAlone} ticked={allFiltered === undefined} />
      </DialogBody>
      <DialogActions
        actionLabel={isPending ? "Fixing…" : fixActionLabel(groups, n)}
        variant={destructive ? "destructive" : "primary"}
        disabled={isPending}
        error={error}
        onCancel={onClose}
        onAction={onConfirm}
      />
    </DialogShell>
  );
}
