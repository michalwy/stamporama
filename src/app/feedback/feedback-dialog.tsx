"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { baseBtn } from "@/app/button-style";
import { formControl, multiLineFormControl } from "@/app/control-style";
import { DialogActions, DialogBody, DialogShell } from "@/app/dialog-shell";
import { useToast } from "@/app/toast-provider";
import { TextArea, TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import {
  FEEDBACK_CONTACT_MAX,
  FEEDBACK_KINDS,
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_SHARED_PAGE_HEADER,
  type FeedbackKind,
} from "@/lib/feedback-rules";
import { refusedSentence, type FeedbackLabels } from "@/lib/feedback-labels";
import type { FeedbackPlace, FeedbackServerAdds } from "@/lib/feedback-sent-along";
import {
  FEEDBACK_ATTACHMENT_ACCEPT,
  MAX_FEEDBACK_ATTACHMENTS,
  checkFeedbackFiles,
  looksLikeFeedbackPicture,
} from "@/lib/feedback-attachment-rules";
import { formatAttachmentSize } from "@/lib/conversation-attachment-rules";
import { Icon } from "@/app/icons";
import { THUMB_OBJECT_FIT } from "@/app/photo-viewer";
import { collectFeedbackContext } from "./feedback-context";
import { SentAlong } from "./sent-along";

// The feedback dialog (#2720), for both places it is opened from: *Send feedback* in a collection's
// sidebar, signed in, and *Report a problem* at the foot of a page shared with a customer. The only
// differences are the words (that name, the shared page's language, what rides along) and the optional
// contact field, which is offered only to somebody who has no account to be reached through.
//
// **Pictures go with it** (#2727): up to five PNG, JPEG or WebP images of 10 MB each and 20 MB together,
// picked or — the case that matters most — pasted as a screenshot anywhere in the dialog. They are checked
// here by count, size and declared type so a mistake is said at once; the server reads the bytes again.
//
// **A refusal loses nothing** (#3642): it is said in the open dialog, and the text and pictures stay.

/** Wider than the shell's default: the form is one column, and the values of what is sent along need room. */
const DIALOG_WIDTH = "44rem";

/** What a report about an earlier one begins with. */
export interface FeedbackDraft {
  kind: FeedbackKind;
  message: string;
}

/** A picture chosen for the report, with the address its preview is drawn from. */
interface ChosenPicture {
  key: number;
  file: File;
  /** The name it is sent under: a pasted picture may have none. */
  name: string;
  preview: string;
}

const field: CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
  fontSize: "0.875rem",
};

const label: CSSProperties = {
  display: "block",
  margin: "0 0 0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-secondary)",
};

export function FeedbackDialog({
  labels,
  place,
  adds,
  initial,
  onSent,
  onClose,
}: {
  labels: FeedbackLabels;
  place: FeedbackPlace;
  /** What the server adds to the report, shown before it is sent. */
  adds: FeedbackServerAdds;
  /** What the form begins with, for a report about an earlier one (#3640). */
  initial?: FeedbackDraft;
  onSent?: () => void;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [kind, setKind] = useState<FeedbackKind>(initial?.kind ?? "problem");
  const [message, setMessage] = useState(initial?.message ?? "");
  const [contact, setContact] = useState("");
  const [website, setWebsite] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pictures, setPictures] = useState<ChosenPicture[]>([]);
  // Gathered once, as the dialog opens, so what it shows is what it sends.
  const [context] = useState(collectFeedbackContext);
  // Somebody signed in is reached through their account, and the server keeps no contact of theirs.
  const askContact = adds.account === null;
  const nextKey = useRef(0);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const previews = useRef<string[]>([]);

  // Every preview address is released when the dialog goes.
  useEffect(() => () => previews.current.forEach((url) => URL.revokeObjectURL(url)), []);

  // One types on after what is filled in: the shell gives the field its focus, which keeps the caret.
  useEffect(() => {
    const field = messageField.current;
    field?.setSelectionRange(field.value.length, field.value.length);
  }, []);

  function addPictures(files: readonly File[]) {
    if (files.length === 0) return;
    if (files.some((file) => !looksLikeFeedbackPicture(file.type))) {
      setError(labels.pictureRefused.type);
      return;
    }
    const checked = checkFeedbackFiles([...pictures.map((picture) => picture.file), ...files]);
    if (!checked.ok) {
      setError(labels.pictureRefused[checked.problem]);
      return;
    }
    setError(null);
    const added = files.map((file) => {
      const preview = URL.createObjectURL(file);
      previews.current.push(preview);
      return { key: nextKey.current++, file, name: file.name || "screenshot.png", preview };
    });
    setPictures((current) => [...current, ...added]);
  }

  function removePicture(key: number) {
    setPictures((current) => current.filter((picture) => picture.key !== key));
  }

  async function submit() {
    if (pending || message.trim().length === 0) return;
    setPending(true);
    setError(null);
    const report = {
      kind,
      message,
      contact: askContact ? contact : undefined,
      collectionSlug: adds.collection?.slug,
      website,
      ...context,
    };
    let body: BodyInit;
    // A shared page's dialog says so up front, so the server can refuse anyone else unread (#2746), and
    // which page it is, so whatever is in front of the server can tell without the body too (#3632).
    const headers: Record<string, string> = place === "shared"
      ? { [FEEDBACK_SHARED_PAGE_HEADER]: window.location.pathname }
      : {};
    if (pictures.length > 0) {
      const form = new FormData();
      form.append("report", JSON.stringify(report));
      for (const picture of pictures) form.append("file", picture.file, picture.name);
      body = form;
    } else {
      headers["content-type"] = "application/json";
      body = JSON.stringify(report);
    }
    try {
      const response = await fetch("/api/feedback", { method: "POST", headers, body });
      if (response.ok) {
        // Only a signed-in sender is told which report it is, and only inside the app is there a screen
        // to follow it on (#3640). Anywhere else the number is told this once, so it stays (#3687).
        const { id, number } = (await response.json().catch(() => ({}))) as { id?: unknown; number?: unknown };
        const report =
          place === "app" && adds.collection && typeof id === "string"
            ? { href: `/c/${adds.collection.slug}/feedback/${id}`, linkLabel: "See your report" }
            : { untilClosed: typeof number === "string" };
        toast({ message: typeof number === "string" ? `${labels.sent}. ${labels.number}: ${number}` : labels.sent, ...report });
        onSent?.();
        onClose();
        return;
      }
      const refusal = (await response.json().catch(() => null)) as { problem?: unknown } | null;
      setError(refusedSentence(labels, response.status, refusal?.problem));
    } catch {
      setError(labels.failed);
    }
    setPending(false);
  }

  // Portalled to <body> (#2725): the sidebar that opens it is `position: sticky`, its own stacking
  // context, so drawn in place the shell's z-index ranked it only within the sidebar and the stamp
  // cards of the main column painted over it. Only ever drawn once opened, so `document` exists.
  return createPortal(
    <DialogShell title={labels.entry[place]} onClose={onClose} maxWidth={DIALOG_WIDTH} dismissable={!pending}>
      <form
        // Fills the panel, so the fields scroll between the header and the buttons, which stay in view.
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        onPaste={(event) => {
          // A screenshot pasted anywhere in the dialog — the message field included — is attached.
          const files = Array.from(event.clipboardData.files);
          if (files.length === 0 || pending) return;
          if (!event.clipboardData.types.includes("text/plain")) event.preventDefault();
          addPictures(files);
        }}
      >
        <DialogBody>
          <div role="radiogroup" aria-label={labels.entry[place]} style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem" }}>
            {FEEDBACK_KINDS.map((option) => {
              const chosen = option === kind;
              return (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={chosen}
                  onClick={() => setKind(option)}
                  style={{
                    ...baseBtn,
                    cursor: "pointer",
                    background: chosen ? "var(--color-accent-soft)" : "transparent",
                    color: chosen ? "var(--color-accent)" : "var(--color-text-secondary)",
                    border: `1px solid ${chosen ? "var(--color-accent-border)" : "var(--color-border-strong)"}`,
                  }}
                >
                  {labels.kind[option]}
                </button>
              );
            })}
          </div>

          <label htmlFor="feedback-message" style={label}>
            {labels.message}
          </label>
          <TextArea
            ref={messageField}
            id="feedback-message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder={labels.messagePlaceholder}
            maxLength={FEEDBACK_MESSAGE_MAX}
            rows={7}
            data-autofocus=""
            style={{
              ...field,
              ...multiLineFormControl,
              padding: "0.5rem 0.625rem",
              minHeight: "9rem",
              resize: "vertical",
              fontFamily: "inherit",
              lineHeight: 1.5,
            }}
          />

          {askContact && (
            <div style={{ marginTop: "1rem" }}>
              <label htmlFor="feedback-contact" style={label}>
                {labels.contact}
              </label>
              <TextInput
                id="feedback-contact"
                value={contact}
                onChange={(event) => setContact(event.target.value)}
                placeholder={labels.contactPlaceholder}
                maxLength={FEEDBACK_CONTACT_MAX}
                autoComplete="email"
                style={field}
              />
            </div>
          )}

          <Pictures
            labels={labels}
            pictures={pictures}
            disabled={pending}
            onAdd={addPictures}
            onRemove={removePicture}
          />

          {/* Never seen and never reached by a person; a script that fills every field fills it,
              and the server then stores nothing. */}
          <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: "1px", height: "1px", overflow: "hidden" }}>
            <TextInput
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(event) => setWebsite(event.target.value)}
            />
          </div>

          <SentAlong
            labels={labels}
            place={place}
            adds={adds}
            context={context}
            pictures={pictures.map((picture) => `${picture.name} (${formatAttachmentSize(picture.file.size)})`)}
          />
        </DialogBody>
        <DialogActions
          actionLabel={pending ? labels.sending : labels.send}
          cancelLabel={labels.cancel}
          disabled={pending || message.trim().length === 0}
          cancelDisabled={pending}
          onCancel={onClose}
          error={error}
        />
      </form>
    </DialogShell>,
    document.body
  );
}

/** The pictures chosen so far, each with its remove button, and the button that picks more. */
function Pictures({
  labels,
  pictures,
  disabled,
  onAdd,
  onRemove,
}: {
  labels: FeedbackLabels;
  pictures: readonly ChosenPicture[];
  disabled: boolean;
  onAdd: (files: readonly File[]) => void;
  onRemove: (key: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div style={{ marginTop: "1rem" }}>
      {pictures.length > 0 && (
        <ul style={{ listStyle: "none", margin: "0 0 0.5rem", padding: 0, display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
          {pictures.map((picture) => (
            <li
              key={picture.key}
              style={{
                position: "relative",
                width: "6rem",
                border: "1px solid var(--color-border)",
                borderRadius: "0.375rem",
                overflow: "hidden",
                background: "var(--color-bg-muted)",
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of a chosen file */}
              <img src={picture.preview} alt={picture.name} style={{ display: "block", width: "100%", height: "4.5rem", objectFit: THUMB_OBJECT_FIT }} />
              <div style={{ padding: "0.125rem 0.375rem", fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>
                {formatAttachmentSize(picture.file.size)}
              </div>
              <button
                type="button"
                onClick={() => onRemove(picture.key)}
                disabled={disabled}
                aria-label={`${labels.removePicture} ${picture.name}`}
                style={{
                  position: "absolute",
                  top: "0.25rem",
                  right: "0.25rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: "1.5rem",
                  height: "1.5rem",
                  padding: 0,
                  border: "1px solid var(--color-border-strong)",
                  borderRadius: "999px",
                  background: "var(--color-bg-elevated)",
                  color: "var(--color-text-secondary)",
                  cursor: "pointer",
                }}
              >
                <Icon name="close" size="sm" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={disabled || pictures.length >= MAX_FEEDBACK_ATTACHMENTS}
          style={{
            ...baseBtn,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: "0.375rem",
            background: "transparent",
            color: "var(--color-text-secondary)",
            border: "1px solid var(--color-border-strong)",
          }}
        >
          <Icon name="attachment" size="sm" />
          {labels.attach}
        </button>
        <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>{labels.attachHint}</span>
      </div>
      <input
        ref={input}
        type="file"
        accept={FEEDBACK_ATTACHMENT_ACCEPT}
        multiple
        hidden
        onChange={(event) => {
          onAdd(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
    </div>
  );
}
