"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DialogActions, DialogPrimaryButton, DialogSecondaryButton, DialogShell } from "@/app/dialog-shell";
import { PostageStampTile } from "@/app/c/[collectionSlug]/shared/postage-stamp-tile";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { CHIP, INPUT_STYLE } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { Icon } from "@/app/icons";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import {
  fillFranking,
  frankingTotalCents,
  fromCents,
  MAX_FRANKING_DUE_CENTS,
  mayFrank,
  postageStampLabel,
  stampCount,
  suggestFranking,
  toCents,
  type FrankingChoice,
  type FrankingPick,
} from "@/lib/franking-rules";
import type { PostageStampData } from "@/lib/postage-stamps";
import { isSaleSent } from "@/lib/sale-status";
import type { SaleDetail } from "@/lib/sales/sale-core";

// **Franking** (#3746): which postage stamps to stick on the sale's letter, from what is on hand. The
// amount due is the cost of the service the sale is sent as, and can be typed over. *Stuck on* takes the
// stamps from stock and makes the sale's postage what they are worth, an overpayment included; *Undo*
// puts both back. Drawn on the sale and at the end of Packing mode, and not at all for a collector who
// keeps no postage stamps.

type ActionResult = { status: string; message?: string };

interface FrankingCardProps {
  collectionId: string;
  sale: Pick<
    SaleDetail,
    "id" | "status" | "franking" | "sentAs" | "shippingCost" | "shippingCurrency" | "baseCurrency"
  >;
  stamps: readonly PostageStampData[];
  isPending: boolean;
  error: string | undefined;
  run: (fn: () => Promise<ActionResult>, onDone?: () => void) => void;
  clearError: () => void;
}

const MUTED: React.CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };
const TOTAL: React.CSSProperties = { fontSize: "1.125rem", fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };

function stampsText(n: number): string {
  return n === 1 ? "1 stamp" : `${n} stamps`;
}

export function FrankingCard({ collectionId, sale, stamps, isPending, error, run, clearError }: FrankingCardProps) {
  const { collectionSlug } = useParams<{ collectionSlug: string }>();
  // What is due as typed over the service's cost; null follows the service.
  const [typedDue, setTypedDue] = useState<string | null>(null);
  const [editingDue, setEditingDue] = useState(false);
  const [changing, setChanging] = useState(false);
  const [useFewer, setUseFewer] = useState(false);
  // The error is the whole screen's; this card says it only for what was asked here.
  const [asked, setAsked] = useState(false);

  const { franking, sentAs } = sale;
  const currency =
    sentAs?.currency ??
    (stamps.some((s) => s.currency === sale.baseCurrency) || stamps.length === 0 ? sale.baseCurrency : stamps[0].currency);
  const due = typedDue ?? sentAs?.cost ?? "";
  const dueCents = dueInCents(due);
  const letter = sentAs?.stampLetter ?? null;
  const usable = useMemo(() => stamps.filter((s) => mayFrank(s, { currency, to: letter })), [stamps, currency, letter]);
  const suggestion = useMemo(() => (dueCents === null ? null : suggestFranking(dueCents, usable)), [dueCents, usable]);
  const byId = useMemo(() => new Map(stamps.map((s) => [s.id, s])), [stamps]);

  if (stamps.length === 0 && !franking) return null;

  function act(fn: () => Promise<ActionResult>) {
    setAsked(true);
    run(fn, () => {
      setAsked(false);
      setChanging(false);
    });
  }

  function stick(lines: FrankingPick[]) {
    act(
      async () => {
        const { recordFrankingAction } = await import("@/app/actions/postage-stamps");
        return recordFrankingAction(collectionId, sale.id, lines, normalizeDecimalInput(due));
      }
    );
  }

  const found = suggestion?.kind === "found" ? suggestion : null;
  const chosen = found && (useFewer && found.fewer ? found.fewer : found.best);
  const other = found && (chosen === found.best ? found.fewer : found.best);
  const openChange = () => {
    clearError();
    setChanging(true);
  };
  const takesStamps = !sentAs || sentAs.stampLetter !== null;
  const editDue = editingDue || !sentAs;

  return (
    <section style={{ border: "1px solid var(--color-border)", borderRadius: "0.75rem", background: "var(--color-bg-elevated)" }}>
      <div
        style={{
          padding: "0.75rem 1.25rem",
          display: "flex",
          alignItems: "center",
          gap: "0.625rem",
          flexWrap: "wrap",
          borderBottom: "1px solid var(--color-border)",
        }}
      >
        <span style={{ fontWeight: 600, color: "var(--color-text-primary)" }}>Franking</span>
        {!franking && sentAs && <span style={CHIP}>{sentAs.serviceName}</span>}
        {franking ? (
          franking.due && (
            <span style={MUTED}>
              due {franking.due} {franking.currency}
            </span>
          )
        ) : takesStamps ? (
          <span style={{ ...MUTED, display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
            due
            {editDue ? (
              <NumericInput
                kind="amount"
                aria-label="Postage due"
                value={due}
                onChange={(e) => setTypedDue(e.target.value)}
                onBlur={() => setEditingDue(false)}
                autoFocus={editingDue}
                placeholder="0.00"
                disabled={isPending}
                style={{ ...INPUT_STYLE, width: "6rem", textAlign: "right" }}
              />
            ) : (
              <strong style={{ color: "var(--color-text-primary)", fontVariantNumeric: "tabular-nums" }}>{due}</strong>
            )}
            {currency}
            {!editDue && (
              <Tooltip content="Change what is due on this letter">
                <button
                  type="button"
                  aria-label="Change what is due"
                  onClick={() => setEditingDue(true)}
                  disabled={isPending}
                  style={{ border: "none", background: "none", padding: "0.125rem", cursor: "pointer", color: "var(--color-text-muted)" }}
                >
                  <Icon name="edit" size="sm" />
                </button>
              </Tooltip>
            )}
            {typedDue !== null && sentAs && !editDue && (
              <button
                type="button"
                onClick={() => setTypedDue(null)}
                style={{ border: "none", background: "none", padding: 0, cursor: "pointer", color: "var(--color-accent)", fontSize: "0.8125rem" }}
              >
                back to {sentAs.cost}
              </button>
            )}
          </span>
        ) : (
          <span style={MUTED}>
            {sentAs.cost} {sentAs.currency}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <Link href={`/c/${collectionSlug}/supplies?tab=stamps`} style={MUTED}>
          Postage stamps on hand: {stamps.reduce((sum, s) => sum + s.onHand, 0)}
        </Link>
      </div>

      <div style={{ padding: "0.875rem 1.25rem", display: "flex", flexDirection: "column", gap: "0.75rem" }}>
        {franking ? (
          <Franked franking={franking} sale={sale} isPending={isPending} onUndo={() =>
            act(async () => {
              const { undoFrankingAction } = await import("@/app/actions/postage-stamps");
              return undoFrankingAction(collectionId, sale.id);
            })
          } />
        ) : !takesStamps ? (
          <span style={MUTED}>
            Paid at the counter: this service does not take stamps. If it does, say so in{" "}
            <Link href={`/c/${collectionSlug}/settings?tab=shipping`}>Settings → Carriers</Link>.
          </span>
        ) : suggestion === null ? (
          <span style={MUTED}>Enter what is due on this letter, and the stamps to stick on are suggested here.</span>
        ) : suggestion.kind === "short" ? (
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
            <span style={{ fontSize: "0.875rem", color: "var(--color-warning)" }}>
              Not enough stamps: those that may go on this letter pay {fromCents(suggestion.haveCents)} of{" "}
              {fromCents(dueCents!)} {currency}.
            </span>
            <span style={{ flex: 1 }} />
            <DialogSecondaryButton disabled={isPending} onClick={openChange}>
              Choose stamps
            </DialogSecondaryButton>
          </div>
        ) : (
          chosen && (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
                <Tiles lines={chosen.lines} byId={byId} />
                <span style={TOTAL}>
                  {fromCents(chosen.totalCents)} {currency}
                </span>
                <OverChip choice={chosen} />
                <span style={{ flex: 1 }} />
                <DialogSecondaryButton disabled={isPending} onClick={openChange}>
                  Change stamps
                </DialogSecondaryButton>
                <DialogPrimaryButton type="button" disabled={isPending} onClick={() => stick(chosen.lines)}>
                  Stuck on
                </DialogPrimaryButton>
              </div>
              {other && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.625rem",
                    flexWrap: "wrap",
                    border: "1px solid var(--color-border)",
                    borderRadius: "0.5rem",
                    padding: "0.5rem 0.75rem",
                  }}
                >
                  <span style={MUTED}>{useFewer ? "Less over" : "Fewer stamps"}</span>
                  <Tiles lines={other.lines} byId={byId} small />
                  <strong style={{ fontSize: "0.875rem", fontVariantNumeric: "tabular-nums" }}>
                    {fromCents(other.totalCents)} {currency}
                  </strong>
                  <OverChip choice={other} />
                  <span style={{ flex: 1 }} />
                  <DialogSecondaryButton disabled={isPending} onClick={() => setUseFewer(!useFewer)}>
                    Use this
                  </DialogSecondaryButton>
                </div>
              )}
            </>
          )
        )}
        {!franking && takesStamps && isSaleSent(sale.status) && (
          <span style={MUTED}>
            Was it sent before you entered your stamps? Fill it in under{" "}
            <Link href={`/c/${collectionSlug}/supplies?tab=stamps`}>Past letters</Link>, and nothing leaves your stock.
          </span>
        )}
        {asked && !changing && error && (
          <span role="alert" style={{ fontSize: "0.8125rem", color: "var(--color-error)" }}>
            {error}
          </span>
        )}
      </div>

      {changing && dueCents !== null && (
        <ChangeStampsDialog
          stamps={stamps.filter((s) => s.currency === currency && toCents(s.value) > 0)}
          suggested={new Set(usable.map((s) => s.id))}
          initial={chosen?.lines ?? []}
          dueCents={dueCents}
          currency={currency}
          isPending={isPending}
          error={asked ? error : undefined}
          onStick={stick}
          onClose={() => {
            if (isPending) return;
            setChanging(false);
            setAsked(false);
            clearError();
          }}
        />
      )}
    </section>
  );
}

/** What is due as typed, in cents; null while it is no amount of postage. */
function dueInCents(due: string): number | null {
  const text = normalizeDecimalInput(due).trim();
  if (!text) return null;
  const cents = toCents(text);
  return Number.isFinite(cents) && cents > 0 && cents <= MAX_FRANKING_DUE_CENTS ? cents : null;
}

function Franked({
  franking,
  sale,
  isPending,
  onUndo,
}: {
  franking: NonNullable<SaleDetail["franking"]>;
  sale: Pick<SaleDetail, "shippingCost" | "shippingCurrency" | "baseCurrency">;
  isPending: boolean;
  onUndo: () => void;
}) {
  // Filled in or marked under *Past letters* (#3747): it took nothing from stock.
  const afterwards = franking.kind !== "stock";
  const over = franking.over === null ? 0 : toCents(franking.over);
  const postageDiffers = !afterwards && (sale.shippingCost !== franking.total || sale.shippingCurrency !== franking.currency);
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        {franking.kind === "unknown" ? (
          <span style={MUTED}>You marked this letter as one whose stamps you don&apos;t remember.</span>
        ) : (
          <>
            <Tiles lines={franking.lines} byId={new Map(franking.lines.map((l) => [l.stampId, l]))} />
            <span style={TOTAL}>
              {franking.total} {franking.currency}
            </span>
            <span style={MUTED}>
              {stampsText(franking.stamps)} {afterwards ? "filled in afterwards" : "stuck on"}
              {over > 0 && `, ${fromCents(over)} over`}
            </span>
            {franking.cost?.differs && (
              <Tooltip content="What you paid for them on their purchase. The sale's profit counts this, not the value printed on them">
                <span style={CHIP}>
                  cost {franking.cost.base} {sale.baseCurrency}
                  {franking.cost.unratedStamps > 0 && <span style={{ color: "var(--color-warning)" }}> + ?</span>}
                </span>
              </Tooltip>
            )}
          </>
        )}
        <span style={{ flex: 1 }} />
        <Tooltip
          content={
            afterwards
              ? "Take this record off; nothing goes to your stock"
              : "Put the stamps back in stock, and the postage back to what it was"
          }
        >
          <DialogSecondaryButton disabled={isPending} onClick={onUndo}>
            <Icon name="revert" size="sm" />
            &nbsp;Undo
          </DialogSecondaryButton>
        </Tooltip>
      </div>
      {postageDiffers && (
        <span style={MUTED}>
          The postage of this sale was changed since:{" "}
          {sale.shippingCost === null ? "none" : `${sale.shippingCost} ${sale.shippingCurrency}`}.
        </span>
      )}
    </>
  );
}

/** The stamps side by side, one tile for each; many of one kind are one tile and how many. */
function Tiles({
  lines,
  byId,
  small,
}: {
  lines: readonly FrankingPick[];
  byId: ReadonlyMap<string, { mark: string | null; value: string; currency: string }>;
  small?: boolean;
}) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
      {lines.flatMap((line) => {
        const stamp = byId.get(line.stampId);
        if (!stamp) return [];
        if (line.quantity <= 4) {
          return Array.from({ length: line.quantity }, (_, i) => (
            <PostageStampTile key={`${line.stampId}-${i}`} stamp={stamp} small={small} />
          ));
        }
        return [
          <span key={line.stampId} style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
            <PostageStampTile stamp={stamp} small={small} />
            <strong style={{ fontSize: "0.875rem" }}>× {line.quantity}</strong>
          </span>,
        ];
      })}
    </span>
  );
}

function OverChip({ choice }: { choice: FrankingChoice }) {
  const exact = choice.overCents === 0;
  return (
    <span
      style={{
        ...CHIP,
        color: exact ? "var(--color-success)" : "var(--color-warning)",
        borderColor: exact ? "var(--color-success-border)" : "var(--color-warning-border)",
        background: exact ? "var(--color-success-soft)" : "var(--color-warning-soft)",
      }}
    >
      {exact ? "exact" : `+${fromCents(choice.overCents)} over`} · {stampsText(choice.stamps)}
    </span>
  );
}

const CELL: React.CSSProperties = { padding: "0.5rem 0.75rem", borderTop: "1px solid var(--color-border)" };
const STEP: React.CSSProperties = {
  width: "2rem",
  height: "2rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border-strong)",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
  cursor: "pointer",
};

/** *Change stamps*: how many of each go on this letter, never more than there are. What is missing can be
 *  filled in, and less than is due cannot be stuck on. */
function ChangeStampsDialog({
  stamps,
  suggested,
  initial,
  dueCents,
  currency,
  isPending,
  error,
  onStick,
  onClose,
}: {
  stamps: readonly PostageStampData[];
  /** The stamps the suggestion may use; the others are chosen by hand alone. */
  suggested: ReadonlySet<string>;
  initial: readonly FrankingPick[];
  dueCents: number;
  currency: string;
  isPending: boolean;
  error: string | undefined;
  onStick: (lines: FrankingPick[]) => void;
  onClose: () => void;
}) {
  const [lines, setLines] = useState<readonly FrankingPick[]>(initial);
  const quantityOf = (id: string) => lines.find((l) => l.stampId === id)?.quantity ?? 0;
  const set = (id: string, quantity: number) =>
    setLines([...lines.filter((l) => l.stampId !== id), ...(quantity > 0 ? [{ stampId: id, quantity }] : [])]);
  const total = frankingTotalCents(lines, stamps);
  const missing = dueCents - total;
  const filled = missing > 0 ? fillFranking(dueCents, lines, stamps.filter((s) => suggested.has(s.id) || quantityOf(s.id) > 0)) : null;

  return (
    <DialogShell
      title={`Change stamps, due ${fromCents(dueCents)} ${currency}`}
      onClose={onClose}
      maxWidth="44rem"
      height="min(40rem, calc(100vh - 4rem))"
    >
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0 0.75rem" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.875rem" }}>
          <thead style={{ position: "sticky", top: 0, background: "var(--color-bg-elevated)", zIndex: 1 }}>
            <tr style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", textAlign: "left" }}>
              <th style={{ padding: "0.625rem 0.75rem" }} colSpan={2}>
                Stamp
              </th>
              <th style={{ padding: "0.625rem 0.75rem", textAlign: "right" }}>On hand</th>
              <th style={{ padding: "0.625rem 0.75rem", textAlign: "right" }}>On this letter</th>
            </tr>
          </thead>
          <tbody>
            {stamps.map((stamp) => {
              const quantity = quantityOf(stamp.id);
              const label = postageStampLabel(stamp);
              return (
                <tr key={stamp.id} style={{ opacity: stamp.onHand === 0 ? 0.5 : 1 }}>
                  <td style={{ ...CELL, width: "3.75rem" }}>
                    <PostageStampTile stamp={stamp} small />
                  </td>
                  <td style={CELL}>
                    {stamp.value} {stamp.currency}
                    {!suggested.has(stamp.id) && (
                      <span style={{ ...MUTED, marginLeft: "0.5rem" }}>not suggested on letters abroad</span>
                    )}
                  </td>
                  <td style={{ ...CELL, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{stamp.onHand}</td>
                  <td style={{ ...CELL, textAlign: "right", whiteSpace: "nowrap" }}>
                    <button
                      type="button"
                      aria-label={`One ${label} fewer`}
                      style={{ ...STEP, opacity: quantity === 0 ? 0.4 : 1 }}
                      disabled={isPending || quantity === 0}
                      onClick={() => set(stamp.id, quantity - 1)}
                    >
                      <Icon name="remove" size="sm" />
                    </button>
                    <span style={{ display: "inline-block", minWidth: "2.5rem", textAlign: "center", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                      {quantity}
                    </span>
                    <button
                      type="button"
                      aria-label={`One ${label} more`}
                      style={{ ...STEP, opacity: quantity >= stamp.onHand ? 0.4 : 1 }}
                      disabled={isPending || quantity >= stamp.onHand}
                      onClick={() => set(stamp.id, quantity + 1)}
                    >
                      <Icon name="add" size="sm" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <DialogActions
        actionLabel={isPending ? "Saving…" : "Stuck on"}
        onCancel={onClose}
        onAction={() => onStick([...lines])}
        disabled={isPending || missing > 0 || lines.length === 0}
        error={error}
        leading={
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.625rem" }}>
            <strong style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
              {fromCents(total)} {currency}
            </strong>
            {missing > 0 ? (
              <span style={{ ...CHIP, color: "var(--color-error)", borderColor: "var(--color-error-border)", background: "var(--color-error-soft)" }}>
                {fromCents(missing)} short
              </span>
            ) : (
              <OverChip choice={{ lines: [...lines], stamps: stampCount(lines), totalCents: total, overCents: -missing }} />
            )}
          </span>
        }
        beforeAction={
          missing > 0 ? (
            <DialogSecondaryButton disabled={isPending || !filled} onClick={() => filled && setLines(filled)}>
              Fill the rest for me
            </DialogSecondaryButton>
          ) : undefined
        }
      />
    </DialogShell>
  );
}
