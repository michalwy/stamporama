"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { DIALOG_FOOTER_ACTIONS, DIALOG_FOOTER_LEADING } from "@/app/dialog-footer-style";
import {
  DialogBody,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogShell,
} from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import { useToast } from "@/app/toast-provider";
import { FILTER_CONTROL_STYLE } from "@/app/c/[collectionSlug]/shared/filter-chip";
import { DIRECTION_COLOR } from "@/app/c/[collectionSlug]/shared/figure-direction-color";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import type { PrepareOffer } from "@/lib/offers";
import { formatEntityNo } from "@/lib/quick-jump";
import { pricingPreviewNeedingColnect, pricingRuleCounts, pricingRuleTone } from "@/lib/pricing-preview";
import { factsOfOffers, seededChunk, type OfferPricingFacts } from "@/lib/pricing-facts";
import type { PricingStrategyData } from "@/lib/pricing-strategies";
import type { PricingStrategyDoc } from "@/lib/pricing-strategy";
import { formatPct } from "@/lib/price-review";
import {
  narrowReviewPreview,
  REVIEW_CHANGE_FILTER_LABEL,
  REVIEW_PREVIEW_FILTER_LABEL,
  REVIEW_PREVIEW_FILTERS,
  reviewPreviewCounts,
  reviewPreviewRequests,
  reviewPreviewRows,
  reviewResultCounts,
  reviewStrategyFor,
  type ReviewChangeFilter,
  type ReviewPreviewFilter,
  type ReviewPreviewOffer,
  type ReviewPreviewRow,
} from "@/lib/price-review-preview";
import {
  chunksOf,
  combineFacts,
  CURRENCY,
  failedRead,
  HEAD_CELL,
  MUTED,
  NOTE_CHIP,
  NUMBER_CELL,
  ONE_LINE,
  RETRY_LINK,
  OfferLinksCell,
  offerRowLinks,
  type OfferRowLinks,
  RULE_NUMBER,
  RuleChip,
  ruleChipStyle,
  STICKY_HEAD,
  STRATEGY_LABEL,
  type PreviewMarketReads,
} from "./apply-pricing-dialog";

// *Review prices* (#3046; the owner approved the mockup on 2026-12-12): the Apply pricing preview
// on the Listing screen's Price review tab. The live offers are priced by the same pure evaluator,
// each by its own strategy unless one is picked, and the result is read against the owner's rule: a
// change is made only when it is significant — the platform's percentage, or first place on Colnect
// gained or lost — and every other offer keeps its price and counts as reviewed. The write judges
// each offer again on the server and refuses one whose outcome moved.
//
// Only the app changes. An updated live listing is marked out of date and waits under *Needs
// action* for *Update via Assistant*; nothing is sent to Colnect from here.

const FACTS_CHUNK = 25;
const WRITE_CHUNK = 5;

const previewKey = (collectionId: string) => ["price-review-preview", collectionId] as const;

/** The picker's value for "each offer's own strategy". */
const OWN = "";

const COLUMNS =
  "1.75rem minmax(14rem, 2.4fr) minmax(9rem, 0.8fr) 5.25rem 5.25rem 4.75rem 7.5rem minmax(14rem, 2fr) minmax(12rem, 1.3fr)";

const ROW: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: COLUMNS,
  gap: "0.75rem",
  alignItems: "center",
  padding: "0.4375rem 0.5rem",
  borderBottom: "1px solid var(--color-border)",
  fontSize: "0.8125rem",
};

const RESULT_TONE: Record<ReviewPreviewRow["action"], string> = { update: "pink", keep: "green", skip: "slate" };

function resultStyle(action: ReviewPreviewRow["action"]): React.CSSProperties {
  const tone = RESULT_TONE[action];
  return {
    display: "inline-block",
    maxWidth: "100%",
    boxSizing: "border-box",
    padding: "0.0625rem 0.5rem",
    borderRadius: "999px",
    border: `1px solid var(--color-tag-${tone}-border)`,
    background: `var(--color-tag-${tone}-soft)`,
    color: `var(--color-tag-${tone})`,
    fontSize: "0.75rem",
    fontWeight: 600,
    ...ONE_LINE,
  };
}

function place(first: boolean | null): string {
  return first === null ? "—" : first ? "1st" : "not 1st";
}

export function ReviewPricesDialog({
  collectionId,
  collectionSlug,
  offers,
  strategies,
  initialStrategyId,
  marketReads,
  assistantPresent,
  onApplied,
  onClose,
}: {
  collectionId: string;
  /** For each row's link to the offer's own screen (#3095). */
  collectionSlug: string;
  /** The ticked live offers in view — or every one the filters match — fixed when the dialog opens. */
  offers: readonly PrepareOffer[];
  strategies: readonly PricingStrategyData[];
  /** A strategy picked on the bar for every offer; null for each offer's own. */
  initialStrategyId: string | null;
  marketReads: PreviewMarketReads;
  assistantPresent: boolean;
  onApplied: () => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [asked] = useState(() => offers.map((o) => ({ offerId: o.id, offerNo: o.offerNo, title: o.name ?? o.label })));
  // Each row's links (#3095), fixed with the offers asked for.
  const [links] = useState(() => offerRowLinks(collectionSlug, offers));
  const [picked, setPicked] = useState<string>(initialStrategyId ?? OWN);
  const [filter, setFilter] = useState<ReviewPreviewFilter>("all");
  const [ruleFilter, setRuleFilter] = useState<number | null>(null);
  /** One Result line, and which way the price moves (#3095); null / `any` for every row. */
  const [resultFilter, setResultFilter] = useState<string | null>(null);
  const [changeFilter, setChangeFilter] = useState<ReviewChangeFilter>("any");
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(() => new Set());
  const [writing, setWriting] = useState<{ done: number; total: number } | null>(null);
  const [refusals, setRefusals] = useState<ReadonlyMap<string, string>>(() => new Map());

  const docs = useMemo(
    () => new Map(strategies.flatMap((s) => (s.doc ? [[s.id, s.doc] as [string, PricingStrategyDoc]] : []))),
    [strategies]
  );
  const names = useMemo(() => new Map(strategies.map((s) => [s.id, s.name])), [strategies]);
  const defaultId = strategies.find((s) => s.isDefault)?.id ?? strategies[0]?.id ?? null;

  const chunks = useMemo(() => chunksOf(asked.map((o) => o.offerId), FACTS_CHUNK), [asked]);
  // Opened on the rows' own figures, as *Apply pricing* is (#3093); read from the server only after
  // a Colnect read or on *Try again*.
  const [seeded] = useState(() => factsOfOffers(offers));
  const { facts, loaded, failed, fetching } = useQueries({
    queries: chunks.map((chunk) => ({
      queryKey: [...previewKey(collectionId), chunk],
      queryFn: async (): Promise<OfferPricingFacts[]> => {
        const { readOfferPricingFactsAction } = await import("@/app/actions/pricing-strategies");
        return readOfferPricingFactsAction(collectionId, chunk, { review: true });
      },
      initialData: () => seededChunk(seeded, chunk),
      staleTime: Infinity,
      gcTime: 0,
    })),
    combine: combineFacts,
  });
  const ready = loaded === chunks.length;

  const reread = useCallback(
    (offerIds: readonly string[]) => {
      const wanted = new Set(offerIds);
      return queryClient.invalidateQueries({
        queryKey: previewKey(collectionId),
        predicate: (query) => {
          const chunk = query.queryKey[2];
          return Array.isArray(chunk) && chunk.some((id) => wanted.has(id));
        },
      });
    },
    [queryClient, collectionId]
  );

  const rows = useMemo(() => {
    if (!ready) return [];
    const available = new Set(docs.keys());
    const reviewOffers: ReviewPreviewOffer[] = asked.map((o) => {
      const read = facts.get(o.offerId);
      return {
        ...o,
        strategyId: reviewStrategyFor(picked || null, read?.pricing.strategyId ?? null, available, defaultId),
        readFresh: read?.pricing.review?.readFresh ?? false,
        thresholdPct: read?.pricing.thresholdPct ?? null,
      };
    });
    return reviewPreviewRows(docs, reviewOffers, facts);
  }, [ready, docs, asked, facts, picked, defaultId]);

  // The rules line reads as one strategy does — shown when every row is reviewed by the same one.
  const oneStrategy = useMemo(() => {
    const ids = new Set(rows.flatMap((r) => (r.strategyId ? [r.strategyId] : [])));
    return ids.size === 1 ? [...ids][0] : null;
  }, [rows]);
  const ruleCounts = useMemo(() => {
    const doc = oneStrategy ? docs.get(oneStrategy) : undefined;
    return doc ? pricingRuleCounts(doc, rows) : null;
  }, [oneStrategy, docs, rows]);

  const counts = reviewPreviewCounts(rows);
  const resultCounts = useMemo(() => reviewResultCounts(rows), [rows]);
  // A Result line no row has any more (after a re-read, or another strategy) narrows to nothing.
  const result = resultFilter !== null && resultCounts.some((r) => r.result === resultFilter) ? resultFilter : null;
  const shown = narrowReviewPreview(rows, { filter, rule: ruleFilter, result, change: changeFilter });
  const requests = reviewPreviewRequests(rows, unticked);
  const actionable = rows.filter((row) => row.action !== "skip");
  const allTicked = actionable.length > 0 && actionable.every((row) => !unticked.has(row.offerId));
  const nUpdate = requests.filter((r) => r.expected.action === "update").length;
  const nKeep = requests.length - nUpdate;

  /* ── Colnect market reads, asked for from here ─────────────────────────────────────────────── */
  const byId = new Map(offers.map((o) => [o.id, o]));
  const readable = pricingPreviewNeedingColnect(rows)
    .map((id) => byId.get(id))
    .filter((o): o is PrepareOffer => o !== undefined && (o.colnectMarket?.targets.length ?? 0) > 0);
  const reading = useRef<string[] | null>(null);
  const marketPending = marketReads.pending;
  const wasReading = useRef(false);
  useEffect(() => {
    if (marketPending > 0) {
      wasReading.current = true;
      return;
    }
    if (!wasReading.current) return;
    wasReading.current = false;
    const ids = reading.current ?? asked.map((o) => o.offerId);
    reading.current = null;
    void reread(ids);
  }, [marketPending, reread, asked]);

  function checkMarket() {
    if (!assistantPresent || readable.length === 0 || marketPending > 0) return;
    reading.current = readable.map((o) => o.id);
    marketReads.read(readable);
  }

  /* ── The write ─────────────────────────────────────────────────────────────────────────────── */
  function apply() {
    if (requests.length === 0 || writing) return;
    const batch = requests;
    setWriting({ done: 0, total: batch.length });
    setRefusals(new Map());
    void (async () => {
      const { reviewOfferPricesAction } = await import("@/app/actions/pricing-strategies");
      let updated = 0;
      let reviewed = 0;
      const refused = new Map<string, string>();
      for (let i = 0; i < batch.length; i += WRITE_CHUNK) {
        const chunk = batch.slice(i, i + WRITE_CHUNK);
        try {
          const result = await reviewOfferPricesAction(collectionId, chunk);
          updated += result.updated.length;
          reviewed += result.reviewed.length;
          for (const skipped of result.skipped) refused.set(skipped.offerId, skipped.message);
        } catch {
          for (const request of chunk) refused.set(request.offerId, "Failed to review the price. Please try again.");
        }
        setWriting({ done: Math.min(i + chunk.length, batch.length), total: batch.length });
      }
      onApplied();
      toast({
        message: [
          updated > 0
            ? `${updated} price${updated === 1 ? "" : "s"} updated — ${updated === 1 ? "it waits" : "they wait"} under Needs action for Update via Assistant`
            : "No price was updated",
          ...(reviewed > 0 ? [`${reviewed} reviewed, price kept`] : []),
          ...(refused.size > 0 ? [`${refused.size} not done — see the list`] : []),
        ].join(" · "),
        tone: updated + reviewed === 0 && refused.size > 0 ? "error" : "success",
      });
      if (refused.size === 0) {
        onClose();
        return;
      }
      setRefusals(refused);
      setFilter("all");
      setRuleFilter(null);
      setResultFilter(null);
      setChangeFilter("any");
      await reread(batch.map((r) => r.offerId));
      setWriting(null);
    })();
  }

  const busy = writing !== null;
  const close = () => {
    if (!busy) onClose();
  };

  return (
    <DialogShell title="Review prices" onClose={close} maxWidth="min(98vw, 140rem)" height="92vh" dismissable={!busy}>
      <DialogBody>
        <div style={STICKY_HEAD}>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.75rem 1rem" }}>
            <label style={STRATEGY_LABEL}>
              Strategy
              <select
                value={picked}
                disabled={busy}
                onChange={(e) => {
                  setPicked(e.currentTarget.value);
                  setRefusals(new Map());
                  setRuleFilter(null);
                  setResultFilter(null);
                }}
                style={{ ...FILTER_CONTROL_STYLE, fontWeight: 600 }}
              >
                <option value={OWN}>Each offer’s own strategy</option>
                {strategies.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.isDefault ? `★ ${s.name}` : s.name}
                  </option>
                ))}
              </select>
            </label>
            {ready && (
              <Segmented
                inline
                value={filter}
                onChange={setFilter}
                options={REVIEW_PREVIEW_FILTERS.map((f) => ({
                  value: f,
                  label: `${REVIEW_PREVIEW_FILTER_LABEL[f]} ${counts[f]}`,
                }))}
              />
            )}
            {ready && (
              // The Result line and the direction of the change (#3095; the owner, 2026-12-12).
              <select
                aria-label="Show the offers with this result"
                value={result ?? ""}
                disabled={busy}
                onChange={(e) => setResultFilter(e.currentTarget.value || null)}
                style={{ ...FILTER_CONTROL_STYLE, maxWidth: "22rem" }}
              >
                <option value="">Every result</option>
                {resultCounts.map((r) => (
                  <option key={r.result} value={r.result}>
                    {r.result} · {r.count}
                  </option>
                ))}
              </select>
            )}
            {ready && (
              <select
                aria-label="Show the offers whose price moves this way"
                value={changeFilter}
                disabled={busy}
                onChange={(e) => setChangeFilter(e.currentTarget.value as ReviewChangeFilter)}
                style={FILTER_CONTROL_STYLE}
              >
                {(Object.keys(REVIEW_CHANGE_FILTER_LABEL) as ReviewChangeFilter[]).map((c) => (
                  <option key={c} value={c}>
                    {REVIEW_CHANGE_FILTER_LABEL[c]}
                  </option>
                ))}
              </select>
            )}
            <span style={{ flex: "1 1 0" }} />
            <span style={{ fontSize: "0.8125rem", ...MUTED }}>
              {ready && fetching ? "Reading the figures again… " : ""}
              Significant: the platform’s percentage or more, or first place on Colnect gained or lost. Nothing is
              sent to Colnect.
            </span>
          </div>
          {ready && !failed && ruleCounts && (
            <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.875rem" }}>
              <span style={{ fontSize: "0.75rem", ...MUTED }}>Rules</span>
              {ruleCounts.map((rule) => {
                const tone = pricingRuleTone(rule.number);
                const on = ruleFilter === rule.number;
                return (
                  <button
                    key={rule.number}
                    type="button"
                    aria-pressed={on}
                    title={on ? "Show the offers of every rule" : "Show only the offers this rule decides"}
                    onClick={() => setRuleFilter(on ? null : rule.number)}
                    style={{
                      ...ruleChipStyle(rule.number),
                      cursor: "pointer",
                      font: "inherit",
                      fontSize: "0.8125rem",
                      fontWeight: 500,
                      opacity: ruleFilter === null || on ? 1 : 0.55,
                      boxShadow: on ? `0 0 0 2px var(--color-tag-${tone})` : undefined,
                    }}
                  >
                    <span style={{ ...RULE_NUMBER, background: `var(--color-tag-${tone})` }}>{rule.number}</span>
                    <span style={ONE_LINE}>{rule.text}</span>
                    <span
                      style={{
                        paddingLeft: "0.375rem",
                        borderLeft: `1px solid var(--color-tag-${tone}-border)`,
                        fontWeight: 700,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {rule.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {ready && !failed && (
            <div style={{ ...ROW, padding: "0.375rem 0.5rem", marginTop: "0.875rem", borderBottomColor: "var(--color-border-strong)" }}>
              <span>
                <input
                  type="checkbox"
                  aria-label="Tick every offer to update or keep"
                  checked={allTicked}
                  disabled={actionable.length === 0 || busy}
                  ref={(el) => {
                    if (el) el.indeterminate = !allTicked && actionable.some((row) => !unticked.has(row.offerId));
                  }}
                  onChange={() => setUnticked(allTicked ? new Set(actionable.map((row) => row.offerId)) : new Set())}
                />
              </span>
              <span style={HEAD_CELL}>Offer</span>
              <span style={HEAD_CELL}>Open</span>
              <span style={{ ...HEAD_CELL, textAlign: "right" }}>Now</span>
              <span style={{ ...HEAD_CELL, textAlign: "right" }}>New</span>
              <span style={{ ...HEAD_CELL, textAlign: "right" }}>Change</span>
              <span style={HEAD_CELL}>Place on Colnect</span>
              <span style={HEAD_CELL}>Decided by</span>
              <span style={HEAD_CELL}>Result</span>
            </div>
          )}
        </div>

        {failed ? (
          <p role="alert" style={{ margin: "0.875rem 0 0", fontSize: "0.875rem", color: "var(--color-error)" }}>
            The offers’ figures could not be read.{" "}
            <button
              type="button"
              onClick={() => void queryClient.invalidateQueries({ queryKey: previewKey(collectionId) })}
              style={RETRY_LINK}
            >
              Try again
            </button>
          </p>
        ) : !ready ? (
          <p style={{ margin: "0.875rem 0 0", fontSize: "0.875rem", ...MUTED }}>
            Reading the figures of {asked.length} offer{asked.length === 1 ? "" : "s"}…
            {chunks.length > 1 ? ` ${Math.min(loaded * FACTS_CHUNK, asked.length)} of ${asked.length}` : ""}
          </p>
        ) : (
          <div style={{ fontSize: "0.8125rem" }}>
            {shown.length === 0 && <p style={{ margin: "0.875rem 0.5rem", ...MUTED }}>No offer here.</p>}
            {shown.map((row) => (
              <ReviewRow
                key={row.offerId}
                row={row}
                links={links.get(row.offerId)}
                strategyName={!oneStrategy && row.strategyId ? (names.get(row.strategyId) ?? null) : null}
                ticked={!unticked.has(row.offerId)}
                refusal={refusals.get(row.offerId) ?? failedRead(marketReads.status(row.offerId))}
                disabled={busy}
                onToggle={() =>
                  setUnticked((current) => {
                    const next = new Set(current);
                    if (next.has(row.offerId)) next.delete(row.offerId);
                    else next.add(row.offerId);
                    return next;
                  })
                }
              />
            ))}
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <span style={{ ...DIALOG_FOOTER_LEADING, fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
          Updated offers go to Needs action on the Offers list, where Update via Assistant changes them on Colnect.
        </span>
        <div style={DIALOG_FOOTER_ACTIONS}>
          {(readable.length > 0 || marketPending > 0) && (
            <Tooltip
              content={
                assistantPresent
                  ? "Read Colnect's market for the offers skipped because their read is missing or older than their due date, one after another in your own Colnect session, a few seconds apart. The preview is then worked out again."
                  : "The Stamporama Assistant is not installed in this browser, or it has not been connected to this instance"
              }
            >
              <DialogSecondaryButton onClick={checkMarket} disabled={busy || marketPending > 0 || !assistantPresent}>
                <Icon name="assistant" size="sm" />{" "}
                {marketPending > 0
                  ? `Reading Colnect market ${marketReads.progress.done}/${marketReads.progress.total}…`
                  : `Check Colnect market (${readable.length}) and try again`}
              </DialogSecondaryButton>
            </Tooltip>
          )}
          <DialogSecondaryButton onClick={close} disabled={busy}>
            {refusals.size > 0 ? "Close" : "Cancel"}
          </DialogSecondaryButton>
          <DialogPrimaryButton type="button" onClick={apply} disabled={busy || !ready || requests.length === 0}>
            {writing
              ? `Reviewing ${writing.done}/${writing.total}…`
              : [
                  ...(nUpdate > 0 || nKeep === 0 ? [`Update ${nUpdate} price${nUpdate === 1 ? "" : "s"}`] : []),
                  ...(nKeep > 0 ? [`mark ${nKeep} reviewed`] : []),
                ].join(" · ")}
          </DialogPrimaryButton>
        </div>
      </DialogFooter>
    </DialogShell>
  );
}

function ReviewRow({
  row,
  links,
  strategyName,
  ticked,
  refusal,
  disabled,
  onToggle,
}: {
  row: ReviewPreviewRow;
  links: OfferRowLinks | undefined;
  /** Named on the row when the offers are reviewed by more than one strategy. */
  strategyName: string | null;
  ticked: boolean;
  refusal: string | null;
  disabled: boolean;
  onToggle: () => void;
}) {
  const dim = row.action === "skip" || !ticked;
  const currency = row.currency ? <span style={CURRENCY}> {row.currency}</span> : null;
  const pct = row.changePct;
  return (
    <div style={{ ...ROW, color: dim ? "var(--color-text-secondary)" : "var(--color-text-primary)" }}>
      <span>
        {row.action !== "skip" && (
          <input
            type="checkbox"
            aria-label={`Review the price of offer ${formatEntityNo(row.offerNo)}`}
            checked={ticked}
            disabled={disabled}
            onChange={onToggle}
          />
        )}
      </span>
      <span style={ONE_LINE}>
        <span style={{ ...MUTED, fontVariantNumeric: "tabular-nums" }}>{formatEntityNo(row.offerNo)}</span>{" "}
        <span style={{ fontWeight: row.action === "update" ? 600 : 400 }}>{row.title}</span>
      </span>
      <OfferLinksCell links={links} offerNo={row.offerNo} />
      <span style={NUMBER_CELL}>
        {row.current !== null ? (
          <>
            {row.current}
            {currency}
          </>
        ) : (
          <span style={MUTED}>—</span>
        )}
      </span>
      <span style={{ ...NUMBER_CELL, fontWeight: 700 }}>
        {row.price !== null ? (
          <>
            {row.price}
            {currency}
          </>
        ) : (
          <span style={{ ...MUTED, fontWeight: 400 }}>—</span>
        )}
      </span>
      <span style={NUMBER_CELL}>
        {pct === null ? (
          <span style={MUTED}>—</span>
        ) : pct === 0 ? (
          <span style={MUTED}>0%</span>
        ) : (
          <span style={{ color: DIRECTION_COLOR[pct > 0 ? "gain" : "loss"], fontWeight: 600 }}>
            {pct > 0 ? "+" : "−"}
            {formatPct(Math.abs(pct))}
          </span>
        )}
      </span>
      <span style={{ whiteSpace: "nowrap" }}>
        {row.action === "skip" ? (
          <span style={MUTED}>—</span>
        ) : row.firstBefore === row.firstAfter ? (
          place(row.firstBefore)
        ) : (
          <>
            {place(row.firstBefore)} → <strong>{place(row.firstAfter)}</strong>
          </>
        )}
      </span>
      <span style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "0.125rem" }}>
        {row.decision ? <RuleChip decision={row.decision} /> : <span style={MUTED}>—</span>}
        {strategyName && <span style={{ ...MUTED, fontSize: "0.75rem", ...ONE_LINE }}>{strategyName}</span>}
      </span>
      <span style={{ minWidth: 0, display: "flex", flexWrap: "wrap", gap: "0.25rem 0.375rem", alignItems: "center" }}>
        {refusal ? (
          <span style={{ color: "var(--color-error)", fontWeight: 500 }}>{refusal}</span>
        ) : (
          <span title={row.result} style={resultStyle(row.action)}>
            {row.result}
          </span>
        )}
        {row.notes.map((note) => (
          <span key={note.kind} style={note.kind === "part" ? MUTED : NOTE_CHIP}>
            {note.text}
          </span>
        ))}
      </span>
    </div>
  );
}
