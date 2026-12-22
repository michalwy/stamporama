"use client";

import { StalePriceIcon } from "./stale-price-icon";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  DialogShell,
  DialogBody,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
} from "@/app/dialog-shell";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import type { AreaCatalogEntry } from "@/lib/areas";
import type { PhotoSummary } from "@/lib/photos";
import type { QuickCatalogPriceContext } from "@/lib/stamps";
import { deriveFormatPrice } from "@/lib/format-factor";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import {
  STAMP_PRIMARY_CHIP,
  STAMP_SECONDARY_CHIP,
} from "@/app/c/[collectionSlug]/shared/chip-styles";
import { PhotoStrip } from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import { CatalogNumberChip } from "@/app/c/[collectionSlug]/shared/catalog-number-chip";
import {
  CertificateStatusChip,
  ConditionChip,
} from "@/app/c/[collectionSlug]/shared/dictionary-chip";
import { formControl } from "@/app/control-style";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";
import {
  IntakeVariantPricesSection,
  type IntakeVariantPricesHandle,
} from "@/app/c/[collectionSlug]/purchases/[purchaseId]/intake-variant-prices";

const INPUT_STYLE: React.CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

/** The condition and certificate badges (#227) carry the weight the plain row chip does not: they
 * are one statement on the "this stamp" card rather than one of six chips on a line, and missing
 * which condition a figure is being filed under is the mistake they exist to prevent. */
const AXIS_BADGE: React.CSSProperties = { fontWeight: 600 };

const SECTION_HEADING: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--color-text-muted)",
  marginBottom: "0.5rem",
};

/** One row per catalogue (#3068): catalogue, edition, the last figure on file for these axes, input. */
const TH: React.CSSProperties = {
  textAlign: "left",
  fontSize: "0.6875rem",
  fontWeight: 600,
  color: "var(--color-text-muted)",
  padding: "0 0.5rem 0.375rem",
  borderBottom: "1px solid var(--color-border)",
};
const TD: React.CSSProperties = {
  padding: "0.5rem",
  borderBottom: "1px solid var(--color-border)",
  verticalAlign: "middle",
};
const LIST_TD: React.CSSProperties = { padding: "0.3125rem 0.625rem" };

/** A figure that can be clicked to copy it into an input: drawn as a link, not a button. */
const LINK_BUTTON: React.CSSProperties = {
  padding: 0,
  border: "none",
  background: "none",
  color: "var(--color-accent)",
  font: "inherit",
  cursor: "pointer",
  textDecoration: "underline",
  textUnderlineOffset: "2px",
};

/** PRIMARY as a chip beside the catalogue's name, rather than a loose word in a column of its own. */
const PRIMARY_CHIP: React.CSSProperties = {
  marginLeft: "0.375rem",
  padding: "0 0.4375rem",
  borderRadius: "999px",
  border: "1px solid var(--color-accent-border)",
  color: "var(--color-accent)",
  fontSize: "0.625rem",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  verticalAlign: "1px",
  whiteSpace: "nowrap",
};

/** What the dialog prices: a stamp at one condition × certificate, plus the context it shows.
 * `ItemListItem` satisfies it structurally (a copy carries its own condition and format), and the
 * Issue list builds one from a stamp-tree node plus the list's display condition and display format
 * (#341, #343). The format is **context, not a target** — see the dialog's own doc comment. */
export interface QuickPriceSubject {
  stampId: string;
  stampName: string | null;
  issueName: string | null;
  issueYear: number | null;
  conditionId: string;
  conditionAbbreviation: string;
  certificateStatusId: string | null;
  certificateStatusName: string | null;
  /** The format the calling screen is *showing* — a copy's own format, or a list's format switcher
   * (#343). Null / absent is the single. It is never written: it buys the read-only line saying what
   * the figure being typed works out at for a copy in that format. */
  formatId?: string | null;
  /** Kept because a copy row's item and a lot line both carry one structurally; the dialog names the
   * format from the loaded context instead, which is the same read that resolves its factor. */
  formatAbbreviation?: string | null;
  catalogNumbers: { catalogVendorId: string; number: string }[];
  photos: PhotoSummary[];
}

/**
 * Inline "set catalog value" dialog (#147, #170): prices a stamp on the latest edition of every
 * catalog active on its area — one input per vendor, the primary catalog focused by default for
 * fast entry, the rest optional. Shows the stamp's issue, catalog numbers (primary highlighted),
 * condition badge, area, the subject's photos, and any prices already recorded (the target rows
 * marked) so the user can price consistently. Shared by the purchase-order intake view (#121),
 * the sale-lot composition view (#164), the Copies list (#228) and the Issue list (#341). The
 * dialog only loads the context and reports the entered amounts; the caller performs the save.
 *
 * ## It always prices the single, wherever it is opened from
 *
 * A figure typed here is read off a paper catalogue, and a catalogue quotes singles. A multiple's
 * value is that quotation times the resolved `StampFormatFactor` — which is exactly how a copy in
 * that format is valued when it carries no explicit price of its own (`pickFormatCatalogPrice`). So
 * the row read and written is the **single's**, whatever format the calling screen is showing, and
 * the shown format earns a *read-only* line per catalogue instead: `× 2.2 = 27.50` as the collector
 * types, so the number they are checking against the copy in their hand is on screen without the
 * dialog pretending to write it.
 *
 * Writing the shown format's row instead would do two wrong things at once — file a single's
 * quotation as the multiple's own price, and suppress the factor for that stamp for good — from a
 * dialog whose collector asked for neither. A multiple whose real price *deviates* from the
 * derivation is a deliberate act: an explicit row on the stamp's **Prices** tab, the one screen that
 * shows the grid it deviates from. When such a row already exists the line says so and names it,
 * because then nothing typed here changes what that copy is worth.
 *
 * ## An umbrella is priced through its variants (#1901)
 *
 * A stamp with variants of its own — a copy of *unknown variant* — has no figure of its own on the
 * catalogue page: the page prices each variant, and the umbrella is worth the lowest of them (#238).
 * So when the context says `isUmbrella`, the per-catalogue inputs give way to the identification
 * step's own **Variant prices** section (#1317, #1337) — the same component, so the two cannot
 * drift: every variant down the tree, narrowed to the subject's condition, certificate **and**
 * format on the primary catalogue's latest edition, with the umbrella's resulting value in its
 * heading. The format is an axis there, as it is in identification: the section fixes all three
 * axes of the piece in hand and draws a multiple's figures as single-derived placeholders, so
 * nothing is written for a format until a figure is typed over one.
 *
 * Each price is written as its field is left, so there is nothing for the caller to save:
 * **Done** writes what is still in a field and then calls `onVariantsSaved` — the caller's
 * refresh-and-close — or plain `onClose` when nothing was written. Closing by the cross or Escape
 * takes the same path, refusals aside.
 */
export function QuickPriceDialog({
  subject: item,
  collectionId,
  areaName,
  primaryVendorId,
  vendorMap,
  isPending,
  error,
  onClose,
  onSubmit,
  onVariantsSaved,
}: {
  subject: QuickPriceSubject;
  collectionId: string;
  areaName: string | null;
  primaryVendorId: string | null;
  vendorMap: Map<string, AreaCatalogEntry>;
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (entries: Array<{ catalogNameId: string; amount: string }>) => void;
  /** An umbrella's variant prices were written from here: refresh what shows the copy's value and
   *  close, as after a successful `onSubmit`. */
  onVariantsSaved: () => void;
}) {
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [context, setContext] = useState<QuickCatalogPriceContext | null>(null);
  const [loadError, setLoadError] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const primaryInputRef = useRef<HTMLInputElement>(null);
  const variantsRef = useRef<IntakeVariantPricesHandle>(null);
  /** Whether any variant price reached the server — what decides between refreshing and closing. */
  const variantsWritten = useRef(false);
  const [finishing, setFinishing] = useState(false);

  // Focus the primary catalog's field once inputs are enabled (autoFocus can't fire while
  // they are disabled during the context load).
  useEffect(() => {
    if (loading || loadError) return;
    if (context?.isUmbrella) variantsRef.current?.claimFocus();
    else primaryInputRef.current?.focus();
  }, [loading, loadError, context]);

  // Keyed on the identity fields, not the subject object: a caller building the subject
  // inline (the Issue list's stamp rows) would otherwise refetch on every render.
  const { stampId, conditionId, certificateStatusId } = item;
  /** The format the caller is showing. It changes what the dialog *says*, never what it reads or
   * writes — but it is still in the key, since the derived line and any explicit format price on
   * file come back with the context. */
  const displayFormatId = item.formatId ?? null;
  useEffect(() => {
    let active = true;
    (async () => {
      const { getQuickCatalogPriceContextAction } = await import("@/app/actions/stamps");
      const r = await getQuickCatalogPriceContextAction(
        collectionId,
        stampId,
        conditionId,
        certificateStatusId,
        displayFormatId
      );
      if (!active) return;
      if (r.status === "success") {
        setContext(r.context);
        setAmounts(
          Object.fromEntries(
            r.context.catalogs.flatMap((c) => (c.amount != null ? [[c.catalogNameId, c.amount]] : []))
          )
        );
      } else {
        setLoadError(r.message);
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [collectionId, stampId, conditionId, certificateStatusId, displayFormatId]);

  const filledEntries = useMemo(
    () =>
      (context?.catalogs ?? []).flatMap((c) => {
        const amount = (amounts[c.catalogNameId] ?? "").trim();
        return amount !== "" ? [{ catalogNameId: c.catalogNameId, amount }] : [];
      }),
    [context, amounts]
  );

  const hasCatalogs = (context?.catalogs.length ?? 0) > 0;
  const variantMode = hasCatalogs && context?.isUmbrella === true;

  /** Done, or the way out, while pricing an umbrella's variants: the fields still typed into are
   *  written first. A refusal keeps Done's dialog open on it; the cross and Escape close anyway, the
   *  section retrying the field as it goes, as identification does. */
  async function finishVariants(closing: boolean) {
    if (finishing) return;
    setFinishing(true);
    const settled = (await variantsRef.current?.flush()) ?? true;
    setFinishing(false);
    if (!settled && !closing) return;
    if (variantsWritten.current) onVariantsSaved();
    else onClose();
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (variantMode) void finishVariants(false);
    else onSubmit(filledEntries);
  }

  /**
   * The read-only line under one catalogue's input, saying what a copy in the *shown* format is
   * worth — null when the caller is showing singles, which is most of them, and there is nothing to
   * add.
   *
   * Three answers, and they are different:
   *
   * - an **explicit** price is already on file for that format, so the factor does not apply and
   *   nothing typed here moves it — named, with where to change it;
   * - a factor applies → the derivation, recomputed as the collector types, so the figure they are
   *   checking against the copy in their hand is on screen;
   * - no factor and no explicit price → said plainly, because a copy in that format stays *unpriced*
   *   however carefully the single is filled in here, and that is worth knowing before the dialog
   *   closes on a job that looks done.
   */
  function derivedLineFor(c: QuickCatalogPriceContext["catalogs"][number]): string | null {
    const fmt = context?.displayFormat;
    if (!fmt) return null;
    if (c.formatAmount != null) {
      return `${fmt.abbreviation}: ${c.formatAmount} ${c.currency} recorded explicitly — not derived from this value`;
    }
    if (fmt.factor == null) {
      return `${fmt.abbreviation}: no factor set, so it stays unpriced`;
    }
    // A blank or unparseable field shows the multiplier alone rather than a derived `0.00`, which
    // would read as a value.
    const raw = (amounts[c.catalogNameId] ?? "").trim();
    const typed = raw === "" ? NaN : Number(normalizeDecimalInput(raw));
    if (!Number.isFinite(typed)) return `${fmt.abbreviation}: × ${fmt.factor}`;
    return `${fmt.abbreviation}: × ${fmt.factor} = ${deriveFormatPrice(typed, fmt.factor).toFixed(2)} ${c.currency}`;
  }

  /** The catalogue a recorded price can be copied onto (#3068): the same catalogue, on an earlier
   * edition than the one its input writes, filed under the subject's own condition × certificate at
   * the single — any other row would put another axis's figure into this one's field. Copying only
   * fills the field; Save writes it, as for a typed figure. */
  function copyTargetFor(p: {
    catalogNameId: string;
    editionYear: number;
    sameAxes: boolean;
  }): QuickCatalogPriceContext["catalogs"][number] | null {
    if (!p.sameAxes || isPending) return null;
    const target = context?.catalogs.find((c) => c.catalogNameId === p.catalogNameId);
    return target && p.editionYear < target.editionYear ? target : null;
  }

  function copyInto(catalogNameId: string, price: string) {
    setAmounts((prev) => ({ ...prev, [catalogNameId]: price }));
    document.getElementById(`quick-price-${catalogNameId}`)?.focus();
  }

  const canSave = !isPending && !loading && !loadError && filledEntries.length > 0;

  const issueLabel = item.issueName
    ? `${item.issueName}${item.issueYear ? ` (${item.issueYear})` : ""}`
    : null;
  const placeLabel = context?.areaName ?? areaName;
  /** The axes the value is filed under, for the table's headings: `U`, or `MNH · Certificate`. */
  const axesLabel = [item.conditionAbbreviation, item.certificateStatusName].filter(Boolean).join(" · ");
  const catalogNumbers = [...item.catalogNumbers].sort((a, b) => {
    const ap = a.catalogVendorId === primaryVendorId ? 0 : 1;
    const bp = b.catalogVendorId === primaryVendorId ? 0 : 1;
    return ap - bp;
  });

  // Portalled to the document, the way every dialog that can be opened **from inside another
  // dialog** is: a fixed-position panel inside one of `DialogShell`'s own panels is positioned
  // against that panel — the shell centres itself with a transform, which makes it the containing
  // block — and clipped by its `overflow: hidden`. Portalled, the panel is fixed against the viewport
  // wherever it is opened from.
  if (typeof document === "undefined") return null;

  return createPortal(
    <DialogShell
      title="Set catalog value"
      onClose={variantMode ? () => void finishVariants(true) : onClose}
      maxWidth="48rem"
    >
      <form style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }} onSubmit={handleSubmit}>
        <DialogBody>
          {/* The stamp on one block (#3068): a photo large enough to recognise it, then the name, one
              line of chips and one muted line of where it sits. */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "1rem",
              paddingBottom: "1rem",
              marginBottom: "1rem",
              borderBottom: "1px solid var(--color-border)",
            }}
          >
            {item.photos.length > 0 && (
              <div style={{ flexShrink: 0, maxWidth: "50%" }}>
                <PhotoStrip collectionId={collectionId} photos={item.photos} size="7rem" />
              </div>
            )}
            <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "0.375rem" }}>
              <div style={{ fontSize: "0.9375rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
                {item.stampName || "This stamp"}
              </div>
              {/* The badges name every axis the value is keyed on — condition and certificate, at the
                  single. The shown format is deliberately **not** among them: it is not an axis of
                  what is being written (#343); it gets its own derived line under each input.
                  Two chips rather than one badge (#728): each axis carries its own colour, the same
                  chips the copies list draws. No "Primary catalog" hint on the numbers: the accent
                  styling already says which catalogue leads. */}
              <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
                {catalogNumbers.map((cn) => (
                  <CatalogNumberChip
                    key={cn.catalogVendorId}
                    number={cn.number}
                    vendor={vendorMap.get(cn.catalogVendorId)}
                    style={
                      cn.catalogVendorId === primaryVendorId ? STAMP_PRIMARY_CHIP : STAMP_SECONDARY_CHIP
                    }
                  />
                ))}
                <ConditionChip
                  collectionId={collectionId}
                  conditionId={item.conditionId}
                  label={item.conditionAbbreviation}
                  style={AXIS_BADGE}
                />
                {item.certificateStatusName && (
                  <CertificateStatusChip
                    collectionId={collectionId}
                    certificateStatusId={item.certificateStatusId}
                    label={item.certificateStatusName}
                    style={AXIS_BADGE}
                  />
                )}
              </div>
              {(issueLabel || placeLabel) && (
                <div style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
                  {[issueLabel, placeLabel].filter(Boolean).join(" · ")}
                </div>
              )}
            </div>
          </div>

          {loadError ? (
            <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-error)" }}>{loadError}</p>
          ) : loading ? (
            <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>Loading…</p>
          ) : !hasCatalogs ? (
            <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
              No catalog with an edition is set up for this stamp&apos;s area. Add a catalog edition on
              the Catalog screen to record a value.
            </p>
          ) : variantMode ? (
            <IntakeVariantPricesSection
              ref={variantsRef}
              collectionId={collectionId}
              stampId={stampId}
              conditionId={conditionId}
              certificateStatusId={certificateStatusId ?? ""}
              formatId={displayFormatId ?? ""}
              subjectLabel={[
                item.conditionAbbreviation,
                item.certificateStatusName,
                context!.displayFormat?.abbreviation,
              ]
                .filter(Boolean)
                .join(" · ")}
              subject={
                <>
                  <ConditionChip
                    collectionId={collectionId}
                    conditionId={item.conditionId}
                    label={item.conditionAbbreviation}
                  />
                  {item.certificateStatusName && (
                    <>
                      {" "}
                      <CertificateStatusChip
                        collectionId={collectionId}
                        certificateStatusId={item.certificateStatusId}
                        label={item.certificateStatusName}
                      />
                    </>
                  )}
                  {context!.displayFormat && ` · ${context!.displayFormat.abbreviation}`}
                </>
              }
              disabled={isPending || finishing}
              pinnedOpen
              onWritten={() => {
                variantsWritten.current = true;
              }}
            />
          ) : (
            <>
              <div style={{ ...SECTION_HEADING, display: "flex", alignItems: "center", gap: "0.375rem" }}>
                Catalog value · {axesLabel}, single
                <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 400 }}>
                  <InfoHint>
                    Each value is saved on the latest edition of its catalog for this condition ×
                    certificate, as the <strong>single&apos;s</strong> value — a multiple is derived
                    from it by that format&apos;s factor. Leave a field blank to skip it. Type{" "}
                    <strong>-</strong> where the catalogue prints —, <strong>?</strong> where it
                    prints ?. To price a multiple differently from its factor, edit the stamp&apos;s{" "}
                    <strong>Prices</strong> tab.
                  </InfoHint>
                </span>
              </div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
                <thead>
                  <tr>
                    <th style={TH}>Catalogue</th>
                    <th style={TH}>Edition</th>
                    <th style={{ ...TH, textAlign: "right" }}>Last recorded ({axesLabel})</th>
                    <th style={{ ...TH, textAlign: "right" }}>New value</th>
                  </tr>
                </thead>
                <tbody>
                  {context!.catalogs.map((c) => {
                    const derived = derivedLineFor(c);
                    const prev = c.previousEdition;
                    return (
                      <tr key={c.catalogNameId}>
                        <td style={TD}>
                          <label htmlFor={`quick-price-${c.catalogNameId}`} style={{ display: "block" }}>
                            <span style={{ fontWeight: 600, color: "var(--color-text-primary)" }}>
                              {c.catalogLabel}
                            </span>
                            {c.isPrimary && <span style={PRIMARY_CHIP}>Primary</span>}
                            <span
                              style={{
                                display: "block",
                                fontSize: "0.75rem",
                                color: "var(--color-text-muted)",
                              }}
                            >
                              {c.vendorAbbreviation}
                            </span>
                          </label>
                        </td>
                        <td style={{ ...TD, whiteSpace: "nowrap", color: "var(--color-text-secondary)" }}>
                          {c.editionYear} · {c.currency}
                        </td>
                        <td
                          style={{
                            ...TD,
                            textAlign: "right",
                            whiteSpace: "nowrap",
                            fontVariantNumeric: "tabular-nums",
                            color: "var(--color-text-secondary)",
                          }}
                        >
                          {prev ? (
                            <>
                              {isPending ? (
                                prev.mark ? prev.price : `${prev.price} ${prev.currency}`
                              ) : (
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  onClick={() => copyInto(c.catalogNameId, prev.price)}
                                  title={`Copy to the ${c.editionYear} edition`}
                                  style={LINK_BUTTON}
                                >
                                  {prev.mark ? prev.price : `${prev.price} ${prev.currency}`}
                                </button>
                              )}{" "}
                              <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                                ({prev.editionYear})
                              </span>
                            </>
                          ) : (
                            <span style={{ color: "var(--color-text-muted)" }}>—</span>
                          )}
                        </td>
                        <td style={{ ...TD, textAlign: "right", width: "8rem" }}>
                          <NumericInput
                            kind="amount"
                            priceMark
                            id={`quick-price-${c.catalogNameId}`}
                            ref={c.isPrimary ? primaryInputRef : undefined}
                            name={`amount-${c.catalogNameId}`}
                            value={amounts[c.catalogNameId] ?? ""}
                            onChange={(e) =>
                              setAmounts((prev) => ({ ...prev, [c.catalogNameId]: e.target.value }))
                            }
                            disabled={isPending}
                            placeholder="0.00"
                            style={{ ...INPUT_STYLE, width: "8rem", textAlign: "right" }}
                          />
                          {/* What the copy on screen is worth, when it is not a single — read-only,
                              right under the input it follows from. */}
                          {derived && (
                            <span
                              style={{
                                display: "block",
                                marginTop: "0.25rem",
                                fontSize: "0.6875rem",
                                color: "var(--color-text-muted)",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {derived}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}

          {/* Every price on file, for pricing consistently. An umbrella's own recorded prices are not
              what it is worth once its variants are priced, so they are left to the section's
              umbrella row and the full grid. The list scrolls on its own when long (#3068). */}
          {context && !variantMode && context.otherPrices.length > 0 && (
            <div style={{ marginTop: "1.25rem" }}>
              <div style={SECTION_HEADING}>All recorded prices · {context.otherPrices.length}</div>
              <div
                style={{
                  maxHeight: "10rem",
                  overflowY: "auto",
                  border: "1px solid var(--color-border)",
                  borderRadius: "0.5rem",
                }}
              >
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
                  <tbody>
                    {context.otherPrices.map((p, i) => (
                      <tr
                        key={i}
                        style={{
                          color: p.isTarget ? "var(--color-text-primary)" : "var(--color-text-secondary)",
                          fontWeight: p.isTarget ? 600 : 400,
                          background: p.isTarget ? "color-mix(in srgb, var(--color-accent) 10%, transparent)" : undefined,
                        }}
                      >
                        <td style={LIST_TD}>{p.catalogLabel}</td>
                        <td style={{ ...LIST_TD, whiteSpace: "nowrap" }}>
                          {p.editionYear}
                          {/* An older edition than its catalogue's newest (#3070). */}
                          {p.olderEdition && (
                            <>
                              {" "}
                              <StalePriceIcon />
                            </>
                          )}
                        </td>
                        <td style={{ ...LIST_TD, whiteSpace: "nowrap" }}>
                          {p.conditionAbbreviation}
                          {p.certificateStatusName ? ` · ${p.certificateStatusName}` : ""}
                          {p.formatAbbreviation ? ` · ${p.formatAbbreviation}` : ""}
                        </td>
                        <td
                          style={{
                            ...LIST_TD,
                            textAlign: "right",
                            whiteSpace: "nowrap",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {p.mark ? p.price : `${p.price} ${p.currency}`}
                          {p.isTarget ? " ←" : ""}
                        </td>
                        <td style={{ ...LIST_TD, textAlign: "right", whiteSpace: "nowrap", width: "1%" }}>
                          {(() => {
                            const t = copyTargetFor(p);
                            return t ? (
                              <button
                                type="button"
                                tabIndex={-1}
                                onClick={() => copyInto(t.catalogNameId, p.price)}
                                style={{ ...LINK_BUTTON, fontSize: "0.75rem", fontWeight: 500 }}
                              >
                                Copy to {t.editionYear}
                              </button>
                            ) : null;
                          })()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </DialogBody>
        <DialogFooter error={error}>
          {/* Cancel stays enabled while no amount is entered — only saving is gated by
              `canSave`; disabling both (via DialogActions' single `disabled`) would trap the
              user in the dialog until they typed a value. */}
          {variantMode ? (
            // No Cancel: each price is already saved as its field is left, so there is nothing to
            // take back — only the fields still being typed in to write.
            <DialogPrimaryButton type="submit" disabled={isPending || finishing}>
              {isPending || finishing ? "Saving…" : "Done"}
            </DialogPrimaryButton>
          ) : (
            <>
              <DialogSecondaryButton onClick={onClose} disabled={isPending}>
                Cancel
              </DialogSecondaryButton>
              <DialogPrimaryButton type="submit" disabled={!canSave}>
                {isPending ? "Saving…" : "Save"}
              </DialogPrimaryButton>
            </>
          )}
        </DialogFooter>
      </form>
    </DialogShell>,
    document.body
  );
}
