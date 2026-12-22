"use client";

import { useCallback, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  DialogSecondaryButton,
  LabelWithError,
} from "@/app/dialog-shell";
import {
  createLocationAction,
  updateLocationAction,
  deleteLocationAction,
  type LocationActionState,
} from "@/app/actions/locations";
import type { LocationData } from "@/lib/locations";
import { LocationTreeSelect, buildLocationTree } from "@/app/location-tree-select";
import { getLocationDescendantIds, flattenLocationTree } from "@/app/c/[collectionSlug]/shared/location-helpers";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { useCollapsedSet } from "@/app/c/[collectionSlug]/shared/use-collapsed-set";
import { TextArea, TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { CaretCell, CARET_GLYPH_WIDTH } from "@/app/c/[collectionSlug]/shared/cell-target";
import { formControl, multiLineFormControl } from "@/app/control-style";
import { buildLocationPath } from "@/lib/location-path";
import {
  joinLocationCode,
  locationCodeProblem,
  locationCodeSibling,
  normalizeLocationCode,
  suggestLocationCode,
} from "@/lib/location-code";
import {
  formatStockbookRef,
  lastPageOf,
  refPrefixProblem,
  refSchemeShapeProblem,
  refSchemeSummary,
  suggestRefPrefix,
  MAX_CARD_COUNT,
  MAX_REF_PREFIX_LENGTH,
  MAX_STRIPS_PER_PAGE,
  OWN_REF_NUMBERS,
  type RefSchemeShape,
} from "@/lib/ref-scheme";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";

/** A stockbook scheme a location can pick (#2928). */
export interface RefSchemeOption extends RefSchemeShape {
  id: string;
  name: string;
}

// Persisted collapse state for the location management tree, consistent with the area
// management tree (#237) and area filter tree (#81). Distinct key so it collapses independently.
const COLLAPSE_STORAGE_KEY = "stamporama:location-mgmt-collapsed";

interface LocationsPanelProps {
  collectionId: string;
  collectionSlug: string;
  initialLocations: LocationData[];
  /** The collection's stockbook ref schemes (#2928), for the dialog's *Ref numbering*. */
  refSchemes: RefSchemeOption[];
}

type DialogState =
  | { kind: "none" }
  | { kind: "add"; defaultParentId?: string }
  | { kind: "edit"; location: LocationData }
  | { kind: "delete"; location: LocationData };

const INPUT_STYLE: React.CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0.5rem 0.75rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

const FORM_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  flex: 1,
  minHeight: 0,
  overflow: "hidden",
};

const badgeStyle: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  color: "var(--color-text-muted)",
  background: "var(--color-bg-page)",
  border: "1px solid var(--color-border)",
  borderRadius: "0.25rem",
  padding: "0.1rem 0.4rem",
  textTransform: "uppercase",
  letterSpacing: "0.03em",
  whiteSpace: "nowrap",
};

// The full code beside a location's name (#2191, #2235), drawn the way it will be printed so it can
// be learnt.
const codeStyle: React.CSSProperties = {
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: "0.8125rem",
  fontWeight: 600,
  color: "var(--color-text-secondary)",
  whiteSpace: "nowrap",
};

// ── LocationForm ────────────────────────────────────────────────────────────

interface LocationFormProps {
  defaultName?: string;
  /** The level's saved code when editing; absent when adding, where the field proposes one from the
   * name (#2235). */
  defaultCode?: string;
  defaultParentId?: string | null;
  defaultDescription?: string | null;
  defaultAssignable?: boolean;
  defaultRefSchemeId?: string | null;
  defaultRefPrefix?: string | null;
  /** The location's own stockbook numbers (#2940), when it has them. */
  defaultRefStripsPerPage?: number | null;
  defaultRefCardCount?: number | null;
  locations: LocationData[];
  currentLocationId?: string;
  refSchemes: RefSchemeOption[];
  collectionSlug: string;
  isPending: boolean;
}

function LocationForm({
  defaultName,
  defaultCode,
  defaultParentId,
  defaultDescription,
  defaultAssignable = true,
  defaultRefSchemeId,
  defaultRefPrefix,
  defaultRefStripsPerPage,
  defaultRefCardCount,
  locations,
  currentLocationId,
  refSchemes,
  collectionSlug,
  isPending,
}: LocationFormProps) {
  const [assignable, setAssignable] = useState(defaultAssignable);
  const excludedIds = useMemo(
    () =>
      currentLocationId
        ? getLocationDescendantIds(locations, currentLocationId)
        : new Set<string>(),
    [locations, currentLocationId]
  );

  const selectableLocations = useMemo(
    () =>
      locations.filter(
        (l) => l.id !== currentLocationId && !excludedIds.has(l.id)
      ),
    [locations, currentLocationId, excludedIds]
  );

  const selectableTree = useMemo(
    () => buildLocationTree(selectableLocations),
    [selectableLocations]
  );

  const [parentId, setParentId] = useState(defaultParentId ?? "");
  const [name, setName] = useState(defaultName ?? "");

  // The field holds this level's code only (#2235). A new location is offered one from its own name,
  // free among the siblings under the chosen parent, following the name and the parent until the
  // collector types one of their own; an existing one keeps its code. The full code it makes is
  // shown under it, and follows the parent too.
  const others = useMemo(
    () => locations.filter((l) => l.id !== currentLocationId),
    [locations, currentLocationId]
  );
  const suggestedCode = useMemo(
    () =>
      suggestLocationCode(
        name,
        others.filter((l) => l.parentId === (parentId || null)).map((l) => l.code)
      ),
    [others, parentId, name]
  );
  const [typedCode, setTypedCode] = useState<string | null>(defaultCode ?? null);
  const code = typedCode ?? suggestedCode;
  const normalizedCode = normalizeLocationCode(code);
  const holder =
    normalizedCode === ""
      ? undefined
      : locationCodeSibling(others, parentId || null, normalizedCode);
  const codeError = holder
    ? `Used by ${buildLocationPath(locations, holder.id) ?? holder.name}`
    : normalizedCode === ""
      ? undefined
      : (locationCodeProblem(normalizedCode) ?? undefined);
  const fullCode = joinLocationCode(others, parentId || null, normalizedCode);

  return (
    <>
      <div style={{ display: "flex", gap: "0.75rem", marginBottom: "1rem" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <LabelWithError htmlFor="f-location-name">Name</LabelWithError>
          <TextInput
            id="f-location-name"
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={isPending}
            placeholder="e.g. Stockbook A"
            style={INPUT_STYLE}
            required
          />
        </div>
        <div style={{ width: "9rem", flexShrink: 0 }}>
          <LabelWithError htmlFor="f-location-code" error={codeError}>
            Code
          </LabelWithError>
          <TextInput
            id="f-location-code"
            name="code"
            value={code}
            onChange={(e) => setTypedCode(e.target.value)}
            disabled={isPending}
            autoComplete="off"
            style={{ ...INPUT_STYLE, ...codeStyle, fontSize: "0.875rem" }}
            required
          />
          <p style={{ margin: "0.375rem 0 0", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
            Full code <span style={{ ...codeStyle, fontSize: "0.75rem" }}>{fullCode}</span>
          </p>
        </div>
      </div>

      <div style={{ marginBottom: "1rem" }}>
        <LabelWithError htmlFor="f-location-parent-button">Parent location</LabelWithError>
        <LocationTreeSelect
          locations={selectableLocations}
          locationTree={selectableTree}
          name="parentId"
          selectedId={parentId}
          onSelectedIdChange={setParentId}
          disabled={isPending}
          noneOptionLabel="— None (top-level)"
        />
      </div>

      <div style={{ marginBottom: "1rem" }}>
        <LabelWithError htmlFor="f-location-description">
          Description{" "}
          <span style={{ fontWeight: 400, fontSize: "0.75rem", color: "var(--color-text-muted)" }}>(optional)</span>
        </LabelWithError>
        <TextArea
          id="f-location-description"
          name="description"
          rows={2}
          defaultValue={defaultDescription ?? ""}
          disabled={isPending}
          style={{ ...INPUT_STYLE, ...multiLineFormControl, resize: "vertical", minHeight: "3.25rem" }}
        />
      </div>

      <div>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            fontSize: "0.875rem",
            color: "var(--color-text-primary)",
            cursor: isPending ? "not-allowed" : "pointer",
          }}
        >
          {/* An unchecked checkbox submits nothing, so the action reads `assignable`
              as false when off and "true" when on — no hidden companion field (a
              hidden "false" before it would win `formData.get` and force false). */}
          <input
            type="checkbox"
            name="assignable"
            value="true"
            checked={assignable}
            onChange={(e) => setAssignable(e.target.checked)}
            disabled={isPending}
          />
          Can hold copies
          <InfoHint>
            Leave unchecked for a grouping-only location (e.g. a cabinet) that just organizes the ones
            inside it.
          </InfoHint>
        </label>
      </div>

      {/* How refs are numbered here (#2928). Only for storage that holds copies: a grouping location
          has no refs. Left out of the form otherwise, so a save changes nothing about it. */}
      {assignable && (
        <RefNumberingSection
          refSchemes={refSchemes}
          defaultRefSchemeId={defaultRefSchemeId ?? null}
          defaultRefPrefix={defaultRefPrefix ?? null}
          defaultRefStripsPerPage={defaultRefStripsPerPage ?? null}
          defaultRefCardCount={defaultRefCardCount ?? null}
          suggestedPrefix={suggestRefPrefix(normalizedCode)}
          collectionSlug={collectionSlug}
          isPending={isPending}
        />
      )}
    </>
  );
}

/**
 * The *Ref numbering* section of the location dialog (#2928): the running counter, as every location
 * had before, one of the collection's stockbook schemes, or the location's own stockbook numbers
 * (#2940) — strips per page and an optional card limit typed right here, for a one-off stockbook.
 * With a saved scheme the same fields show its numbers, read-only: they are edited in Settings, for
 * every location that uses it.
 *
 * The prefix is optional (#2940, the owner): with none, the refs are bare `PAGE-STRIP`. It is proposed
 * from the location's code and follows it until the collector types one; once saved it is the
 * location's own — blank included — because the cards it is printed on do not change when the tree
 * is reorganised.
 */
function RefNumberingSection({
  refSchemes,
  defaultRefSchemeId,
  defaultRefPrefix,
  defaultRefStripsPerPage,
  defaultRefCardCount,
  suggestedPrefix,
  collectionSlug,
  isPending,
}: {
  refSchemes: RefSchemeOption[];
  defaultRefSchemeId: string | null;
  defaultRefPrefix: string | null;
  defaultRefStripsPerPage: number | null;
  defaultRefCardCount: number | null;
  suggestedPrefix: string;
  collectionSlug: string;
  isPending: boolean;
}) {
  const savedScheme =
    defaultRefSchemeId && refSchemes.some((s) => s.id === defaultRefSchemeId) ? defaultRefSchemeId : null;
  const [choice, setChoice] = useState(
    savedScheme ?? (defaultRefStripsPerPage != null ? OWN_REF_NUMBERS : "")
  );
  // A location already numbered as a stockbook keeps its saved prefix, blank included; one switching
  // to a stockbook is offered its code until the collector types.
  const [typedPrefix, setTypedPrefix] = useState<string | null>(
    savedScheme || defaultRefStripsPerPage != null ? (defaultRefPrefix ?? "") : null
  );
  const [ownStrips, setOwnStrips] = useState(defaultRefStripsPerPage != null ? String(defaultRefStripsPerPage) : "");
  const [ownCards, setOwnCards] = useState(defaultRefCardCount != null ? String(defaultRefCardCount) : "");

  const own = choice === OWN_REF_NUMBERS;
  const scheme = refSchemes.find((s) => s.id === choice) ?? null;
  const ownShape: RefSchemeShape | null = own
    ? { stripsPerPage: Number(ownStrips), cardCount: ownCards.trim() ? Number(ownCards) : null }
    : null;
  const ownProblem = ownShape && ownStrips.trim() ? refSchemeShapeProblem(ownShape) : null;
  const shape: RefSchemeShape | null = scheme ?? (ownShape && ownStrips.trim() && !ownProblem ? ownShape : null);
  const stockbook = !!scheme || own;
  const prefix = typedPrefix ?? suggestedPrefix;
  const prefixError = stockbook ? (refPrefixProblem(prefix) ?? undefined) : undefined;
  const last = shape ? lastPageOf(shape) : null;

  const numberInput = { ...INPUT_STYLE, fontSize: "0.875rem", fontVariantNumeric: "tabular-nums" } as const;

  return (
    <div style={{ marginTop: "1rem", paddingTop: "1rem", borderTop: "1px solid var(--color-border)" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: "0.375rem" }}>
        <LabelWithError htmlFor="f-location-ref-scheme">
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
            Ref numbering
            <InfoHint>
              Counter: each new ref counts on from the last one (A1, A2, …). A stockbook numbers refs by
              page and strip, with this location&rsquo;s optional prefix (K2-1-1). Pick a saved scheme,
              or type the numbers for this location only.
            </InfoHint>
          </span>
        </LabelWithError>
        <Link
          href={`/c/${collectionSlug}/settings?tab=ref-numbering`}
          style={{ marginLeft: "auto", fontSize: "0.75rem", color: "var(--color-accent)" }}
        >
          Manage schemes
        </Link>
      </div>
      <select
        id="f-location-ref-scheme"
        name="refSchemeId"
        value={choice}
        onChange={(e) => setChoice(e.target.value)}
        disabled={isPending}
        style={INPUT_STYLE}
      >
        <option value="">Counter (A1, A2, …)</option>
        {refSchemes.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name} — {refSchemeSummary(s)}
          </option>
        ))}
        <option value={OWN_REF_NUMBERS}>Stockbook — own numbers</option>
      </select>

      {stockbook && (
        <>
          <div style={{ display: "flex", gap: "0.75rem", marginTop: "0.75rem" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <LabelWithError htmlFor="f-location-ref-prefix" error={prefixError}>
                Prefix{" "}
                <span style={{ fontWeight: 400, fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                  (optional)
                </span>
              </LabelWithError>
              <TextInput
                id="f-location-ref-prefix"
                name="refPrefix"
                value={prefix}
                onChange={(e) => setTypedPrefix(e.target.value)}
                disabled={isPending}
                maxLength={MAX_REF_PREFIX_LENGTH}
                autoComplete="off"
                style={{ ...INPUT_STYLE, fontSize: "0.875rem" }}
              />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <LabelWithError htmlFor="f-location-ref-strips">Strips per page</LabelWithError>
              <input
                id="f-location-ref-strips"
                name={own ? "refStripsPerPage" : undefined}
                type="number"
                min={1}
                max={MAX_STRIPS_PER_PAGE}
                value={own ? ownStrips : String(scheme?.stripsPerPage ?? "")}
                onChange={(e) => setOwnStrips(e.target.value)}
                disabled={isPending || !own}
                required={own}
                style={numberInput}
              />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <LabelWithError htmlFor="f-location-ref-cards">
                Cards{" "}
                <span style={{ fontWeight: 400, fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                  (optional)
                </span>
              </LabelWithError>
              <input
                id="f-location-ref-cards"
                name={own ? "refCardCount" : undefined}
                type="number"
                min={1}
                max={MAX_CARD_COUNT}
                value={own ? ownCards : scheme?.cardCount != null ? String(scheme.cardCount) : ""}
                onChange={(e) => setOwnCards(e.target.value)}
                placeholder="no limit"
                disabled={isPending || !own}
                style={numberInput}
              />
            </div>
          </div>
          <p
            style={{
              margin: "0.375rem 0 0",
              fontSize: "0.75rem",
              color: ownProblem ? "var(--color-error)" : "var(--color-text-muted)",
              display: "flex",
              alignItems: "center",
              gap: "0.375rem",
              flexWrap: "wrap",
            }}
          >
            {ownProblem ? (
              ownProblem
            ) : shape ? (
              <>
                <span>
                  Refs <strong>{formatStockbookRef(prefix, { page: 1, strip: 1 })}</strong>
                  {last != null ? (
                    <>
                      {" "}to <strong>{formatStockbookRef(prefix, { page: last, strip: shape.stripsPerPage })}</strong>.
                    </>
                  ) : (
                    <>
                      , <strong>{formatStockbookRef(prefix, { page: 1, strip: 2 })}</strong> and on.
                    </>
                  )}
                  {scheme && " Numbers come from the scheme."}
                </span>
                <InfoHint>
                  {scheme
                    ? "Refs already written here stay as they are. Changing the scheme in Settings changes it for every location that uses it."
                    : "Numbers only for this location, for a one-off stockbook. Refs already written here stay as they are."}
                </InfoHint>
              </>
            ) : (
              "Type how many strips a page has."
            )}
          </p>
        </>
      )}
    </div>
  );
}

// ── LocationsPanel ──────────────────────────────────────────────────────────

export function LocationsPanel({
  collectionId,
  collectionSlug,
  initialLocations,
  refSchemes,
}: LocationsPanelProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<DialogState>({ kind: "none" });
  const [actionState, setActionState] = useState<LocationActionState>({ status: "idle" });
  const [isPending, startTransition] = useTransition();

  const flatTree = useMemo(
    () => flattenLocationTree(initialLocations),
    [initialLocations]
  );

  // Ids of locations that have at least one child (only these get an expand/collapse toggle).
  const parentIds = useMemo(() => {
    const set = new Set<string>();
    for (const l of initialLocations) if (l.parentId) set.add(l.parentId);
    return set;
  }, [initialLocations]);

  // Default (nothing stored yet): collapse nested parents, mirroring the area trees (#81/#237).
  const computeDefaultCollapsed = useCallback(() => {
    const defaults = new Set<string>();
    for (const { location, depth } of flatTree) {
      if (depth > 0 && parentIds.has(location.id)) defaults.add(location.id);
    }
    return defaults;
  }, [flatTree, parentIds]);

  const { collapsed, loaded, toggle } = useCollapsedSet(
    COLLAPSE_STORAGE_KEY,
    computeDefaultCollapsed
  );

  // Hide every descendant of a collapsed node.
  const visibleTree = useMemo(() => {
    const hidden = new Set<string>();
    for (const { location } of flatTree) {
      if (collapsed.has(location.id)) {
        for (const id of getLocationDescendantIds(initialLocations, location.id)) hidden.add(id);
      }
    }
    return flatTree.filter(({ location }) => !hidden.has(location.id));
  }, [flatTree, collapsed, initialLocations]);

  function openDialog(d: DialogState) {
    setActionState({ status: "idle" });
    setDialog(d);
  }

  function closeDialog() {
    if (!isPending) setDialog({ kind: "none" });
  }

  function handleSuccess() {
    setDialog({ kind: "none" });
    // Refresh the server tree and drop the cached client-side locations list so open
    // inventory dialogs pick up the change (#56).
    queryClient.invalidateQueries({ queryKey: ["locations", collectionId] });
    router.refresh();
  }

  function submitAction(
    action: (fd: FormData) => Promise<LocationActionState>,
    e: React.FormEvent<HTMLFormElement>
  ) {
    e.preventDefault();
    startTransition(async () => {
      const result = await action(new FormData(e.currentTarget));
      setActionState(result);
      if (result.status === "success") handleSuccess();
    });
  }

  function submitDelete(action: () => Promise<LocationActionState>) {
    startTransition(async () => {
      const result = await action();
      setActionState(result);
      if (result.status === "success") handleSuccess();
    });
  }

  const error = actionState.status === "error" ? actionState.message : undefined;

  return (
    <>
      <div style={{ marginBottom: "1.5rem" }}>
        <button
          type="button"
          onClick={() => openDialog({ kind: "add" })}
          style={{
            padding: "0.5rem 1rem",
            background: "var(--color-action-primary)",
            color: "#fff",
            border: "none",
            borderRadius: "0.375rem",
            fontSize: "0.875rem",
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          + Add location
        </button>
      </div>

      {flatTree.length === 0 && (
        <p style={{ color: "var(--color-text-muted)", fontSize: "0.9375rem" }}>
          No storage locations yet. Add one (e.g. a cabinet, stockbook, or album) to
          start filing your copies.
        </p>
      )}

      {flatTree.length > 0 && loaded && (
        <div
          style={{
            border: "1px solid var(--color-border)",
            borderRadius: "0.75rem",
            overflow: "hidden",
          }}
        >
          {visibleTree.map(({ location, depth }, idx) => {
            const hasChildren = parentIds.has(location.id);
            const isCollapsed = collapsed.has(location.id);
            return (
            <div
              key={location.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.75rem",
                padding: "0.75rem 1.25rem",
                paddingLeft: `${1.25 + depth * 1.5}rem`,
                background:
                  depth === 0 ? "var(--color-bg-elevated)" : "var(--color-bg-page)",
                borderBottom:
                  idx < visibleTree.length - 1 ? "1px solid var(--color-border)" : undefined,
              }}
            >
              {/* Expand/collapse toggle for nodes with children; a reserved spacer otherwise so
                  every row's name lines up (#237). The caret's cell runs the row's full height
                  (#1589). */}
              {hasChildren ? (
                <CaretCell
                  expanded={!isCollapsed}
                  onToggle={() => toggle(location.id)}
                  bleed={{ top: "0.75rem", bottom: "0.75rem", left: "0.75rem", right: "0.375rem" }}
                />
              ) : (
                <span style={{ width: CARET_GLYPH_WIDTH, flexShrink: 0 }} />
              )}

              {/* The name opens the location's history (#2277): what came in and what left. */}
              <Link
                href={`/c/${collectionSlug}/locations/${location.id}`}
                style={{
                  flex: 1,
                  fontSize: "0.9375rem",
                  fontWeight: depth === 0 ? 600 : 500,
                  color: "var(--color-text-primary)",
                  textDecoration: "none",
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {location.name}
              </Link>

              <span style={codeStyle}>{location.fullCode}</span>

              {!location.assignable && <span style={badgeStyle}>Grouping</span>}

              {location.itemCount > 0 && (
                <span
                  style={{
                    fontSize: "0.75rem",
                    color: "var(--color-text-muted)",
                    whiteSpace: "nowrap",
                  }}
                >
                  {location.itemCount} cop{location.itemCount !== 1 ? "ies" : "y"}
                </span>
              )}

              <RowActionsMenu
                ariaLabel="Location actions"
                actions={[
                  {
                    key: "add-sub",
                    label: "Add sub-location",
                    icon: "add",
                    onSelect: () =>
                      openDialog({ kind: "add", defaultParentId: location.id }),
                  },
                  {
                    key: "edit",
                    label: "Edit",
                    icon: "edit",
                    onSelect: () => openDialog({ kind: "edit", location }),
                  },
                  {
                    key: "history",
                    label: "History",
                    icon: "history",
                    onSelect: () => router.push(`/c/${collectionSlug}/locations/${location.id}`),
                  },
                  // Blank index cards for this box (#565), printed *before* anything is packed
                  // onto them — which is why this lives here, on the location, rather than only
                  // inside the filing dialog that comes after the packing.
                  ...(location.assignable
                    ? [
                        {
                          key: "ref-cards",
                          label: "Print blank ref cards…",
                          icon: "print" as const,
                          separatorBefore: true,
                          onSelect: () =>
                            router.push(
                              `/c/${collectionSlug}/locations/ref-cards?locationId=${location.id}`
                            ),
                        },
                      ]
                    : []),
                  {
                    key: "delete",
                    label: "Delete",
                    icon: "delete",
                    danger: true,
                    separatorBefore: true,
                    onSelect: () => openDialog({ kind: "delete", location }),
                  },
                ]}
              />
            </div>
            );
          })}
        </div>
      )}

      {/* ── Dialogs ── */}

      {dialog.kind === "add" && (
        <DialogShell title="Add location" onClose={closeDialog}>
          <form
            style={FORM_STYLE}
            onSubmit={(e) =>
              submitAction((fd) => createLocationAction(collectionId, fd), e)
            }
          >
            <DialogBody>
              <LocationForm
                defaultParentId={dialog.defaultParentId}
                locations={initialLocations}
                refSchemes={refSchemes}
                collectionSlug={collectionSlug}
                isPending={isPending}
              />
            </DialogBody>
            <DialogActions
              actionLabel={isPending ? "Saving…" : "Save"}
              onCancel={closeDialog}
              disabled={isPending}
              error={error}
            />
          </form>
        </DialogShell>
      )}

      {dialog.kind === "edit" && (
        <DialogShell title="Edit location" onClose={closeDialog}>
          <form
            style={FORM_STYLE}
            onSubmit={(e) =>
              submitAction((fd) => updateLocationAction(collectionId, dialog.location.id, fd), e)
            }
          >
            <DialogBody>
              <LocationForm
                defaultName={dialog.location.name}
                defaultCode={dialog.location.code}
                defaultParentId={dialog.location.parentId}
                defaultDescription={dialog.location.description}
                defaultAssignable={dialog.location.assignable}
                defaultRefSchemeId={dialog.location.refSchemeId}
                defaultRefPrefix={dialog.location.refPrefix}
                defaultRefStripsPerPage={dialog.location.refStripsPerPage}
                defaultRefCardCount={dialog.location.refCardCount}
                locations={initialLocations}
                currentLocationId={dialog.location.id}
                refSchemes={refSchemes}
                collectionSlug={collectionSlug}
                isPending={isPending}
              />
            </DialogBody>
            <DialogActions
              actionLabel={isPending ? "Saving…" : "Save"}
              onCancel={closeDialog}
              disabled={isPending}
              error={error}
            />
          </form>
        </DialogShell>
      )}

      {dialog.kind === "delete" && (() => {
        const { location } = dialog;
        const blocked = location.childCount > 0 || location.itemCount > 0;

        let blockMessage = "";
        if (location.childCount > 0 && location.itemCount > 0) {
          blockMessage = `Cannot delete "${location.name}" because it has ${location.childCount} child location${location.childCount !== 1 ? "s" : ""} and ${location.itemCount} stored cop${location.itemCount !== 1 ? "ies" : "y"}. Move them first.`;
        } else if (location.childCount > 0) {
          blockMessage = `Cannot delete "${location.name}" because it has ${location.childCount} child location${location.childCount !== 1 ? "s" : ""}. Move or delete them first.`;
        } else {
          blockMessage = `Cannot delete "${location.name}" because it has ${location.itemCount} stored cop${location.itemCount !== 1 ? "ies" : "y"}. Move them first.`;
        }

        return (
          <DialogShell title="Delete location" onClose={closeDialog}>
            <DialogBody>
              <p style={{ margin: 0, fontSize: "0.9375rem", color: "var(--color-text-primary)", lineHeight: 1.6 }}>
                {blocked ? blockMessage : `Delete location "${location.name}"? This cannot be undone.`}
              </p>
            </DialogBody>
            {blocked ? (
              <div style={{ padding: "1rem 1.5rem", display: "flex", justifyContent: "flex-end" }}>
                <DialogSecondaryButton onClick={closeDialog}>Close</DialogSecondaryButton>
              </div>
            ) : (
              <DialogActions
                actionLabel={isPending ? "Deleting…" : "Delete"}
                variant="destructive"
                onCancel={closeDialog}
                onAction={() => submitDelete(() => deleteLocationAction(collectionId, location.id))}
                disabled={isPending}
                error={error}
              />
            )}
          </DialogShell>
        );
      })()}
    </>
  );
}
