"use client";

import { useState } from "react";
import { Icon } from "@/app/icons";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { TOKEN_FIGURE, TOKEN_INPUT, TOKEN_INPUT_INVALID, TOKEN_REMOVE, TOKEN_SELECT } from "./pricing-styles";

// The small controls a rule's line is made of (#2952): a dropdown, a typed figure, the × that takes
// a token off. Each changes the strategy the moment it is used — there is no field to confirm — so
// the live test beside the rules follows every click.

export interface TokenChoice<T extends string> {
  value: T;
  label: string;
}

/** One dropdown of a rule. `label` is what it is for, read out and never drawn: the line itself is
 *  the sentence. */
export function TokenSelect<T extends string>({
  label,
  value,
  onChange,
  choices,
  groups,
  figure = false,
  disabled = false,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  /** The plain choices, listed before any group. */
  choices?: readonly TokenChoice<T>[];
  /** Choices under a heading, where one dropdown offers things of more than one kind. */
  groups?: readonly { label: string; choices: readonly TokenChoice<T>[] }[];
  /** Tinted as a figure, so the figures of a rule read apart from its verbs. */
  figure?: boolean;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.currentTarget.value as T)}
      style={figure ? TOKEN_FIGURE : TOKEN_SELECT}
    >
      {(choices ?? []).map((choice) => (
        <option key={choice.value} value={choice.value}>
          {choice.label}
        </option>
      ))}
      {(groups ?? []).map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/**
 * An amount or a percentage typed into a rule or over a tested offer's figure.
 *
 * The strategy holds only values it can keep, so the field holds what is being typed and hands over
 * each value that parses: `parse` answers `undefined` for a text that is not one yet, which is drawn
 * as invalid and changes nothing. Leaving the field drops what could not be kept and shows the
 * strategy's own value again — a field never shows one thing while the strategy holds another.
 */
export function DecimalField<T extends string | null>({
  label,
  value,
  parse,
  onCommit,
  kind,
  placeholder,
  width,
  disabled = false,
}: {
  label: string;
  value: T;
  parse: (text: string) => T | undefined;
  onCommit: (value: T) => void;
  /** An `amount` is shown at two decimals once the field is left; a `number` — a percentage — is not. */
  kind: "amount" | "number";
  placeholder?: string;
  width?: string;
  disabled?: boolean;
}) {
  const [typing, setTyping] = useState<string | null>(null);
  const invalid = typing !== null && parse(typing) === undefined;
  return (
    <NumericInput
      kind={kind}
      aria-label={label}
      aria-invalid={invalid || undefined}
      value={typing ?? value ?? ""}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => {
        const text = e.currentTarget.value;
        setTyping(text);
        const parsed = parse(text);
        if (parsed !== undefined && parsed !== value) onCommit(parsed);
      }}
      onBlur={() => setTyping(null)}
      style={{ ...TOKEN_INPUT, ...(width ? { width } : {}), ...(invalid ? TOKEN_INPUT_INVALID : {}) }}
    />
  );
}

/** The × that takes one token off a line. */
export function RemoveToken({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <Tooltip content={label}>
      <button type="button" aria-label={label} onClick={onRemove} style={TOKEN_REMOVE}>
        <Icon name="close" size="sm" />
      </button>
    </Tooltip>
  );
}
