"use client";

import { useState } from "react";
import { CopyButton } from "@/app/c/[collectionSlug]/shared/copy-button";
import { RenderedDescription } from "@/app/c/[collectionSlug]/shared/rendered-description";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { TextLengthCounter } from "@/app/c/[collectionSlug]/shared/text-length-counter";
import {
  DESCRIPTION_FORMATS,
  DESCRIPTION_FORMAT_LABELS,
  normalizeDescriptionFormat,
  type DescriptionFormat,
} from "@/lib/description-format";
import type { OfferDetail } from "@/lib/offers/detail";
import { platformUsesSetting } from "@/lib/platform-modules";
import { Icon } from "@/app/icons";
import { TextArea } from "@/app/c/[collectionSlug]/shared/text-input";

// The offer's two long generated texts (#266 description, #267 private note): shown under the header
// card, edited in place, and regenerated per field from the platform's template. The title (#209)
// stays in the header — it is the offer's identity, these are the listing's body.
//
// The description also carries a **format** (#319) — plain text, HTML or Markdown, seeded from the
// platform. It is shown rendered, the way the platform will show it, with a Source switch back to
// what is actually stored; editing always edits the source. The private note has no format: it is a
// note to self, and the platforms that offer one treat it as plain text.

const CARD: React.CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.75rem",
  background: "var(--color-bg-elevated)",
  padding: "1rem 1.5rem 1.25rem",
};

const SMALL_BTN: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  padding: "0.1875rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border-strong)",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-elevated)",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const TEXTAREA: React.CSSProperties = {
  width: "100%",
  minHeight: "6rem",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.8125rem",
  fontFamily: "inherit",
  lineHeight: 1.5,
  color: "var(--color-text-primary)",
  background: "var(--color-bg-page)",
  boxSizing: "border-box",
  resize: "vertical",
};

/** Marks a text the collector wrote themselves (#380) — it no longer follows the composition. */
export function EditedChip({ what }: { what: string }) {
  return (
    <Tooltip
      content={`This ${what} was written by hand, so it stays as written when the offer's composition changes. Regenerate hands it back to the platform's template.`}
    >
      <span
        style={{
          fontSize: "0.625rem",
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
          padding: "0.0625rem 0.3125rem",
          borderRadius: "0.25rem",
          border: "1px solid var(--color-border)",
          color: "var(--color-text-muted)",
          whiteSpace: "nowrap",
        }}
      >
        edited
      </span>
    </Tooltip>
  );
}

const BODY: React.CSSProperties = {
  fontSize: "0.8125rem",
  lineHeight: 1.5,
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  margin: "0.375rem 0 0",
};

type Field = "description" | "privateNote";

const FIELDS: readonly {
  key: Field;
  label: string;
  note?: string;
  placeholder: string;
  regenerateTitle: string;
  noTemplateTitle: string;
  /** Which of the platform's text caps (#403) applies to this field — they are capped
   * independently, so the pairing is stated here rather than derived from the field's name. */
  limitKey: "maxDescriptionLength" | "maxPrivateNoteLength";
}[] = [
  {
    key: "description",
    label: "Description",
    limitKey: "maxDescriptionLength",
    placeholder: "No description yet — write one, or generate it from the platform's template.",
    regenerateTitle: "Regenerate this description from its template",
    noTemplateTitle: "Neither this listing nor the platform has a description template — set one in the platform's settings",
  },
  {
    // The private note names the platform where the description does not, and that is the schema
    // speaking rather than an inconsistency: an offer may carry its own title and description
    // template (#774) and deliberately carries no private-note one, so the platform's really is the
    // only template this field could have (#1146).
    key: "privateNote",
    label: "Private note",
    limitKey: "maxPrivateNoteLength",
    note: "only you see this",
    placeholder: "No private note yet — write one, or generate it from the platform's template.",
    regenerateTitle: "Regenerate from the platform's private-note template",
    noTemplateTitle: "This platform has no private-note template — set one in its settings",
  },
];

export interface OfferListingTextProps {
  offer: OfferDetail;
  isPending: boolean;
  /** Save one field (blank clears it back to null). */
  onSave: (field: Field, value: string) => void;
  /** Regenerate one field from the platform's template, overwriting what is there. */
  onRegenerate: (field: Field) => void;
  /** Change how this listing's description is read (#319) — the offer's own copy of the platform's
   * setting, so changing it here affects this listing alone. */
  onFormatChange: (format: DescriptionFormat) => void;
}

/**
 * The offer's listing description (#266) and seller-only private note (#267). Both are generated at
 * creation from the platform's templates and stay freely editable; each has its own ↻ that
 * regenerates only that field, disabled when the platform configures no template for it. While both
 * are empty the card collapses to a single "Add listing text" row, so an offer that needs neither
 * costs one line.
 */
export function OfferListingText({
  offer,
  isPending,
  onSave,
  onRegenerate,
  onFormatChange,
}: OfferListingTextProps) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState<Field | null>(null);
  const [draft, setDraft] = useState("");
  // The description shows rendered by default — that is what the buyer will read — with this
  // switching to the stored source. Only offered when there is a difference to see.
  const [showSource, setShowSource] = useState(false);
  const format = normalizeDescriptionFormat(offer.descriptionFormat);
  const formatted = format !== "plain";

  const empty = !offer.description && !offer.privateNote;
  if (empty && !expanded && editing === null) {
    return (
      <div style={{ ...CARD, padding: "0.625rem 1.5rem" }}>
        <button
          type="button"
          onClick={() => setExpanded(true)}
          style={{
            background: "none",
            border: "none",
            padding: 0,
            fontSize: "0.8125rem",
            color: "var(--color-text-muted)",
            cursor: "pointer",
          }}
        >
          + Add listing text — description, private note
        </button>
      </div>
    );
  }

  function startEditing(field: Field, current: string | null) {
    setDraft(current ?? "");
    setEditing(field);
  }

  function commit(field: Field) {
    setEditing(null);
    if (draft !== (offer[field] ?? "")) onSave(field, draft);
  }

  return (
    <div style={CARD}>
      {FIELDS.map((f) => {
        const value = offer[f.key];
        const isEditing = editing === f.key;
        return (
          <div key={f.key} style={{ marginTop: f.key === "description" ? 0 : "1.25rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <span style={{ fontSize: "0.75rem", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.03em", color: "var(--color-text-muted)" }}>
                {f.label}
              </span>
              {f.note && (
                <span style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>· {f.note}</span>
              )}
              {offer.edited[f.key] && <EditedChip what={f.label.toLowerCase()} />}
              {/* Counted against the platform's cap (#403). While the field is open the **draft**
                  is what counts — seeing the number move as you cut is the point — and otherwise
                  the stored source, which is what the copy control hands to the platform's form. */}
              <TextLengthCounter
                text={isEditing ? draft : value}
                limit={offer.platformTextLimits[f.limitKey]}
                what={f.label.toLowerCase()}
              />
              <span style={{ flex: 1 }} />
              {!isEditing && (
                <>
                  {/* The format the platform's field takes (#319), seeded from the platform and
                      changed here for this listing alone. It sits with the field's other controls
                      because it belongs to the same set of decisions — how this text is shown,
                      copied and rewritten. */}
                  {f.key === "description" && (
                    <Tooltip content="How this platform reads the description — it renders and copies accordingly">
                      <select
                        value={format}
                        onChange={(e) => onFormatChange(normalizeDescriptionFormat(e.target.value))}
                        disabled={isPending}
                        aria-label="Description format"
                        style={{
                          ...SMALL_BTN,
                          padding: "0.125rem 0.25rem",
                          fontWeight: 500,
                        }}
                      >
                        {DESCRIPTION_FORMATS.map((v) => (
                          <option key={v} value={v}>
                            {DESCRIPTION_FORMAT_LABELS[v]}
                          </option>
                        ))}
                      </select>
                    </Tooltip>
                  )}
                  {/* Only worth offering where source and rendering differ. */}
                  {f.key === "description" && formatted && value && (
                    <Tooltip
                      content={
                        showSource
                          ? "Show the description the way the platform will"
                          : "Show the description as it is stored"
                      }
                    >
                      <button type="button" onClick={() => setShowSource((v) => !v)} style={SMALL_BTN}>
                        {showSource ? "Rendered" : "Source"}
                      </button>
                    </Tooltip>
                  )}
                  {/* Copy first (#327): getting the generated wording into the platform's own form
                      is the routine act here — regenerating and editing are the exceptions. */}
                  <CopyButton
                    value={value}
                    label={f.label.toLowerCase()}
                    format={f.key === "description" ? format : undefined}
                  />
                  <Tooltip
                    content={
                      offer.regeneratable[f.key]
                        ? f.regenerateTitle
                        : f.key === "privateNote" &&
                            !platformUsesSetting(offer.platformModule, "privateNoteTemplate")
                          ? `${offer.platformName} has no private-note template — write the note by hand`
                          : f.noTemplateTitle
                    }
                  >
                    <button
                      type="button"
                      onClick={() => onRegenerate(f.key)}
                      disabled={isPending || !offer.regeneratable[f.key]}
                      style={{
                        ...SMALL_BTN,
                        cursor: offer.regeneratable[f.key] ? "pointer" : "not-allowed",
                        opacity: offer.regeneratable[f.key] ? 1 : 0.5,
                      }}
                    >
                      <Icon name="refresh" size="sm" /> Regenerate
                    </button>
                  </Tooltip>
                  <Tooltip content={`Edit ${f.label.toLowerCase()}`} align="end">
                    <button
                      type="button"
                      onClick={() => startEditing(f.key, value)}
                      disabled={isPending}
                      aria-label={`Edit ${f.label.toLowerCase()}`}
                      style={SMALL_BTN}
                    >
                      <Icon name="edit" size="sm" />
                    </button>
                  </Tooltip>
                </>
              )}
            </div>

            {isEditing ? (
              <div style={{ marginTop: "0.375rem" }}>
                <TextArea
                  autoFocus
                  value={draft}
                  placeholder={f.placeholder}
                  disabled={isPending}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter is a newline here; Ctrl/⌘+Enter saves and Escape reverts.
                    if (e.key === "Escape") setEditing(null);
                    else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commit(f.key);
                  }}
                  style={TEXTAREA}
                />
                <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.375rem" }}>
                  <button
                    type="button"
                    onClick={() => commit(f.key)}
                    disabled={isPending}
                    style={{ ...SMALL_BTN, color: "var(--color-accent)", borderColor: "var(--color-accent)" }}
                  >
                    Save
                  </button>
                  <button type="button" onClick={() => setEditing(null)} style={SMALL_BTN}>
                    Cancel
                  </button>
                  <span style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)", alignSelf: "center" }}>
                    ⌘/Ctrl + Enter saves · Esc cancels
                  </span>
                </div>
              </div>
            ) : f.key === "description" && formatted && !showSource ? (
              <RenderedDescription text={value} format={format} placeholder={f.placeholder} />
            ) : (
              <p
                style={{
                  ...BODY,
                  color: value ? "var(--color-text-primary)" : "var(--color-text-muted)",
                  // Source view of markup reads as markup, not prose.
                  ...(f.key === "description" && formatted && value
                    ? { fontFamily: "var(--font-mono, monospace)", fontSize: "0.75rem" }
                    : {}),
                }}
              >
                {value || f.placeholder}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
