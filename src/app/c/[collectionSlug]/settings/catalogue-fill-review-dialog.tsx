"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import {
  DialogShell,
  DialogBody,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogDestructiveButton,
} from "@/app/dialog-shell";
import { CatalogNumberChip } from "@/app/c/[collectionSlug]/shared/catalog-number-chip";
import { STAMP_SECONDARY_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { photoThumbUrl } from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import {
  type CatalogueFillActionState,
  acceptCatalogueProposalsAction,
  listCatalogueProposalsAction,
  rejectCatalogueProposalsAction,
} from "@/app/actions/ai-suggestions";
import type { CatalogueProposalGroup, CatalogueProposalRow } from "@/lib/ai-suggestions/catalogue-fill";
import {
  CATALOGUE_FILL_DEFAULT_TICKED,
  CATALOGUE_FILL_FIELDS,
  CATALOGUE_FILL_LABELS,
  type CatalogueFillField,
} from "@/lib/ai-suggestions/catalogue-fill-rules";

// The review screen of a catalogue fill (#3265; ADR-0089 §12; the owner's decisions of 2026-12-15):
// each stamp's empty fields **before** and the AI's proposal **after**, grouped by issue. A field is
// written only when it is ticked and accepted — per row, per issue, or everything shown; the colour
// starts unticked. Rejecting writes nothing.

const AI_MARK: React.CSSProperties = { color: "var(--color-tag-violet)", fontWeight: 600 };
const MUTED: React.CSSProperties = { color: "var(--color-text-muted)" };
const SMALL_BTN: React.CSSProperties = { fontSize: "0.75rem", padding: "0.125rem 0.5rem", minHeight: "1.75rem" };

type Ticks = Record<string, CatalogueFillField[]>;

function offered(row: CatalogueProposalRow): CatalogueFillField[] {
  return CATALOGUE_FILL_FIELDS.filter((f) => row.proposed[f] !== null && row.current[f] === null);
}

function initialTicks(groups: readonly CatalogueProposalGroup[]): Ticks {
  const ticks: Ticks = {};
  for (const g of groups) {
    for (const r of g.rows) ticks[r.id] = offered(r).filter((f) => CATALOGUE_FILL_DEFAULT_TICKED.includes(f));
  }
  return ticks;
}

function ProposalRow({
  collectionId,
  row,
  ticked,
  disabled,
  onTick,
  onAccept,
  onReject,
}: {
  collectionId: string;
  row: CatalogueProposalRow;
  ticked: readonly CatalogueFillField[];
  disabled: boolean;
  onTick: (field: CatalogueFillField, on: boolean) => void;
  onAccept: () => void;
  onReject: () => void;
}) {
  const fields = offered(row);
  return (
    <li
      style={{
        display: "grid",
        gridTemplateColumns: "4rem minmax(0, 1fr) auto",
        gap: "0.75rem",
        padding: "0.625rem 0",
        borderTop: "1px solid var(--color-border)",
        alignItems: "start",
      }}
    >
      <div style={{ width: "4rem", height: "4rem", display: "flex", alignItems: "center", justifyContent: "center" }}>
        {row.photoId ? (
          // eslint-disable-next-line @next/next/no-img-element -- the app's own photo route, as every thumb
          <img
            src={photoThumbUrl(collectionId, row.photoId)}
            alt=""
            loading="lazy"
            style={{ maxWidth: "4rem", maxHeight: "4rem", objectFit: "contain" }}
          />
        ) : null}
      </div>
      <div style={{ minWidth: 0, display: "grid", gap: "0.25rem" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem", alignItems: "center", fontSize: "0.8125rem" }}>
          <span style={MUTED}>st {row.stampNo}</span>
          {row.catalogNumbers.slice(0, 2).map((n) => (
            <CatalogNumberChip key={n} label={n} style={STAMP_SECONDARY_CHIP} />
          ))}
          {row.current.name && <span>{row.current.name}</span>}
        </div>
        <table style={{ borderCollapse: "collapse", fontSize: "0.8125rem" }}>
          <tbody>
            {fields.map((f) => (
              <tr key={f}>
                <td style={{ padding: "0.125rem 0.5rem 0.125rem 0", verticalAlign: "top" }}>
                  <label style={{ display: "inline-flex", gap: "0.375rem", alignItems: "center", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={ticked.includes(f)}
                      disabled={disabled}
                      onChange={(e) => onTick(f, e.target.checked)}
                    />
                    <span style={{ color: "var(--color-text-secondary)" }}>{CATALOGUE_FILL_LABELS[f]}</span>
                  </label>
                </td>
                <td style={{ padding: "0.125rem 0.5rem", ...MUTED, verticalAlign: "top" }}>empty</td>
                <td style={{ padding: "0.125rem 0", verticalAlign: "top", overflowWrap: "anywhere" }}>
                  <span style={AI_MARK}>✦</span> {row.proposed[f]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {row.readout && <p style={{ margin: 0, fontSize: "0.75rem", ...MUTED }}>{row.readout}</p>}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
        <DialogSecondaryButton onClick={onAccept} disabled={disabled} style={SMALL_BTN}>
          Accept
        </DialogSecondaryButton>
        <DialogSecondaryButton onClick={onReject} disabled={disabled} style={SMALL_BTN}>
          Reject
        </DialogSecondaryButton>
      </div>
    </li>
  );
}

export function CatalogueFillReviewDialog({
  collectionId,
  onClose,
  onDone,
}: {
  collectionId: string;
  onClose: () => void;
  /** Each decision's fresh status, for the card behind the dialog. */
  onDone: (result: CatalogueFillActionState) => void;
}) {
  const [groups, setGroups] = useState<CatalogueProposalGroup[] | null>(null);
  const [ticks, setTicks] = useState<Ticks>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let live = true;
    void listCatalogueProposalsAction(collectionId).then((result) => {
      if (!live) return;
      if (result.status === "error") {
        setError(result.message);
        setGroups([]);
        return;
      }
      setGroups(result.groups);
      setTicks(initialTicks(result.groups));
    });
    return () => {
      live = false;
    };
  }, [collectionId]);

  const total = useMemo(() => (groups ?? []).reduce((n, g) => n + g.rows.length, 0), [groups]);

  function drop(ids: readonly string[]) {
    const gone = new Set(ids);
    setGroups((gs) =>
      (gs ?? []).map((g) => ({ ...g, rows: g.rows.filter((r) => !gone.has(r.id)) })).filter((g) => g.rows.length > 0)
    );
  }

  function settle(result: CatalogueFillActionState, ids: readonly string[]) {
    onDone(result);
    if (result.status === "error") {
      setError(result.message);
      return;
    }
    setError(null);
    setNotice(result.notice ?? null);
    drop(ids);
  }

  function accept(rows: readonly CatalogueProposalRow[]) {
    const picks = rows.map((r) => ({ proposalId: r.id, fields: ticks[r.id] ?? [] }));
    startTransition(async () => {
      settle(await acceptCatalogueProposalsAction(collectionId, picks), rows.map((r) => r.id));
    });
  }

  function reject(rows: readonly CatalogueProposalRow[]) {
    const ids = rows.map((r) => r.id);
    startTransition(async () => {
      settle(await rejectCatalogueProposalsAction(collectionId, ids), ids);
    });
  }

  function tick(id: string, field: CatalogueFillField, on: boolean) {
    setTicks((t) => {
      const now = new Set(t[id] ?? []);
      if (on) now.add(field);
      else now.delete(field);
      return { ...t, [id]: CATALOGUE_FILL_FIELDS.filter((f) => now.has(f)) };
    });
  }

  const allRows = (groups ?? []).flatMap((g) => g.rows);

  return (
    <DialogShell title="Review AI proposals" onClose={onClose} maxWidth="52rem">
      <DialogBody>
        <p style={{ margin: "0 0 0.75rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)", lineHeight: 1.5 }}>
          Only empty fields are proposed. A ticked field is written when you accept its stamp, its issue or all; it is
          then marked <span style={AI_MARK}>✦ AI</span> on the stamp until you edit it. Colours start unticked. Rejecting
          writes nothing.
        </p>
        {notice && <p style={{ margin: "0 0 0.75rem", fontSize: "0.8125rem", color: "var(--color-success)" }}>{notice}</p>}
        {groups === null ? (
          <p style={{ ...MUTED, fontSize: "0.875rem" }}>Loading…</p>
        ) : groups.length === 0 ? (
          <p style={{ ...MUTED, fontSize: "0.875rem" }}>No proposals left to review.</p>
        ) : (
          groups.map((g) => (
            <section key={g.key} style={{ marginBottom: "1rem" }}>
              <header
                style={{
                  display: "flex",
                  gap: "0.5rem",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  padding: "0.25rem 0",
                }}
              >
                <h3 style={{ margin: 0, fontSize: "0.875rem", fontWeight: 600 }}>
                  {g.title} <span style={{ ...MUTED, fontWeight: 400 }}>· {g.rows.length}</span>
                </h3>
                <span style={{ display: "flex", gap: "0.375rem" }}>
                  <DialogSecondaryButton onClick={() => accept(g.rows)} disabled={isPending} style={SMALL_BTN}>
                    Accept issue
                  </DialogSecondaryButton>
                  <DialogSecondaryButton onClick={() => reject(g.rows)} disabled={isPending} style={SMALL_BTN}>
                    Reject issue
                  </DialogSecondaryButton>
                </span>
              </header>
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {g.rows.map((r) => (
                  <ProposalRow
                    key={r.id}
                    collectionId={collectionId}
                    row={r}
                    ticked={ticks[r.id] ?? []}
                    disabled={isPending}
                    onTick={(f, on) => tick(r.id, f, on)}
                    onAccept={() => accept([r])}
                    onReject={() => reject([r])}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </DialogBody>
      <DialogFooter error={error}>
        <DialogSecondaryButton onClick={onClose}>Close</DialogSecondaryButton>
        <DialogDestructiveButton onClick={() => reject(allRows)} disabled={isPending || total === 0}>
          Reject all
        </DialogDestructiveButton>
        <DialogPrimaryButton type="button" onClick={() => accept(allRows)} disabled={isPending || total === 0}>
          Accept all ({total})
        </DialogPrimaryButton>
      </DialogFooter>
    </DialogShell>
  );
}
