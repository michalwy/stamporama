"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, DialogPrimaryButton, DialogSecondaryButton } from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import { baseBtn } from "@/app/button-style";
import { formControl } from "@/app/control-style";
import { useToast } from "@/app/toast-provider";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { usePersistedCollectionValue } from "@/app/c/[collectionSlug]/shared/use-persisted-collection-value";
import { inAppLeave } from "@/lib/in-app-leave";
import type { PricingStrategyData } from "@/lib/pricing-strategies";
import { blankPricingStrategy, starterPricingStrategy, type PricingStrategyDoc } from "@/lib/pricing-strategy";
import { findPricingNode, samePricingStrategy, uniqueStrategyName } from "@/lib/pricing-strategy-edit";
import { pricingRuleList } from "@/lib/pricing-strategy-list";
import { pricingTrace } from "@/lib/pricing-strategy-trace";
import { PRICING_FINAL_BLOCK_ID } from "@/lib/pricing-strategy-tree";
import { formatEntityNo } from "@/lib/quick-jump";
import { PricingBlockInspector } from "./pricing-block-inspector";
import { PricingOutcomeLines } from "./pricing-outcome-lines";
import { PricingRulesLegend, PricingRulesView } from "./pricing-rules-view";
import { CAP, PANE } from "./pricing-styles";
import { PricingTestPane } from "./pricing-test-pane";
import { PricingTreeView } from "./pricing-tree-view";
import { pricingStrategyKeys, usePricingStrategies, usePricingTest } from "./use-pricing-strategies";

// The Pricing strategies screen (#2952; ADR-0085): the collection's saved strategies on the left, the
// selected one in the middle, and on the right the same strategy tried on an offer. Nothing is saved
// until *Save*: what is in the middle is a draft, and the test runs on the draft.
//
// The middle has two views of the one draft (#2954): **Rules**, the ordered list, and **Tree**, the
// same strategy as blocks and arrows — the only one in which a question can hang from another's
// *yes*. Both edit the same document through `pricing-strategy-edit.ts`, so there is nothing to keep
// in step between them.

/** The address parameter that names the selected strategy, so a reload keeps it. */
const STRATEGY_PARAM = "strategy";

/** The longest name a strategy takes (`pricing-strategies.ts`). */
const NAME_LENGTH = 80;

/** What the draft stands for when it is a strategy that was never saved. */
const NEW = "new";

/** The two views of a strategy. */
type View = "rules" | "tree";

const VIEWS: { value: View; label: string }[] = [
  { value: "rules", label: "Rules" },
  { value: "tree", label: "Tree" },
];

/** The names a new strategy starts under. */
const BLANK_NAME = "New strategy";
const TEMPLATE_NAME = "Undercut Colnect’s lowest";

/**
 * The strategy being edited, where it differs from what is saved — or a new one, not saved yet.
 * `target` is the saved strategy's id, so a re-read of the list (after *Make default*, say) leaves a
 * half-made change alone.
 */
interface Draft {
  target: string;
  name: string;
  doc: PricingStrategyDoc;
}

type Asking =
  | { kind: "none" }
  /** Something would take the draft away: ask first. */
  | { kind: "leave"; proceed: () => void }
  | { kind: "delete"; strategy: PricingStrategyData };

const LIST_ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.375rem",
  width: "100%",
  padding: "0.5rem 0.625rem",
  border: "1px solid transparent",
  borderRadius: "0.375rem",
  background: "none",
  color: "var(--color-text-primary)",
  fontSize: "0.875rem",
  textAlign: "left",
  cursor: "pointer",
};

const LIST_ROW_SELECTED: React.CSSProperties = {
  background: "var(--color-accent-soft)",
  border: "1px solid var(--color-accent-border)",
  fontWeight: 600,
};

const NOTICE: React.CSSProperties = { margin: 0, fontSize: "0.875rem", color: "var(--color-text-muted)" };

export function PricingStrategiesPanel({ collectionId }: { collectionId: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const strategiesQuery = usePricingStrategies(collectionId);
  const test = usePricingTest(collectionId);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [asking, setAsking] = useState<Asking>({ kind: "none" });
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();
  // The view last used is the one opened next: a collector who builds in the tree stays in it.
  const [storedView, rememberView] = usePersistedCollectionValue("pricing-strategy-view", collectionId);
  const view: View = storedView === "tree" ? "tree" : "rules";
  /** The block the Tree view's side panel shows. An id no block of the draft has shows nothing. */
  const [selectedBlock, setSelectedBlock] = useState<string | null>(null);

  const strategies = useMemo(() => strategiesQuery.data ?? [], [strategiesQuery.data]);
  const names = strategies.map((s) => s.name);

  // The strategy the address names; without one, the default — the one Listing runs.
  const selectedId = searchParams.get(STRATEGY_PARAM);
  const selected =
    strategies.find((s) => s.id === selectedId) ?? strategies.find((s) => s.isDefault) ?? strategies[0] ?? null;

  const isNew = draft?.target === NEW;
  const saved = isNew ? null : selected;
  const editing = draft && (isNew || draft.target === saved?.id) ? draft : null;
  const name = editing?.name ?? saved?.name ?? "";
  const doc = editing?.doc ?? saved?.doc ?? null;
  const dirty =
    isNew || (editing !== null && saved !== null && (editing.name !== saved.name || !samePricingStrategy(editing.doc, saved.doc)));

  const list = useMemo(() => (doc ? pricingRuleList(doc) : null), [doc]);
  const inspected =
    view === "tree" && doc && selectedBlock && (selectedBlock === PRICING_FINAL_BLOCK_ID || findPricingNode(doc, selectedBlock))
      ? selectedBlock
      : null;
  const trace = useMemo(() => (doc ? pricingTrace(doc, test.facts) : null), [doc, test.facts]);

  // Leaving with a change not saved asks first. Closing or reloading the window gets the browser's
  // own question, the only one it allows (as Settings does, #1471). A link to another screen — the
  // sidebar, mostly, and Listing is one click from here — is stopped on its way to the router and
  // followed once the collector agrees: the App Router has no hook of its own for this. The
  // listener sits on the document in the capture phase, ahead of the link's own handler.
  useEffect(() => {
    if (!dirty) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
    }
    function onClick(e: MouseEvent) {
      const anchor = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const to = inAppLeave(
        window.location.href,
        { href: anchor.href, target: anchor.target, download: anchor.hasAttribute("download") },
        { button: e.button, modified: e.metaKey || e.ctrlKey || e.shiftKey || e.altKey }
      );
      if (to === null) return;
      e.preventDefault();
      e.stopPropagation();
      setAsking({
        kind: "leave",
        proceed: () => {
          setDraft(null);
          router.push(to);
        },
      });
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, router]);

  /** Written with `history.replaceState`, as a Settings row is: the strategies are already on the
   *  page, and Back leaves the screen rather than stepping through them. */
  function writeSelection(id: string | null) {
    const params = new URLSearchParams(window.location.search);
    if (id) params.set(STRATEGY_PARAM, id);
    else params.delete(STRATEGY_PARAM);
    const qs = params.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  }

  /** Run `proceed` now — or, while a change is not saved, once the collector agrees to lose it. */
  function guard(proceed: () => void) {
    if (dirty) setAsking({ kind: "leave", proceed });
    else proceed();
  }

  function select(strategy: PricingStrategyData) {
    if (!isNew && strategy.id === selected?.id) return;
    guard(() => {
      setError(undefined);
      setDraft(null);
      writeSelection(strategy.id);
    });
  }

  function startNew(base: string, make: () => PricingStrategyDoc) {
    guard(() => {
      setError(undefined);
      setDraft({ target: NEW, name: uniqueStrategyName(base, names), doc: make() });
    });
  }

  /** A change of the name or of the rules. The first one of a saved strategy starts the draft from
   *  what is saved; a strategy that cannot be read has nothing to start from and is left alone. */
  function change(next: { name?: string; doc?: (doc: PricingStrategyDoc) => PricingStrategyDoc }) {
    const target = isNew ? NEW : saved?.id;
    const pristine: Draft | null = !isNew && saved?.doc ? { target: saved.id, name: saved.name, doc: saved.doc } : null;
    setDraft((current) => {
      const base = current && current.target === target ? current : pristine;
      if (!base) return current;
      return { target: base.target, name: next.name ?? base.name, doc: next.doc ? next.doc(base.doc) : base.doc };
    });
  }

  const invalidate = () => queryClient.invalidateQueries({ queryKey: pricingStrategyKeys.list(collectionId) });

  function save() {
    if (!doc || name.trim() === "") return;
    setError(undefined);
    startTransition(async () => {
      const actions = await import("@/app/actions/pricing-strategies");
      const result =
        isNew || !saved
          ? await actions.createPricingStrategyAction(collectionId, name, doc)
          : await actions.updatePricingStrategyAction(collectionId, saved.id, name, doc);
      if (result.status === "error") return setError(result.message);
      await invalidate();
      if (result.id) writeSelection(result.id);
      setDraft(null);
      toast({ message: `Strategy “${name.trim()}” saved` });
    });
  }

  function makeDefault(strategy: PricingStrategyData) {
    setError(undefined);
    startTransition(async () => {
      const { setDefaultPricingStrategyAction } = await import("@/app/actions/pricing-strategies");
      const result = await setDefaultPricingStrategyAction(collectionId, strategy.id);
      if (result.status === "error") return setError(result.message);
      await invalidate();
      toast({ message: `“${strategy.name}” is now the default strategy` });
    });
  }

  function duplicate(strategy: PricingStrategyData) {
    if (!strategy.doc) return;
    const copy = strategy.doc;
    setError(undefined);
    startTransition(async () => {
      const { createPricingStrategyAction } = await import("@/app/actions/pricing-strategies");
      const copyName = uniqueStrategyName(`${strategy.name} copy`.slice(0, NAME_LENGTH), names);
      const result = await createPricingStrategyAction(collectionId, copyName, copy);
      if (result.status === "error") return setError(result.message);
      await invalidate();
      if (result.id) writeSelection(result.id);
      setDraft(null);
      toast({ message: `Strategy “${copyName}” made` });
    });
  }

  function remove(strategy: PricingStrategyData) {
    setError(undefined);
    startTransition(async () => {
      const { deletePricingStrategyAction } = await import("@/app/actions/pricing-strategies");
      const result = await deletePricingStrategyAction(collectionId, strategy.id);
      if (result.status === "error") return setError(result.message);
      setAsking({ kind: "none" });
      await invalidate();
      writeSelection(null);
      setDraft(null);
      toast({ message: `Strategy “${strategy.name}” deleted` });
    });
  }

  if (strategiesQuery.isPending) return <p style={NOTICE}>Loading the strategies…</p>;
  if (strategiesQuery.isError) return <p style={{ ...NOTICE, color: "var(--color-error)" }}>The strategies could not be loaded. Reload the page to try again.</p>;

  const newStrategyActions = [
    {
      key: "template",
      label: `From the template “${TEMPLATE_NAME}”`,
      hint: "No offers, a higher lowest or a partial market: Estimated. Otherwise the lowest − 0.01",
      onSelect: () => startNew(TEMPLATE_NAME, starterPricingStrategy),
    },
    { key: "blank", label: "Blank", hint: "One line: every offer at its Estimated value", onSelect: () => startNew(BLANK_NAME, blankPricingStrategy) },
  ];

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(12rem, 15rem) minmax(0, 1fr) minmax(17rem, 21rem)",
        gap: "1rem",
        alignItems: "start",
      }}
    >
      <div style={PANE}>
        <p style={{ ...CAP, marginBottom: "0.5rem" }}>Strategies</p>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.125rem" }}>
          {strategies.map((strategy) => {
            const current = !isNew && strategy.id === selected?.id;
            return (
              <button
                key={strategy.id}
                type="button"
                aria-current={current || undefined}
                onClick={() => select(strategy)}
                style={{ ...LIST_ROW, ...(current ? LIST_ROW_SELECTED : {}) }}
              >
                <span style={{ flex: "1 1 0", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {strategy.name}
                </span>
                {strategy.doc === null && (
                  <Tooltip content="This strategy cannot be read by this version of the app">
                    <Icon name="warning" size="sm" color="var(--color-warning)" />
                  </Tooltip>
                )}
                {strategy.isDefault && (
                  <Tooltip content="The default: what Apply pricing runs unless another is picked">
                    <Icon name="primary" size="sm" color="var(--color-warning)" title="Default" />
                  </Tooltip>
                )}
              </button>
            );
          })}
          {isNew && (
            <div style={{ ...LIST_ROW, ...LIST_ROW_SELECTED, cursor: "default" }}>
              <span style={{ flex: "1 1 0", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {name.trim() || BLANK_NAME}
              </span>
              <span style={{ fontSize: "0.75rem", fontWeight: 400, color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
                not saved
              </span>
            </div>
          )}
        </div>
        <div style={{ marginTop: "0.75rem" }}>
          <RowActionsMenu
            ariaLabel="New strategy"
            align="start"
            actions={newStrategyActions}
            trigger={{
              icon: "add",
              label: "New strategy",
              style: {
                ...baseBtn,
                minHeight: "2rem",
                padding: "0.25rem 0.625rem",
                fontSize: "0.8125rem",
                background: "var(--color-bg-elevated)",
                color: "var(--color-text-secondary)",
              },
            }}
          />
        </div>
      </div>

      <div style={PANE}>
        {!isNew && !saved ? (
          <div>
            <p style={{ margin: 0, fontSize: "0.9375rem", color: "var(--color-text-primary)", fontWeight: 600 }}>
              No pricing strategies yet
            </p>
            <p style={{ ...NOTICE, marginTop: "0.375rem", maxWidth: "40rem" }}>
              A strategy is a list of rules that sets an offer’s price from its figures — the Estimated value,
              Colnect’s lowest price and the rest — the way you would by hand. Start from the template and change
              it, or from a blank one.
            </p>
            <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.875rem" }}>
              <DialogPrimaryButton type="button" onClick={() => startNew(TEMPLATE_NAME, starterPricingStrategy)}>
                Start from the template
              </DialogPrimaryButton>
              <DialogSecondaryButton onClick={() => startNew(BLANK_NAME, blankPricingStrategy)}>
                Start blank
              </DialogSecondaryButton>
            </div>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.5rem 0.625rem" }}>
              <TextInput
                aria-label="Strategy name"
                value={name}
                maxLength={NAME_LENGTH}
                disabled={doc === null || isPending}
                onChange={(e) => change({ name: e.currentTarget.value })}
                style={{
                  ...formControl,
                  flex: "0 1 20rem",
                  minWidth: "10rem",
                  padding: "0 0.625rem",
                  border: "1px solid var(--color-border-strong)",
                  borderRadius: "0.375rem",
                  background: "var(--color-bg-page)",
                  color: "var(--color-text-primary)",
                  fontSize: "0.9375rem",
                  fontWeight: 600,
                }}
              />
              {saved?.isDefault && (
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.25rem",
                    padding: "0.125rem 0.5rem",
                    borderRadius: "999px",
                    border: "1px solid var(--color-warning-border)",
                    background: "var(--color-warning-soft)",
                    color: "var(--color-warning)",
                    fontSize: "0.75rem",
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                  }}
                >
                  <Icon name="primary" size="xs" /> Default
                </span>
              )}
              {doc !== null && <Segmented inline value={view} onChange={rememberView} options={VIEWS} />}
              <span style={{ flex: "1 1 0" }} />
              {dirty && (
                <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
                  {isNew ? "Not saved yet" : "Unsaved changes"}
                </span>
              )}
              <DialogSecondaryButton
                disabled={!dirty || isPending}
                onClick={() => {
                  setError(undefined);
                  setDraft(null);
                }}
              >
                Discard
              </DialogSecondaryButton>
              <DialogPrimaryButton
                type="button"
                disabled={!dirty || isPending || doc === null || name.trim() === ""}
                onClick={save}
              >
                {isPending && dirty ? "Saving…" : "Save"}
              </DialogPrimaryButton>
              {saved && (
                <RowActionsMenu
                  ariaLabel="Strategy actions"
                  actions={[
                    {
                      key: "default",
                      label: "Make default",
                      icon: "primary",
                      disabled: saved.isDefault || saved.doc === null,
                      hint: saved.isDefault
                        ? "Already the default"
                        : saved.doc === null
                          ? "A strategy that cannot be read cannot be run"
                          : "What Apply pricing runs unless another is picked",
                      onSelect: () => makeDefault(saved),
                    },
                    {
                      key: "duplicate",
                      label: "Duplicate",
                      icon: "duplicate",
                      disabled: dirty || saved.doc === null,
                      hint: dirty ? "Save or discard your changes first" : undefined,
                      onSelect: () => duplicate(saved),
                    },
                    {
                      key: "delete",
                      label: "Delete…",
                      icon: "delete",
                      danger: true,
                      separatorBefore: true,
                      onSelect: () => setAsking({ kind: "delete", strategy: saved }),
                    },
                  ]}
                />
              )}
            </div>
            {error && asking.kind === "none" && (
              <p role="alert" style={{ margin: "0.5rem 0 0", fontSize: "0.8125rem", color: "var(--color-error)" }}>
                {error}
              </p>
            )}

            {doc === null ? (
              <p style={{ ...NOTICE, marginTop: "1rem", color: "var(--color-warning)" }}>
                This strategy cannot be read by this version of the app, so it can be neither changed nor run. It can
                only be deleted.
              </p>
            ) : (
              <>
                <p style={{ ...NOTICE, margin: "0.75rem 0", fontSize: "0.8125rem" }}>
                  {view === "tree"
                    ? "A question’s yes leads to the right, its no leads down. Every price ends in the last block."
                    : "Rules are tried from the top. The first one that matches sets the price."}
                </p>
                {view === "tree" ? (
                  <PricingTreeView
                    doc={doc}
                    trace={trace}
                    startLabel={test.offer ? `Offer ${formatEntityNo(test.offer.offerNo)}` : "A made-up offer"}
                    selectedId={inspected}
                    onSelect={setSelectedBlock}
                    onChange={(edit) => change({ doc: edit })}
                  />
                ) : list ? (
                  <>
                    <PricingRulesView doc={doc} list={list} trace={trace} onChange={(edit) => change({ doc: edit })} />
                    <PricingRulesLegend />
                  </>
                ) : (
                  <PricingOutcomeLines doc={doc} trace={trace} onOpenTree={() => rememberView("tree")} />
                )}
              </>
            )}
          </>
        )}
      </div>

      {doc !== null && (
        <div
          style={{
            ...PANE,
            position: "sticky",
            top: "2rem",
            maxHeight: "calc(100vh - 4rem)",
            overflowY: "auto",
          }}
        >
          {doc !== null && inspected && (
            <div
              style={{
                marginBottom: "1rem",
                paddingBottom: "1rem",
                borderBottom: "1px solid var(--color-border)",
              }}
            >
              <PricingBlockInspector
                doc={doc}
                blockId={inspected}
                onChange={(edit) => change({ doc: edit })}
                onSelect={setSelectedBlock}
              />
            </div>
          )}
          <PricingTestPane test={test} trace={trace} />
        </div>
      )}

      {asking.kind === "leave" && (
        <ConfirmDialog
          title="Discard changes?"
          message={`“${name.trim() || BLANK_NAME}” has changes that are not saved. Leave it and they are lost.`}
          actionLabel="Discard changes"
          onClose={() => setAsking({ kind: "none" })}
          onConfirm={() => {
            const { proceed } = asking;
            setAsking({ kind: "none" });
            proceed();
          }}
        />
      )}
      {asking.kind === "delete" && (
        <ConfirmDialog
          title="Delete strategy?"
          message={
            <>
              <strong>{asking.strategy.name}</strong> is deleted. The prices it has already set stay as they are.
              {asking.strategy.isDefault && strategies.length > 1 && " Another strategy becomes the default."}
            </>
          }
          actionLabel="Delete strategy"
          pendingLabel="Deleting…"
          isPending={isPending}
          error={error}
          onClose={() => {
            setError(undefined);
            setAsking({ kind: "none" });
          }}
          onConfirm={() => remove(asking.strategy)}
        />
      )}
    </div>
  );
}
