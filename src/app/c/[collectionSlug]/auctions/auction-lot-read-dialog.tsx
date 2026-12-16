"use client";

import { useState, useTransition } from "react";
import {
  DialogShell,
  DialogBody,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
} from "@/app/dialog-shell";
import { CatalogNumberChip } from "@/app/c/[collectionSlug]/shared/catalog-number-chip";
import { STAMP_SECONDARY_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { TextArea } from "@/app/c/[collectionSlug]/shared/text-input";
import type { LotReadProposal } from "@/lib/ai-suggestions/lot-ai";

// **Read lot** in the app (#3266; ADR-0089 §11): the lot's description and photos, given here by the
// collector — pasted from the listing, pictures saved from it — read by the AI into proposed lines.
// The capture window offers the same read straight from the marketplace page; this is the way for a
// lot captured earlier, or added by hand. Nothing is written until **Save lines**; the pictures and
// the text are sent for the read and kept nowhere.

const MAX_PHOTOS = 6;

const LABEL: React.CSSProperties = {
  display: "block",
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "var(--color-text-secondary)",
  margin: "0 0 0.25rem",
};

const NOTE: React.CSSProperties = {
  margin: "0.375rem 0 0",
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
  lineHeight: 1.4,
};

const AI_MARK: React.CSSProperties = { color: "var(--color-tag-violet)", fontWeight: 600 };

function Figure({ label, allIn, bid, currency }: { label: string; allIn: string; bid: string | null; currency: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.125rem", minWidth: "7rem" }}>
      <span style={{ fontSize: "0.6875rem", textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--color-text-muted)" }}>
        {label}
      </span>
      <span style={{ fontSize: "0.875rem", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
        {allIn} {currency}
      </span>
      <span style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>
        {bid === null ? "fees take it all" : `bid ${bid}`}
      </span>
    </div>
  );
}

export function AuctionLotReadDialog({
  collectionId,
  lotId,
  lotName,
  onClose,
  onSaved,
}: {
  collectionId: string;
  lotId: string;
  lotName: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [reading, setReading] = useState(false);
  const [proposal, setProposal] = useState<LotReadProposal | null>(null);
  /** Lines left out by the collector, by their place in the proposal. */
  const [left, setLeft] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | undefined>();
  const [saving, startSaving] = useTransition();

  function addPhotos(files: readonly File[]) {
    const pictures = files.filter((f) => f.type.startsWith("image/"));
    if (pictures.length === 0) return;
    setPhotos((current) => [...current, ...pictures].slice(0, MAX_PHOTOS));
  }

  async function read() {
    setError(undefined);
    setReading(true);
    const form = new FormData();
    form.set("description", description);
    for (const photo of photos) form.append("photos", photo);
    try {
      const res = await fetch(
        `/api/collections/${encodeURIComponent(collectionId)}/auctions/lots/${encodeURIComponent(lotId)}/read`,
        { method: "POST", body: form }
      );
      const body = (await res.json().catch(() => ({}))) as LotReadProposal & { error?: string };
      if (!res.ok) setError(body.error ?? `The read failed (HTTP ${res.status}).`);
      else {
        setProposal(body);
        setLeft(new Set());
      }
    } catch {
      setError("The instance could not be reached.");
    } finally {
      setReading(false);
    }
  }

  const kept = proposal ? proposal.lines.filter((_, i) => !left.has(i)) : [];

  function save() {
    if (!proposal) return;
    setError(undefined);
    startSaving(async () => {
      const { saveAuctionLotReadLinesAction } = await import("@/app/actions/auctions");
      const result = await saveAuctionLotReadLinesAction(
        collectionId,
        lotId,
        kept.map((l) => ({ stampId: l.stampId, conditionIds: l.conditionIds, quantity: l.quantity }))
      );
      if (result.status === "error") setError(result.message);
      else onSaved();
    });
  }

  return (
    <DialogShell title="Read lot" onClose={onClose} maxWidth="48rem" zIndexBase={120}>
      <DialogBody>
        {!proposal && (
          <>
            <p style={{ margin: "0 0 0.75rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
              <span style={AI_MARK}>✦</span> The AI reads <strong>{lotName}</strong> from its description and photos and
              proposes what it holds, from your catalogue. Nothing is saved until you press Save lines; the text and
              the pictures are sent for the read and not kept.
            </p>
            <label htmlFor="lot-read-description" style={LABEL}>
              Description, as the listing says it
            </label>
            <TextArea
              id="lot-read-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData.files);
                if (files.length > 0) {
                  e.preventDefault();
                  addPhotos(files);
                }
              }}
              rows={6}
              data-autofocus-select
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "0.5rem",
                border: "1px solid var(--color-border-strong)",
                borderRadius: "0.375rem",
                fontSize: "0.8125rem",
                fontFamily: "inherit",
                resize: "vertical",
              }}
            />
            <div style={{ marginTop: "0.75rem" }}>
              <label htmlFor="lot-read-photos" style={LABEL}>
                Photos ({photos.length} of at most {MAX_PHOTOS}) — pick them, or paste a picture into the description
              </label>
              <input
                id="lot-read-photos"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                disabled={photos.length >= MAX_PHOTOS}
                onChange={(e) => {
                  addPhotos(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
                style={{ fontSize: "0.8125rem" }}
              />
              {photos.length > 0 && (
                <ul style={{ margin: "0.5rem 0 0", padding: 0, listStyle: "none", display: "flex", flexWrap: "wrap", gap: "0.375rem" }}>
                  {photos.map((photo, i) => (
                    <li
                      key={`${photo.name}-${i}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.25rem",
                        padding: "0.125rem 0.375rem",
                        border: "1px solid var(--color-border)",
                        borderRadius: "0.375rem",
                        fontSize: "0.75rem",
                      }}
                    >
                      {photo.name || `Picture ${i + 1}`}
                      <button
                        type="button"
                        aria-label={`Remove ${photo.name || `picture ${i + 1}`}`}
                        onClick={() => setPhotos((current) => current.filter((_, j) => j !== i))}
                        style={{ border: "none", background: "none", cursor: "pointer", color: "var(--color-text-muted)" }}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {reading && <p style={NOTE}>Reading the lot… this can take up to a minute.</p>}
          </>
        )}

        {proposal && (
          <>
            {proposal.readout && (
              <p style={{ margin: "0 0 0.75rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
                <span style={AI_MARK}>✦</span> {proposal.readout}
              </p>
            )}
            {proposal.photosDropped && (
              <p style={NOTE}>The photos could not be fetched; the read went by the description alone.</p>
            )}
            {proposal.lines.length === 0 ? (
              <p style={{ fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
                Nothing in your catalogue fits what the lot holds. Describe it by hand.
              </p>
            ) : (
              <ul
                style={{
                  margin: 0,
                  padding: 0,
                  listStyle: "none",
                  border: "1px solid var(--color-border)",
                  borderRadius: "0.5rem",
                  maxHeight: "22rem",
                  overflowY: "auto",
                }}
              >
                {proposal.lines.map((line, i) => {
                  const off = left.has(i);
                  return (
                    <li
                      key={`${line.stampId}-${i}`}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1.5rem 1fr 5rem 3rem",
                        gap: "0.5rem",
                        alignItems: "start",
                        padding: "0.5rem 0.75rem",
                        borderBottom: i === proposal.lines.length - 1 ? undefined : "1px solid var(--color-border)",
                        opacity: off ? 0.5 : 1,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={!off}
                        aria-label="Keep this line"
                        onChange={() =>
                          setLeft((current) => {
                            const next = new Set(current);
                            if (next.has(i)) next.delete(i);
                            else next.add(i);
                            return next;
                          })
                        }
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.3rem" }}>
                          {line.catalogNumbers.map((label) => (
                            <CatalogNumberChip key={label} label={label} style={STAMP_SECONDARY_CHIP} />
                          ))}
                          <span style={{ fontSize: "0.8125rem" }}>{line.stampName ?? ""}</span>
                        </div>
                        <div style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>
                          {[line.issue, line.year].filter((p) => p !== null && p !== "").join(" · ")}
                        </div>
                        {line.goals.map((goal) => (
                          <div key={goal.goalName} style={{ fontSize: "0.6875rem", color: "var(--color-success)" }}>
                            ◎ {goal.goalName}: {goal.headline}
                          </div>
                        ))}
                        {line.note && <div style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>{line.note}</div>}
                      </div>
                      <span
                        style={{
                          fontSize: "0.8125rem",
                          color: line.conditionIds.length === 1 ? "var(--color-text-secondary)" : "var(--color-warning)",
                        }}
                      >
                        {line.conditionLabel}
                      </span>
                      <span style={{ fontSize: "0.8125rem", fontWeight: 500, textAlign: "right" }}>×{line.quantity}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            {proposal.dropped > 0 && (
              <p style={NOTE}>
                {proposal.dropped === 1 ? "One line" : `${proposal.dropped} lines`} the read named could not be checked
                against your catalogue and {proposal.dropped === 1 ? "is" : "are"} left out.
              </p>
            )}
            {proposal.recommendation && (
              <div style={{ marginTop: "0.75rem" }}>
                <div style={LABEL}>Recommended for every line read, all-in</div>
                <div style={{ display: "flex", gap: "1.5rem", flexWrap: "wrap" }}>
                  <Figure label="Floor" {...proposal.recommendation.floor} currency={proposal.recommendation.currency} />
                  <Figure label="Fair" {...proposal.recommendation.fair} currency={proposal.recommendation.currency} />
                  <Figure label="Walk away" {...proposal.recommendation.walkAway} currency={proposal.recommendation.currency} />
                </div>
              </div>
            )}
            {proposal.existingLines > 0 && kept.length > 0 && (
              <p style={NOTE}>
                Save lines replaces the {proposal.existingLines === 1 ? "line" : `${proposal.existingLines} lines`} the lot
                has now.
              </p>
            )}
          </>
        )}
      </DialogBody>
      <DialogFooter error={error}>
        <DialogSecondaryButton onClick={onClose}>Cancel</DialogSecondaryButton>
        {!proposal ? (
          <DialogPrimaryButton
            type="button"
            disabled={reading || (description.trim() === "" && photos.length === 0)}
            onClick={() => void read()}
          >
            {reading ? "Reading…" : "✦ Read lot"}
          </DialogPrimaryButton>
        ) : (
          <DialogPrimaryButton type="button" disabled={saving || kept.length === 0} onClick={save}>
            {saving ? "Saving…" : `Save ${kept.length === 1 ? "line" : `${kept.length} lines`}`}
          </DialogPrimaryButton>
        )}
      </DialogFooter>
    </DialogShell>
  );
}
