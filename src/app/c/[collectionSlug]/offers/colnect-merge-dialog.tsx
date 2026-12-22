"use client";

import { useEffect, useState, useTransition } from "react";
import type { ColnectMergeCandidate } from "@/lib/offers/merge";
import { formatEntityNo } from "@/lib/quick-jump";
import { DialogActions, DialogShell } from "@/app/dialog-shell";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { OfferStateChip } from "./offer-badges";
import { useInvalidateOffers } from "./use-offers-query";

// **Same Colnect ID · N offers** and its **Merge…** window (#3073; the owner's decision of 2026-12-12,
// revising #3055's "Colnect ID taken by #N" / "Join #N"). Colnect takes one offer per item and
// condition, so offers that head for the same entry are merged into one — and *which* one is the
// owner's to pick: no offer of the group is singled out on its row. The chip says the count only (the
// owner: a list of numbers would grow with the group); the numbers are in its hover and in the window.

/** The chip's neutral colours: it says something about a group, not a fault of this offer. */
export const SHARED_CHIP: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  fontSize: "0.75rem",
  fontWeight: 600,
  padding: "0.0625rem 0.5rem",
  borderRadius: "999px",
  border: "1px solid var(--color-info-border)",
  background: "var(--color-info-soft)",
  color: "var(--color-info)",
  whiteSpace: "nowrap",
  lineHeight: 1.4,
};

const ACTION: React.CSSProperties = {
  ...SHARED_CHIP,
  color: "var(--color-accent)",
  background: "none",
  borderColor: "var(--color-accent)",
  cursor: "pointer",
  font: "inherit",
  fontSize: "0.75rem",
  fontWeight: 600,
};

const CELL: React.CSSProperties = {
  padding: "0.5rem 0.625rem",
  borderBottom: "1px solid var(--color-border)",
  textAlign: "left",
  verticalAlign: "middle",
  fontSize: "0.8125rem",
};

const HEAD: React.CSSProperties = {
  ...CELL,
  fontSize: "0.6875rem",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--color-text-muted)",
  fontWeight: 600,
};

/** *Merge…*: opens the window over the group `offerId` belongs to. `onMerged` gets the kept offer. */
export function MergeOffersButton({
  collectionId,
  offerId,
  onMerged,
}: {
  collectionId: string;
  offerId: string;
  onMerged?: (keptOfferId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip content="See every offer on this Colnect item and condition, and merge them into the one you keep.">
        <button type="button" onClick={() => setOpen(true)} style={ACTION}>
          Merge…
        </button>
      </Tooltip>
      {open && (
        <MergeOffersDialog
          collectionId={collectionId}
          offerId={offerId}
          onClose={() => setOpen(false)}
          onMerged={(kept) => {
            setOpen(false);
            onMerged?.(kept);
          }}
        />
      )}
    </>
  );
}

export function MergeOffersDialog({
  collectionId,
  offerId,
  onClose,
  onMerged,
}: {
  collectionId: string;
  offerId: string;
  onClose: () => void;
  onMerged: (keptOfferId: string) => void;
}) {
  const [offers, setOffers] = useState<ColnectMergeCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keep, setKeep] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const { invalidateAll } = useInvalidateOffers();

  useEffect(() => {
    let live = true;
    void (async () => {
      const { getColnectMergeGroupAction } = await import("@/app/actions/offers");
      const r = await getColnectMergeGroupAction(collectionId, offerId);
      if (!live) return;
      if (r.status === "error") {
        setError(r.message);
        return;
      }
      setOffers(r.offers);
      // An offer already on Colnect is the natural one to keep — preselected, still the owner's pick.
      setKeep((r.offers.find((o) => o.posted) ?? r.offers[0])?.offerId ?? null);
    })();
    return () => {
      live = false;
    };
  }, [collectionId, offerId]);

  const kept = offers?.find((o) => o.offerId === keep) ?? null;
  const others = offers?.filter((o) => o.offerId !== keep) ?? [];
  // An offer already on Colnect is never merged into another: it is up there.
  const stayingPosted = others.filter((o) => o.posted);

  const merge = () => {
    if (!kept) return;
    setError(null);
    startTransition(async () => {
      const { mergeOffersIntoAction } = await import("@/app/actions/offers");
      const r = await mergeOffersIntoAction(
        collectionId,
        kept.offerId,
        others.filter((o) => !o.posted).map((o) => o.offerId)
      );
      if (r.status === "error") {
        setError(r.message);
        return;
      }
      await invalidateAll(collectionId);
      onMerged(kept.offerId);
    });
  };

  return (
    <DialogShell title="Merge offers on the same Colnect item" onClose={onClose} maxWidth="56rem">
      <div style={{ padding: "1rem 1.5rem 1.25rem", overflowY: "auto", minHeight: 0, flex: 1 }}>
        <p style={{ margin: "0 0 0.75rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
          Colnect takes one offer per item and condition. Pick the offer to keep; the others&apos; sets move into
          it and the emptied offers are removed. The kept offer&apos;s title and price stay — price it again for
          what it now holds.
        </p>
        {!offers && !error && (
          <p style={{ color: "var(--color-text-muted)", fontSize: "0.8125rem" }}>Loading the offers…</p>
        )}
        {offers && offers.length < 2 && (
          <p style={{ color: "var(--color-text-muted)", fontSize: "0.8125rem" }}>
            No other offer heads for this Colnect item any more.
          </p>
        )}
        {offers && offers.length >= 2 && (
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead>
              <tr>
                <th style={HEAD}>Keep</th>
                <th style={HEAD} />
                <th style={HEAD}>Offer</th>
                <th style={HEAD}>Items</th>
                <th style={HEAD}>Copies</th>
                <th style={HEAD}>Price</th>
                <th style={HEAD}>Status</th>
              </tr>
            </thead>
            <tbody>
              {offers.map((o) => {
                const selected = o.offerId === keep;
                return (
                  <tr
                    key={o.offerId}
                    onClick={() => !isPending && setKeep(o.offerId)}
                    style={{
                      cursor: isPending ? "default" : "pointer",
                      background: selected ? "var(--color-accent-soft)" : undefined,
                    }}
                  >
                    <td style={CELL}>
                      <input
                        type="radio"
                        name="keep-offer"
                        checked={selected}
                        disabled={isPending}
                        onChange={() => setKeep(o.offerId)}
                        aria-label={`Keep ${formatEntityNo(o.offerNo)}`}
                      />
                    </td>
                    <td style={CELL}>
                      {o.photoId ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`/api/collections/${collectionId}/photos/${o.photoId}/thumb`}
                          alt=""
                          style={{ width: "3rem", height: "2.5rem", objectFit: "contain", display: "block" }}
                        />
                      ) : (
                        <span style={{ display: "block", width: "3rem" }} />
                      )}
                    </td>
                    <td style={CELL}>
                      <strong>{formatEntityNo(o.offerNo)}</strong> {o.title}
                    </td>
                    <td style={{ ...CELL, color: "var(--color-text-secondary)" }}>{o.items.join(", ")}</td>
                    <td style={CELL}>
                      {o.copyCount}
                      {o.conditions.length > 0 && ` · ${o.conditions.join(", ")}`}
                    </td>
                    <td style={CELL}>
                      {Number(o.price) > 0 ? (
                        `${o.price} ${o.currency}`
                      ) : (
                        <span style={{ color: "var(--color-text-muted)" }}>—</span>
                      )}
                    </td>
                    <td style={CELL}>
                      <OfferStateChip state={o.state} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {kept?.posted && (
          <p style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)", marginTop: "0.625rem" }}>
            {formatEntityNo(kept.offerNo)} is already on Colnect — keeping it avoids a second listing.
          </p>
        )}
        {stayingPosted.length > 0 && (
          <p style={{ fontSize: "0.75rem", color: "var(--color-warning)", marginTop: "0.625rem" }}>
            {stayingPosted.map((o) => formatEntityNo(o.offerNo)).join(", ")}{" "}
            {stayingPosted.length === 1 ? "is" : "are"} already on Colnect and cannot be merged into another offer: it
            stays as it is, and the merged offer will still share its Colnect item.
          </p>
        )}
      </div>
      <DialogActions
        actionLabel={isPending ? "Merging…" : kept ? `Merge into ${formatEntityNo(kept.offerNo)}` : "Merge"}
        disabled={isPending || !kept || others.every((o) => o.posted)}
        cancelDisabled={isPending}
        error={error ?? undefined}
        onCancel={onClose}
        onAction={merge}
      />
    </DialogShell>
  );
}
