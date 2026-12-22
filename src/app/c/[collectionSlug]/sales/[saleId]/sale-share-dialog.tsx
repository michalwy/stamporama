"use client";

import { useState, useTransition, type FormEvent } from "react";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  DialogSecondaryButton,
  DialogDestructiveButton,
  LabelWithError,
} from "@/app/dialog-shell";
import type { SaleShareState } from "@/lib/sales/sale-core";
import type { ShareAddressRefusal } from "@/lib/share-address";
import {
  createSaleShareLinkAction,
  revokeSaleShareLinkAction,
  setSaleShareChoiceLockedAction,
  setSaleShareOptionsAction,
} from "@/app/actions/sales";
import { formControl } from "@/app/control-style";
import { Icon } from "@/app/icons";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";
import {
  formatInstant,
  fromLocalInputValue,
  toLocalInputValue,
} from "@/app/c/[collectionSlug]/auctions/auction-format";
import { ShareLinkVisitsLine } from "@/app/c/[collectionSlug]/shared/share-link-visits";
import { languageLabel, normalizeLanguage } from "@/lib/languages";
import { hasSaleShareLabels, SALE_SHARE_LANGUAGES } from "@/lib/sale-share-labels";
import { renderBuyerInvitation, type BuyerInvitationTemplates } from "@/lib/buyer-invitation-rules";
import { defaultSaleShareExpiry } from "@/lib/sale-share-rules";
import type { ColnectMessageTarget } from "@/lib/colnect-buyer-message-rules";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { useAssistantPresence } from "../../offers/assistant-handoff";
import { assistantHint } from "../../offers/assistant-listing";
import { BuyerMessageHandoffNode, useAssistantBuyerMessage } from "./write-buyer-via-assistant";

// The seller's end of the buyer's link (#699; ADR-0013 §7) — the trade share dialog's shape (#640,
// #681), one screen over, and the differences are the interesting part.
//
// **There is no *show values* switch.** A trade's link is a column of figures and disclosing them is
// a real choice; this page has no figures at all. The buyer already knows what they paid, and the
// rest of the sale is nobody else's business in any setting, so there is no setting.
//
// **The address is on the dialog whenever it can be** (#681): a link that could not be shown again
// could not be sent twice, opened to see what the buyer is actually being asked, or handed to a
// buyer who lost it — and the only recovery was minting a new one, which silently breaks the link
// they are holding.
//
// **The choice can be locked without touching the link** (#2802): once packing starts the seller
// stops the buyer changing their pick, and the buyer can still open the page and see it. It saves the
// moment it is pressed, apart from *Save*, because it is a decision about the parcel rather than one
// more field of the link.
//
// **Compact by design** (#2804, the owner accepted the mockup on 2026-12-06): the dialog had grown to
// most of a window's height on paragraphs of explanation. Each field now carries one short line at
// most and the explanation sits behind its ⓘ; the address is one ellipsised line with *Copy* and
// *Open as buyer* attached; the visits are one line; the lock is an *Open / Locked* switch; language
// and expiry share a row. The warnings that change what the seller does next stay on the surface.
//
// **Write on Colnect** (#2919) sits beside *Copy* on a Colnect sale: the Assistant opens Colnect's own
// private-message form to the buyer about this transaction and writes the invitation into it, in the
// language chosen here — the collection's own text for that language from Settings → Buyer messages,
// else the built-in one (the owner, 2026-12-09, #2926). It fills and stops; the collector presses
// Colnect's *Submit*. Only here, not on the sale page (the owner, 2026-12-09).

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

const HINT: React.CSSProperties = {
  margin: "0.375rem 0 0",
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
  lineHeight: 1.5,
};

/** The status at the top (#2804): a chip saying what the buyer would be asked, and one sentence. */
const STATUS_LINE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.5rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-secondary)",
};

const STATUS_CHIP: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 600,
  padding: "0.0625rem 0.5rem",
  borderRadius: "999px",
  border: "1px solid var(--color-accent-border)",
  background: "var(--color-accent-soft)",
  color: "var(--color-accent)",
  whiteSpace: "nowrap",
};

const STATUS_CHIP_MUTED: React.CSSProperties = {
  ...STATUS_CHIP,
  border: "1px solid var(--color-border-strong)",
  background: "var(--color-bg-muted)",
  color: "var(--color-text-muted)",
};

/** The address on one line with its two buttons attached (#2804) — ellipsised, the whole of it on
 *  hover; *Copy* is how it leaves the dialog, so it need not be read whole here. */
const LINK_ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  overflow: "hidden",
  background: "var(--color-bg-page)",
};

const LINK_TEXT: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  padding: "0.5rem 0.625rem",
  fontFamily: "var(--font-mono, ui-monospace, monospace)",
  fontSize: "0.8125rem",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  color: "var(--color-text-primary)",
  userSelect: "all",
};

const LINK_BUTTON: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.375rem",
  padding: "0 0.75rem",
  border: 0,
  borderLeft: "1px solid var(--color-border-strong)",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-secondary)",
  fontSize: "0.8125rem",
  fontWeight: 600,
  whiteSpace: "nowrap",
  cursor: "pointer",
};

const FIELD_LABEL: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.25rem",
  fontSize: "0.875rem",
  fontWeight: 500,
  color: "var(--color-text-secondary)",
};

const UNREADABLE: React.CSSProperties = {
  margin: 0,
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
  lineHeight: 1.5,
};

const WARNING: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: "0.5rem",
  margin: 0,
  padding: "0.4375rem 0.625rem",
  fontSize: "0.8125rem",
  color: "var(--color-warning)",
  background: "var(--color-warning-soft)",
  border: "1px solid var(--color-warning-border)",
  borderRadius: "0.375rem",
};

const SEGMENTED: React.CSSProperties = {
  display: "inline-flex",
  flexShrink: 0,
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  overflow: "hidden",
};

/** One half of the *Open / Locked* switch: the pressed half tinted — the accent for open, the
 *  warning colour for locked, since a locked choice is the one that stops the buyer. */
function segment(on: boolean, which: "open" | "locked", pending: boolean): React.CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.375rem",
    padding: "0.375rem 0.75rem",
    border: 0,
    fontSize: "0.8125rem",
    fontWeight: 600,
    background: on
      ? which === "open"
        ? "var(--color-accent-soft)"
        : "var(--color-warning-soft)"
      : "var(--color-bg-elevated)",
    color: on
      ? which === "open"
        ? "var(--color-accent)"
        : "var(--color-warning)"
      : "var(--color-text-muted)",
    cursor: on ? "default" : pending ? "not-allowed" : "pointer",
    opacity: pending && !on ? 0.6 : 1,
  };
}

const META: React.CSSProperties = {
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
  margin: 0,
};

/** Why an existing link cannot be shown — each sentence ending in the step that follows from it,
 *  because *generate a new one* is right for two of these three and wrong for the third, where it
 *  would break the buyer's address and change nothing else. */
const UNREADABLE_MESSAGE: Record<ShareAddressRefusal, string> = {
  legacy:
    "This link was generated before Stamporama kept a copy it could show you, so its address is gone from here. The buyer's copy still works. Generate a new link to see the address — the old one stops working.",
  unreadable:
    "This link cannot be opened with the key this install is running now, which has changed since the link was generated. The buyer's copy still works. Generate a new link to see the address — the old one stops working.",
  unconfigured:
    "This link cannot be shown because this install has no STAMPORAMA_SECRET_KEY set, so there is nothing to unlock it with. The buyer's copy still works, and a new link would be just as unreadable — set the key first.",
};

export function SaleShareDialog({
  collectionId,
  saleId,
  share,
  defaultLanguage,
  defaultExpiryHours = null,
  pendingCount,
  colnectMessage = null,
  buyerName = null,
  invitationTemplates = {},
  onClose,
  onChanged,
}: {
  collectionId: string;
  saleId: string;
  /** Where *Write on Colnect* goes (#2919), or null on a sale it is not offered for. */
  colnectMessage?: ColnectMessageTarget | null;
  /** The buyer's name, for the sentences the Assistant reports and the invitation's `{buyer}`. */
  buyerName?: string | null;
  /** The collection's own invitation texts by language (#2926); a language not here reads the
   *  built-in one. */
  invitationTemplates?: BuyerInvitationTemplates;
  /** The link this sale already has, or null. */
  share: SaleShareState | null;
  /** What the language selector opens on for a new link (#2759): the buyer contact's language, else
   *  the platform's, else the collection's. */
  defaultLanguage: string | null;
  /** The sale's platform's default buyer-link expiry in hours (#2893), or null for none: a new link's
   *  *Expires* starts at now + that, rounded up to a full hour. */
  defaultExpiryHours?: number | null;
  /** How many lines are still waiting for a set to be chosen — what the buyer would be asked. */
  pendingCount: number;
  onClose: () => void;
  /** Refresh the sale behind the dialog. Deliberately does **not** close it: the seller has just
   *  minted an address and is about to copy it. */
  onChanged: () => void;
}) {
  // The URL of a link minted in this session. Kept apart from the one read off the sale only so the
  // address is on screen the instant it is minted, ahead of the refetch behind the dialog.
  const [minted, setMinted] = useState<string | null>(null);
  // The expiry a link minted in this session was given, for the invitation's `{expires}` ahead of the
  // refetch, as `minted` is for its address.
  const [mintedExpiry, setMintedExpiry] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | undefined>();
  // The lock as last saved from here, ahead of the refetch behind the dialog; the sale's own value
  // until then.
  const [lockedOverride, setLockedOverride] = useState<boolean | null>(null);
  const assistantPresent = useAssistantPresence();
  const buyerMessage = useAssistantBuyerMessage();
  const choiceLocked = lockedOverride ?? share?.choiceLockedAt != null;
  // The buyer's own confirmation (#2910) closes the choice through the same lock; *Open* clears both,
  // so once the seller has reopened it from here the confirmation is no longer said.
  const confirmedAt = choiceLocked && lockedOverride === null ? (share?.choiceConfirmedAt ?? null) : null;
  // The language the page opens in (#2759): the link's own once it has one, else the default for this
  // buyer. The buyer can switch on the page; this is only where it starts.
  const [language, setLanguage] = useState<string>(
    normalizeLanguage(share?.language) ?? normalizeLanguage(defaultLanguage) ?? "en"
  );
  // Where *Expires* starts (#2893): the link's own expiry once it has one; for a new link, now plus the
  // platform's default hours, rounded up to a full hour; else empty, no expiry. Taken once, when the
  // dialog opens, so the field does not move under the seller's cursor.
  const [initialExpiry] = useState(() =>
    share
      ? toLocalInputValue(share.expiresAt)
      : toLocalInputValue(defaultSaleShareExpiry(Date.now(), defaultExpiryHours))
  );
  // A language the page has no words in opens in English, which the seller is told rather than left
  // to find out from a buyer.
  const languageOptions = hasSaleShareLabels(language)
    ? SALE_SHARE_LANGUAGES
    : [language, ...SALE_SHARE_LANGUAGES];

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // A date and a time in the seller's own zone (#2893), sent as the exact instant: the browser is
    // the only place that zone is known, so the conversion happens here and the server stores what
    // it is given.
    const expiresAt = fromLocalInputValue(String(new FormData(e.currentTarget).get("expiresAt") ?? ""));
    setError(undefined);
    // With a link already in place the button saves its expiry; without one, or when the seller has
    // asked for a new address, it mints.
    const mint = !share || confirmRegenerate;
    startTransition(async () => {
      if (mint) {
        const result = await createSaleShareLinkAction(collectionId, saleId, expiresAt, language);
        if (result.status === "success") {
          setMinted(`${window.location.origin}/s/${result.token}`);
          setMintedExpiry(expiresAt || null);
          setConfirmRegenerate(false);
          setCopied(false);
          onChanged();
        } else setError(result.message);
        return;
      }
      const result = await setSaleShareOptionsAction(collectionId, saleId, expiresAt, language);
      if (result.status === "success") {
        onChanged();
        onClose();
      } else setError(result.message);
    });
  }

  // The address as the buyer would type it, built from the origin the seller is already looking at —
  // by construction the right one — and from the token the sale carries, so it survives this dialog
  // being closed and reopened. `minted` leads only because it lands a moment sooner.
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const link = minted ?? (share?.address.readable ? `${origin}/s/${share.address.token}` : null);
  const unreadable = !link && share && !share.address.readable ? share.address.reason : null;

  const savedExpiry = minted ? mintedExpiry : (share?.expiresAt ?? null);
  const writing = buyerMessage.handoff?.state === "running";
  const writeHint = assistantHint({ blockerCount: 0, present: assistantPresent, busy: false, act: "write to the buyer" });

  function writeOnColnect() {
    if (!link || !colnectMessage) return;
    buyerMessage.start({
      saleId,
      collectionId,
      orderUrl: colnectMessage.orderUrl,
      composeUrl: colnectMessage.composeUrl,
      // The expiry the link has as saved — not one typed into *Expires* and not saved yet, which the
      // buyer's page would not show.
      body: renderBuyerInvitation(invitationTemplates, {
        language,
        link,
        expiresAt: savedExpiry ? new Date(savedExpiry) : null,
        buyerName,
      }),
      label: buyerName ? `the buyer ${buyerName}` : "the buyer",
    });
  }

  function toggleLock() {
    setError(undefined);
    const next = !choiceLocked;
    startTransition(async () => {
      const result = await setSaleShareChoiceLockedAction(collectionId, saleId, next);
      if (result.status === "success") {
        setLockedOverride(next);
        onChanged();
      } else setError(result.message);
    });
  }

  function revoke() {
    setError(undefined);
    startTransition(async () => {
      const result = await revokeSaleShareLinkAction(collectionId, saleId);
      if (result.status === "success") {
        onChanged();
        onClose();
      } else setError(result.message);
    });
  }

  return (
    <DialogShell title="Ask the buyer" onClose={onClose} maxWidth="34rem">
      <form
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        onSubmit={submit}
      >
        <DialogBody>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
            <div style={STATUS_LINE}>
              <span style={pendingCount > 0 ? STATUS_CHIP : STATUS_CHIP_MUTED}>
                {pendingCount > 0
                  ? `${pendingCount} ${pendingCount === 1 ? "unit" : "units"} to pick`
                  : "Nothing to pick"}
              </span>
              <span>
                {pendingCount > 0
                  ? "The buyer chooses which copy they get."
                  : "Every unit already has its set."}
              </span>
              <InfoHint>
                {pendingCount > 0
                  ? `The page shows ${
                      pendingCount === 1 ? "the one unit" : `the ${pendingCount} units`
                    } nobody has chosen a set for, with photos of the copies, and nothing else about this sale or your collection.`
                  : "A link opens on a page saying there is nothing left to choose."}
              </InfoHint>
            </div>

            {(link || unreadable) && (
              <div>
                {link && (
                  <div style={LINK_ROW}>
                    <span style={LINK_TEXT} title={link}>
                      {link}
                    </span>
                    <button
                      type="button"
                      style={{ ...LINK_BUTTON, color: copied ? "var(--color-accent)" : LINK_BUTTON.color }}
                      onClick={() =>
                        navigator.clipboard?.writeText(link).then(
                          () => setCopied(true),
                          () => setCopied(false)
                        )
                      }
                    >
                      <Icon name={copied ? "check" : "copy"} size="sm" />
                      {copied ? "Copied" : "Copy"}
                    </button>
                    {/* The page as the buyer has it, in a tab of its own — the one way to check what
                        they are actually being asked, and it must not take the seller off the sale
                        they are working on. */}
                    <button
                      type="button"
                      style={LINK_BUTTON}
                      title="Open the page as the buyer sees it, in a new tab"
                      onClick={() => window.open(link, "_blank", "noopener,noreferrer")}
                    >
                      <Icon name="externalLink" size="sm" />
                      Open as buyer
                    </button>
                    {colnectMessage && (
                      <Tooltip
                        content={
                          writeHint ??
                          "Open a Colnect message to the buyer about this transaction, with the link and the invitation for the language chosen below — yours from Settings → Buyer messages, else the built-in one. Nothing is sent: you read it there and press Colnect's Submit."
                        }
                      >
                        <button
                          type="button"
                          style={{
                            ...LINK_BUTTON,
                            opacity: writeHint || writing ? 0.55 : 1,
                            cursor: writeHint || writing ? "default" : "pointer",
                          }}
                          disabled={writeHint !== null || writing}
                          onClick={writeOnColnect}
                        >
                          <Icon name="assistant" size="sm" />
                          {writing ? "Opening…" : "Write on Colnect"}
                        </button>
                      </Tooltip>
                    )}
                  </div>
                )}
                {buyerMessage.handoff?.message && buyerMessage.handoff.state !== "running" && (
                  <p
                    role="status"
                    style={{
                      ...HINT,
                      color:
                        buyerMessage.handoff.state === "error" ? "var(--color-error)" : HINT.color,
                    }}
                  >
                    {buyerMessage.handoff.message}
                  </p>
                )}
                <BuyerMessageHandoffNode message={buyerMessage} />
                {unreadable && <p style={UNREADABLE}>{UNREADABLE_MESSAGE[unreadable]}</p>}
                <ShareLinkVisitsLine
                  collectionId={collectionId}
                  kind="sale"
                  subjectId={saleId}
                  createdAt={share?.createdAt ?? null}
                  compact
                  style={{ marginTop: "0.375rem" }}
                />
              </div>
            )}

            {!share && !minted && (
              <ShareLinkVisitsLine
                collectionId={collectionId}
                kind="sale"
                subjectId={saleId}
                createdAt={null}
                compact
              />
            )}

            {(share || minted) && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.75rem",
                  paddingTop: "0.875rem",
                  borderTop: "1px solid var(--color-border)",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={FIELD_LABEL}>
                    Buyer&apos;s choice
                    <InfoHint>
                      Open: the buyer can pick and change copies until you lock it or mark the sale
                      packed. Locked: the buyer still sees what they picked but cannot change it. The
                      buyer can also lock it themselves by confirming the choice as final; Open
                      reopens it. Saved as soon as you click.
                    </InfoHint>
                  </div>
                  <p style={META}>
                    {confirmedAt
                      ? `Buyer confirmed the choice ${formatInstant(confirmedAt)}`
                      : choiceLocked
                        ? "Buyer sees the picks but can’t change them"
                        : "Buyer can still change picks"}
                  </p>
                </div>
                {/* A two-way switch rather than one *Lock choice* button: the state is what the
                    seller reads, and the button that changes it is the other half. */}
                <div role="group" aria-label="Buyer's choice" style={SEGMENTED}>
                  <button
                    type="button"
                    aria-pressed={!choiceLocked}
                    disabled={isPending}
                    onClick={() => choiceLocked && toggleLock()}
                    style={segment(!choiceLocked, "open", isPending)}
                  >
                    <Icon name="unlocked" size="sm" />
                    Open
                  </button>
                  <button
                    type="button"
                    aria-pressed={choiceLocked}
                    disabled={isPending}
                    onClick={() => !choiceLocked && toggleLock()}
                    style={{
                      ...segment(choiceLocked, "locked", isPending),
                      borderLeft: "1px solid var(--color-border-strong)",
                    }}
                  >
                    <Icon name="locked" size="sm" />
                    Locked
                  </button>
                </div>
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.875rem" }}>
              <div>
                <LabelWithError htmlFor="sale-share-language">
                  Language{" "}
                  <InfoHint>
                    The language the page opens in. It starts on the language of the buyer contact when
                    the sale has a buyer with one, and the buyer can switch it on the page.
                  </InfoHint>
                </LabelWithError>
                <select
                  id="sale-share-language"
                  value={language}
                  disabled={isPending}
                  onChange={(e) => setLanguage(e.target.value)}
                  style={INPUT_STYLE}
                >
                  {languageOptions.map((code) => (
                    <option key={code} value={code}>
                      {languageLabel(code)}
                    </option>
                  ))}
                </select>
                {!hasSaleShareLabels(language) && (
                  <p style={{ ...HINT, color: "var(--color-warning)" }}>
                    No translation yet — opens in English
                  </p>
                )}
              </div>

              <div>
                <LabelWithError htmlFor="sale-share-expires">
                  Expires <span style={{ fontWeight: 400, color: "var(--color-text-muted)" }}>(optional)</span>{" "}
                  <InfoHint>
                    The buyer’s page counts down to this date and time (your time zone). Once it
                    passes, the link still opens but the choice is locked, as if you had locked it.
                    A new link starts from the platform’s default (its settings), if it has one. Left
                    blank, the choice stays open until you lock it or mark the sale packed — the page
                    then shows the picks and says the copies are settled.
                  </InfoHint>
                </LabelWithError>
                <input
                  id="sale-share-expires"
                  name="expiresAt"
                  type="datetime-local"
                  defaultValue={initialExpiry}
                  disabled={isPending}
                  style={INPUT_STYLE}
                />
              </div>
            </div>

            {confirmRegenerate && (
              <p style={WARNING}>
                <Icon name="warning" size="sm" style={{ marginTop: "0.125rem" }} />
                A new link stops the old one working. The buyer will need the new address.
              </p>
            )}
          </div>
        </DialogBody>

        <DialogActions
          actionLabel={
            isPending
              ? "Working…"
              : minted
                ? "Done"
                : share
                  ? confirmRegenerate
                    ? "Generate new link"
                    : "Save"
                  : "Generate link"
          }
          disabled={isPending}
          cancelDisabled={isPending}
          cancelLabel={minted ? "Close" : "Cancel"}
          error={error}
          onCancel={onClose}
          // `Done` on a minted link closes rather than submitting again — there is nothing left to
          // save, and pressing it a second time must not mint a third address.
          onAction={minted ? onClose : undefined}
          leading={
            share && !minted ? (
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <DialogSecondaryButton
                  type="button"
                  disabled={isPending}
                  onClick={() => setConfirmRegenerate(true)}
                >
                  New link
                </DialogSecondaryButton>
                <DialogDestructiveButton type="button" disabled={isPending} onClick={revoke}>
                  Withdraw
                </DialogDestructiveButton>
              </div>
            ) : undefined
          }
        />
      </form>
    </DialogShell>
  );
}
