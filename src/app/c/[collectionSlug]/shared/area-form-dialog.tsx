"use client";

import { useMemo, useState, useTransition } from "react";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  DialogFormColumns,
  FORM_DIALOG_COLUMNS_WIDTH,
  LabelWithError,
} from "@/app/dialog-shell";
import {
  createCollectionAreaAction,
  type AreaActionState,
} from "@/app/actions/areas";
import type { CollectionAreaData, AreaCatalogEntry, AreaVendorEntry } from "@/lib/areas";
import { inheritedStillValid, resolveInheritedAreaValues } from "@/lib/area-inheritance";
import {
  inheritedMethod,
  methodToStore,
  VALUATION_METHODS,
  VALUATION_METHOD_LABELS,
  type ValuationMethod,
} from "@/lib/piece-valuation";
import { methodInheritedLabel } from "@/lib/piece-value-words";
import {
  stillValidChoiceOf,
  stillValidChoiceToStore,
  stillValidInheritedLabel,
  type StillValidChoice,
} from "@/lib/still-valid-postage";
import { languageLabel } from "@/lib/languages";
import {
  fillTranslationValues,
  type TranslationField,
  type TranslationValues,
} from "./translations-dialog";
import { TranslationsField } from "./translations-field";
import type { CatalogNameFlat } from "@/lib/catalog";
import { AreaTreeSelect, buildAreaTree } from "@/app/area-tree-select";
import { getDescendantIds } from "./area-helpers";
import { InfoHint } from "./info-hint";
import { Tooltip } from "./tooltip";
import { NO_AUTOFILL } from "./no-autofill";
import { Icon } from "@/app/icons";
import { TextArea, TextInput } from "./text-input";
import { formControl, multiLineFormControl } from "@/app/control-style";

/**
 * The collection-area form and the **Add area** dialog around it.
 *
 * Both used to live in the areas management panel, which was the only screen that could create an
 * area. #776 added the same action to the area filter facet, and *reusing* the dialog rather than
 * writing a second one is the whole point of that issue: an area carries the numbering and the
 * price sources everything beneath it inherits, so a reduced quick-add form would create areas that
 * differ from managed ones in ways only visible later, on a stamp's catalog number.
 */

// ── Shared styles ────────────────────────────────────────────────────────────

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

/**
 * A vendor row's controls: compact, a row editor's size rather than a form field's, which #1686 kept
 * outside the shared height — so their own style, never the form's shrunk back (#1751).
 */
const ROW_INPUT_STYLE: React.CSSProperties = {
  boxSizing: "border-box",
  width: "100%",
  minHeight: "2rem",
  padding: "0.375rem 0.5rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

/** The dialog form's own layout — a column that owns the dialog's height so the body scrolls
 *  inside it rather than the page. Exported for the areas panel's *Edit area* dialog, which
 *  wraps the same form. */
export const AREA_FORM_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  flex: 1,
  minHeight: 0,
  overflow: "hidden",
};

/** The area's one translatable field (#293). `defaultValue` is filled in at render time from the
 * live default-language input, so the dialog's placeholders show what a blank entry falls back to. */
const TITLE_NAME_FIELDS: TranslationField[] = [{ key: "titleName", label: "Title name" }];

/** A column of the form: its fields and sections stacked with one even gap (#2817). */
const COLUMN_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "0.875rem",
  minWidth: 0,
};

/** A label set on the same line as its control rather than above it. */
const INLINE_LABEL_STYLE: React.CSSProperties = {
  flex: "none",
  fontSize: "0.875rem",
  fontWeight: 500,
  color: "var(--color-text-secondary)",
};

/** The vendor rows' grid: leads, vendor, prefix, no space, none, remove — with one header line of
 *  column names above it in place of a tooltip on every control (#2817). */
const VENDOR_GRID: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "3.75rem minmax(0, 1fr) 6rem 5.25rem 3.75rem 1.5rem",
  columnGap: "0.375rem",
  alignItems: "center",
};

/** The price-source rows' grid: values, catalogue, remove. */
const BOOK_GRID: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "3.75rem minmax(0, 1fr) 1.5rem",
  columnGap: "0.375rem",
  alignItems: "center",
};

const COLUMN_HEADER_STYLE: React.CSSProperties = {
  marginBottom: "0.25rem",
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.03em",
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
};

const CELL_CENTER: React.CSSProperties = { display: "flex", justifyContent: "center" };

const ROW_NAME_STYLE: React.CSSProperties = {
  fontSize: "0.875rem",
  color: "var(--color-text-secondary)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const ROW_MUTED_STYLE: React.CSSProperties = {
  marginLeft: "0.375rem",
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
};

/** A label with its explanation behind an ⓘ (#2817) — the dialog carries no sentence under a field.
 *  `suffix` is a quiet qualifier after the label, such as the language a title name is in. */
function HintedLabel({
  children,
  hint,
  suffix,
}: {
  children: React.ReactNode;
  hint: React.ReactNode;
  suffix?: string;
}) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
      {children}
      {suffix && (
        <span style={{ fontWeight: 400, color: "var(--color-text-muted)" }}>· {suffix}</span>
      )}
      <InfoHint>{hint}</InfoHint>
    </span>
  );
}

/** A titled block of the area dialog, set off from the one above by a rule. Its explanation, where
 *  it has one, is behind an ⓘ beside the title rather than a subtitle under it (#2817). */
function Section({
  title,
  hint,
  first = false,
  children,
}: {
  title: string;
  hint?: React.ReactNode;
  first?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.625rem",
        ...(first ? {} : { borderTop: "1px solid var(--color-border)", paddingTop: "0.75rem" }),
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.3rem",
          fontSize: "0.75rem",
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: "0.03em",
          color: "var(--color-text-secondary)",
        }}
      >
        {title}
        {hint && <InfoHint>{hint}</InfoHint>}
      </div>
      {children}
    </section>
  );
}

/** What the area takes from its parent, shown where an own entry would stand: one grey row tagged
 *  *inherited* (#2817), in place of a sentence in italics. `note` says what it does here. */
function InheritedRow({ children, note }: { children: React.ReactNode; note?: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        padding: "0.375rem 0.625rem",
        border: "1px solid var(--color-border)",
        borderRadius: "0.375rem",
        background: "var(--color-bg-subtle)",
        fontSize: "0.8125rem",
        color: "var(--color-text-secondary)",
      }}
    >
      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {children}
        {note && <span style={ROW_MUTED_STYLE}>{note}</span>}
      </span>
      <span
        style={{
          marginLeft: "auto",
          flex: "none",
          padding: "0 0.5rem",
          border: "1px solid var(--color-border-strong)",
          borderRadius: "999px",
          background: "var(--color-bg-muted)",
          fontSize: "0.6875rem",
          fontWeight: 600,
          color: "var(--color-text-muted)",
        }}
      >
        inherited
      </span>
    </div>
  );
}

/** A list that adds the entry picked from it at once (#2817) — no separate *+ Add* button. It
 *  always shows its label again, ready for the next pick. */
function AddSelect({
  label,
  ariaLabel,
  options,
  onPick,
  disabled,
}: {
  label: string;
  ariaLabel: string;
  options: { value: string; label: string }[];
  onPick: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <select
      value=""
      onChange={(e) => {
        if (e.target.value) onPick(e.target.value);
      }}
      disabled={disabled}
      aria-label={ariaLabel}
      style={{
        ...ROW_INPUT_STYLE,
        width: "16rem",
        maxWidth: "100%",
        borderStyle: "dashed",
        color: "var(--color-text-muted)",
        cursor: "pointer",
      }}
    >
      <option value="">+ {label}…</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function RemoveRowButton({
  onClick,
  disabled,
  label,
}: {
  onClick: () => void;
  disabled: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-error)", fontSize: "0.875rem", padding: "0.25rem", lineHeight: 1 }}
      aria-label={label}
    >
      <Icon name="close" size="sm" />
    </button>
  );
}

// ── CollectionAreaForm ────────────────────────────────────────────────────────

/** One vendor row in the *Numbering* section (#675). `prefix` is what is typed in the box, and
 * `noPrefix` is the explicit exception — the two together are the column's three states: the box
 * blank and unmarked means *inherit* (the box shows the inherited value as its placeholder), marked
 * means *no prefix here*, and text means that prefix. */
interface VendorRowState {
  catalogVendorId: string;
  prefix: string;
  noPrefix: boolean;
  /** "No space before the number" (#2657) — meaningful only while `prefix` holds text. */
  prefixJoined: boolean;
}

/** A vendor as the *Numbering* section lists it — every vendor in the collection, whether or not
 * this area attaches any of its books. */
export interface AreaFormVendor {
  id: string;
  name: string;
  abbreviation: string;
}

interface CollectionAreaFormProps {
  /** For the title name translations' *✦ Suggest* (#3268). */
  collectionId?: string;
  defaultName?: string;
  defaultParentId?: string | null;
  defaultDescription?: string | null;
  defaultTitleName?: string | null;
  defaultTitleNameByLanguage?: Record<string, string>;
  /** The area's symbol (#1740), usually its flag as an emoji. */
  defaultSymbol?: string | null;
  defaultPrimaryCatalogNameId?: string | null;
  defaultPrimaryCatalogVendorId?: string | null;
  defaultCatalogPrefix?: string | null;
  /** Whether that prefix joins the number with no space (#2657). */
  defaultCatalogPrefixJoined?: boolean;
  /** The markets anchoring this area's valuations, as set on it (#1634). */
  defaultAnchorMarkets?: string[];
  /** Whether its stamps may carry forbidden symbols, as set on it (#1891); null follows the parent. */
  defaultCoverSymbols?: boolean | null;
  defaultCatalogEntries?: AreaCatalogEntry[];
  defaultVendorEntries?: AreaVendorEntry[];
  defaultAssignable?: boolean;
  /** How the area's pieces are valued (#2385) — its own valuation method and still-valid mark, and
   *  the collection's method an area with none inherits at the top. Edit only: absent, the form has
   *  no such fields and the save leaves both as they are. */
  pieceValuation?: AreaPieceValuationDefaults;
  /** Every area in the collection — the parent picker's tree, and the chain the inherited
   *  placeholders are resolved off. */
  areas: CollectionAreaData[];
  currentAreaId?: string;
  catalogNames: CatalogNameFlat[];
  catalogVendors: AreaFormVendor[];
  /** Languages needing a translation (#293); edited in the translations dialog opened from
   * this form. */
  titleLanguages: string[];
  /** The language the plain `titleName` field holds (#293). */
  defaultLanguage: string;
  /** Told when the nested translations dialog opens/closes, so the enclosing dialog can stop
   * dismissing itself on Esc / backdrop click while it is up. */
  onNestedDialogOpenChange?: (open: boolean) => void;
  isPending: boolean;
}

/** What the area's Edit dialog opens its piece-valuation fields on (#2385). */
export interface AreaPieceValuationDefaults {
  stillValidForPostage: boolean | null;
  valuationMethod: ValuationMethod | null;
  collectionMethod: ValuationMethod;
}

export function CollectionAreaForm({
  collectionId,
  defaultName,
  defaultParentId,
  defaultDescription,
  defaultTitleName,
  defaultTitleNameByLanguage,
  defaultSymbol,
  defaultPrimaryCatalogNameId,
  defaultPrimaryCatalogVendorId,
  defaultCatalogPrefix,
  defaultCatalogPrefixJoined,
  defaultAnchorMarkets,
  defaultCoverSymbols = null,
  defaultCatalogEntries,
  defaultVendorEntries,
  defaultAssignable = true,
  pieceValuation,
  areas,
  currentAreaId,
  catalogNames,
  catalogVendors,
  titleLanguages,
  defaultLanguage,
  onNestedDialogOpenChange,
  isPending,
}: CollectionAreaFormProps) {
  const catalogById = useMemo(() => {
    const m = new Map<string, CatalogNameFlat>();
    for (const c of catalogNames) m.set(c.id, c);
    return m;
  }, [catalogNames]);

  const excludedIds = useMemo(
    () => (currentAreaId ? getDescendantIds(areas, currentAreaId) : new Set<string>()),
    [areas, currentAreaId]
  );

  const selectableAreas = useMemo(
    () => areas.filter((a) => a.id !== currentAreaId && !excludedIds.has(a.id)),
    [areas, currentAreaId, excludedIds]
  );

  const selectableTree = useMemo(() => buildAreaTree(selectableAreas), [selectableAreas]);

  const [parentId, setParentId] = useState(defaultParentId ?? "");

  // What the parent chain already answers, so every field on this form can show its inherited value
  // as a placeholder rather than copying it in (#377's idiom, #675). Resolved off the parent chosen
  // in the picker, not the one the dialog opened on (#954): a placeholder claims "this is what you
  // inherit", and one left over from the previous parent is believed.
  const {
    inheritedPrimaryId,
    inheritedPrimaryVendorId,
    inheritedCatalogPrefix,
    inheritedPrefixes,
    inheritedAnchorMarkets,
    inheritedCoverSymbols,
  } = useMemo(() => resolveInheritedAreaValues(areas, parentId), [areas, parentId]);
  const [anchorMarkets, setAnchorMarkets] = useState((defaultAnchorMarkets ?? []).join(", "));

  // Name and title name (#210) are edited together: the title name mirrors the name while the two
  // are equal (the common case — every area's title defaults to its own name), and stops mirroring
  // once the user gives the title name its own value. So renaming an area keeps its title in sync
  // unless it was deliberately customised or cleared (cleared = roll up to a parent).
  const [name, setName] = useState(defaultName ?? "");
  const [titleName, setTitleName] = useState(defaultTitleName ?? "");
  function handleNameChange(next: string) {
    setTitleName((tn) => (tn === name ? next : tn));
    setName(next);
  }

  // Per-language title names (#293) are edited in the shared translations dialog rather than as a
  // field per language on this form, which would grow it without bound as languages are added.
  // They are held here and submitted through hidden `titleName:<lang>` inputs, so the existing
  // form-data save path is unchanged. Unlike the default title name they never mirror `name` — a
  // translation is only ever typed deliberately, and a blank one falls back to the default.
  const [translations, setTranslations] = useState<TranslationValues>(() =>
    fillTranslationValues(titleLanguages, TITLE_NAME_FIELDS, {
      titleName: defaultTitleNameByLanguage,
    })
  );

  // ── Price sources: the books this area attaches ────────────────────────────
  const [bookIds, setBookIds] = useState<string[]>(() =>
    (defaultCatalogEntries ?? []).flatMap((e) => (e.catalogNameId ? [e.catalogNameId] : []))
  );

  const usedIds = new Set(bookIds);
  const availableCatalogs = catalogNames.filter((cn) => !usedIds.has(cn.id));

  const [primaryCatalogNameId, setPrimaryCatalogNameId] = useState(
    defaultPrimaryCatalogNameId ?? ""
  );

  // ── Numbering: the area's own prefix, and the vendors it records numbers for ─
  const [catalogPrefix, setCatalogPrefix] = useState(defaultCatalogPrefix ?? "");
  const [catalogPrefixJoined, setCatalogPrefixJoined] = useState(defaultCatalogPrefixJoined ?? false);
  const [vendorRows, setVendorRows] = useState<VendorRowState[]>(() =>
    (defaultVendorEntries ?? []).map((v) => ({
      catalogVendorId: v.catalogVendorId,
      prefix: v.areaPrefix ?? "",
      noPrefix: v.areaPrefix === "",
      prefixJoined: v.prefixJoined,
    }))
  );
  const [primaryVendorId, setPrimaryVendorId] = useState(defaultPrimaryCatalogVendorId ?? "");

  const vendorById = useMemo(() => {
    const m = new Map<string, AreaFormVendor>();
    for (const v of catalogVendors) m.set(v.id, v);
    return m;
  }, [catalogVendors]);

  // A vendor is ticked by default from the books this area attaches — that is what the derived rows
  // used to do, kept as a *default* now that the list is written. Rows the collector added without a
  // book stay in the list on their own.
  const bookVendorIds = useMemo(() => {
    const byName = new Map(catalogNames.map((cn) => [cn.id, cn.vendorId]));
    return new Set(bookIds.flatMap((id) => (byName.has(id) ? [byName.get(id)!] : [])));
  }, [bookIds, catalogNames]);

  const listedVendorIds = useMemo(() => {
    const ids = new Set(vendorRows.map((r) => r.catalogVendorId));
    for (const id of bookVendorIds) ids.add(id);
    return catalogVendors.filter((v) => ids.has(v.id)).map((v) => v.id);
  }, [vendorRows, bookVendorIds, catalogVendors]);

  const addableVendors = catalogVendors.filter((v) => !listedVendorIds.includes(v.id));

  function vendorRow(catalogVendorId: string): VendorRowState {
    return (
      vendorRows.find((r) => r.catalogVendorId === catalogVendorId) ?? {
        catalogVendorId,
        prefix: "",
        noPrefix: false,
        prefixJoined: false,
      }
    );
  }

  function setVendorRow(catalogVendorId: string, patch: Partial<VendorRowState>) {
    setVendorRows((rows) => {
      const existing = rows.find((r) => r.catalogVendorId === catalogVendorId);
      if (existing) {
        return rows.map((r) => (r.catalogVendorId === catalogVendorId ? { ...r, ...patch } : r));
      }
      return [...rows, { catalogVendorId, prefix: "", noPrefix: false, prefixJoined: false, ...patch }];
    });
  }

  function addVendor(catalogVendorId: string) {
    if (!catalogVendorId || listedVendorIds.includes(catalogVendorId)) return;
    setVendorRows([
      ...vendorRows,
      { catalogVendorId, prefix: "", noPrefix: false, prefixJoined: false },
    ]);
  }

  function removeVendor(catalogVendorId: string) {
    setVendorRows(vendorRows.filter((r) => r.catalogVendorId !== catalogVendorId));
    setBookIds(bookIds.filter((id) => catalogNames.find((cn) => cn.id === id)?.vendorId !== catalogVendorId));
    if (primaryVendorId === catalogVendorId) setPrimaryVendorId("");
  }

  function addBook(catalogNameId: string) {
    if (!catalogNameId || usedIds.has(catalogNameId)) return;
    setBookIds([...bookIds, catalogNameId]);
  }

  function removeBook(catalogNameId: string) {
    setBookIds(bookIds.filter((id) => id !== catalogNameId));
    if (primaryCatalogNameId === catalogNameId) setPrimaryCatalogNameId("");
  }

  /** What a vendor's prefix box shows when it is left blank: this area's own prefix if one is being
   * typed, else whatever the parent chain already resolves for that vendor. */
  function inheritedPrefixFor(catalogVendorId: string): string {
    if (catalogPrefix.trim()) return catalogPrefix.trim();
    if (inheritedCatalogPrefix) return inheritedCatalogPrefix;
    const inherited = inheritedPrefixes.find((p) => p.catalogVendorId === catalogVendorId);
    return inherited?.prefix ?? "";
  }

  // What the form submits: the books as ids, and one row per listed vendor carrying the three-state
  // prefix — null for the ordinary tick, `""` for the stated "no prefix", text for a prefix — and its
  // joining (#2657), which only a prefix typed on the row can carry.
  const submittedVendors = listedVendorIds.map((id) => {
    const row = vendorRow(id);
    const areaPrefix = row.noPrefix ? "" : row.prefix.trim() || null;
    return {
      catalogVendorId: id,
      areaPrefix,
      prefixJoined: !!areaPrefix && row.prefixJoined,
    };
  });

  return (
    // Two columns (#1747): the area itself on the left, its catalogue settings on the right, so the
    // whole form is in view at once. Since #2817 no field carries a sentence under it: each
    // explanation sits behind an ⓘ beside its label, and what is inherited is one grey row tagged
    // *inherited* where an own entry would stand.
    <DialogFormColumns>
      <div style={COLUMN_STYLE}>
        {/* Name with the area's symbol (#1740) beside it. The symbol is optional, the same in every
            language — so no translations — and never taken from a parent, so each area that should
            have one sets its own. Uncontrolled, since nothing else on the form reads it. */}
        <div style={{ display: "flex", gap: "0.75rem", alignItems: "flex-start" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <LabelWithError htmlFor="f-area-name">Name</LabelWithError>
            <TextInput
              id="f-area-name"
              name="name"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              disabled={isPending}
              placeholder="e.g. Germany"
              style={INPUT_STYLE}
              required
            />
          </div>
          <div style={{ width: "7rem", flex: "none" }}>
            <LabelWithError htmlFor="f-area-symbol">
              <HintedLabel
                hint={
                  <>
                    Used for the <code>{"{areaSymbol}"}</code> token in templates — usually the
                    area&apos;s flag. Sub-areas do not take their parent&apos;s symbol.
                  </>
                }
              >
                Symbol
              </HintedLabel>
            </LabelWithError>
            <TextInput
              id="f-area-symbol"
              name="symbol"
              defaultValue={defaultSymbol ?? ""}
              disabled={isPending}
              placeholder="e.g. 🇵🇱"
              style={INPUT_STYLE}
            />
          </div>
        </div>

        <div>
          <LabelWithError htmlFor="f-area-parent-button">Parent area</LabelWithError>
          <AreaTreeSelect
            areas={selectableAreas}
            areaTree={selectableTree}
            name="parentId"
            selectedId={parentId}
            onSelectedIdChange={setParentId}
            disabled={isPending}
            noneOptionLabel="— None (top-level)"
          />
        </div>

        {/* Title name (#210): the name to use for this area in auto-generated listing titles. Blank
            rolls up to the nearest ancestor that sets one, else the area's own name — so internal
            grouping levels can defer to a public parent. */}
        <div>
          <LabelWithError htmlFor="f-area-title-name">
            <HintedLabel
              suffix={titleLanguages.length > 0 ? languageLabel(defaultLanguage) : undefined}
              hint={
                <>
                  Used for the <code>{"{area}"}</code> token in listing titles. Defaults to (and
                  stays in sync with) this area&apos;s name. <strong>Clear it</strong> to roll this
                  area up to the nearest parent that has a title name — handy for internal grouping
                  levels.
                  {titleLanguages.length > 0 && (
                    <> Translations (<Icon name="translations" size="xs" />) are saved together with the area.</>
                  )}
                </>
              }
            >
              Title name
            </HintedLabel>
          </LabelWithError>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <TextInput
              id="f-area-title-name"
              name="titleName"
              value={titleName}
              onChange={(e) => setTitleName(e.target.value)}
              disabled={isPending}
              placeholder="e.g. Poland"
              style={INPUT_STYLE}
            />
            {/* Per-language title names (#293) live behind the shared translations dialog, opened
                from this icon so the form keeps one field however many languages are in use. Only
                rendered once a platform has a listing language. The badge counts languages still
                missing a translation. Values ride along as hidden inputs; a cleared one submits
                blank, which drops that language's translation. */}
            {titleLanguages.length > 0 && (
              <TranslationsField
                dialogTitle="Title name translations"
                description={`The title name each language's platforms use for this area. Leave one blank to fall back to the ${languageLabel(defaultLanguage)} title name above. They are saved together with the area.`}
                languages={titleLanguages}
                fields={[
                  { ...TITLE_NAME_FIELDS[0], defaultValue: titleName || name },
                ]}
                values={translations}
                onChange={setTranslations}
                onOpenChange={onNestedDialogOpenChange}
                ai={collectionId ? { collectionId, entity: "area" } : undefined}
                ariaLabel="Edit title name translations"
                disabled={isPending}
              />
            )}
          </div>
        </div>

        <div>
          <LabelWithError htmlFor="f-area-description">Description</LabelWithError>
          <TextArea
            id="f-area-description"
            name="description"
            rows={2}
            defaultValue={defaultDescription ?? ""}
            disabled={isPending}
            style={{ ...INPUT_STYLE, ...multiLineFormControl, resize: "vertical", minHeight: "3.5rem" }}
          />
        </div>

        {/* Grouping-only areas (#263): organize children but can't receive issues directly. */}
        <div style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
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
            {/* An unchecked checkbox submits nothing, so the action reads `assignable` as
                false when off and "true" when on — no hidden companion field. */}
            <input
              type="checkbox"
              name="assignable"
              value="true"
              defaultChecked={defaultAssignable}
              disabled={isPending}
            />
            Can hold issues
          </label>
          <InfoHint>
            Uncheck for a grouping-only area (e.g. &ldquo;Europe&rdquo;) that just organizes the
            areas inside it. Catalog settings still pass down to children.
          </InfoHint>
        </div>

        {/* **Forbidden symbols** (#1891): whether offer photos of this area's stamps are asked about
            before an offer on a platform that covers symbols goes Ready. Inherited down the tree.
            It is about offers, not the catalogue, so it sits with the area since #2817. */}
        <Section title="Offers">
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <label htmlFor="f-area-cover-symbols" style={{ ...INLINE_LABEL_STYLE, width: "9.5rem" }}>
              <HintedLabel
                hint={
                  <>
                    Whether offer photos of this area&apos;s stamps are checked for symbols to
                    cover. On a platform that needs symbols covered, every photo of a copy whose
                    stamp is in an area with this on must be checked — covered, or marked nothing to
                    cover — before the offer can go Ready. Photos from other areas are not asked
                    about, but can still be covered from the offer. Sub-areas follow this unless they
                    set their own.
                  </>
                }
              >
                Forbidden symbols
              </HintedLabel>
            </label>
            <select
              id="f-area-cover-symbols"
              name="coverSymbols"
              defaultValue={defaultCoverSymbols == null ? "" : defaultCoverSymbols ? "on" : "off"}
              disabled={isPending}
              style={{ ...INPUT_STYLE, flex: 1, minWidth: 0, cursor: "pointer" }}
            >
              <option value="">
                {parentId ? "Same as parent" : "Not set"} ({inheritedCoverSymbols ? "on" : "off"})
              </option>
              <option value="on">On — may carry them</option>
              <option value="off">Off — carry none</option>
            </select>
          </div>
        </Section>
      </div>

      <div style={COLUMN_STYLE}>
        {/* **Numbering** (#675): whose numbers this area's stamps carry, and what they are prefixed
            with. Separate from the price sources below — the schema always had them apart, and the
            one list keyed by book is what made `PL` a thing you typed once per vendor. */}
        <Section
          first
          title="Numbering"
          hint={
            <>
              Whose catalog numbers this area&apos;s stamps carry, and the prefix they show. A vendor
              needs no book here — record its numbers even where you own none of its volumes.
            </>
          }
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <label htmlFor="f-area-catalog-prefix" style={{ ...INLINE_LABEL_STYLE, width: "6.5rem" }}>
              <HintedLabel
                hint={
                  <>
                    Used for <strong>every</strong> vendor below unless one sets its own. Leave
                    blank to inherit from the parent area
                    {inheritedCatalogPrefix ? <> (<code>{inheritedCatalogPrefix}</code>)</> : null}.
                  </>
                }
              >
                Area prefix
              </HintedLabel>
            </label>
            <TextInput
              id="f-area-catalog-prefix"
              value={catalogPrefix}
              onChange={(e) => setCatalogPrefix(e.target.value)}
              disabled={isPending}
              placeholder={inheritedCatalogPrefix ?? "none"}
              {...NO_AUTOFILL}
              style={{ ...INPUT_STYLE, width: "8rem", flex: "none", fontFamily: "monospace" }}
            />
            {/* How the prefix meets the number (#2657): `DR D12` ticked, `PL 123` not. It travels
                with the prefix, so it means nothing — and is disabled — while the box is blank. */}
            <Tooltip content="The prefix is joined to the number, as in DR D12 — areas below that inherit the prefix inherit this too">
              <label style={{ display: "flex", alignItems: "center", gap: "0.375rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)", cursor: isPending || !catalogPrefix.trim() ? "not-allowed" : "pointer", whiteSpace: "nowrap", flex: "none" }}>
                <input
                  type="checkbox"
                  checked={!!catalogPrefix.trim() && catalogPrefixJoined}
                  onChange={(e) => setCatalogPrefixJoined(e.target.checked)}
                  disabled={isPending || !catalogPrefix.trim()}
                />
                No space before the number
              </label>
            </Tooltip>
          </div>

          {listedVendorIds.length > 0 && (
            <div>
              <div style={{ ...VENDOR_GRID, ...COLUMN_HEADER_STYLE }}>
                <span style={CELL_CENTER}>
                  <HintedLabel hint="Leads numbering here — the catalog sort key, the primary chip and the leading label">
                    Leads
                  </HintedLabel>
                </span>
                <span>Vendor</span>
                <span>Prefix</span>
                <span style={CELL_CENTER}>
                  <HintedLabel hint="The vendor's own prefix is joined to the number, as in DR D12">
                    No space
                  </HintedLabel>
                </span>
                <span style={CELL_CENTER}>
                  <HintedLabel hint="No prefix for this vendor here — stops the area prefix reaching it">
                    None
                  </HintedLabel>
                </span>
                <span />
              </div>
              {listedVendorIds.map((vendorId) => {
                const vendor = vendorById.get(vendorId);
                const vendorName = vendor?.name ?? vendorId;
                const row = vendorRow(vendorId);
                const bookCount = bookIds.filter(
                  (id) => catalogNames.find((cn) => cn.id === id)?.vendorId === vendorId
                ).length;
                return (
                  <div key={vendorId} style={{ ...VENDOR_GRID, marginBottom: "0.375rem" }}>
                    <span style={CELL_CENTER}>
                      <input
                        type="radio"
                        name="f-area-primary-vendor"
                        checked={primaryVendorId === vendorId}
                        onChange={() => setPrimaryVendorId(vendorId)}
                        disabled={isPending}
                        aria-label={`${vendorName} leads numbering`}
                      />
                    </span>
                    <span style={ROW_NAME_STYLE}>
                      {vendor ? `${vendor.name} (${vendor.abbreviation})` : vendorId}
                      <span style={ROW_MUTED_STYLE}>
                        {bookCount === 0
                          ? "no book"
                          : bookCount === 1
                            ? "1 book"
                            : `${bookCount} books`}
                      </span>
                    </span>
                    <TextInput
                      value={row.noPrefix ? "" : row.prefix}
                      onChange={(e) => setVendorRow(vendorId, { prefix: e.target.value })}
                      disabled={isPending || row.noPrefix}
                      placeholder={row.noPrefix ? "none" : inheritedPrefixFor(vendorId) || "none"}
                      aria-label={`${vendorName} prefix`}
                      {...NO_AUTOFILL}
                      style={{ ...ROW_INPUT_STYLE, fontFamily: "monospace" }}
                    />
                    <span style={CELL_CENTER}>
                      <input
                        type="checkbox"
                        checked={!row.noPrefix && !!row.prefix.trim() && row.prefixJoined}
                        onChange={(e) => setVendorRow(vendorId, { prefixJoined: e.target.checked })}
                        disabled={isPending || row.noPrefix || !row.prefix.trim()}
                        aria-label={`${vendorName}: no space before the number`}
                      />
                    </span>
                    <span style={CELL_CENTER}>
                      <input
                        type="checkbox"
                        checked={row.noPrefix}
                        onChange={(e) => setVendorRow(vendorId, { noPrefix: e.target.checked })}
                        disabled={isPending}
                        aria-label={`${vendorName}: no prefix`}
                      />
                    </span>
                    <RemoveRowButton
                      onClick={() => removeVendor(vendorId)}
                      disabled={isPending}
                      label={`Remove ${vendorName}`}
                    />
                  </div>
                );
              })}
            </div>
          )}

          {inheritedPrimaryVendorId && !primaryVendorId && (
            <InheritedRow note="leads numbering">
              {vendorById.get(inheritedPrimaryVendorId)?.name ?? inheritedPrimaryVendorId}
            </InheritedRow>
          )}

          {addableVendors.length > 0 && (
            <AddSelect
              label="Add a vendor"
              ariaLabel="Add a numbering vendor"
              disabled={isPending}
              options={addableVendors.map((v) => ({ value: v.id, label: `${v.name} (${v.abbreviation})` }))}
              onPick={addVendor}
            />
          )}
        </Section>

        {/* **Price sources** (#675): the books that price this area, and which of them a copy's
            catalogue value is read from. Attaching none inherits the nearest ancestor's whole list. */}
        <Section
          title="Price sources"
          hint="The catalogues whose prices apply here. Attach none to use the parent area's. The marked one values a copy in this area."
        >
          {bookIds.length > 0 && (
            <div>
              <div style={{ ...BOOK_GRID, ...COLUMN_HEADER_STYLE }}>
                <span style={CELL_CENTER}>
                  <HintedLabel hint="Gives a copy in this area its catalogue value">Values</HintedLabel>
                </span>
                <span>Catalogue</span>
                <span />
              </div>
              {bookIds.map((catalogNameId) => {
                const cn = catalogById.get(catalogNameId);
                const bookName = cn ? `${cn.vendorName} / ${cn.name}` : catalogNameId;
                return (
                  <div key={catalogNameId} style={{ ...BOOK_GRID, marginBottom: "0.375rem" }}>
                    <span style={CELL_CENTER}>
                      <input
                        type="radio"
                        name="f-area-primary-catalog"
                        checked={primaryCatalogNameId === catalogNameId}
                        onChange={() => setPrimaryCatalogNameId(catalogNameId)}
                        disabled={isPending}
                        aria-label={`${bookName} is the valuing volume`}
                      />
                    </span>
                    <span style={ROW_NAME_STYLE}>{bookName}</span>
                    <RemoveRowButton
                      onClick={() => removeBook(catalogNameId)}
                      disabled={isPending}
                      label={`Remove ${bookName}`}
                    />
                  </div>
                );
              })}
            </div>
          )}

          {/* What this area falls back to while it attaches nothing of its own: the parent's whole
              list, the valuing volume marked. */}
          {bookIds.length === 0 &&
            inheritedPrefixes
              .filter((ip) => !!ip.catalogName)
              .map((ip) => (
                <InheritedRow
                  key={`${ip.catalogVendorId}:${ip.catalogNameId}`}
                  note={ip.catalogNameId === inheritedPrimaryId ? "values" : undefined}
                >
                  {ip.vendorName} / {ip.catalogName}
                </InheritedRow>
              ))}

          {/* Books of its own but no valuing volume marked: the inherited one still values copies,
              unless the parent's list already showed it above. */}
          {bookIds.length > 0 && inheritedPrimaryId && !primaryCatalogNameId && (() => {
            const inh = catalogById.get(inheritedPrimaryId);
            return inh ? (
              <InheritedRow note="values">
                {inh.vendorName} / {inh.name}
              </InheritedRow>
            ) : null;
          })()}
          {bookIds.length === 0 &&
            inheritedPrimaryId &&
            !inheritedPrefixes.some((ip) => ip.catalogNameId === inheritedPrimaryId) &&
            (() => {
              const inh = catalogById.get(inheritedPrimaryId);
              return inh ? (
                <InheritedRow note="values">
                  {inh.vendorName} / {inh.name}
                </InheritedRow>
              ) : null;
            })()}

          {availableCatalogs.length > 0 && (
            <AddSelect
              label="Add a catalogue"
              ariaLabel="Add a price source"
              disabled={isPending}
              options={availableCatalogs.map((cn) => ({ value: cn.id, label: `${cn.vendorName} / ${cn.name}` }))}
              onPick={addBook}
            />
          )}

          {!inheritedPrimaryId && !primaryCatalogNameId && (
            <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-warning)" }}>
              A valuing volume is required for top-level areas (or set one on a parent area).
            </p>
          )}
        </Section>

        {/* **Valuation** (#1634, #2385): whose auction results this area's market value and bid
            recommendations rest on, and — edit only — how its covers and fragments are valued. One
            section since #2817, where it used to be split across the two columns. */}
        <Section title="Valuation">
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <label htmlFor="f-area-anchor-markets" style={{ ...INLINE_LABEL_STYLE, width: "9.5rem" }}>
              <HintedLabel
                hint={
                  <>
                    Whose auction results count for this area&apos;s market value; results from any
                    other market are shown as hints, never counted. Country codes, e.g.{" "}
                    <code>DE, AT, CH</code>. Leave blank to inherit
                    {inheritedAnchorMarkets.length > 0 ? (
                      <> from the parent area (<code>{inheritedAnchorMarkets.join(", ")}</code>)</>
                    ) : (
                      <> the collection&rsquo;s home market</>
                    )}
                    .
                  </>
                }
              >
                Anchoring markets
              </HintedLabel>
            </label>
            <TextInput
              id="f-area-anchor-markets"
              name="anchorMarkets"
              value={anchorMarkets}
              onChange={(e) => setAnchorMarkets(e.target.value)}
              disabled={isPending}
              placeholder={inheritedAnchorMarkets.length > 0 ? inheritedAnchorMarkets.join(", ") : "home market"}
              {...NO_AUTOFILL}
              style={{ ...INPUT_STYLE, flex: 1, minWidth: 0, fontFamily: "monospace" }}
            />
          </div>

          {pieceValuation && (
            <AreaPieceValuationFields
              areas={areas}
              parentId={parentId}
              defaults={pieceValuation}
              isPending={isPending}
            />
          )}
        </Section>
      </div>

      {/* Everything the sections above decide rides to the action as hidden fields, so the
          existing form-data save path is unchanged. */}
      <input type="hidden" name="catalogPrefix" value={catalogPrefix.trim()} />
      <input
        type="hidden"
        name="catalogPrefixJoined"
        value={String(!!catalogPrefix.trim() && catalogPrefixJoined)}
      />
      <input type="hidden" name="primaryCatalogNameId" value={primaryCatalogNameId} />
      <input type="hidden" name="primaryCatalogVendorId" value={primaryVendorId} />
      <input type="hidden" name="catalogNameIds" value={JSON.stringify(bookIds)} />
      <input type="hidden" name="areaVendors" value={JSON.stringify(submittedVendors)} />
    </DialogFormColumns>
  );
}

/**
 * How the area's covers and fragments are valued (#2385; once its own ⋮ actions, #2358/#2359): its
 * valuation method and whether its stamps are still valid for postage, each three-state with *same as
 * parent* naming what it resolves to — off the parent chosen in the picker, as every placeholder here
 * (#954). What is stored is only what differs from that, so a later change above still reaches an
 * area that agreed with it; the hidden fields carry it to the save. Side by side inside *Valuation*
 * since #2817.
 */
function AreaPieceValuationFields({
  areas,
  parentId,
  defaults,
  isPending,
}: {
  areas: CollectionAreaData[];
  parentId: string;
  defaults: AreaPieceValuationDefaults;
  isPending: boolean;
}) {
  const [method, setMethod] = useState<string>(defaults.valuationMethod ?? "");
  const [stillValid, setStillValid] = useState<StillValidChoice>(
    stillValidChoiceOf(defaults.stillValidForPostage)
  );
  const byId = useMemo(() => new Map(areas.map((a) => [a.id, a])), [areas]);
  const inheritedFromParent = inheritedMethod(byId, parentId || null, defaults.collectionMethod);
  const stillValidFromParent = inheritedStillValid(areas, parentId || null);
  const lead = parentId ? "Same as parent" : "Not set";

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: "0.75rem" }}>
      <div>
        <LabelWithError htmlFor="f-area-valuation-method">
          <HintedLabel
            hint="How the covers and fragments whose most expensive stamp is in this area or below it are valued, unless an area below or the copy sets its own."
          >
            Covers &amp; fragments
          </HintedLabel>
        </LabelWithError>
        <select
          id="f-area-valuation-method"
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          disabled={isPending}
          style={{ ...INPUT_STYLE, cursor: "pointer" }}
        >
          <option value="">{methodInheritedLabel(lead, inheritedFromParent)}</option>
          {VALUATION_METHODS.map((m) => (
            <option key={m} value={m}>
              {VALUATION_METHOD_LABELS[m]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <LabelWithError htmlFor="f-area-still-valid">
          <HintedLabel
            hint="A stamp that can still frank a letter has no on-cover price in Michel; the Michel method works one out from its used and never-hinged prices. Every area and issue beneath follows this unless it says otherwise."
          >
            Still valid for postage
          </HintedLabel>
        </LabelWithError>
        <select
          id="f-area-still-valid"
          value={stillValid}
          onChange={(e) => setStillValid(e.target.value as StillValidChoice)}
          disabled={isPending}
          style={{ ...INPUT_STYLE, cursor: "pointer" }}
        >
          <option value="">{stillValidInheritedLabel(lead, stillValidFromParent)}</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      </div>

      <input
        type="hidden"
        name="valuationMethod"
        value={methodToStore(method, inheritedFromParent.method) ?? ""}
      />
      <input
        type="hidden"
        name="stillValidForPostage"
        value={String(stillValidChoiceToStore(stillValid, stillValidFromParent.valid) ?? "")}
      />
    </div>
  );
}

/** What the *Add area* dialog needs beyond the form: where to write, and who to tell. */
interface AddAreaDialogProps {
  collectionId: string;
  /** Every area in the collection — the parent picker's tree, and the chain the inherited
   *  placeholders are resolved off. */
  areas: CollectionAreaData[];
  /** Pre-selected parent. The facet passes the area currently filtered to (#776); the management
   *  panel passes the row the action was taken on, or nothing for a top-level area. */
  defaultParentId?: string;
  catalogNames: CatalogNameFlat[];
  catalogVendors: AreaFormVendor[];
  titleLanguages: string[];
  defaultLanguage: string;
  onClose: () => void;
  /**
   * Called **after the action reported success**, and only then. The dialog cannot own what happens
   * next: like `StampFormDialog` (#918), its submit handler runs before the server action does, so
   * anything it did itself would also run on a validation error and a failed save. The opener reads
   * the result, so the opener refreshes.
   */
  onCreated: () => void;
}

/**
 * Create a collection area. One component, opened from the areas management panel and from the area
 * filter facet, so the two cannot drift — #776 exists because the second opener was missing, not
 * because it needed a form of its own.
 */
export function AddAreaDialog({
  collectionId,
  areas,
  defaultParentId,
  catalogNames,
  catalogVendors,
  titleLanguages,
  defaultLanguage,
  onClose,
  onCreated,
}: AddAreaDialogProps) {
  const [actionState, setActionState] = useState<AreaActionState>({ status: "idle" });
  const [isPending, startTransition] = useTransition();
  // The form can open the translations dialog on top of this one (#293); while it is up this
  // dialog must not close on Esc / backdrop click.
  const [nestedDialogOpen, setNestedDialogOpen] = useState(false);

  function handleClose() {
    if (isPending) return;
    setNestedDialogOpen(false);
    onClose();
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await createCollectionAreaAction(collectionId, formData);
      setActionState(result);
      if (result.status === "success") {
        setNestedDialogOpen(false);
        onCreated();
      }
    });
  }

  return (
    <DialogShell
      title="Add area"
      onClose={handleClose}
      dismissable={!nestedDialogOpen}
      maxWidth={FORM_DIALOG_COLUMNS_WIDTH}
    >
      <form style={AREA_FORM_STYLE} onSubmit={handleSubmit}>
        <DialogBody>
          <CollectionAreaForm
            collectionId={collectionId}
            defaultParentId={defaultParentId}
            areas={areas}
            catalogNames={catalogNames}
            catalogVendors={catalogVendors}
            titleLanguages={titleLanguages}
            defaultLanguage={defaultLanguage}
            onNestedDialogOpenChange={setNestedDialogOpen}
            isPending={isPending}
          />
        </DialogBody>
        <DialogActions
          actionLabel={isPending ? "Saving…" : "Save"}
          onCancel={handleClose}
          disabled={isPending}
          error={actionState.status === "error" ? actionState.message : undefined}
        />
      </form>
    </DialogShell>
  );
}
