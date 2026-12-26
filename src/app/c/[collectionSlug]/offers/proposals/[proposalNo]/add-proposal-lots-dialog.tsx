"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useMemo, useState } from "react";
import { DialogShell, DialogBody, DialogActions, PICKER_DIALOG_HEIGHT } from "@/app/dialog-shell";
import { baseBtn } from "@/app/button-style";
import { formControl } from "@/app/control-style";
import {
  CatalogScopeControl,
  useCatalogNumberScope,
} from "@/app/c/[collectionSlug]/shared/catalog-search-scope";
import { offerPickerMatches } from "@/lib/offer-picker-contents-rules";
import { EntityNoChip } from "@/app/c/[collectionSlug]/shared/entity-no-chip";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import { OfferStateChip } from "../../offer-badges";
import { OfferPickerContentsView } from "../../offer-picker-contents";
import { useProposalLotCandidates } from "../use-proposals-query";

const SEARCH_STYLE: React.CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

const ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.625rem",
  padding: "0.5rem 0.25rem",
  borderBottom: "1px solid var(--color-border)",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  cursor: "pointer",
};

const MUTED: React.CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };

/**
 * *Add offers…* on a proposal's screen (#2287): the Direct offers already made that could be its lots —
 * open and in no proposal — picked here. The server asks each again on save, since the list is a
 * moment old by then. With none to add it offers *New lots…* (#2299), which makes them from copies.
 */
export function AddProposalLotsDialog({
  collectionId,
  proposalId,
  platformName,
  isPending,
  error,
  onCancel,
  onSubmit,
  onNewLots,
}: {
  collectionId: string;
  proposalId: string;
  /** The Direct platform's name, for the empty state. */
  platformName: string;
  isPending: boolean;
  error?: string;
  onCancel: () => void;
  onSubmit: (offerIds: string[]) => void;
  /** Open *New lots…* in this dialog's place. */
  onNewLots: () => void;
}) {
  const { data: offers = [], isLoading, isError, refetch } = useProposalLotCandidates(collectionId, proposalId);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [localError, setLocalError] = useState<string | undefined>();

  // The catalogues a number is searched in (#2529) — the one choice every list and picker shares.
  const { keysInScope } = useCatalogNumberScope(search);
  const visible = useMemo(() => {
    if (!search.trim()) return offers;
    return offers.filter((o) => offerPickerMatches(o, search, keysInScope));
  }, [offers, search, keysInScope]);

  function toggle(offerId: string) {
    setLocalError(undefined);
    setPicked((prev) => (prev.includes(offerId) ? prev.filter((id) => id !== offerId) : [...prev, offerId]));
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (picked.length === 0) {
      setLocalError("Pick the offers to add.");
      return;
    }
    onSubmit(picked);
  }

  return (
    <DialogShell
      title="Add offers to the proposal"
      maxWidth="44rem"
      height={offers.length > 8 ? PICKER_DIALOG_HEIGHT : undefined}
      onClose={() => {
        if (!isPending) onCancel();
      }}
    >
      <form style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }} onSubmit={submit}>
        <DialogBody>
          {isLoading ? (
            <p style={MUTED}>Loading…</p>
          ) : isError && offers.length === 0 ? (
            <LoadFailed onRetry={() => void refetch()} style={{ fontSize: "0.8125rem" }}>
              The offers could not be loaded.
            </LoadFailed>
          ) : offers.length === 0 ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "0.75rem" }}>
              <p style={{ ...MUTED, margin: 0 }}>
                No offer can be added: a proposal takes {platformName} offers that are still open and in no other
                proposal. Make new ones from your copies instead.
              </p>
              <button
                type="button"
                style={{
                  ...baseBtn,
                  border: "1px solid var(--color-border-strong)",
                  background: "var(--color-bg-elevated)",
                  color: "var(--color-text-primary)",
                }}
                onClick={onNewLots}
              >
                New lots…
              </button>
            </div>
          ) : (
            <>
              {/* The box and the catalogues a number is searched in (#2529) are one unit. */}
              <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", marginBottom: "0.5rem" }}>
                <TextInput
                  type="search"
                  aria-label="Find an offer"
                  placeholder="Find by catalogue number, issue, title or offer number"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  style={{ ...SEARCH_STYLE, flex: 1, minWidth: 0 }}
                  {...NO_AUTOFILL}
                />
                <CatalogScopeControl />
              </div>
              {visible.length === 0 ? (
                <p style={MUTED}>No offer matches.</p>
              ) : (
                <ul style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Offers">
                  {visible.map((offer) => (
                    <li key={offer.offerId}>
                      <label style={ROW}>
                        <input
                          type="checkbox"
                          checked={picked.includes(offer.offerId)}
                          disabled={isPending}
                          onChange={() => toggle(offer.offerId)}
                        />
                        <EntityNoChip entity="offer" no={offer.offerNo} prefix="o" />
                        <OfferPickerContentsView collectionId={collectionId} contents={offer.contents} />
                        <OfferStateChip state={offer.state} />
                        <span style={{ ...MUTED, minWidth: "5rem", textAlign: "right" }}>
                          {offer.price ? `${offer.price} ${offer.currency}` : "no price"}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </DialogBody>
        <DialogActions
          actionLabel={isPending ? "Adding…" : picked.length > 1 ? `Add ${picked.length} offers` : "Add offer"}
          onCancel={onCancel}
          disabled={isPending || offers.length === 0}
          error={localError ?? error}
        />
      </form>
    </DialogShell>
  );
}
