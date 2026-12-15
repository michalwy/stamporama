"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { languageLabel } from "@/lib/languages";
import { titleFallbackKey, type TitleFallback } from "@/lib/offer-title-template";
import { Tooltip } from "./tooltip";
import { Icon } from "@/app/icons";
import { TextInput } from "./text-input";
import { useEscapeLayer } from "@/app/escape-stack";
import type { AnchorRect } from "@/app/anchored-placement";
import { useAnchoredPlacement } from "@/app/use-anchored-placement";
import { AiSuggestButton } from "./ai-suggest-button";
import { useAiAvailable } from "./use-ai-available";

// Filling a **missing translation where the generated title needs it** (#299/#300).
//
// #298 made untranslated tokens visible in the title preview; this is the other half — each gap is
// listed with the default text it rendered and an input for the target language, and saving it is an
// ordinary entity mutation that happens **immediately and independently of the offer**. A translation
// is entity data, not offer data: it must survive cancelling the dialog it was typed in, and it must
// be the same row the entity's own translations dialog writes (#293–#296).
//
// Two surfaces share this file: the gaps panel (#299) and the popover a flagged token in the preview
// opens (#300) — or a name in the preview's warning line (#1733). The popover is the same editor over
// a filtered list, so there is one save path and one notion of what a gap is.

/** How a gap reads on screen: which entity it belongs to, and which of its fields. Keyed by the
 * `entityType:entityField` pair the server reports. */
const GAP_LABELS: Readonly<Record<string, string>> = {
  "stamp:name": "Stamp",
  "issue:name": "Issue",
  // A checklist named by hand, printed by an album's checklist heading (#1308). One still named
  // after its issue reports against the issue instead.
  "checklist:name": "Checklist",
  "condition:name": "Condition",
  "condition:abbreviation": "Condition (abbr.)",
  "certificateStatus:name": "Certificate",
  "certificateStatus:abbreviation": "Certificate (abbr.)",
  "area:titleName": "Area",
  "subtype:name": "Subtype",
  "format:name": "Format",
  "format:abbreviation": "Format (abbr.)",
  // The four stamp-attribute dictionaries a listing text can print (#738). Named as their own
  // Settings tab names them, so the gap says which list the row is on.
  "color:name": "Colour",
  "watermark:name": "Watermark",
  "paper:name": "Paper",
  "printing:name": "Printing method",
  // A stamp's issue format, printed by `{issueFormat}` / `{issueFormatAbbr}` (#2442).
  "issueFormat:name": "Issue format",
  "issueFormat:abbreviation": "Issue format (abbr.)",
  // A copy's fault, printed by an offer's description (#1559).
  "fault:name": "Fault",
};

/** A stable identity for one gap — the entity row + field it would be written on. The rule lives in
 * `offer-title-template.ts` because the album editor (#769) dedupes by it **server-side**, and a
 * server component may not import a value from a `"use client"` module. */
export const gapKey = titleFallbackKey;

/** What kind of name a gap is — `Area`, `Stamp`, `Condition (abbr.)` — falling back to the copy
 * field it rendered from. */
export function gapLabel(gap: TitleFallback): string {
  return GAP_LABELS[`${gap.entityType}:${gap.entityField}`] ?? gap.field;
}

const INPUT_STYLE: React.CSSProperties = {
  width: "100%",
  padding: "0.3125rem 0.5rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  boxSizing: "border-box",
};

/**
 * **Suggested translations** for gaps (#3268; ADR-0089 §9): *Suggest* on a row, *Suggest all* on the
 * panel. An answer is put into its row's field **unsaved** — the row says *suggested* — and the
 * collector saves it as a typed one is saved (Enter, leaving the field), or all at once with *Save
 * suggested*. Offered only with a key and suggestions on (`useAiAvailable`).
 */
function useGapSuggestions(collectionId: string, language: string) {
  const available = useAiAvailable(collectionId);
  const [suggestions, setSuggestions] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const savers = useRef(new Map<string, () => Promise<void>>());
  const [pending, setPending] = useState(0);

  const suggest = useCallback(
    async (gaps: readonly TitleFallback[]) => {
      const keys = gaps.map((g) => gapKey(g));
      setBusy((prev) => new Set([...prev, ...keys]));
      setMessage(null);
      const { suggestTranslationsAction } = await import("@/app/actions/translations");
      const result = await suggestTranslationsAction(
        collectionId,
        gaps.map((g) => ({
          id: gapKey(g),
          kind: `${g.entityType}:${g.entityField}`,
          text: g.defaultValue,
          languages: [language],
        }))
      );
      setBusy((prev) => new Set([...prev].filter((k) => !keys.includes(k))));
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      if (result.translations.length === 0) setMessage("No suggestion came back.");
      setSuggestions((prev) => ({
        ...prev,
        ...Object.fromEntries(result.translations.map((t) => [t.id, t.text])),
      }));
    },
    [collectionId, language]
  );

  /** A row with a suggestion waiting to be saved registers how to save it; null takes it back. */
  const registerSave = useCallback((key: string, save: (() => Promise<void>) | null) => {
    if (save) savers.current.set(key, save);
    else savers.current.delete(key);
    setPending(savers.current.size);
  }, []);

  const saveAll = useCallback(async () => {
    for (const save of [...savers.current.values()]) await save();
  }, []);

  return { available, suggestions, busy, message, suggest, registerSave, pending, saveAll };
}

type GapSuggestions = ReturnType<typeof useGapSuggestions>;

interface GapRowProps {
  collectionId: string;
  language: string;
  gap: TitleFallback;
  /** Called after the entity translation is stored, so the caller can re-render the title it
   * generates. The gap then disappears from the list the caller re-reads. */
  onSaved: () => void;
  autoFocus?: boolean;
  /** Owner and default text on a line of their own, wrapping, with the input at full width under
   *  them (#1459). For a narrow side panel, where a row that also fits a label beside the input
   *  leaves it a few characters wide — and the default text, the one being translated, cut off. */
  stacked?: boolean;
  /** The AI's suggestions for the gaps around this row (#3268); absent where AI is not offered. */
  ai?: GapSuggestions;
}

/**
 * One gap: what it is, the default-language text that rendered instead, and an input for the target
 * language. Saves on Enter or on blur, never on every keystroke — a half-typed translation is not
 * worth a write, and the save is a real entity mutation.
 */
function GapRow({ collectionId, language, gap, onSaved, autoFocus, stacked, ai }: GapRowProps) {
  const [value, setValue] = useState("");
  const [state, setState] = useState<"idle" | "suggested" | "saving" | "saved" | "error">("idle");
  const key = gapKey(gap);
  const suggestion = ai?.suggestions[key] ?? null;
  // A suggestion arriving fills an empty field, unsaved (#3268) — set while rendering, React's way
  // of following a prop, so the field never shows a frame without it.
  const [shownSuggestion, setShownSuggestion] = useState<string | null>(null);
  if (suggestion !== null && suggestion !== shownSuggestion) {
    setShownSuggestion(suggestion);
    if (!value.trim()) {
      setValue(suggestion);
      setState("suggested");
    }
  }
  const [error, setError] = useState<string | undefined>();
  // What is already stored, so blurring an untouched (or re-blurred) input writes nothing.
  const savedValue = useRef("");

  async function save() {
    const next = value.trim();
    if (next === savedValue.current) return;
    setState("saving");
    setError(undefined);
    const { saveEntityTranslationAction } = await import("@/app/actions/translations");
    const result = await saveEntityTranslationAction(collectionId, {
      entityType: gap.entityType,
      entityId: gap.entityId,
      entityField: gap.entityField,
      language,
      value: next,
    });
    if (result.status === "success") {
      savedValue.current = next;
      setState("saved");
      onSaved();
    } else {
      setState("error");
      setError(result.message);
    }
  }

  // While a suggestion waits in the field, the panel's *Save suggested* can save it (#3268).
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  const registerSave = ai?.registerSave;
  useEffect(() => {
    if (!registerSave || state !== "suggested") return;
    registerSave(key, () => saveRef.current());
    return () => registerSave(key, null);
  }, [registerSave, state, key]);

  const owner = (
    <>
      <strong style={{ fontWeight: 600 }}>{gapLabel(gap)}</strong>{" "}
      <span style={{ color: "var(--color-text-muted)" }}>{gap.defaultValue}</span>
    </>
  );
  const input = (
    <TextInput
      value={value}
      onChange={(e) => {
        setValue(e.target.value);
        setState("idle");
      }}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        // The panel lives inside the compose dialog; Enter here means "save this field", not
        // "submit the offer".
        e.preventDefault();
        e.stopPropagation();
        void save();
      }}
      placeholder={gap.defaultValue}
      aria-label={`${gapLabel(gap)} in ${languageLabel(language)}`}
      disabled={state === "saving"}
      autoFocus={autoFocus}
      style={stacked ? INPUT_STYLE : { ...INPUT_STYLE, flex: 1, minWidth: 0 }}
    />
  );
  const status = (
    <Tooltip content={error} style={stacked ? { flexShrink: 0 } : { flex: "0 0 5.5rem" }}>
      <span
        style={{
          fontSize: "0.6875rem",
          color: state === "error" ? "var(--color-danger)" : "var(--color-text-muted)",
        }}
      >
        {state === "saving" ? (
          "Saving…"
        ) : state === "suggested" ? (
          <span style={{ color: "var(--color-tag-violet)" }}>✦ suggested</span>
        ) : ai?.available && !value.trim() && state !== "saved" ? (
          <AiSuggestButton
            label="Suggest"
            busy={ai.busy.has(key)}
            ariaLabel={`Suggest ${gapLabel(gap)} in ${languageLabel(language)}`}
            onClick={() => void ai.suggest([gap])}
          />
        ) : state === "saved" ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.2rem" }}>
            <Icon name="check" size="xs" /> Saved
          </span>
        ) : state === "error" ? (
          "Failed"
        ) : (
          ""
        )}
      </span>
    </Tooltip>
  );

  if (stacked) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: "0.5rem" }}>
          <span
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: "0.75rem",
              lineHeight: 1.4,
              color: "var(--color-text-secondary)",
              overflowWrap: "anywhere",
            }}
          >
            {owner}
          </span>
          {status}
        </div>
        {input}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
      <span
        style={{
          flex: "0 0 8.5rem",
          fontSize: "0.75rem",
          color: "var(--color-text-secondary)",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
        title={`${gapLabel(gap)} — ${gap.defaultValue}`}
      >
        {owner}
      </span>
      {input}
      {status}
    </div>
  );
}

export interface TranslationGapsPanelProps {
  collectionId: string;
  /** The language the title resolved in. Null (the collection's default) means nothing can fall
   * back and the panel never renders. */
  language: string | null;
  gaps: readonly TitleFallback[];
  onSaved: () => void;
  /** Extra note under the heading, e.g. which texts the gaps were collected from. */
  note?: string;
  /** Cap on the visible rows before the list scrolls. */
  maxHeight?: string;
  /** Each row stacked, input at full width — for a narrow side panel (#1459). */
  stacked?: boolean;
}

/**
 * The **"Missing <language> translations"** panel (#299): every entity field the generated text
 * rendered untranslated, each fillable in place. Renders nothing when there is nothing missing, so
 * a fully translated collection never sees it.
 */
export function TranslationGapsPanel({
  collectionId,
  language,
  gaps,
  onSaved,
  note,
  maxHeight = "9rem",
  stacked = false,
}: TranslationGapsPanelProps) {
  if (!language || gaps.length === 0) return null;
  return (
    <GapsPanelBody
      collectionId={collectionId}
      language={language}
      gaps={gaps}
      onSaved={onSaved}
      note={note}
      maxHeight={maxHeight}
      stacked={stacked}
    />
  );
}

/** The panel itself, once there is a language and something missing — split out so the AI hook
 *  runs only then. */
function GapsPanelBody({
  collectionId,
  language,
  gaps,
  onSaved,
  note,
  maxHeight,
  stacked,
}: {
  collectionId: string;
  language: string;
  gaps: readonly TitleFallback[];
  onSaved: () => void;
  note?: string;
  maxHeight: string;
  stacked: boolean;
}) {
  const ai = useGapSuggestions(collectionId, language);
  const unsuggested = gaps.filter((g) => ai.suggestions[gapKey(g)] === undefined);
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
        <span
          style={{
            fontSize: "0.6875rem",
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: "0.03em",
            color: "var(--color-warning)",
          }}
        >
          Missing {languageLabel(language)} translations
        </span>
        <span style={{ flex: 1 }} />
        {ai.available && unsuggested.length > 1 && (
          <AiSuggestButton
            label="Suggest all"
            busy={unsuggested.some((g) => ai.busy.has(gapKey(g)))}
            tooltip="An AI model suggests the missing translations. Nothing is saved until you save it."
            onClick={() => void ai.suggest(unsuggested)}
          />
        )}
        {ai.pending > 0 && (
          <button
            type="button"
            onClick={() => void ai.saveAll()}
            style={{
              border: "1px solid var(--color-border-strong)",
              borderRadius: "0.375rem",
              background: "var(--color-bg-elevated)",
              color: "var(--color-text-primary)",
              fontSize: "0.75rem",
              padding: "0.125rem 0.5rem",
              cursor: "pointer",
            }}
          >
            Save {ai.pending} suggested
          </button>
        )}
      </div>
      {ai.message && (
        <p role="status" style={{ fontSize: "0.6875rem", color: "var(--color-danger)", margin: "0.125rem 0 0" }}>
          {ai.message}
        </p>
      )}
      {note && (
        <p style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)", margin: "0.125rem 0 0" }}>
          {note}
        </p>
      )}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: stacked ? "0.625rem" : "0.375rem",
          marginTop: "0.375rem",
          maxHeight,
          overflowY: "auto",
        }}
      >
        {gaps.map((gap) => (
          <GapRow
            key={gapKey(gap)}
            collectionId={collectionId}
            language={language}
            gap={gap}
            onSaved={onSaved}
            stacked={stacked}
            ai={ai}
          />
        ))}
      </div>
    </div>
  );
}

export interface TranslationGapPopoverProps {
  collectionId: string;
  language: string;
  gaps: readonly TitleFallback[];
  /** Where the flagged token sits on screen — the popover opens just under it, or over it when there
   * is more room there, always inside the window (#1765). */
  anchor: AnchorRect;
  onSaved: () => void;
  onClose: () => void;
}

/**
 * The same editor as a **popover on a flagged token** (#300): click the dotted-underlined run in the
 * title preview and fix that token's translation without opening the full panel.
 *
 * It shows the gaps behind *that token* — usually one, but a token aggregates over every copy in
 * scope, so a two-copy set with two untranslated stamp names shows both rather than pretending the
 * run maps to a single entity.
 */
export function TranslationGapPopover({
  collectionId,
  language,
  gaps,
  anchor,
  onSaved,
  onClose,
}: TranslationGapPopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { style: placement } = useAnchoredPlacement({ open: true, anchor, floatingRef: ref });
  const ai = useGapSuggestions(collectionId, language);

  // An Escape layer of its own (#1733): it opens after whatever it floats above, so it is the top of
  // the stack and Escape closes it alone — the dialog under it needs to know nothing about it. Its
  // hosts include the template builder, which cannot tell the dialog it sits in to step aside.
  useEscapeLayer(onClose);

  useEffect(() => {
    function onPointerDown(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) onClose();
    }
    document.addEventListener("mousedown", onPointerDown, true);
    return () => document.removeEventListener("mousedown", onPointerDown, true);
  }, [onClose]);

  if (typeof document === "undefined" || gaps.length === 0) return null;

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={`Translate into ${languageLabel(language)}`}
      style={{
        ...placement,
        zIndex: 300,
        width: "28rem",
        overflowY: "auto",
        overscrollBehavior: "contain",
        padding: "0.75rem",
        border: "1px solid var(--color-border-strong)",
        borderRadius: "0.5rem",
        background: "var(--color-bg-elevated)",
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.18)",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "0.5rem" }}>
        <span style={{ fontSize: "0.6875rem", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.03em", color: "var(--color-warning)" }}>
          {languageLabel(language)} translation
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{ border: "none", background: "none", color: "var(--color-text-muted)", cursor: "pointer", fontSize: "0.875rem", lineHeight: 1 }}
        >
          <Icon name="close" size="sm" />
        </button>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem", marginTop: "0.5rem" }}>
        {gaps.map((gap, i) => (
          <GapRow
            key={gapKey(gap)}
            collectionId={collectionId}
            language={language}
            gap={gap}
            onSaved={onSaved}
            autoFocus={i === 0}
            ai={ai}
          />
        ))}
      </div>
      {ai.message && (
        <p role="status" style={{ fontSize: "0.6875rem", color: "var(--color-danger)", margin: "0.375rem 0 0" }}>
          {ai.message}
        </p>
      )}
    </div>,
    document.body
  );
}
