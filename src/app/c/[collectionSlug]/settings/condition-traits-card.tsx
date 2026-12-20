"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { baseBtn } from "@/app/button-style";
import { formControl } from "@/app/control-style";
import { useToast } from "@/app/toast-provider";
import { saveConditionExpectationsAction } from "@/app/actions/conditions";
import { proposeConditionTraitsAction } from "@/app/actions/ai-suggestions";
import { useAiAvailable } from "@/app/c/[collectionSlug]/shared/use-ai-available";
import type { StampConditionData } from "@/lib/conditions";
import {
  CONDITION_TRAITS,
  TRAIT_DEFINITIONS,
  cleanExpectation,
  type ConditionExpectations,
  type ConditionTrait,
} from "@/lib/condition-traits";
import { InfoHint } from "./list-detail";

// Settings → Conditions → **What each condition says about the piece** (#3425; ADR-0089 §17). The
// AI's condition mark check compares what it sees on a scan tile with these: a condition that says
// "postmark: none" is contradicted by a postmark, one that says "any" never is. Filled by hand, or
// proposed all at once by *✦ Fill from names* and saved by the collector. Price columns only are not
// listed: no copy or tile is ever in one.

const primaryBtn: React.CSSProperties = { ...baseBtn, background: "var(--color-action-primary)", color: "#fff" };
const secondaryBtn: React.CSSProperties = {
  ...baseBtn,
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
  border: "1px solid var(--color-border-strong)",
};
const aiBtn: React.CSSProperties = { ...secondaryBtn, color: "var(--color-tag-violet)", borderColor: "var(--color-tag-violet-border)" };

const cellStyle: React.CSSProperties = { padding: "0.375rem 0.5rem", borderTop: "1px solid var(--color-border)" };
const headStyle: React.CSSProperties = {
  padding: "0.375rem 0.5rem",
  fontWeight: 500,
  textAlign: "left",
  color: "var(--color-text-muted)",
  fontSize: "0.8125rem",
};

/** The colour a value is drawn in: what a condition rules out, what it requires, what it ignores. */
function valueColor(value: string): string {
  if (value === "any") return "var(--color-text-muted)";
  if (value === "none" || value === "no") return "var(--color-error)";
  return "var(--color-success)";
}

interface Row {
  id: string;
  expectations: ConditionExpectations;
  fromNames: boolean;
}

function rowsOf(conditions: readonly StampConditionData[]): Row[] {
  return conditions
    .filter((c) => !c.priceOnly)
    .map((c) => ({ id: c.id, expectations: c.expectations, fromNames: c.expectFromNames }));
}

function sameRows(a: readonly Row[], b: readonly Row[]): boolean {
  return a.every((r, i) => CONDITION_TRAITS.every((t) => r.expectations[t] === b[i]?.expectations[t]) && r.fromNames === b[i]?.fromNames);
}

export function ConditionTraitsCard({
  collectionId,
  conditions,
}: {
  collectionId: string;
  conditions: StampConditionData[];
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const aiAvailable = useAiAvailable(collectionId);
  const saved = rowsOf(conditions);
  const [rows, setRows] = useState<Row[]>(saved);
  const [isPending, startTransition] = useTransition();
  const [proposing, setProposing] = useState(false);
  const dirty = !sameRows(rows, saved) || rows.length !== saved.length;
  const byId = new Map(conditions.map((c) => [c.id, c]));

  function setValue(id: string, trait: ConditionTrait, value: string) {
    setRows((prev) =>
      prev.map((r) =>
        r.id === id
          ? { ...r, expectations: { ...r.expectations, [trait]: cleanExpectation(trait, value) }, fromNames: false }
          : r
      )
    );
  }

  function fillFromNames() {
    setProposing(true);
    startTransition(async () => {
      const result = await proposeConditionTraitsAction(collectionId);
      setProposing(false);
      if (result.status === "error") {
        toast({ message: result.message, tone: "error" });
        return;
      }
      const proposed = new Map(result.proposals.map((p) => [p.conditionId, p.expectations]));
      setRows((prev) => prev.map((r) => (proposed.has(r.id) ? { ...r, expectations: proposed.get(r.id)!, fromNames: true } : r)));
      toast({ message: "Proposed from the names. Check the rows, then save." });
    });
  }

  function save() {
    startTransition(async () => {
      const result = await saveConditionExpectationsAction(collectionId, rows);
      if (result.status === "error") {
        toast({ message: result.message, tone: "error" });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ["conditions", collectionId] });
      router.refresh();
      toast({ message: "Saved." });
    });
  }

  if (rows.length === 0) return null;

  return (
    <section
      aria-label="What each condition says about the piece"
      style={{
        marginTop: "1.5rem",
        border: "1px solid var(--color-border)",
        borderRadius: "0.5rem",
        padding: "1rem",
        background: "var(--color-bg-elevated)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginBottom: "0.75rem", flexWrap: "wrap" }}>
        <h3 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
          What each condition says about the piece
          <InfoHint>
            The AI checks your condition marks on scan tiles against these. It only says what it sees (a
            postmark, a piece, a perfin; gum and a hinge on the back) and a mark that disagrees is
            flagged. &ldquo;any&rdquo; says nothing about the trait, so it never disagrees.
          </InfoHint>
        </h3>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          onClick={fillFromNames}
          disabled={isPending || !aiAvailable}
          style={aiBtn}
        >
          {proposing ? "Proposing…" : "✦ Fill from names"}
        </button>
        {dirty && (
          <>
            <button type="button" onClick={() => setRows(saved)} disabled={isPending} style={secondaryBtn}>
              Discard
            </button>
            <button type="button" onClick={save} disabled={isPending} style={primaryBtn}>
              Save
            </button>
          </>
        )}
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.875rem" }}>
        <thead>
          <tr>
            <th style={headStyle}>Condition</th>
            {CONDITION_TRAITS.map((t) => (
              <th key={t} style={headStyle}>
                {TRAIT_DEFINITIONS[t].label}
              </th>
            ))}
            <th style={headStyle} aria-label="Source" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const c = byId.get(r.id);
            if (!c) return null;
            return (
              <tr key={r.id}>
                <td style={{ ...cellStyle, fontWeight: 500 }}>
                  {c.name} <span style={{ color: "var(--color-text-muted)", fontWeight: 400 }}>{c.abbreviation}</span>
                  {c.symbol && <span style={{ color: "var(--color-text-muted)", fontWeight: 400 }}> {c.symbol}</span>}
                </td>
                {CONDITION_TRAITS.map((t) => (
                  <td key={t} style={cellStyle}>
                    <select
                      aria-label={`${c.name}: ${TRAIT_DEFINITIONS[t].label}`}
                      value={r.expectations[t]}
                      onChange={(e) => setValue(r.id, t, e.target.value)}
                      disabled={isPending}
                      style={{
                        ...formControl,
                        padding: "0.25rem 0.5rem",
                        border: "1px solid var(--color-border-strong)",
                        borderRadius: "0.375rem",
                        background: "var(--color-bg-elevated)",
                        color: valueColor(r.expectations[t]),
                        fontSize: "0.8125rem",
                      }}
                    >
                      {TRAIT_DEFINITIONS[t].options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </td>
                ))}
                <td style={{ ...cellStyle, color: "var(--color-text-muted)", fontSize: "0.8125rem", whiteSpace: "nowrap" }}>
                  {r.fromNames && "✦ from the name"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p style={{ margin: "0.75rem 0 0", color: "var(--color-text-muted)", fontSize: "0.8125rem" }}>
        Price columns only are not listed: no copy is ever in one.
        {!aiAvailable && " Fill from names needs AI suggestions switched on in Settings → AI suggestions."}
      </p>
    </section>
  );
}
