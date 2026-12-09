"use client";

import { useState, useTransition } from "react";
import { DialogSecondaryButton } from "@/app/dialog-shell";
import { formControl, multiLineFormControl } from "@/app/control-style";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import { TextArea } from "@/app/c/[collectionSlug]/shared/text-input";
import { setBuyerInvitationTemplateAction } from "@/app/actions/buyer-invitation-templates";
import {
  BUYER_INVITATION_PLACEHOLDERS,
  builtInBuyerInvitation,
  unknownBuyerInvitationPlaceholders,
  type BuyerInvitationTemplates,
} from "@/lib/buyer-invitation-rules";
import { SALE_SHARE_LANGUAGES, saleShareLanguageName } from "@/lib/sale-share-labels";
import { SettingsFieldCard, SettingsFieldGrid } from "./settings-field-grid";

// Settings → Buyer messages (#2926): the collector's own wording of the copy-choice invitation that
// *Write on Colnect* in *Ask the buyer* writes into the buyer's message form, one card per language of
// the copy-choice page. A card left empty reads the built-in text, shown as the field's placeholder,
// so emptying a field is how a language goes back to it. Saved when the field is left, as a card's
// field is everywhere on the grid of fields.

const FIELD_STYLE: React.CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

const NOTE: React.CSSProperties = {
  margin: 0,
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
  lineHeight: 1.5,
};

function LanguageCard({
  collectionId,
  language,
  initial,
}: {
  collectionId: string;
  language: string;
  initial: string;
}) {
  // What is stored, tracked here: the props come from a server render that does not re-run on save.
  const [saved, setSaved] = useState(initial);
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const unknown = unknownBuyerInvitationPlaceholders(text);

  function save(next: string) {
    const value = next.trim();
    if (value === saved) return;
    setError(null);
    startTransition(async () => {
      const result = await setBuyerInvitationTemplateAction(collectionId, language, value);
      if (result.status === "success") setSaved(value);
      else setError(result.message);
    });
  }

  const name = saleShareLanguageName(language);
  return (
    <SettingsFieldCard
      label={`${name} (${language})`}
      status={
        isPending
          ? "Saving…"
          : saved === ""
            ? "The built-in text, shown greyed in the field."
            : "Your text."
      }
      error={error}
    >
      <TextArea
        aria-label={`Copy-choice invitation in ${name}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => save(e.target.value)}
        placeholder={builtInBuyerInvitation(language)}
        style={{
          ...FIELD_STYLE,
          ...multiLineFormControl,
          minHeight: "10rem",
          resize: "vertical",
          fontFamily: "inherit",
          lineHeight: 1.5,
        }}
        disabled={isPending}
        {...NO_AUTOFILL}
      />
      {unknown.length > 0 && (
        <p style={{ ...NOTE, marginTop: "0.375rem", color: "var(--color-warning)" }}>
          Not a placeholder, so it stays as typed: {unknown.join(", ")}.
        </p>
      )}
      {saved !== "" && (
        <div style={{ marginTop: "0.5rem" }}>
          <DialogSecondaryButton
            disabled={isPending}
            onClick={() => {
              setText("");
              save("");
            }}
          >
            Use the built-in text
          </DialogSecondaryButton>
        </div>
      )}
    </SettingsFieldCard>
  );
}

export function BuyerMessagesPanel({
  collectionId,
  templates,
}: {
  collectionId: string;
  templates: BuyerInvitationTemplates;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div>
        <p style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 500, color: "var(--color-text-primary)" }}>
          Copy-choice invitation
        </p>
        <p style={NOTE}>
          What <em>Write on Colnect</em> in <em>Ask the buyer</em> writes to the buyer, in the language chosen there.
          An empty field uses the built-in text. Placeholders:{" "}
          {BUYER_INVITATION_PLACEHOLDERS.map((p, i) => (
            <span key={p.token}>
              {i > 0 && ", "}
              <code>{p.token}</code> {p.label.charAt(0).toLowerCase() + p.label.slice(1)}
            </span>
          ))}
          .
        </p>
      </div>
      <SettingsFieldGrid contentHeight>
        {SALE_SHARE_LANGUAGES.map((code) => (
          <LanguageCard
            key={code}
            collectionId={collectionId}
            language={code}
            initial={templates[code] ?? ""}
          />
        ))}
      </SettingsFieldGrid>
    </div>
  );
}
