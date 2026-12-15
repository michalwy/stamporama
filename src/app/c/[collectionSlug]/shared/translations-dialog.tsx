"use client";

import { Fragment, useState } from "react";
import { createPortal } from "react-dom";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  LabelWithError,
} from "@/app/dialog-shell";
import { languageLabel } from "@/lib/languages";
import { TextInput } from "./text-input";
import { formControl } from "@/app/control-style";
import { AiSuggestButton } from "./ai-suggest-button";
import { useAiAvailable } from "./use-ai-available";

const INPUT_STYLE: React.CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

/** One translatable field of the entity, e.g. the area's title name or a condition's abbreviation.
 * Rendered once per language. In practice callers pass exactly one: an entity with several
 * translatable fields gives **each** its own 🌐 button and its own single-field dialog (#294), so a
 * badge always refers to one field and translating names never means scrolling past abbreviations
 * left deliberately untranslated. The array shape stays for a field that only makes sense edited
 * alongside another. */
export interface TranslationField {
  /** Stable key the values record is keyed by (matches the entity's own column name). */
  key: string;
  /** Field label shown per language when the entity has more than one field. */
  label: string;
  /** The default-language value, shown as the input's placeholder so the fallback is visible. */
  defaultValue?: string;
}

/** Translated values: language code → field key → text. Blank / missing means "fall back to the
 * entity's default-language value". */
export type TranslationValues = Record<string, Record<string, string>>;

/**
 * Seed a form's staged {@link TranslationValues} from an entity's stored translations.
 *
 * `byField` is field-major — `{ name: condition.nameByLanguage, abbreviation:
 * condition.abbreviationByLanguage }` — because that is the shape the read models expose (one
 * `<field>ByLanguage` record each). The result is language-major and **complete**: every language ×
 * every field, blank where unset, so the controlled inputs and hidden form fields never see
 * `undefined` and a language cleared to blank still submits (and therefore deletes its row).
 */
export function fillTranslationValues(
  languages: string[],
  fields: readonly TranslationField[],
  byField: Record<string, Record<string, string> | undefined> | undefined
): TranslationValues {
  return Object.fromEntries(
    languages.map((lang) => [
      lang,
      Object.fromEntries(fields.map((f) => [f.key, byField?.[f.key]?.[lang] ?? ""])),
    ])
  );
}

export interface TranslationsDialogProps {
  /** Dialog title, e.g. "Title name translations". */
  title: string;
  /** Label for the confirm button. Defaults to "Done" — the dialog stages values back into the
   * entity form rather than persisting them, so a "Save…" label would over-promise. */
  actionLabel?: string;
  /** One-line explanation shown above the languages. */
  description?: string;
  /** Languages to edit, in display order — the collection's languages in use (#293). */
  languages: string[];
  fields: TranslationField[];
  values: TranslationValues;
  /** Stacking base when opened on top of another dialog (default 200 — above the standard 100). */
  zIndexBase?: number;
  onCancel: () => void;
  onSave: (values: TranslationValues) => void;
  /**
   * Offer *✦ Suggest* for the empty languages (#3268): the collection, and the entity the fields are
   * of (`stamp`, `issue`, `checklist`, `area`) — the field's key completes the kind of text. The
   * suggestions only fill the draft; *Done* stages them and the entity's own save writes them.
   */
  ai?: { collectionId: string; entity: string };
}

/** How many languages have at least one non-blank field — the "2/3" badge on the opener button. */
export function countTranslated(languages: string[], values: TranslationValues): number {
  return languages.filter((lang) =>
    Object.values(values[lang] ?? {}).some((v) => v.trim())
  ).length;
}

/**
 * Reusable **translations dialog** (#293): edit an entity's per-language text one language at a
 * time, instead of growing the entity's own form by a field per language. The entity form keeps a
 * single default-language input and opens this from a button beside it.
 *
 * `onSave` **stages** values back into the entity form; it does not persist them. The entity's own
 * dialog stays the single logical save (so Cancel there discards translations too, and a brand-new
 * entity — which has no id yet — is handled the same way as an existing one). The confirm button is
 * labelled "Done" rather than "Save" to match.
 *
 * Generic over the entity's translatable `fields`, so one dialog serves every translatable entity
 * edited in a dialog: area title name (#293), issue name (#295) and stamp name (#296). The Settings
 * dictionaries — conditions, certificate statuses (#294), formats, subtypes, attributes — no longer
 * open it: their detail pane has the room to show one field per language in place (#1471). Entities with more than one translatable field open it once per
 * field rather than showing both at once — see {@link TranslationField}. `languages` is the set
 * needing a translation — the platforms' listing languages minus the collection's default language,
 * since text in that language already lives in the entity's own column. When it is empty the caller
 * does not offer the button at all.
 *
 * The panel height is **fixed** and the language grid scrolls inside it, so adding languages never
 * stretches the dialog.
 *
 * Rendered through a portal to `document.body`: it is opened from *inside* another dialog's form,
 * and `DialogShell`'s panel is `transform`ed, which would otherwise anchor this dialog's fixed
 * positioning to that panel instead of the viewport.
 */
export function TranslationsDialog({
  title,
  actionLabel = "Done",
  description,
  languages,
  fields,
  values,
  zIndexBase = 200,
  onCancel,
  onSave,
  ai,
}: TranslationsDialogProps) {
  const aiAvailable = useAiAvailable(ai?.collectionId);
  const [suggesting, setSuggesting] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState<TranslationValues>(() =>
    Object.fromEntries(
      languages.map((lang) => [
        lang,
        Object.fromEntries(fields.map((f) => [f.key, values[lang]?.[f.key] ?? ""])),
      ])
    )
  );

  function update(lang: string, key: string, value: string) {
    setDraft((prev) => ({ ...prev, [lang]: { ...prev[lang], [key]: value } }));
  }

  /** The fields and languages still empty, with a default text to translate. */
  const empty = fields.flatMap((f) => {
    const langs = languages.filter((lang) => !(draft[lang]?.[f.key] ?? "").trim());
    return f.defaultValue?.trim() && langs.length > 0 ? [{ field: f, langs }] : [];
  });

  async function suggest() {
    if (!ai) return;
    setSuggesting(true);
    setAiMessage(null);
    const { suggestTranslationsAction } = await import("@/app/actions/translations");
    const result = await suggestTranslationsAction(
      ai.collectionId,
      empty.map(({ field, langs }) => ({
        id: field.key,
        kind: `${ai.entity}:${field.key}`,
        text: field.defaultValue ?? "",
        languages: langs,
      }))
    );
    setSuggesting(false);
    if (!result.ok) {
      setAiMessage(result.message);
      return;
    }
    // Only into fields still empty: whatever was typed meanwhile stays.
    setDraft((prev) => {
      const next = { ...prev };
      for (const t of result.translations) {
        if ((next[t.language]?.[t.id] ?? "").trim()) continue;
        next[t.language] = { ...next[t.language], [t.id]: t.text };
      }
      return next;
    });
    setAiMessage(result.translations.length > 0 ? "Suggested — check them, then Done." : "No suggestion came back.");
  }

  /**
   * Enter confirms the dialog, as it would in any other. The inputs cannot rely on a form's implicit
   * submission: this dialog portals out of the entity form, so in the DOM they belong to no form
   * at all. Wrapping them in their own `<form>` would be worse — React bubbles events along the
   * *React* tree, so the inner submit would still reach the entity form's `onSubmit` and save the
   * whole entity. Hence an explicit key handler, with propagation stopped for the same reason.
   */
  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    e.stopPropagation();
    onSave(draft);
  }

  const singleField = fields.length === 1;

  // Portals need the DOM. This dialog only ever renders after a click, so it is never part of a
  // server render or the hydration pass — the guard is just belt and braces.
  if (typeof document === "undefined") return null;

  return createPortal(
    <DialogShell
      title={title}
      onClose={onCancel}
      maxWidth="34rem"
      /* Fixed height: the language list scrolls inside the dialog instead of stretching it as
         more languages are added. */
      height="26rem"
      zIndexBase={zIndexBase}
    >
      <DialogBody>
        <div style={{ display: "flex", alignItems: "flex-start", gap: "0.75rem", margin: "0 0 1rem" }}>
          <p style={{ flex: 1, fontSize: "0.8125rem", color: "var(--color-text-muted)", margin: 0 }}>
            {description ??
              "One entry per language your platforms list in. Leave a field blank to use the default text."}
          </p>
          {ai && aiAvailable && empty.length > 0 && (
            <AiSuggestButton
              label="Suggest"
              busy={suggesting}
              tooltip="An AI model suggests the empty languages. Nothing is saved until you press Done and save."
              onClick={() => void suggest()}
            />
          )}
        </div>
        {aiMessage && (
          <p role="status" style={{ fontSize: "0.75rem", color: "var(--color-tag-violet)", margin: "-0.5rem 0 0.75rem" }}>
            {aiMessage}
          </p>
        )}

        {/* Language down the left, its field(s) on the right — compact enough that a long language
            list stays scannable while scrolling. */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(5rem, auto) 1fr",
            columnGap: "0.75rem",
            rowGap: "0.75rem",
            alignItems: "start",
          }}
        >
          {languages.map((lang) => (
            <Fragment key={lang}>
              <span
                style={{
                  fontSize: "0.8125rem",
                  fontWeight: 600,
                  color: "var(--color-text-secondary)",
                  paddingTop: "0.5rem",
                }}
              >
                {languageLabel(lang)}
              </span>
              <div>
                {fields.map((field, fieldIndex) => (
                  <div key={field.key} style={{ marginTop: fieldIndex === 0 ? 0 : "0.5rem" }}>
                    {!singleField && (
                      <LabelWithError htmlFor={`translation-${lang}-${field.key}`}>
                        {field.label}
                      </LabelWithError>
                    )}
                    <TextInput
                      id={`translation-${lang}-${field.key}`}
                      value={draft[lang]?.[field.key] ?? ""}
                      onChange={(e) => update(lang, field.key, e.target.value)}
                      onKeyDown={handleKeyDown}
                      placeholder={field.defaultValue || undefined}
                      aria-label={
                        singleField ? `${field.label} — ${languageLabel(lang)}` : undefined
                      }
                      data-autofocus={
                        lang === languages[0] && fieldIndex === 0 ? true : undefined
                      }
                      style={INPUT_STYLE}
                    />
                  </div>
                ))}
              </div>
            </Fragment>
          ))}
        </div>
      </DialogBody>

      <DialogActions
        actionLabel={actionLabel}
        onCancel={onCancel}
        onAction={() => onSave(draft)}
      />
    </DialogShell>,
    document.body
  );
}
