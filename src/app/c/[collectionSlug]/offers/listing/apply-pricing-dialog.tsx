"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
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
import type { MarketReadStatus } from "@/lib/colnect-market-queue";
import type { PrepareOffer } from "@/lib/offers/prepare";
import { formatEntityNo } from "@/lib/quick-jump";
import {
  filterPricingPreview,
  filterPricingPreviewByRule,
  PRICING_PREVIEW_FILTERS,
  PRICING_PREVIEW_FILTER_LABEL,
  pricingPreviewCounts,
  pricingPreviewGroup,
  pricingPreviewNeedingColnect,
  pricingPreviewRequests,
  pricingPreviewRows,
  pricingRuleCounts,
  pricingRuleTone,
  type PricingPreviewFilter,
  type PricingPreviewRow,
} from "@/lib/pricing-preview";
import type { PricingDecision } from "@/lib/pricing-strategy-trace";
import { factsOfOffers, seededChunk, type OfferPricingFacts } from "@/lib/pricing-facts";
import type { PricingStrategyData } from "@/lib/pricing-strategies";

// *Apply pricing* (#2953; ADR-0085): what a saved strategy would do to each ticked offer, shown
// before anything is written — the price it has, the price it gets, the rule that decided — and then
// written, exactly as shown, for the rows left ticked. The preview is worked out here by the same
// pure evaluator the server runs; the write evaluates again on the server and refuses an offer whose
// price would no longer be the one shown.
//
// Only prices in the app change. Nothing is sent to Colnect, and Colnect is read only when the
// collector presses the button that reads it.

/** How many offers one read of the figures covers: a Listing page's worth, since each costs what a
 *  Listing row costs. Only a re-read asks the server — after a Colnect market read, or *Try again*:
 *  the dialog opens on the figures of the rows it was given ({@link factsOfOffers}). */
const FACTS_CHUNK = 25;

/** How many offers one write prices — the bulk pricing buttons' own figure (#2826), so the button's
 *  count moves every second or two. */
const WRITE_CHUNK = 5;

const previewKey = (collectionId: string) => ["pricing-preview", collectionId] as const;

export function chunksOf<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/** Every chunk's read as one answer. Outside the component, so its identity is stable and the
 *  combined result is rebuilt only when a chunk's own result changes. */
export function combineFacts(results: UseQueryResult<OfferPricingFacts[]>[]) {
  return {
    facts: new Map(results.flatMap((r) => r.data ?? []).map((f) => [f.offerId, f] as const)),
    loaded: results.filter((r) => r.data !== undefined).length,
    failed: results.some((r) => r.isError),
    fetching: results.some((r) => r.isFetching),
  };
}

/** What the collection's Colnect market reads offer the dialog — the Listing screen's own queue. */
export interface PreviewMarketReads {
  read: (offers: readonly PrepareOffer[]) => void;
  status: (offerId: string) => MarketReadStatus;
  pending: number;
  progress: { done: number; total: number };
}

const COLUMNS = "1.75rem minmax(14rem, 2.4fr) minmax(9rem, 0.8fr) 5.75rem 5.75rem 4.5rem minmax(16rem, 2.2fr) minmax(10rem, 1.2fr)";

/** A line of the list — the column heads' and an offer's alike. */
const ROW: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: COLUMNS,
  gap: "0.75rem",
  alignItems: "center",
  padding: "0.4375rem 0.5rem",
  borderBottom: "1px solid var(--color-border)",
  fontSize: "0.8125rem",
};

/** Pinned to the top of the dialog's scrolling body, over its padding, so no row shows above it. The
 *  offset matches the pull into the padding: a sticky box keeps clear of its scroller's padding, so at
 *  `top: 0` it was pushed a padding's height down over the first row (#3033). */
export const STICKY_HEAD: React.CSSProperties = {
  position: "sticky",
  top: "-1.5rem",
  zIndex: 1,
  margin: "-1.5rem -1.5rem 0",
  padding: "1.5rem 1.5rem 0",
  background: "var(--color-bg-elevated)",
};

export const STRATEGY_LABEL: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-secondary)",
};

export const RETRY_LINK: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  color: "var(--color-accent)",
  cursor: "pointer",
  fontSize: "inherit",
  textDecoration: "underline",
};

export const HEAD_CELL: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 700,
  letterSpacing: "0.05em",
  textTransform: "uppercase",
  color: "var(--color-text-muted)",
};

export const NUMBER_CELL: React.CSSProperties = {
  textAlign: "right",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
};

export const MUTED: React.CSSProperties = { color: "var(--color-text-muted)" };

export const CURRENCY: React.CSSProperties = { ...MUTED, fontSize: "0.6875rem", fontWeight: 400 };

/** The number of the rule that decided, as the editor's rule list numbers it — filled with the
 *  rule's colour (#3038). */
export const RULE_NUMBER: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  minWidth: "1.25rem",
  height: "1.25rem",
  padding: "0 0.25rem",
  boxSizing: "border-box",
  borderRadius: "999px",
  color: "var(--color-bg-elevated)",
  fontSize: "0.6875rem",
  fontWeight: 700,
  fontVariantNumeric: "tabular-nums",
};

/** A rule as a chip in its own colour (#3038): the eye finds a rule's rows by colour before reading. */
export function ruleChipStyle(number: number | null): React.CSSProperties {
  const tone = pricingRuleTone(number);
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.4375rem",
    maxWidth: "100%",
    boxSizing: "border-box",
    padding: "0.125rem 0.625rem 0.125rem 0.1875rem",
    borderRadius: "999px",
    border: `1px solid var(--color-tag-${tone}-border)`,
    background: `var(--color-tag-${tone}-soft)`,
    color: `var(--color-tag-${tone})`,
    fontSize: "0.8125rem",
    fontWeight: 500,
  };
}

export const ONE_LINE: React.CSSProperties = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

/** The rule that decided a row, as a chip: its number in its colour, its words on one line. */
export function RuleChip({ decision }: { decision: PricingDecision }) {
  const tone = pricingRuleTone(decision.number);
  return (
    <span title={decision.text} style={ruleChipStyle(decision.number)}>
      {decision.number !== null && (
        <span style={{ ...RULE_NUMBER, background: `var(--color-tag-${tone})` }}>{decision.number}</span>
      )}
      <span style={{ ...ONE_LINE, ...(decision.number === null ? { paddingLeft: "0.4375rem" } : {}) }}>{decision.text}</span>
    </span>
  );
}

const NOTE_CELL: React.CSSProperties = {
  minWidth: 0,
  display: "flex",
  flexWrap: "wrap",
  gap: "0.25rem 0.375rem",
  alignItems: "center",
};

export const NOTE_CHIP: React.CSSProperties = {
  display: "inline-block",
  padding: "0.0625rem 0.5rem",
  borderRadius: "999px",
  border: "1px solid var(--color-warning-border)",
  background: "var(--color-warning-soft)",
  color: "var(--color-warning)",
  fontSize: "0.75rem",
  fontWeight: 500,
};

export function ApplyPricingDialog({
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
  /** The ticked offers in view — or, with nothing ticked, every offer the filters match (#3029) — as
   *  the Listing rows now read; the set is fixed when the dialog opens. */
  offers: readonly PrepareOffer[];
  /** The collection's strategies that can be run. */
  strategies: readonly PricingStrategyData[];
  initialStrategyId: string;
  marketReads: PreviewMarketReads;
  /** Whether the Assistant is there to read Colnect's market with. */
  assistantPresent: boolean;
  /** Prices were written: the Listing rows are read again. */
  onApplied: () => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  // The offers asked for are those ticked when the dialog opened; a tick changed behind it, or a row
  // that left the list, does not change what is being previewed.
  const [asked] = useState(() => offers.map((o) => ({ offerId: o.id, offerNo: o.offerNo, title: o.name ?? o.label })));
  // Each row's links (#3095), fixed with the offers asked for.
  const [links] = useState(() => offerRowLinks(collectionSlug, offers));
  const [strategyId, setStrategyId] = useState(initialStrategyId);
  const [filter, setFilter] = useState<PricingPreviewFilter>("all");
  /** The rule whose offers alone are shown (#3038); null for every rule. */
  const [ruleFilter, setRuleFilter] = useState<number | null>(null);
  const [onlyUnpriced, setOnlyUnpriced] = useState(false);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(() => new Set());
  const [writing, setWriting] = useState<{ done: number; total: number } | null>(null);
  /** What the last write refused, against its offer — kept on the row until the next write. */
  const [refusals, setRefusals] = useState<ReadonlyMap<string, string>>(() => new Map());

  const strategy = strategies.find((s) => s.id === strategyId) ?? strategies[0] ?? null;
  const doc = strategy?.doc ?? null;

  const chunks = useMemo(() => chunksOf(asked.map((o) => o.offerId), FACTS_CHUNK), [asked]);
  // The figures of the rows given, fixed when the dialog opens as the offers asked for are (#3093).
  const [seeded] = useState(() => factsOfOffers(offers));
  const { facts, loaded, failed, fetching } = useQueries({
    queries: chunks.map((chunk) => ({
      queryKey: [...previewKey(collectionId), chunk],
      queryFn: async (): Promise<OfferPricingFacts[]> => {
        const { readOfferPricingFactsAction } = await import("@/app/actions/pricing-strategies");
        return readOfferPricingFactsAction(collectionId, chunk);
      },
      // Opened on the rows' own figures — the rows as the screen now reads them, a saved price typed
      // on one included — and never kept past the dialog: a later opening starts from the rows again.
      // Read from the server only when asked to (after a Colnect read, or *Try again*).
      initialData: () => seededChunk(seeded, chunk),
      staleTime: Infinity,
      gcTime: 0,
    })),
    combine: combineFacts,
  });
  const ready = loaded === chunks.length;

  /** Read again the chunks that hold any of these offers. */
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

  const rows = useMemo(
    () => (doc && ready ? pricingPreviewRows(doc, asked, facts, { onlyUnpriced }) : []),
    [doc, ready, asked, facts, onlyUnpriced]
  );
  const counts = pricingPreviewCounts(rows);
  const ruleCounts = useMemo(() => (doc ? pricingRuleCounts(doc, rows) : null), [doc, rows]);
  const shown = filterPricingPreviewByRule(filterPricingPreview(rows, filter), ruleFilter);
  const requests = pricingPreviewRequests(rows, unticked);
  const changing = rows.filter((row) => pricingPreviewGroup(row) === "change");
  const allTicked = changing.length > 0 && changing.every((row) => !unticked.has(row.offerId));

  /* ── Colnect market reads, asked for from here ─────────────────────────────────────────────── */
  const byId = new Map(offers.map((o) => [o.id, o]));
  const readable = pricingPreviewNeedingColnect(rows)
    .map((id) => byId.get(id))
    .filter((o): o is PrepareOffer => o !== undefined && (o.colnectMarket?.targets.length ?? 0) > 0);
  // When the screen's market reads run dry — those asked for here, or a run started on the bar that
  // was still going when the dialog opened — the offers' figures are read again and the preview
  // follows: the ones asked for here, or all of them.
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
    if (!strategy || requests.length === 0 || writing) return;
    const batch = requests;
    setWriting({ done: 0, total: batch.length });
    setRefusals(new Map());
    void (async () => {
      const { applyPricingStrategyAction } = await import("@/app/actions/pricing-strategies");
      let priced = 0;
      let raised = 0;
      const refused = new Map<string, string>();
      for (let i = 0; i < batch.length; i += WRITE_CHUNK) {
        const chunk = batch.slice(i, i + WRITE_CHUNK);
        try {
          const result = await applyPricingStrategyAction(collectionId, strategy.id, chunk, { onlyUnpriced });
          priced += result.succeeded.length;
          raised += result.raised.length;
          for (const skipped of result.skipped) refused.set(skipped.offerId, skipped.message);
        } catch {
          for (const request of chunk) refused.set(request.offerId, "Failed to set the price. Please try again.");
        }
        setWriting({ done: Math.min(i + chunk.length, batch.length), total: batch.length });
      }
      onApplied();
      toast({
        message: [
          priced > 0 ? `${priced} offer${priced === 1 ? "" : "s"} priced by “${strategy.name}”` : "No offer was priced",
          ...(raised > 0 ? [`${raised} raised to the platform's minimum price`] : []),
          ...(refused.size > 0 ? [`${refused.size} not set — see the list`] : []),
        ].join(" · "),
        tone: priced === 0 && refused.size > 0 ? "error" : "success",
      });
      if (refused.size === 0) {
        onClose();
        return;
      }
      // Something was refused: the dialog stays, the figures are read again, and each refusal is
      // said against its row.
      setRefusals(refused);
      setFilter("all");
      setRuleFilter(null);
      await reread(batch.map((r) => r.offerId));
      setWriting(null);
    })();
  }

  const busy = writing !== null;
  /** Closing waits for a write to end: the prices being set are then said, not lost sight of. */
  const close = () => {
    if (!busy) onClose();
  };

  return (
    <DialogShell
      title="Apply pricing"
      onClose={close}
      maxWidth="min(98vw, 140rem)"
      height="92vh"
      dismissable={!busy}
    >
      <DialogBody>
        {/* The strategy, the filter and the column heads stay put while the offers scroll under them. */}
        <div style={STICKY_HEAD}>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.75rem 1rem" }}>
            <label style={STRATEGY_LABEL}>
              Strategy
              <select
                value={strategy?.id ?? ""}
                disabled={busy}
                onChange={(e) => {
                  setStrategyId(e.currentTarget.value);
                  setRefusals(new Map());
                  setRuleFilter(null);
                }}
                style={{ ...FILTER_CONTROL_STYLE, fontWeight: 600 }}
              >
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
                options={PRICING_PREVIEW_FILTERS.map((f) => ({
                  value: f,
                  label: `${PRICING_PREVIEW_FILTER_LABEL[f]} ${counts[f]}`,
                }))}
              />
            )}
            <span style={{ flex: "1 1 0" }} />
            <span style={{ fontSize: "0.8125rem", ...MUTED }}>
              {ready && fetching ? "Reading the figures again… " : ""}
              Prices change in the app only. Nothing is sent to Colnect.
            </span>
          </div>
          {ready && !failed && ruleCounts && (
            // Every rule of the strategy with how many offers it decides; one clicked shows only those.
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
                  aria-label="Tick every offer whose price changes"
                  checked={allTicked}
                  disabled={changing.length === 0 || busy}
                  ref={(el) => {
                    if (el) el.indeterminate = !allTicked && changing.some((row) => !unticked.has(row.offerId));
                  }}
                  onChange={() => setUnticked(allTicked ? new Set(changing.map((row) => row.offerId)) : new Set())}
                />
              </span>
              <span style={HEAD_CELL}>Offer</span>
              <span style={HEAD_CELL}>Open</span>
              <span style={{ ...HEAD_CELL, textAlign: "right" }}>Now</span>
              <span style={{ ...HEAD_CELL, textAlign: "right" }}>New</span>
              <span style={{ ...HEAD_CELL, textAlign: "right" }}>Change</span>
              <span style={HEAD_CELL}>Decided by</span>
              <span style={HEAD_CELL}>Note</span>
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
              <PreviewRow
                key={row.offerId}
                row={row}
                links={links.get(row.offerId)}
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
        <label
          style={{
            ...DIALOG_FOOTER_LEADING,
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            fontSize: "0.8125rem",
            color: "var(--color-text-secondary)",
          }}
        >
          <input
            type="checkbox"
            checked={onlyUnpriced}
            disabled={busy}
            onChange={(e) => setOnlyUnpriced(e.currentTarget.checked)}
          />
          Only offers without a price
        </label>
        <div style={DIALOG_FOOTER_ACTIONS}>
          {(readable.length > 0 || marketPending > 0) && (
            <Tooltip
              content={
                assistantPresent
                  ? "Read Colnect's market for the offers skipped because it was never read, one after another in your own Colnect session, a few seconds apart. The preview is then worked out again."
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
              ? `Setting ${writing.done}/${writing.total}…`
              : `Set ${requests.length} price${requests.length === 1 ? "" : "s"}`}
          </DialogPrimaryButton>
        </div>
      </DialogFooter>
    </DialogShell>
  );
}

/** Where a row of the pricing dialogs leads (#3095; the owner, 2026-12-12): the offer's own screen,
 *  and its listing on the marketplace once it has one. */
export interface OfferRowLinks {
  details: string;
  listing: { url: string; platform: string } | null;
}

/** Each offer's {@link OfferRowLinks}, by id, off the rows the dialog was opened with. */
export function offerRowLinks(collectionSlug: string, offers: readonly PrepareOffer[]): ReadonlyMap<string, OfferRowLinks> {
  return new Map(
    offers.map((o) => [
      o.id,
      {
        details: `/c/${collectionSlug}/offers/${o.id}`,
        listing: o.url ? { url: o.url, platform: o.platformName } : null,
      },
    ])
  );
}

const ROW_LINK: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  color: "var(--color-accent)",
  textDecoration: "none",
  whiteSpace: "nowrap",
};

/** The row's two links, each in a new tab so the preview stays as it is. */
export function OfferLinksCell({ links, offerNo }: { links: OfferRowLinks | undefined; offerNo: number }) {
  if (!links) return <span />;
  return (
    <span style={{ display: "flex", alignItems: "center", gap: "0.75rem", minWidth: 0 }}>
      <Tooltip content={`Open offer ${formatEntityNo(offerNo)} in a new tab`}>
        <a href={links.details} target="_blank" rel="noopener noreferrer" style={ROW_LINK}>
          <Icon name="open" size="xs" /> Details
        </a>
      </Tooltip>
      {links.listing && (
        <Tooltip content={`The listing on ${links.listing.platform}, in a new tab`}>
          <a href={links.listing.url} target="_blank" rel="noopener noreferrer" style={ROW_LINK}>
            {links.listing.platform} <Icon name="externalLink" size="xs" />
          </a>
        </Tooltip>
      )}
    </span>
  );
}

/** A Colnect market read that failed, said against its row. */
export function failedRead(status: MarketReadStatus): string | null {
  return status.kind === "failed" ? status.message : null;
}

function PreviewRow({
  row,
  links,
  ticked,
  refusal,
  disabled,
  onToggle,
}: {
  row: PricingPreviewRow;
  links: OfferRowLinks | undefined;
  ticked: boolean;
  refusal: string | null;
  disabled: boolean;
  onToggle: () => void;
}) {
  const group = pricingPreviewGroup(row);
  const dim = group !== "change" || !ticked;
  const currency = row.currency ? <span style={CURRENCY}> {row.currency}</span> : null;
  return (
    <div style={{ ...ROW, color: dim ? "var(--color-text-secondary)" : "var(--color-text-primary)" }}>
      <span>
        {group === "change" && (
          <input
            type="checkbox"
            aria-label={`Set the price of offer ${formatEntityNo(row.offerNo)}`}
            checked={ticked}
            disabled={disabled}
            onChange={onToggle}
          />
        )}
      </span>
      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        <span style={{ ...MUTED, fontVariantNumeric: "tabular-nums" }}>{formatEntityNo(row.offerNo)}</span>{" "}
        <span style={{ fontWeight: group === "change" ? 600 : 400 }}>{row.title}</span>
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
        {row.status === "new" && <span style={MUTED}>new</span>}
        {row.status === "change" && row.diff && (
          <span style={{ color: DIRECTION_COLOR[row.diff.startsWith("+") ? "gain" : "loss"], fontWeight: 600 }}>
            {row.diff}
          </span>
        )}
        {(row.status === "same" || row.status === "kept" || row.status === "priced") && (
          <span style={MUTED}>no change</span>
        )}
      </span>
      <span style={{ minWidth: 0 }}>
        {row.status === "skip" ? (
          <span style={{ color: "var(--color-warning)", fontWeight: 600 }}>Skipped</span>
        ) : row.decision ? (
          <RuleChip decision={row.decision} />
        ) : (
          <span style={MUTED}>—</span>
        )}
      </span>
      <span style={NOTE_CELL}>
        {refusal && <span style={{ color: "var(--color-error)", fontWeight: 500 }}>{refusal}</span>}
        {row.status === "skip" && row.reason && <span style={NOTE_CHIP}>{row.reason}</span>}
        {(row.status === "kept" || row.status === "priced") && row.reason && <span style={MUTED}>{row.reason}</span>}
        {row.notes.map((note) =>
          note.hint ? (
            <Tooltip key={note.kind} content={note.hint}>
              <span style={note.kind === "part" ? MUTED : NOTE_CHIP}>{note.text}</span>
            </Tooltip>
          ) : (
            <span key={note.kind} style={note.kind === "part" ? MUTED : NOTE_CHIP}>
              {note.text}
            </span>
          )
        )}
      </span>
    </div>
  );
}
