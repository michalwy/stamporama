"use client";

import { useState, type CSSProperties, type FocusEvent } from "react";
import { Autocomplete } from "../shared/autocomplete";
import { contactLanguageChoices, languageLabel, languageMatches } from "@/lib/languages";

/** The "not known" row's key — no language code is empty. */
const NOT_KNOWN = "";
const NOT_KNOWN_LABEL = "— not known —";

interface LanguageRow {
  code: string;
  /** The first row of the "other languages" group, drawn with a rule above it. */
  startsOthers: boolean;
}

export interface ContactLanguageSelectProps {
  /** The form field the chosen code is submitted as (blank = not known). */
  name: string;
  inputId?: string;
  /** The saved code, or null while it is not known. */
  initialLanguage: string | null | undefined;
  /** The collection's default language and the languages it uses, offered first. */
  defaultLanguage: string | null | undefined;
  usedLanguages: readonly string[];
  disabled?: boolean;
  inputStyle?: CSSProperties;
}

/**
 * A contact's **Language** (#2603) as a searchable select (#2755, the owner 2026-12-03): every
 * ISO 639-1 language, the collection's own first (`contactLanguageChoices`). Clicking the field shows
 * the whole list; typing filters it by name or code. Leaving the field without picking puts back the
 * language it had, and leaving it empty means *not known*. The code travels in a hidden input, so
 * the form's action reads `language` as it did from the native `<select>`.
 */
export function ContactLanguageSelect({
  name,
  inputId,
  initialLanguage,
  defaultLanguage,
  usedLanguages,
  disabled,
  inputStyle,
}: ContactLanguageSelectProps) {
  const [selected, setSelected] = useState(initialLanguage ?? NOT_KNOWN);
  const [text, setText] = useState(selected ? languageLabel(selected) : "");
  // While false the field shows the chosen language and the list is the whole list; typing turns it on.
  const [searching, setSearching] = useState(false);

  const { used, others } = contactLanguageChoices(defaultLanguage, usedLanguages, [selected]);
  const query = searching ? text : "";
  const rows: LanguageRow[] = [
    ...(query.trim() ? [] : [{ code: NOT_KNOWN, startsOthers: false }]),
    ...used.filter((code) => languageMatches(code, query)).map((code) => ({ code, startsOthers: false })),
  ];
  const matchingOthers = others.filter((code) => languageMatches(code, query));
  matchingOthers.forEach((code, i) => rows.push({ code, startsOthers: i === 0 && rows.length > 0 }));

  function pick(code: string) {
    setSelected(code);
    setText(code ? languageLabel(code) : "");
    setSearching(false);
  }

  function handleBlur(e: FocusEvent<HTMLDivElement>) {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    // A cleared field is "not known"; anything else typed and not picked is dropped.
    if (searching && !text.trim()) pick(NOT_KNOWN);
    else pick(selected);
  }

  return (
    <div
      onBlur={handleBlur}
      // Typing replaces the shown language rather than appending to it.
      onFocus={(e) => {
        if (e.target instanceof HTMLInputElement && !searching) e.target.select();
      }}
    >
      <input type="hidden" name={name} value={selected} />
      <Autocomplete<LanguageRow>
        value={text}
        onValueChange={(next) => {
          setText(next);
          setSearching(true);
        }}
        items={rows}
        getItemKey={(row) => row.code || "not-known"}
        renderItem={(row) => (
          <span
            style={{
              display: "block",
              fontWeight: row.code === selected ? 600 : 400,
              color: row.code ? undefined : "var(--color-text-muted)",
              ...(row.startsOthers
                ? {
                    margin: "-0.375rem -0.625rem",
                    padding: "0.375rem 0.625rem",
                    borderTop: "1px solid var(--color-border)",
                  }
                : null),
            }}
          >
            {row.code ? languageLabel(row.code) : NOT_KNOWN_LABEL}
          </span>
        )}
        onSelect={(row) => pick(row.code)}
        placeholder={NOT_KNOWN_LABEL}
        inputId={inputId}
        inputStyle={inputStyle}
        disabled={disabled}
        canOpen={() => true}
        openOnClick
      />
    </div>
  );
}
