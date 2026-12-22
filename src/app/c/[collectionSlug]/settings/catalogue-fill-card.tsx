"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { baseBtn } from "@/app/button-style";
import { useToast } from "@/app/toast-provider";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import {
  type CatalogueFillActionState,
  cancelCatalogueFillAction,
  getCatalogueFillStatusAction,
  startCatalogueFillAction,
} from "@/app/actions/ai-suggestions";
import type { CatalogueFillStatus } from "@/lib/ai-suggestions/catalogue-fill";
import { DEFAULT_AI_MODEL, formatUsd } from "@/lib/ai-suggestions/models";
import { SettingsFieldCard } from "./settings-field-grid";
import { CatalogueFillReviewDialog } from "./catalogue-fill-review-dialog";

// Settings → AI suggestions → **Catalogue fill** (#3265; ADR-0089 §12): how many stamps a run would
// send and what it may cost at most, the run while it is prepared and read, and the proposals that
// came back, opened on the review screen. The card loads its own status, and looks again every few
// seconds while a run is going.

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

export function CatalogueFillCard({ collectionId }: { collectionId: string }) {
  const [fill, setFill] = useState<CatalogueFillStatus | null>(null);
  const [model, setModel] = useState(DEFAULT_AI_MODEL);
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [isPending, startTransition] = useTransition();
  const { toast } = useToast();
  const mounted = useMounted();

  const running = Boolean(fill && (fill.preparing || fill.open.length > 0));

  useEffect(() => {
    let live = true;
    const load = () =>
      void getCatalogueFillStatusAction(collectionId).then((r) => {
        if (live && r.status === "success") setFill(r.fill);
      });
    load();
    // A run being prepared moves every few seconds; one being read by the provider, every few minutes.
    const timer = running ? setInterval(load, fill?.preparing ? 3_000 : 30_000) : undefined;
    return () => {
      live = false;
      if (timer) clearInterval(timer);
    };
  }, [collectionId, running, fill?.preparing]);

  function apply(result: CatalogueFillActionState) {
    if (result.fill) setFill(result.fill);
    if (result.status === "error") {
      setError(result.message);
      return;
    }
    setError(null);
    if (result.notice) toast({ message: result.notice });
  }

  const estimate = fill?.estimates.find((e) => e.model === model);
  const models = fill?.estimates ?? [];

  return (
    <SettingsFieldCard
      label="Catalogue fill"
      hint="Fill empty fields from each stamp's own catalogue photo."
      tooltip="Denomination, colour, design (the stamp's name) and inscriptions, only where the field is empty. Sent through the provider's batch service at half price; answers come back within a day as proposals you review. Nothing is written until you accept it, and accepted values are marked ✦ AI on the stamp."
      error={error}
    >
      {fill === null ? (
        <p style={helpText}>Loading…</p>
      ) : (
        <div style={{ display: "grid", gap: "0.75rem" }}>
          {fill.problem && <p style={{ ...helpText, color: "var(--color-error)" }}>{fill.problem}</p>}
          {fill.preparing ? (
            <p style={{ ...helpText, color: "var(--color-text-secondary)" }}>
              Preparing the run: {fill.preparing.done} of {fill.preparing.total} photos read…
            </p>
          ) : fill.open.length > 0 ? (
            <div style={{ display: "grid", gap: "0.5rem" }}>
              <p style={{ ...helpText, color: "var(--color-text-secondary)" }}>
                {fill.open.reduce((n, b) => n + b.requests, 0)} stamps sent {when(fill.open[0].createdAt, mounted)}; the
                answers come back within a day.
              </p>
              {fill.open.some((b) => b.error) && (
                <p style={{ ...helpText, color: "var(--color-error)" }}>{fill.open.find((b) => b.error)?.error}</p>
              )}
              <div>
                <button
                  type="button"
                  style={secondaryBtn}
                  disabled={isPending}
                  onClick={() => startTransition(async () => apply(await cancelCatalogueFillAction(collectionId)))}
                >
                  Stop the run
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: "grid", gap: "0.5rem" }}>
              <p style={{ ...helpText, color: "var(--color-text-secondary)" }}>
                {fill.candidates === 0
                  ? "No stamp with a photo has an empty field to fill."
                  : `${fill.candidates} ${fill.candidates === 1 ? "stamp" : "stamps"} with a photo and an empty field${
                      estimate ? ` · at most ${formatUsd(estimate.microUsd)} USD` : ""
                    }`}
              </p>
              {fill.candidates > 0 && (
                <>
                  {models.length > 1 && (
                    <Segmented
                      value={model}
                      onChange={setModel}
                      disabled={isPending}
                      options={models.map((m) => ({ value: m.model, label: m.label }))}
                    />
                  )}
                  <div>
                    <button
                      type="button"
                      style={primaryBtn}
                      disabled={isPending}
                      onClick={() => startTransition(async () => apply(await startCatalogueFillAction(collectionId, model)))}
                    >
                      Fill empty fields from photos
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          {fill.last && (
            <p style={helpText}>
              Last run back {when(fill.last.collectedAt, mounted)}: {fill.last.succeeded} read
              {fill.last.errored > 0 ? `, ${fill.last.errored} not` : ""} · {formatUsd(fill.last.costMicroUsd)} USD
            </p>
          )}
          {fill.pending > 0 && (
            <div>
              <button type="button" style={secondaryBtn} onClick={() => setReviewing(true)}>
                Review {fill.pending} {fill.pending === 1 ? "proposal" : "proposals"}
              </button>
            </div>
          )}
        </div>
      )}
      {reviewing && (
        <CatalogueFillReviewDialog
          collectionId={collectionId}
          onClose={() => setReviewing(false)}
          onDone={(r) => {
            if (r.fill) setFill(r.fill);
          }}
        />
      )}
    </SettingsFieldCard>
  );
}
