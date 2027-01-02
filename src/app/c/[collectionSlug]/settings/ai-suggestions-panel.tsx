"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { Icon } from "@/app/icons";
import { baseBtn } from "@/app/button-style";
import { formControl } from "@/app/control-style";
import { useToast } from "@/app/toast-provider";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import {
  type AiSettingsActionState,
  checkAiApiKeyAction,
  removeAiApiKeyAction,
  saveAiApiKeyAction,
  updateAiSuggestionSettingsAction,
} from "@/app/actions/ai-suggestions";
import type { AiSuggestionStatus } from "@/lib/ai-suggestions/settings";
import {
  AI_KEY_PROBLEM_TEXT,
  AI_MODELS,
  type AiRunWhen,
  ESCALATION_MODEL,
  LOT_PHOTO_MODELS,
  aiModelLabel,
  formatUsd,
  parseLimitUsd,
} from "@/lib/ai-suggestions/models";
import {
  aiEscalationText,
  aiHitRate,
  aiSwitchStatusText,
  aiTypicalReadText,
  conditionChecksText,
  conditionPrecision,
} from "@/lib/ai-suggestions/status-text";
import { SettingsFieldCard, SettingsFieldGrid } from "./settings-field-grid";
import { forgetAiAvailable } from "@/app/c/[collectionSlug]/shared/use-ai-available";
import { CatalogueFillCard } from "./catalogue-fill-card";
import { CompareModelsCard } from "./compare-models-card";

// Settings → System → AI suggestions (#3180; ADR-0089; the owner's approved mockup, section 4).
//
// The page holds the collector's own API key **write-only**: it is typed into a password field,
// sent once, sealed on the server, and never comes back — the status says only that a key is saved
// and how the provider last answered. Without a key the page offers *Add a key* and nothing else
// changes anywhere in the app.

const helpTextStyle: React.CSSProperties = {
  color: "var(--color-text-muted)",
  fontSize: "0.8125rem",
  lineHeight: 1.5,
  margin: 0,
};

const primaryBtn: React.CSSProperties = {
  ...baseBtn,
  background: "var(--color-action-primary)",
  color: "#fff",
};

const secondaryBtn: React.CSSProperties = {
  ...baseBtn,
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
  border: "1px solid var(--color-border-strong)",
};

const dangerBtn: React.CSSProperties = {
  ...secondaryBtn,
  color: "var(--color-error)",
};

const radioRow: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: "0.5rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  cursor: "pointer",
};

const NEVER_CHANGES = () => () => {};

/** Dates after mount only: the server's clock and zone are not the collector's (the Allegro
 *  panel's reasoning). */
function useMounted(): boolean {
  return useSyncExternalStore(
    NEVER_CHANGES,
    () => true,
    () => false
  );
}

function day(iso: string | null, mounted: boolean): string {
  if (!iso || !mounted) return "";
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function when(iso: string | null, mounted: boolean): string {
  if (!iso || !mounted) return "";
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function monthLabel(key: string, mounted: boolean): string {
  if (!mounted) return key;
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function AiSuggestionsPanel({
  collectionId,
  initialStatus,
}: {
  collectionId: string;
  initialStatus: AiSuggestionStatus;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [keyDraft, setKeyDraft] = useState("");
  const [editingKey, setEditingKey] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [keyMessage, setKeyMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [limitDraft, setLimitDraft] = useState((initialStatus.monthlyLimitCents / 100).toFixed(2));
  const [limitError, setLimitError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const { toast } = useToast();
  const mounted = useMounted();

  function apply(result: AiSettingsActionState): boolean {
    if (result.settings) setStatus(result.settings);
    // The switch or the key may have changed whether AI actions are offered elsewhere (#3268).
    forgetAiAvailable();
    return result.status === "success";
  }

  function saveKey() {
    const key = keyDraft;
    setKeyMessage(null);
    startTransition(async () => {
      const result = await saveAiApiKeyAction(collectionId, key);
      // The draft goes either way once the server has it: a saved key is sealed and the field must
      // not keep a copy in the page's memory.
      if (result.settings) {
        setKeyDraft("");
        setEditingKey(false);
      }
      apply(result);
      setKeyMessage(
        result.status === "success"
          ? { tone: "ok", text: result.notice ?? "Saved." }
          : { tone: "error", text: result.message }
      );
    });
  }

  function checkKey() {
    setKeyMessage(null);
    startTransition(async () => {
      const result = await checkAiApiKeyAction(collectionId);
      apply(result);
      setKeyMessage(
        result.status === "success"
          ? { tone: "ok", text: result.notice ?? "The provider accepted the key." }
          : { tone: "error", text: result.message }
      );
    });
  }

  function removeKey() {
    setKeyMessage(null);
    startTransition(async () => {
      const result = await removeAiApiKeyAction(collectionId);
      setConfirmRemove(false);
      if (apply(result)) toast({ message: "API key removed and suggestions switched off" });
      else if (result.status === "error") setKeyMessage({ tone: "error", text: result.message });
    });
  }

  function update(input: {
    enabled?: boolean;
    model?: string;
    lotPhotoModel?: string;
    runWhen?: AiRunWhen;
    monthlyLimitCents?: number;
    escalateWhenUnsure?: boolean;
    checkConditionMarks?: boolean;
    conditionAskSonnet?: boolean;
    conditionShowWeaker?: boolean;
    conditionSendBack?: boolean;
  }) {
    startTransition(async () => {
      const result = await updateAiSuggestionSettingsAction(collectionId, input);
      if (!apply(result) && result.status === "error") toast({ message: result.message, tone: "error" });
    });
  }

  function saveLimit() {
    const cents = parseLimitUsd(limitDraft);
    if (cents === null) {
      setLimitError("Type an amount in US dollars, such as 5.00.");
      return;
    }
    setLimitError(null);
    if (cents === status.monthlyLimitCents) return;
    update({ monthlyLimitCents: cents });
  }

  const model = AI_MODELS.find((m) => m.id === status.model) ?? AI_MODELS[0];
  const spent = status.thisMonth.spentMicroUsd;
  const thisMonthHits = aiHitRate(status.thisMonth);
  /** What a read typically takes this month (#3191) — the time a press of *Suggest* waits. */
  const typicalRead = aiTypicalReadText(status.thisMonth.typicalReadMs);
  /** Second reads by Sonnet this month (#3272). */
  const escalations = aiEscalationText(status.thisMonth);
  /** The hit rate per model, shown once more than one model's rows were identified (#3272). */
  const modelHits = status.thisMonth.byModel.length > 1 ? status.thisMonth.byModel : [];
  const conditionChecks = conditionChecksText(status.thisMonth);
  const precision = conditionPrecision(status.thisMonth);

  const keyField = (
    <div style={{ display: "grid", gap: "0.5rem" }}>
      <label htmlFor="ai-api-key" style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
        Anthropic API key
      </label>
      <input
        id="ai-api-key"
        type="password"
        value={keyDraft}
        onChange={(e) => setKeyDraft(e.target.value)}
        placeholder="sk-ant-…"
        style={{ ...formControl, width: "100%" }}
        {...NO_AUTOFILL}
      />
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <button type="button" onClick={saveKey} disabled={isPending || !keyDraft.trim()} style={primaryBtn}>
          Save key
        </button>
        <button
          type="button"
          onClick={() => {
            setEditingKey(false);
            setKeyDraft("");
          }}
          disabled={isPending}
          style={secondaryBtn}
        >
          Cancel
        </button>
      </div>
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      {!status.secretKeyConfigured && (
        <p style={{ ...helpTextStyle, color: "var(--color-error)" }}>
          <strong>STAMPORAMA_SECRET_KEY is not set.</strong> An API key is stored encrypted, so this
          environment variable is required before one can be saved.
        </p>
      )}

      <SettingsFieldGrid contentHeight>
        <SettingsFieldCard
          label="Suggestions"
          hint="An AI model suggests what a card-scan tile could be. You still pick."
          tooltip="It only fills the tile's It could be list with stamps from your catalogue. Pressing a row identifies the tile exactly as today; the AI never identifies, prices or writes anything else."
          status={aiSwitchStatusText(status)}
        >
          <Segmented
            value={status.enabled ? "on" : "off"}
            onChange={(v) => update({ enabled: v === "on" })}
            disabled={isPending || !status.hasKey}
            options={[
              { value: "off", label: "Off" },
              { value: "on", label: "On" },
            ]}
          />
        </SettingsFieldCard>

        <SettingsFieldCard
          label="Provider"
          hint="Anthropic (Claude)."
          tooltip="Anthropic does not train its models on data sent through the API."
        >
          <p style={helpTextStyle}>
            For a tile: its picture, your catalogue&rsquo;s areas, the numbers and names of the
            stamps and issues its searches find (with the checklists they are on), any hint you
            type, and the photos of at most 10 stamps.
          </p>
          <p style={helpTextStyle}>
            For a translation you ask for: the text, what kind of text it is, and the language.
          </p>
          <p style={helpTextStyle}>
            For a buyer&rsquo;s message you translate or answer: the words of the messages only, never
            names or addresses.
          </p>
          <p style={helpTextStyle}>
            For an auction lot you read: its title, the seller&rsquo;s description, up to 6 of its photos,
            your grade names, and the catalogue rows its searches find.
          </p>
          <p style={helpTextStyle}>
            For a catalogue fill you start: each stamp&rsquo;s catalogue photo, its catalogue numbers, issue
            title, area and year, and your colour names.
          </p>
          <p style={helpTextStyle}>
            For a photo on the phone (What stamp is this?): the same as for a tile, with your photo in its
            place, and your hint.
          </p>
          <p style={helpTextStyle}>
            For a tile&rsquo;s condition check: its front picture and, when it is scanned and sending it is on,
            its back picture. For Fill from names: your condition names, abbreviations and symbols.
          </p>
          <p style={helpTextStyle}>
            For a certificate you read on a copy: the photo or PDF you pick, read once and not kept, and the
            names of your certificate kinds.
          </p>
          <p style={helpTextStyle}>
            For the photos of a lot you check (Worth buying?): each whole photo, your areas, and for the stamps
            it is unsure of, the catalogue rows they could be. Never the price, and never what you look for.
          </p>
          <p style={helpTextStyle}>Nothing else about buyers, and nothing about prices, sales or your copies.</p>
        </SettingsFieldCard>

        <SettingsFieldCard
          label="API key"
          hint="Stored encrypted and never shown again, not even to you."
          tooltip="Create a key in the Anthropic Console under API keys, and set a spending limit there too. The key is yours and so is the bill."
        >
          <div style={{ display: "grid", gap: "0.75rem" }}>
            {status.hasKey ? (
              <>
                {status.keyProblem ? (
                  <p style={{ ...helpTextStyle, color: "var(--color-error)" }}>
                    <Icon name="warning" /> A key is saved, but {AI_KEY_PROBLEM_TEXT[status.keyProblem]}
                    {status.keyProblemAt && mounted ? ` (${when(status.keyProblemAt, mounted)})` : ""}.
                  </p>
                ) : (
                  <p style={{ ...helpTextStyle, color: "var(--color-text-secondary)" }}>
                    <Icon name="check" /> A key is saved
                    {status.keyAddedAt && mounted ? ` · added ${day(status.keyAddedAt, mounted)}` : ""}
                    {status.keyWorkedAt && mounted ? ` · last worked ${when(status.keyWorkedAt, mounted)}` : ""}
                  </p>
                )}
                {editingKey ? (
                  keyField
                ) : confirmRemove ? (
                  <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "0.875rem" }}>Remove the key and switch suggestions off?</span>
                    <button type="button" onClick={removeKey} disabled={isPending} style={dangerBtn}>
                      Remove
                    </button>
                    <button type="button" onClick={() => setConfirmRemove(false)} disabled={isPending} style={secondaryBtn}>
                      Keep it
                    </button>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                    <button type="button" onClick={checkKey} disabled={isPending} style={secondaryBtn}>
                      Check
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingKey(true)}
                      disabled={isPending || !status.secretKeyConfigured}
                      style={secondaryBtn}
                    >
                      Replace…
                    </button>
                    <button type="button" onClick={() => setConfirmRemove(true)} disabled={isPending} style={dangerBtn}>
                      Remove
                    </button>
                  </div>
                )}
              </>
            ) : editingKey ? (
              keyField
            ) : (
              <div>
                <button
                  type="button"
                  onClick={() => setEditingKey(true)}
                  disabled={isPending || !status.secretKeyConfigured}
                  style={primaryBtn}
                >
                  Add a key…
                </button>
              </div>
            )}
            {keyMessage && (
              <p
                role="status"
                style={{
                  ...helpTextStyle,
                  color: keyMessage.tone === "error" ? "var(--color-error)" : "var(--color-text-secondary)",
                }}
              >
                {keyMessage.text}
              </p>
            )}
          </div>
        </SettingsFieldCard>

        <SettingsFieldCard label="Model" hint="Haiku is the one to start with.">
          <div role="radiogroup" aria-label="Model" style={{ display: "grid", gap: "0.5rem" }}>
            {AI_MODELS.map((m) => (
              <label key={m.id} style={radioRow}>
                <input
                  type="radio"
                  name="ai-model"
                  checked={status.model === m.id}
                  disabled={isPending}
                  onChange={() => update({ model: m.id })}
                />
                <span>
                  {m.label}{" "}
                  <span style={{ color: "var(--color-text-muted)" }}>
                    — about {m.per1000TilesUsd.toFixed(2)} USD per 1000 tiles ({m.note})
                  </span>
                </span>
              </label>
            ))}
          </div>
        </SettingsFieldCard>

        {/* A choice apart from the tiles' (#3815): many small stamps on one phone photo ask more of a model. */}
        <SettingsFieldCard label="Model for the photos of a lot" hint="Worth buying? reads many stamps off one photo.">
          <div role="radiogroup" aria-label="Model for the photos of a lot" style={{ display: "grid", gap: "0.5rem" }}>
            {LOT_PHOTO_MODELS.map((m) => (
              <label key={m.id} style={radioRow}>
                <input
                  type="radio"
                  name="ai-lot-photo-model"
                  checked={status.lotPhotoModel === m.id}
                  disabled={isPending}
                  onChange={() => update({ lotPhotoModel: m.id })}
                />
                <span>
                  {m.label} <span style={{ color: "var(--color-text-muted)" }}>— {m.lotNote}</span>
                </span>
              </label>
            ))}
          </div>
        </SettingsFieldCard>

        {/* **A second read by Sonnet** (#3272; on by default, the owner's decision of 2026-12-15):
            only when the chosen model is Haiku, so the card says what it does with Sonnet chosen. */}
        <SettingsFieldCard
          label="Second read"
          hint="Ask Sonnet when Haiku is unsure."
          tooltip="When Haiku marks no suggestion as most likely, or finds nothing that fits, the tile is read once more by Sonnet and its suggestions replace Haiku's. About 0.025 USD a tile, inside the same monthly limit. Suggest again is read by the chosen model only."
          status={
            status.model === ESCALATION_MODEL
              ? "Sonnet is the chosen model, so every tile is read by it already."
              : undefined
          }
        >
          <Segmented
            value={status.escalateWhenUnsure ? "on" : "off"}
            onChange={(v) => update({ escalateWhenUnsure: v === "on" })}
            disabled={isPending}
            options={[
              { value: "off", label: "Off" },
              { value: "on", label: "On" },
            ]}
          />
        </SettingsFieldCard>

        {/* **The condition mark check** (#3425; ADR-0089 §17): the AI says what it sees on a tile
            (postmark, piece, perfin; gum and hinge on the back) and a mark that disagrees with it is
            flagged. The owner's choice C of 2026-12-20: on, Sonnet before red, amber off, back sent. */}
        <SettingsFieldCard
          label="Condition marks"
          hint="Check my condition marks on tiles."
          tooltip="After a card is cut, the AI says what it sees on each tile — a postmark, a piece of cover, a perfin; gum and a hinge on the back — and a mark that disagrees with what the condition says (Settings → Conditions) is flagged. It never grades a stamp. About 0.0004 USD a tile, inside the same monthly limit."
        >
          <div style={{ display: "grid", gap: "0.5rem" }}>
            <Segmented
              value={status.checkConditionMarks ? "on" : "off"}
              onChange={(v) => update({ checkConditionMarks: v === "on" })}
              disabled={isPending}
              options={[
                { value: "off", label: "Off" },
                { value: "on", label: "On" },
              ]}
            />
            {(
              [
                ["conditionAskSonnet", "Ask Sonnet before a red frame"],
                ["conditionShowWeaker", "Also show weaker cases (amber)"],
                ["conditionSendBack", "Send the back of a tile when scanned"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} style={radioRow}>
                <input
                  type="checkbox"
                  checked={status[key]}
                  disabled={isPending || !status.checkConditionMarks}
                  onChange={(e) => update({ [key]: e.target.checked })}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </SettingsFieldCard>

        <SettingsFieldCard label="When" hint="When a tile is read.">
          <div role="radiogroup" aria-label="When" style={{ display: "grid", gap: "0.5rem" }}>
            <label style={radioRow}>
              <input
                type="radio"
                name="ai-run-when"
                checked={status.runWhen === "after_cut"}
                disabled={isPending}
                onChange={() => update({ runWhen: "after_cut" })}
              />
              <span>
                As soon as a card is cut{" "}
                <span style={{ color: "var(--color-text-muted)" }}>— shortlists ready in 1–2 minutes</span>
              </span>
            </label>
            <label style={radioRow}>
              <input
                type="radio"
                name="ai-run-when"
                checked={status.runWhen === "on_demand"}
                disabled={isPending}
                onChange={() => update({ runWhen: "on_demand" })}
              />
              <span>Only when I press Suggest on a tile or a card</span>
            </label>
          </div>
        </SettingsFieldCard>

        <SettingsFieldCard
          label="Monthly limit"
          hint="Suggestions pause when this month's spend reaches it, and start again on the 1st."
          tooltip="Checked before every tile. Set a spending limit in the Anthropic Console as well: that one is enforced by the provider itself. Months are calendar months in UTC."
          error={limitError}
        >
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <NumericInput
              kind="amount"
              aria-label="Monthly limit in US dollars"
              value={limitDraft}
              onChange={(e) => setLimitDraft(e.target.value)}
              onBlur={saveLimit}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveLimit();
              }}
              disabled={isPending}
              style={{ ...formControl, width: "7rem", textAlign: "right" }}
              {...NO_AUTOFILL}
            />
            <span style={{ fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>USD</span>
          </div>
        </SettingsFieldCard>

        <SettingsFieldCard label="This month" hint={`With ${model.label}.`}>
          <div style={{ display: "grid", gap: "0.75rem" }}>
            <p style={{ margin: 0, fontSize: "0.9375rem", color: "var(--color-text-primary)" }}>
              {formatUsd(spent)} of {(status.monthlyLimitCents / 100).toFixed(2)} USD ·{" "}
              {status.thisMonth.tiles} {status.thisMonth.tiles === 1 ? "tile" : "tiles"}
              {typicalRead && <> · {typicalRead}</>}
              {escalations && <> · {escalations}</>}
            </p>
            {/* **The hit rate** (#3182), measured on the collector's own picks: what says whether the
                cheaper model is good enough. Only once a tile read this month has been identified. */}
            {thisMonthHits && (
              <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
                Your picks against the AI: the first suggestion was right on{" "}
                <b>
                  {thisMonthHits.firstRight} of {thisMonthHits.identified}
                </b>{" "}
                identified {thisMonthHits.identified === 1 ? "tile" : "tiles"} ({thisMonthHits.firstPct}), the
                right stamp was on the list on <b>{thisMonthHits.onList}</b> ({thisMonthHits.onListPct}).
              </p>
            )}
            {/* **The condition mark check** (#3427): the month's tiles checked and their cost, and the
                flag precision — of the red frames answered, how many marks were changed (a real
                mistake) and how many kept with *Mark is right*. */}
            {conditionChecks && (
              <p data-testid="ai-condition-month" style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
                Condition marks: {conditionChecks}
                {precision ? (
                  <>
                    {" "}· red frames answered <b>{precision.answered}</b>: changed by you {precision.changed}, “Mark is
                    right” {precision.kept} ({precision.rightPct} right)
                  </>
                ) : (
                  " · no red frame answered yet"
                )}
              </p>
            )}
            {modelHits.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
                {modelHits.map((h) => {
                  const rate = aiHitRate(h);
                  return (
                    <li key={h.model}>
                      {aiModelLabel(h.model)}: first right on {h.firstRight} of{" "}
                      {h.identified} ({rate?.firstPct}), on the list on {h.onList} ({rate?.onListPct})
                    </li>
                  );
                })}
              </ul>
            )}
            {status.earlierMonths.length > 0 && (
              <table style={{ borderCollapse: "collapse", fontSize: "0.8125rem", width: "100%" }}>
                <thead>
                  <tr style={{ color: "var(--color-text-muted)", textAlign: "left" }}>
                    <th style={{ fontWeight: 500, padding: "0.25rem 0" }}>Earlier</th>
                    <th style={{ fontWeight: 500, padding: "0.25rem 0", textAlign: "right" }}>Tiles</th>
                    <th style={{ fontWeight: 500, padding: "0.25rem 0", textAlign: "right" }}>Spent</th>
                    <th style={{ fontWeight: 500, padding: "0.25rem 0", textAlign: "right" }}>First right</th>
                  </tr>
                </thead>
                <tbody>
                  {status.earlierMonths.map((m) => (
                    <tr key={m.month} style={{ borderTop: "1px solid var(--color-border)" }}>
                      <td style={{ padding: "0.25rem 0" }}>{monthLabel(m.month, mounted)}</td>
                      <td style={{ padding: "0.25rem 0", textAlign: "right" }}>{m.tiles}</td>
                      <td style={{ padding: "0.25rem 0", textAlign: "right" }}>{formatUsd(m.spentMicroUsd)} USD</td>
                      <td style={{ padding: "0.25rem 0", textAlign: "right" }}>
                        {aiHitRate(m)?.firstPct ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </SettingsFieldCard>

        {/* **Fill empty catalogue fields from photos** (#3265; ADR-0089 §12): offered once a key is
            saved; the run itself still honours the switch and the monthly limit. */}
        {status.hasKey && <CatalogueFillCard collectionId={collectionId} />}

        {/* **Compare on my tiles** (#3271; ADR-0089 §15): a blind re-read of identified tiles through
            the batch, scored beside the live hit rate. */}
        {status.hasKey && <CompareModelsCard collectionId={collectionId} />}
      </SettingsFieldGrid>
    </div>
  );
}
