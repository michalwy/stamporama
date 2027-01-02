"use client";

import { useState, useTransition } from "react";
import { DIALOG_FOOTER_LEADING } from "@/app/dialog-footer-style";
import { DialogFooter, DialogPrimaryButton, DialogSecondaryButton, DialogShell, PICKER_DIALOG_HEIGHT } from "@/app/dialog-shell";
import { formatInstant } from "@/app/c/[collectionSlug]/auctions/auction-format";
import type { PendingLine } from "@/app/c/[collectionSlug]/auctions/auction-lot-form-dialog";
import { useAuctionLotsInfinite, type AuctionLotView } from "@/app/c/[collectionSlug]/auctions/use-auctions-query";
import { SEARCH_INPUT_STYLE, useDebouncedValue } from "@/app/c/[collectionSlug]/shared/autocomplete";
import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { LOT_NOTE } from "@/app/c/[collectionSlug]/shared/lot-check-parts";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { Icon } from "@/app/icons";
import type { CheckedLotLine } from "@/lib/ai-suggestions/lot-check-view";
import { auctionLotName } from "@/lib/auction-rules";

const linesText = (n: number) => `${n} ${n === 1 ? "line" : "lines"}`;

/** A checked lot's lines, as the form of a new auction lot holds them before it is saved. */
export function newAuctionLines(lines: readonly CheckedLotLine[]): PendingLine[] {
  return lines.map((line, i) => ({
    key: `checked-${i}`,
    raw: {
      stampId: line.stampId,
      conditionId: line.conditionIds.length === 1 ? line.conditionIds[0] : "",
      possibleConditionIds: line.conditionIds.length > 1 ? line.conditionIds : [],
      conditionUnknown: line.conditionIds.length === 0,
      certificateStatusId: "",
      formatId: "",
      quantity: String(line.quantity),
    },
    summary: { catalogLabels: line.numbers, label: line.title },
  }));
}

/**
 * Where the lines of a checked lot go (#3817): a new auction lot, or one that is watched already, whose lines
 * they replace.
 */
export function LotToAuctionDialog({
  collectionId,
  lines,
  unknown,
  onClose,
  onNew,
  onSaved,
}: {
  collectionId: string;
  lines: readonly CheckedLotLine[];
  /** Stamps of the lot that no line can be made of. */
  unknown: number;
  onClose: () => void;
  onNew: () => void;
  onSaved: (lot: AuctionLotView) => void;
}) {
  const [search, setSearch] = useState("");
  const settled = useDebouncedValue(search.trim());
  const lots = useAuctionLotsInfinite(collectionId, { search: settled || undefined });
  const [chosen, setChosen] = useState<AuctionLotView | null>(null);
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();
  const watched = (lots.data?.pages ?? []).flatMap((p) => p.items).filter((lot) => !lot.notStamps);

  function save() {
    if (!chosen) return;
    startTransition(async () => {
      const { saveAuctionLotReadLinesAction } = await import("@/app/actions/auctions");
      const result = await saveAuctionLotReadLinesAction(
        collectionId,
        chosen.id,
        lines.map(({ stampId, conditionIds, quantity }) => ({ stampId, conditionIds, quantity }))
      );
      if (result.status === "error") setError(result.message);
      else onSaved(chosen);
    });
  }

  return (
    <DialogShell title="It is at an auction" onClose={onClose} maxWidth="44rem" height={PICKER_DIALOG_HEIGHT}>
      <div style={{ padding: "1.25rem 1.5rem 0.75rem", display: "flex", flexDirection: "column", gap: "0.75rem" }}>
        <p style={LOT_NOTE}>
          {linesText(lines.length)} {lines.length === 1 ? "goes" : "go"} to the auction lot, each stamp in the condition seen on the photo.
          {unknown > 0 && ` ${unknown === 1 ? "One stamp" : `${unknown} stamps`} without a catalogue entry ${unknown === 1 ? "is" : "are"} left out.`}
        </p>
        <DialogSecondaryButton onClick={onNew} style={{ alignSelf: "flex-start", gap: "0.375rem" }}>
          <Icon name="add" /> A new auction lot
        </DialogSecondaryButton>
        <TextInput
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Find a lot you watch"
          placeholder="Or a lot you watch already: a title, a seller, a lot number"
          data-autofocus
          style={SEARCH_INPUT_STYLE}
        />
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", borderTop: "1px solid var(--color-border)" }}>
        {lots.isError ? (
          <LoadFailed onRetry={() => void lots.refetch()} style={{ padding: "1.5rem" }}>
            The lots you watch could not be loaded.
          </LoadFailed>
        ) : watched.length === 0 ? (
          <p style={{ ...LOT_NOTE, padding: "1.5rem", textAlign: "center" }}>
            {lots.isPending ? "Loading…" : settled ? "No lot you watch matches." : "You watch no lots."}
          </p>
        ) : (
          <ul role="radiogroup" aria-label="Lots you watch" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {watched.map((lot) => {
              const on = lot.id === chosen?.id;
              return (
                <li key={lot.id} style={{ borderBottom: "1px solid var(--color-border)" }}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      setChosen(lot);
                      setError(undefined);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "1rem",
                      width: "100%",
                      padding: "0.625rem 1.5rem",
                      border: "none",
                      background: on ? "var(--color-accent-soft)" : "none",
                      font: "inherit",
                      textAlign: "left",
                      cursor: "pointer",
                      color: "var(--color-text-primary)",
                    }}
                  >
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: "block", fontSize: "0.875rem", fontWeight: on ? 600 : 500 }}>{auctionLotName(lot) ?? "Untitled lot"}</span>
                      <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                        {[lot.sellerName, lot.platformName, `closes ${formatInstant(lot.endsAt)}`].join(" · ")}
                      </span>
                    </span>
                    <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
                      {lot.lineCount === 0 ? "not described" : linesText(lot.lineCount)}
                    </span>
                  </button>
                </li>
              );
            })}
            {lots.hasNextPage && (
              <li style={{ padding: "0.75rem 1.5rem" }}>
                <DialogSecondaryButton disabled={lots.isFetchingNextPage} onClick={() => void lots.fetchNextPage()}>
                  {lots.isFetchingNextPage ? "Loading…" : "More lots"}
                </DialogSecondaryButton>
              </li>
            )}
          </ul>
        )}
      </div>
      <DialogFooter error={error}>
        {chosen && chosen.lineCount > 0 && (
          <span style={{ ...DIALOG_FOOTER_LEADING, ...LOT_NOTE }}>Replaces the {linesText(chosen.lineCount)} it has now.</span>
        )}
        <DialogSecondaryButton onClick={onClose}>Cancel</DialogSecondaryButton>
        <DialogPrimaryButton type="button" disabled={!chosen || isPending} onClick={save}>
          {isPending ? "Saving…" : `Save ${linesText(lines.length)}`}
        </DialogPrimaryButton>
      </DialogFooter>
    </DialogShell>
  );
}
