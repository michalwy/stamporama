"use client";

import { useState, type CSSProperties } from "react";
import { languageLabel } from "@/lib/languages";
import type { DraftReply, MessageTranslation } from "@/lib/ai-suggestions/buyer-message-rules";
import { AiSuggestButton } from "./ai-suggest-button";
import { CopyButton } from "./copy-button";
import { TextInput } from "./text-input";

// **Translate** and **Draft reply** under a buyer's message in the conversation log (#3269;
// ADR-0089 §10). Only the words of the log's messages go to the model — never the buyer's name,
// address, e-mail or username, nor anything of the sale. Nothing is stored and nothing is sent to
// the buyer: a translation is shown here, and a draft is copied by the collector, who may log it as
// his own entry the way he logs any message.

const BOX: CSSProperties = {
  margin: "0.5rem 0 0",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-tag-violet-border)",
  borderRadius: "0.375rem",
  background: "var(--color-tag-violet-soft)",
  fontSize: "0.8125rem",
  color: "var(--color-text-primary)",
  whiteSpace: "pre-wrap",
};

const META: CSSProperties = { fontSize: "0.6875rem", color: "var(--color-tag-violet)", fontWeight: 600 };

export function BuyerMessageAi({ collectionId, entryId }: { collectionId: string; entryId: string }) {
  const [translation, setTranslation] = useState<MessageTranslation | null>(null);
  const [draft, setDraft] = useState<DraftReply | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<"translate" | "draft" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function translate() {
    setBusy("translate");
    setError(null);
    const { translateBuyerMessageAction } = await import("@/app/actions/conversation-log");
    const result = await translateBuyerMessageAction(collectionId, entryId);
    setBusy(null);
    if (result.ok) setTranslation(result.value);
    else setError(result.message);
  }

  async function draftReply() {
    setBusy("draft");
    setError(null);
    const { draftBuyerReplyAction } = await import("@/app/actions/conversation-log");
    const result = await draftBuyerReplyAction(collectionId, entryId, instruction);
    setBusy(null);
    if (result.ok) setDraft(result.value);
    else setError(result.message);
  }

  return (
    <div style={{ marginTop: "0.375rem" }}>
      <div style={{ display: "flex", gap: "0.375rem", flexWrap: "wrap" }}>
        {!translation && (
          <AiSuggestButton
            label="Translate"
            busyLabel="Translating…"
            busy={busy === "translate"}
            disabled={busy !== null}
            tooltip="An AI model translates the message's words. No name, address or sale detail is sent; nothing is saved."
            onClick={() => void translate()}
          />
        )}
        {!drafting && (
          <AiSuggestButton
            label="Draft reply"
            disabled={busy !== null}
            tooltip="An AI model drafts a reply in the buyer's language for you to copy. Nothing is sent to the buyer and nothing is saved."
            onClick={() => setDrafting(true)}
          />
        )}
      </div>
      {translation && (
        <div style={BOX}>
          <div style={META}>
            ✦ Translation{translation.language ? ` from ${languageLabel(translation.language)}` : ""}
          </div>
          {translation.translation}
        </div>
      )}
      {drafting && (
        <div style={{ ...BOX, whiteSpace: "normal" }}>
          <div style={META}>✦ Draft a reply</div>
          <div style={{ display: "flex", gap: "0.375rem", marginTop: "0.375rem", alignItems: "center" }}>
            <TextInput
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                void draftReply();
              }}
              placeholder="What to say (optional) — e.g. thank them, it ships on Monday"
              aria-label="What the reply should say"
              style={{ flex: 1, minWidth: 0, fontSize: "0.8125rem" }}
            />
            <AiSuggestButton
              label={draft ? "Draft again" : "Draft"}
              busyLabel="Drafting…"
              busy={busy === "draft"}
              disabled={busy !== null}
              onClick={() => void draftReply()}
            />
          </div>
          {draft && (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.5rem" }}>
                <span style={META}>Reply{draft.language ? ` in ${languageLabel(draft.language)}` : ""}</span>
                <span style={{ flex: 1 }} />
                <CopyButton value={draft.reply} label="reply" />
              </div>
              <div style={{ whiteSpace: "pre-wrap", marginTop: "0.25rem" }}>{draft.reply}</div>
              {draft.meaning && (
                <div style={{ marginTop: "0.375rem", fontSize: "0.75rem", color: "var(--color-text-secondary)", whiteSpace: "pre-wrap" }}>
                  <span style={META}>What it says: </span>
                  {draft.meaning}
                </div>
              )}
            </>
          )}
        </div>
      )}
      {error && (
        <p role="status" style={{ margin: "0.25rem 0 0", fontSize: "0.75rem", color: "var(--color-danger)" }}>
          {error}
        </p>
      )}
    </div>
  );
}
