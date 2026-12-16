"use client";

import { useState, useTransition } from "react";
import {
  DialogShell,
  DialogBody,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
} from "@/app/dialog-shell";
import { acceptCertificateReadAction } from "@/app/actions/ai-suggestions";
import type { CopyCertificateDetails } from "@/lib/certificate-details";
import {
  CERTIFICATE_FIELDS,
  CERTIFICATE_FIELD_LABELS,
  MAX_CERTIFICATE_BYTES,
  certificateFileKind,
  certificateValueLabel,
  defaultTickedFields,
  proposedValue,
  type CertificateField,
  type CertificateProposal,
  type CertificateStatusOption,
} from "@/lib/ai-suggestions/certificate-read-rules";

// **Read certificate** (#3270; ADR-0089 §14): the collector picks a photo or a PDF of the copy's
// certificate, the AI reads it into a proposal, and each value is shown beside what the copy holds
// now — with, for a PDF, the page and passage it was read from. Only the ticked fields are written,
// and only on *Accept*; *Cancel* writes nothing. The file is sent to the provider and not kept.

const AI_MARK: React.CSSProperties = { color: "var(--color-tag-violet)", fontWeight: 600 };
const MUTED: React.CSSProperties = { color: "var(--color-text-muted)" };
const ACCEPT_TYPES = "image/jpeg,image/png,image/webp,image/gif,application/pdf";

export interface CertificateReadDialogProps {
  collectionId: string;
  itemId: string;
  statuses: CertificateStatusOption[];
  current: { statusId: string | null; details: CopyCertificateDetails };
  onClose: () => void;
  onSaved: () => void;
}

export function CertificateReadDialog({
  collectionId,
  itemId,
  statuses,
  current,
  onClose,
  onSaved,
}: CertificateReadDialogProps) {
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [proposal, setProposal] = useState<CertificateProposal | null>(null);
  const [ticked, setTicked] = useState<CertificateField[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [isSaving, startSaving] = useTransition();
  const busy = reading || isSaving;

  const pick = (picked: File | null) => {
    setError(undefined);
    setProposal(null);
    if (!picked) return setFile(null);
    if (!certificateFileKind(picked.type)) {
      setFile(null);
      return setError("Choose a photo (JPEG, PNG, WebP) or a PDF of the certificate.");
    }
    if (picked.size > MAX_CERTIFICATE_BYTES) {
      setFile(null);
      return setError("The file is larger than 10 MB.");
    }
    setFile(picked);
  };

  const read = async () => {
    if (!file) return;
    setReading(true);
    setError(undefined);
    try {
      const body = new FormData();
      body.set("file", file);
      const res = await fetch(`/api/collections/${collectionId}/items/${itemId}/certificate-read`, {
        method: "POST",
        body,
      });
      const json = (await res.json().catch(() => ({}))) as { proposal?: CertificateProposal; error?: string };
      if (!res.ok || !json.proposal) {
        setError(json.error ?? "The certificate could not be read.");
        return;
      }
      setProposal(json.proposal);
      setTicked(defaultTickedFields(json.proposal, current));
    } catch {
      setError("The certificate could not be read.");
    } finally {
      setReading(false);
    }
  };

  const accept = () => {
    if (!proposal) return;
    startSaving(async () => {
      const result = await acceptCertificateReadAction(collectionId, itemId, proposal, ticked);
      if (result.status === "error") return setError(result.message);
      onSaved();
    });
  };

  const toggle = (field: CertificateField) =>
    setTicked((prev) => (prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field]));

  const currentOf = (field: CertificateField) =>
    field === "status" ? current.statusId : current.details[field];

  return (
    <DialogShell title="Read certificate" onClose={busy ? () => {} : onClose} maxWidth="40rem">
      <DialogBody>
        <p style={{ ...MUTED, marginTop: 0, fontSize: "0.85rem" }}>
          The photo or PDF is sent to the AI provider with your certificate kinds&apos; names, read once and not
          kept. Nothing is saved until you accept.
        </p>
        <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
          <span style={{ fontWeight: 600 }}>Certificate file</span>
          <input
            type="file"
            accept={ACCEPT_TYPES}
            disabled={busy}
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
            aria-label="Certificate photo or PDF"
          />
        </label>

        {reading && <p style={MUTED}>Reading the certificate…</p>}

        {proposal && (
          <table style={{ width: "100%", borderCollapse: "collapse", marginTop: "0.75rem", fontSize: "0.9rem" }}>
            <thead>
              <tr style={{ textAlign: "left", ...MUTED, fontSize: "0.75rem" }}>
                <th style={{ width: "1.75rem" }} />
                <th>Field</th>
                <th>Now</th>
                <th>
                  <span style={AI_MARK}>✦</span> Read
                </th>
              </tr>
            </thead>
            <tbody>
              {CERTIFICATE_FIELDS.map((field) => {
                const value = proposedValue(proposal, field);
                const sources = proposal.sources[field] ?? [];
                const unmatched = field === "status" && value === null ? proposal.statusText : null;
                return (
                  <tr key={field} style={{ borderTop: "1px solid var(--color-border)", verticalAlign: "top" }}>
                    <td style={{ padding: "0.4rem 0" }}>
                      <input
                        type="checkbox"
                        checked={ticked.includes(field)}
                        disabled={busy || value === null}
                        onChange={() => toggle(field)}
                        aria-label={`Accept ${CERTIFICATE_FIELD_LABELS[field]}`}
                      />
                    </td>
                    <td style={{ padding: "0.4rem 0.5rem 0.4rem 0" }}>{CERTIFICATE_FIELD_LABELS[field]}</td>
                    <td style={{ padding: "0.4rem 0.5rem 0.4rem 0", ...MUTED }}>
                      {certificateValueLabel(field, currentOf(field), statuses)}
                    </td>
                    <td style={{ padding: "0.4rem 0" }}>
                      {value !== null ? (
                        certificateValueLabel(field, value, statuses)
                      ) : unmatched ? (
                        <span style={MUTED}>
                          “{unmatched}” — not one of your certificate kinds
                        </span>
                      ) : (
                        <span style={MUTED}>Not found</span>
                      )}
                      {sources.map((s, i) => (
                        <div key={i} style={{ ...MUTED, fontSize: "0.75rem", marginTop: "0.15rem" }}>
                          {s.page !== null ? `p. ${s.page}: ` : ""}“{s.text}”
                        </div>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </DialogBody>
      <DialogFooter error={error}>
        <DialogSecondaryButton onClick={onClose} disabled={busy}>
          Cancel
        </DialogSecondaryButton>
        {proposal ? (
          <DialogPrimaryButton type="button" onClick={accept} disabled={busy || ticked.length === 0}>
            {isSaving ? "Saving…" : "Accept"}
          </DialogPrimaryButton>
        ) : (
          <DialogPrimaryButton type="button" onClick={read} disabled={busy || !file}>
            {reading ? "Reading…" : "✦ Read"}
          </DialogPrimaryButton>
        )}
      </DialogFooter>
    </DialogShell>
  );
}
