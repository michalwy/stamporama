"use client";

import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  hasListingModule,
  supportsAssistantClose,
  supportsAssistantUpdate,
} from "@/lib/platform-modules";
import type { AssistantHandoff } from "./assistant-handoff";
import { Icon } from "@/app/icons";

// The two controls of the Assistant handoff (#407/#414), shared by the surfaces that offer it: the
// bulk listing workspace's card and an offer's own screen. One implementation, because the rules
// about *when* the Assistant may be asked are the offer's rules and not the screen's — two copies
// would drift the moment one of them gained a reason the other did not.
//
// Only the button's own styling is the caller's: it sits among the small controls of a listing card
// on one screen and among the header's chips on the other.

/** Why the Assistant cannot be asked for this offer right now, or null when it can.
 *
 * A blocked action is **disabled with its reason** rather than hidden (#273): a control that quietly
 * vanishes is unguessable, and each of these is fixed somewhere else. The button is absent entirely
 * only where the platform has no module that can *list* (#471) — there is no Assistant answer to give
 * about a marketplace listed by hand. */
export function assistantHint({
  blockerCount,
  present,
  busy,
  /** What the Assistant would be doing — the only word the two buttons say differently. */
  act = "post it",
}: {
  blockerCount: number;
  present: string | null;
  busy: boolean;
  act?: string;
}): string | null {
  if (blockerCount > 0) return `Fix what this offer lists before the Assistant can ${act}`;
  if (!present) {
    return "The Stamporama Assistant is not installed in this browser, or it has not been connected to this instance";
  }
  if (busy) return "The Assistant is busy with another offer";
  return null;
}

/**
 * **⚡ List via Assistant** — hand this offer's listing kit over, so the extension opens the
 * platform's sale form and fills it in. Renders nothing at all when the platform has no module that
 * can list (#471).
 */
export function ListViaAssistantButton({
  platformModule,
  present,
  blockerCount,
  busy,
  running,
  disabled,
  marksReady,
  generatesPhotos,
  label,
  style,
  onStart,
}: {
  platformModule: string | null;
  present: string | null;
  blockerCount: number;
  /** Another offer's handoff is in flight. */
  busy: boolean;
  /** *This* offer's handoff is in flight. */
  running: boolean;
  disabled?: boolean;
  /** The offer is still **Preparing** and this click marks it Ready on the way out (#554). Said in
   *  the hint, because a button that changes the offer's state as a side effect has to say so —
   *  everything else about the control is identical. */
  marksReady?: boolean;
  /** This offer's listing photos are not current and this click generates them first (#727). Said in
   *  the hint for `marksReady`'s reason exactly — the click is about to do something that used to be
   *  a separate errand, and a wait nobody was told about reads as a hung button. Left unset by a
   *  surface that does not know the photo state, which is not a claim that they are current. */
  generatesPhotos?: boolean;
  /** The button's words — *List on Colnect* on the Listing screen (#2811); *List via Assistant* else. */
  label?: string;
  style: React.CSSProperties;
  onStart: () => void;
}) {
  // A module with no sale form of its own is the same as no module here (#471): Allegro's marker
  // (#355) is about captured auction lots, and a button that could only ever be refused is worse
  // than no button.
  if (!hasListingModule(platformModule)) return null;
  const hint = assistantHint({ blockerCount, present, busy });
  const inert = hint !== null || running;

  // What the click is about to do, in order, as one sentence: everything it does besides opening the
  // form is a step that used to be a separate errand, and a button doing more than it says is how a
  // wait gets read as a hang.
  const steps = [
    ...(generatesPhotos ? ["generate this offer's listing photos"] : []),
    ...(marksReady ? ["mark it ready"] : []),
    "open the platform's sale form in a new tab, filled in from this offer",
  ].join(", then ");

  return (
    <Tooltip
      content={
        hint ??
        `${steps[0].toUpperCase()}${steps.slice(1)}. Nothing is posted — you check it and submit it yourself.`
      }
    >
      <button
        type="button"
        onClick={onStart}
        disabled={inert || disabled}
        style={{
          ...style,
          opacity: inert || disabled ? 0.55 : 1,
          cursor: inert ? "default" : "pointer",
        }}
      >
        <Icon name="assistant" size="sm" />
        {running ? "Listing…" : (label ?? "List via Assistant")}
      </button>
    </Tooltip>
  );
}

/** Whether {@link UpdateViaAssistantButton} renders at all for this offer — the platform can edit a
 *  live listing and the offer has one to go back to. */
export function offersAssistantUpdate(platformModule: string | null, listingUrl: string | null) {
  return supportsAssistantUpdate(platformModule) && !!listingUrl?.trim();
}

/** Whether {@link CloseViaAssistantButton} renders at all for this offer. */
export function offersAssistantClose(platformModule: string | null, saleId: string | null) {
  return supportsAssistantClose(platformModule) && !!saleId?.trim();
}

/**
 * **⟳ Update via Assistant** — the same handoff, aimed at the listing this offer is **already live
 * as** (#462): the extension opens the platform's edit form for that listing and re-fills it from the
 * offer as it now stands.
 *
 * Deliberately a second button rather than a mode on the one above, on the surfaces' own terms: the
 * two are never offered together — one is a Ready offer's step and the other an Active one's — so a
 * control that changed meaning with the offer's state would be a control nobody could describe.
 *
 * Renders nothing where the platform's module cannot edit a live listing, and nothing without a
 * listing URL to go back to. Both are facts about the platform and the offer rather than faults to
 * fix, and #273's "disable with the reason" is for the second kind.
 */
export function UpdateViaAssistantButton({
  platformModule,
  listingUrl,
  present,
  blockerCount,
  busy,
  running,
  disabled,
  removesSets = 0,
  style,
  onStart,
}: {
  platformModule: string | null;
  /** The offer's own listing URL. Without one there is no listing to open. */
  listingUrl: string | null;
  present: string | null;
  blockerCount: number;
  busy: boolean;
  running: boolean;
  disabled?: boolean;
  /** Sets sold elsewhere this click takes off the offer first, after a confirmation (#1835). Said in
   *  the hint for `generatesPhotos`' reason: a button doing more than it says is how a removal goes
   *  unnoticed. */
  removesSets?: number;
  style: React.CSSProperties;
  onStart: () => void;
}) {
  if (!offersAssistantUpdate(platformModule, listingUrl)) return null;
  const hint = assistantHint({ blockerCount, present, busy, act: "update the listing" });
  const inert = hint !== null || running;

  return (
    <Tooltip
      content={
        hint ??
        `${
          removesSets > 0
            ? `Remove the ${removesSets === 1 ? "set" : `${removesSets} sets`} sold elsewhere (you confirm first), then open`
            : "Open"
        } this listing's edit form on the platform, re-filled from this offer as it now stands. Its pictures are replaced with the current set. Nothing is saved — you check it and submit it yourself.`
      }
    >
      <button
        type="button"
        onClick={onStart}
        disabled={inert || disabled}
        style={{
          ...style,
          opacity: inert || disabled ? 0.55 : 1,
          cursor: inert ? "default" : "pointer",
        }}
      >
        <Icon name="refresh" size="sm" />
        {running ? "Updating…" : "Update via Assistant"}
      </button>
    </Tooltip>
  );
}

/**
 * **Close via Assistant** — take the listing this offer is live as **down on the platform**, and then
 * withdraw the offer (#729). The click only opens the confirmation; nothing is sent before the
 * collector confirms there.
 *
 * Renders nothing where the platform cannot be closed through the Assistant, and nothing without a
 * recorded sale to name — facts about the platform and the offer, as {@link UpdateViaAssistantButton}'s
 * are. A missing Assistant is the fault kind, and disables it with the reason.
 */
export function CloseViaAssistantButton({
  platformModule,
  saleId,
  present,
  running,
  disabled,
  style,
  onStart,
}: {
  platformModule: string | null;
  /** The platform's own code for the listing (#696). Without one there is nothing to close. */
  saleId: string | null;
  present: string | null;
  running: boolean;
  disabled?: boolean;
  style: React.CSSProperties;
  onStart: () => void;
}) {
  if (!offersAssistantClose(platformModule, saleId)) return null;
  const hint = assistantHint({ blockerCount: 0, present, busy: false });
  const inert = hint !== null || running;

  return (
    <Tooltip
      content={
        hint ??
        "Close this listing on Colnect, then withdraw this offer. You confirm first; on Colnect the listing can be reopened from its own page."
      }
    >
      <button
        type="button"
        onClick={onStart}
        disabled={inert || disabled}
        style={{
          ...style,
          opacity: inert || disabled ? 0.55 : 1,
          cursor: inert ? "default" : "pointer",
        }}
      >
        <Icon name="withdraw" size="sm" />
        {running ? "Closing…" : "Close via Assistant"}
      </button>
    </Tooltip>
  );
}

/**
 * How the handoff went — a strip under the line the offer is on, so it is read where the offer is.
 *
 * The extension's outcome is a **report, not a verdict** (#408): `filled` and `skipped` both come
 * back, each named for the collector. The skips are spelled out one per line, since each is fixed
 * somewhere different; the filled fields are named in one muted line, because "what went in" is
 * checked in the form itself, which is now in front of the collector anyway.
 *
 * It carries **no Publish of its own**. Up to `filled` the form is filled but not submitted, so the
 * offer is still Ready and the listing does not exist yet — and every surface that shows this strip
 * has its own publish control in view at the same time, so a second one here is the same button twice.
 * From `listed` on (#412) the collector has submitted it and the publication is this strip's own doing,
 * so there is nothing left to press either: the strip reports what happened and links to the listing.
 * `updated` (#462) is the same shape with nothing behind it at all — the offer was Active before the
 * run — which is why it reads as a plain ✓ and not as a step that led anywhere.
 */
export function AssistantOutcome({
  handoff,
  onDismiss,
}: {
  handoff: AssistantHandoff;
  onDismiss: () => void;
}) {
  // `listed` is *our* work in progress — the offer is being published — so it reads as busy, exactly
  // as fetching the kit does.
  const running =
    handoff.state === "generating" ||
    handoff.state === "loading" ||
    handoff.state === "running" ||
    handoff.state === "listed";
  const done =
    handoff.state === "filled" || handoff.state === "activated" || handoff.state === "updated";
  const tone =
    handoff.state === "error"
      ? "var(--color-error)"
      : handoff.state === "unread"
        ? "var(--color-warning)"
        : done
          ? "var(--color-accent)"
          : "var(--color-border)";
  const report = handoff.report;
  const listedUrl = report?.listedUrl;

  return (
    <div
      style={{
        padding: "0.5rem 0.75rem",
        display: "flex",
        flexDirection: "column",
        gap: "0.375rem",
        background: handoff.state === "error" ? "var(--color-error-soft)" : "var(--color-bg-page)",
        borderLeft: `3px solid ${tone}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
        <span aria-hidden style={{ fontSize: "0.75rem" }}>
          <Icon
            name={
              handoff.state === "error" || handoff.state === "unread"
                ? "warning"
                : done
                  ? "check"
                  : "assistant"
            }
            size="sm"
          />
        </span>
        <span
          style={{
            flex: 1,
            fontSize: "0.8125rem",
            lineHeight: 1.5,
            color:
              handoff.state === "error"
                ? "var(--color-error)"
                : handoff.state === "unread"
                  ? "var(--color-warning)"
                  : "var(--color-text-primary)",
          }}
        >
          {handoff.message ?? (running ? "Working…" : "")}
        </span>
        {!running && (
          <Tooltip content="Dismiss" align="end">
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss the Assistant's report"
              style={{
                fontSize: "0.6875rem",
                fontWeight: 600,
                padding: "0.125rem 0.25rem",
                border: "none",
                background: "none",
                color: "var(--color-text-secondary)",
                cursor: "pointer",
              }}
            >
              <Icon name="close" size="sm" />
            </button>
          </Tooltip>
        )}
      </div>

      {/* The listing itself (#412). Shown once its URL has been read, and shown as a **link**: it is
          now the offer's own record, and the one thing worth looking at from here is the live entry. */}
      {listedUrl && (
        <p
          style={{
            margin: "0 0 0 1.25rem",
            fontSize: "0.75rem",
            lineHeight: 1.5,
            overflowWrap: "anywhere",
          }}
        >
          <a
            href={listedUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "var(--color-accent)" }}
          >
            {listedUrl}
          </a>
        </p>
      )}

      {/* What this run's photo generation could not draw (#727/#314). Above the extension's own
          skips because it happened first, and in the same warning tone: both are things the listing
          went ahead without, each fixed somewhere different. */}
      {handoff.notes.length > 0 && (
        <ul
          style={{
            listStyle: "disc",
            margin: 0,
            paddingLeft: "1.75rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.125rem",
          }}
        >
          {handoff.notes.map((note) => (
            <li
              key={note}
              style={{ fontSize: "0.75rem", lineHeight: 1.5, color: "var(--color-warning)" }}
            >
              {note}
            </li>
          ))}
        </ul>
      )}

      {report && report.skipped.length > 0 && (
        <ul
          style={{
            listStyle: "disc",
            margin: 0,
            paddingLeft: "1.75rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.125rem",
          }}
        >
          {report.skipped.map((skip) => (
            <li
              key={`${skip.field}:${skip.reason}`}
              style={{ fontSize: "0.75rem", lineHeight: 1.5, color: "var(--color-warning)" }}
            >
              <strong style={{ fontWeight: 600 }}>{skip.field}</strong> — {skip.reason}
            </li>
          ))}
        </ul>
      )}

      {/* What the listing stands **under** (#616). An unknown-variant umbrella carries no item-ID of
          its own, so the form was filled with its cheapest variant's — which is what the sale will
          attach to, and therefore the one thing about this fill that is not readable off the form.
          `~` + muted italic is #238's vocabulary for inferred rather than recorded; nothing was
          written onto the stamp. It survives the later states with the fill's own detail, since it
          describes the same act. */}
      {handoff.variants.length > 0 && (
        <ul
          style={{
            listStyle: "none",
            margin: "0 0 0 1.25rem",
            padding: 0,
            display: "flex",
            flexDirection: "column",
            gap: "0.125rem",
          }}
        >
          {handoff.variants.map((v) => (
            <li
              key={`${v.label}:${v.variant}`}
              style={{
                fontSize: "0.6875rem",
                lineHeight: 1.5,
                fontStyle: "italic",
                color: "var(--color-text-muted)",
              }}
            >
              ~ {v.label} listed under {v.variant} — its variant isn&rsquo;t identified, so the
              cheapest one is what it goes under.
            </li>
          ))}
        </ul>
      )}

      {report && report.filled.length > 0 && (
        <p
          style={{
            margin: "0 0 0 1.25rem",
            fontSize: "0.6875rem",
            lineHeight: 1.5,
            color: "var(--color-text-muted)",
          }}
        >
          Filled: {report.filled.map((f) => f.field).join(", ")}
        </p>
      )}
    </div>
  );
}
