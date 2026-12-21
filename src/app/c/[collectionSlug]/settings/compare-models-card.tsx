"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { baseBtn } from "@/app/button-style";
import { formControl } from "@/app/control-style";
import { useToast } from "@/app/toast-provider";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import {
  type CompareActionState,
  cancelCompareRunAction,
  getCompareStatusAction,
  startCompareRunAction,
} from "@/app/actions/ai-suggestions";
import type { CompareRunView, CompareStatus } from "@/lib/ai-suggestions/batch-reads";
import {
  DEFAULT_COMPARE_TILES,
  MAX_COMPARE_TILES,
  compareEstimateMicroUsd,
  durationText,
  percentOf,
} from "@/lib/ai-suggestions/batch-read-rules";
import { DEFAULT_AI_MODEL, aiModelLabel, formatUsd } from "@/lib/ai-suggestions/models";
import { SettingsFieldCard } from "./settings-field-grid";

// Settings → AI suggestions → **Compare on my tiles** (#3271; ADR-0089 §15): a model re-reads tiles
// already identified, blind, through the batch at half price, and each read is scored as the hit rate
// is. The runs are shown beside the live hit rate of the last 90 days, so a model can be judged on the
// collection's own tiles before switching to it. Nothing is written to the tiles.

const helpText: React.CSSProperties = {
  color: "var(--color-text-muted)",
  fontSize: "0.8125rem",
  lineHeight: 1.5,
  margin: 0,
};

const primaryBtn: React.CSSProperties = { ...baseBtn, background: "var(--color-action-primary)", color: "#fff" };
const secondaryBtn: React.CSSProperties = {
  ...baseBtn,
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
  border: "1px solid var(--color-border-strong)",
};
const cell: React.CSSProperties = { padding: "0.25rem 0.5rem 0.25rem 0", textAlign: "right", whiteSpace: "nowrap" };
const headCell: React.CSSProperties = { ...cell, fontWeight: 500 };

const NEVER_CHANGES = () => () => {};

function useMounted(): boolean {
  return useSyncExternalStore(
    NEVER_CHANGES,
    () => true,
    () => false
  );
}

function when(iso: string, mounted: boolean): string {
  if (!mounted) return "";
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function pct(part: number, whole: number): string {
  const p = percentOf(part, whole);
  return p === null ? "—" : `${p}%`;
}

/** The tile count as typed, or null while it is not a whole number from 1 up. */
function parseTiles(text: string): number | null {
  const n = Number(text.trim());
  return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_COMPARE_TILES) : null;
}

function RunRow({ run, mounted }: { run: CompareRunView; mounted: boolean }) {
  const f = run.figures;
  const label = run.status === "running" ? `round ${Math.max(1, run.round)} · ${f.finished} of ${f.tiles} back` : null;
  return (
    <tr style={{ borderTop: "1px solid var(--color-border)" }}>
      <td style={{ ...cell, textAlign: "left" }}>
        {aiModelLabel(run.model)}
        <div style={{ ...helpText, fontSize: "0.75rem" }}>
          {when(run.createdAt, mounted)}
          {label ? ` · ${label}` : run.status === "canceled" ? " · stopped" : ""}
        </div>
      </td>
      <td style={cell}>{f.tiles}</td>
      <td style={cell}>{pct(f.first, f.scored)}</td>
      <td style={cell}>{pct(f.first + f.listed, f.scored)}</td>
      <td style={cell}>{f.unanswered > 0 ? f.unanswered : "—"}</td>
      <td style={cell}>{f.costPer1000MicroUsd === null ? "—" : `${formatUsd(f.costPer1000MicroUsd)} USD`}</td>
      <td style={cell}>{run.durationMs === null ? "—" : durationText(run.durationMs)}</td>
    </tr>
  );
}

export function CompareModelsCard({ collectionId }: { collectionId: string }) {
  const [compare, setCompare] = useState<CompareStatus | null>(null);
  const [model, setModel] = useState(DEFAULT_AI_MODEL);
  const [tilesDraft, setTilesDraft] = useState(String(DEFAULT_COMPARE_TILES));
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const { toast } = useToast();
  const mounted = useMounted();

  const running = compare?.runs.find((r) => r.status === "running") ?? null;

  useEffect(() => {
    let live = true;
    const load = () =>
      void getCompareStatusAction(collectionId).then((r) => {
        if (live && r.status === "success") setCompare(r.compare);
      });
    load();
    // A batch round comes back within minutes to hours: looking every half minute is plenty.
    const timer = running ? setInterval(load, 30_000) : undefined;
    return () => {
      live = false;
      if (timer) clearInterval(timer);
    };
  }, [collectionId, running]);

  function apply(result: CompareActionState) {
    if (result.compare) setCompare(result.compare);
    if (result.status === "error") {
      setError(result.message);
      return;
    }
    setError(null);
    if (result.notice) toast({ message: result.notice });
  }

  const wanted = parseTiles(tilesDraft);
  const tiles = compare && wanted !== null ? Math.min(wanted, compare.available) : 0;
  const typical = compare?.models.find((m) => m.model === model)?.typicalLiveMicroUsd ?? null;
  const estimate = tiles > 0 ? compareEstimateMicroUsd(model, tiles, typical) : 0;

  return (
    <SettingsFieldCard
      label="Compare on my tiles"
      hint="Try a model on tiles you have already identified, before switching to it."
      tooltip="The model re-reads identified tiles blind — told nothing of what they are — through the provider's batch service at half price, and each read is scored as the hit rate is: right first, on the list, or missed. The figures come in within a day. Nothing is written to the tiles; the cost counts toward the monthly limit."
      error={error}
    >
      {compare === null ? (
        <p style={helpText}>Loading…</p>
      ) : (
        <div style={{ display: "grid", gap: "0.75rem" }}>
          {running ? (
            <div style={{ display: "grid", gap: "0.5rem" }}>
              <p style={{ ...helpText, color: "var(--color-text-secondary)" }}>
                {aiModelLabel(running.model)} is reading {running.figures.tiles} tiles: round {Math.max(1, running.round)},{" "}
                {running.figures.finished} back so far.
              </p>
              <div>
                <button
                  type="button"
                  style={secondaryBtn}
                  disabled={isPending}
                  onClick={() => startTransition(async () => apply(await cancelCompareRunAction(collectionId, running.id)))}
                >
                  Stop the comparison
                </button>
              </div>
            </div>
          ) : compare.available === 0 ? (
            <p style={{ ...helpText, color: "var(--color-text-secondary)" }}>
              No identified tile with a picture yet. Identify a few cards first.
            </p>
          ) : (
            <div style={{ display: "grid", gap: "0.5rem" }}>
              {compare.models.length > 1 && (
                <Segmented
                  value={model}
                  onChange={setModel}
                  disabled={isPending}
                  options={compare.models.map((m) => ({ value: m.model, label: m.label }))}
                />
              )}
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                <NumericInput
                  kind="number"
                  aria-label="Tiles to compare on"
                  value={tilesDraft}
                  onChange={(e) => setTilesDraft(e.target.value)}
                  disabled={isPending}
                  style={{ ...formControl, width: "5rem", textAlign: "right" }}
                  {...NO_AUTOFILL}
                />
                <span style={{ ...helpText, color: "var(--color-text-secondary)" }}>
                  of {compare.available} identified {compare.available === 1 ? "tile" : "tiles"}, newest first
                  {tiles > 0 ? ` · at most ${formatUsd(estimate)} USD` : ""}
                </span>
              </div>
              <div>
                <button
                  type="button"
                  style={primaryBtn}
                  disabled={isPending || tiles === 0}
                  onClick={() => startTransition(async () => apply(await startCompareRunAction(collectionId, model, tiles)))}
                >
                  Compare on {tiles} {tiles === 1 ? "tile" : "tiles"}
                </button>
              </div>
            </div>
          )}

          {(compare.runs.length > 0 || compare.live.length > 0) && (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
              <thead>
                <tr style={{ color: "var(--color-text-muted)" }}>
                  <th style={{ ...headCell, textAlign: "left" }}>Run</th>
                  <th style={headCell}>Tiles</th>
                  <th style={headCell}>First right</th>
                  <th style={headCell}>On the list</th>
                  <th style={headCell}>No answer</th>
                  <th style={headCell}>Per 1000 tiles</th>
                  <th style={headCell}>Took</th>
                </tr>
              </thead>
              <tbody>
                {compare.live.map((hit) => (
                  <tr key={`live-${hit.model}`} style={{ borderTop: "1px solid var(--color-border)" }}>
                    <td style={{ ...cell, textAlign: "left" }}>
                      {aiModelLabel(hit.model)}
                      <div style={{ ...helpText, fontSize: "0.75rem" }}>live, last 90 days</div>
                    </td>
                    <td style={cell}>{hit.identified}</td>
                    <td style={cell}>{pct(hit.first, hit.identified)}</td>
                    <td style={cell}>{pct(hit.first + hit.listed, hit.identified)}</td>
                    <td style={cell}>—</td>
                    <td style={cell}>—</td>
                    <td style={cell}>—</td>
                  </tr>
                ))}
                {compare.runs.map((run) => (
                  <RunRow key={run.id} run={run} mounted={mounted} />
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </SettingsFieldCard>
  );
}
