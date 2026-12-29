"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveEnvelopeSettingsAction, saveEnvelopeTypeSettingsAction, takeSaleEnvelopeAction } from "@/app/actions/envelopes";
import {
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogShell,
  LabelWithError,
} from "@/app/dialog-shell";
import { DIALOG_FOOTER_LEADING } from "@/app/dialog-footer-style";
import { multiLineFormControl } from "@/app/control-style";
import { Icon } from "@/app/icons";
import { CountrySelect } from "@/app/c/[collectionSlug]/shared/country-select";
import { LiveDistanceField, TextSizeField } from "@/app/c/[collectionSlug]/shared/envelope-fields";
import { EnvelopePreview, onPaper } from "@/app/c/[collectionSlug]/shared/envelope-preview";
import { INPUT_STYLE } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { measureText } from "@/app/c/[collectionSlug]/shared/measure-text";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import { printHtml } from "@/app/c/[collectionSlug]/shared/print-html";
import { TextArea } from "@/app/c/[collectionSlug]/shared/text-input";
import { addressLines, countryLabel, splitPastedAddress } from "@/lib/countries";
import {
  ENVELOPE_FORMATS,
  envelopeFormatKey,
  envelopeLayout,
  envelopeSizeLabel,
  labelCount,
  labelLayout,
  labelPlace,
  labelSheet,
  layoutWarnings,
  needsLabel,
  nextLabelPlace,
  paperAdvice,
  ownStyle,
  placeSettings,
  printsPriority,
  printDocumentHtml,
  realChanges,
  sameSize,
  SHEET,
  styleOf,
  textSizePoints,
  type EnvelopeLook,
  type EnvelopePlaces,
  type EnvelopeSize,
} from "@/lib/envelope-layout";
import type { EnvelopeSettingsData } from "@/lib/envelope-settings";
import type { PackingSupplyOnHand } from "@/lib/packing-supplies";

/** Fixed, so the envelopes scroll inside and the buttons never move. */
const HEIGHT = "min(100vh - 4rem, 58rem)";
/** What the dialog leaves for the picture: its height without the header, the footer and the margins. */
const PICTURE_HEIGHT = "(min(100vh - 4rem, 58rem) - 26.5rem)";

/** An envelope that is one of the supplies, or one of a size that is not. */
type Choice = { kind: "supply"; supplyId: string } | { kind: "size"; format: string };

/**
 * **Envelope** (#3722): the buyer's address printed on the envelope of a sale, or on a label where the
 * envelope does not go through the printer.
 *
 * **The address is pasted for this one print and kept nowhere** (the owner, 2026-12-28): it lives in this
 * dialog's state, the browser lays it out and prints it, and no request carries it. What is saved is the
 * envelope taken from the supplies and the place used on the sheet of labels.
 */
export function EnvelopeDialog({
  collectionId,
  collectionSlug,
  saleId,
  saleNo,
  platformName,
  transactionUrl,
  supplies,
  settings,
  suppliesOnSale,
  sentAs,
  onClose,
}: {
  collectionId: string;
  collectionSlug: string;
  saleId: string;
  saleNo: number;
  platformName: string;
  transactionUrl: string | null;
  supplies: readonly PackingSupplyOnHand[];
  settings: EnvelopeSettingsData;
  /** The supplies this sale already has a unit of that no packing card stands for. */
  suppliesOnSale: readonly string[];
  /** The carrier service the parcel goes by. */
  sentAs: { serviceName: string; priority: boolean } | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const envelopes = supplies.filter((s) => s.envelope !== null);
  const [choice, setChoice] = useState<Choice>(() => {
    const first =
      envelopes.find((s) => suppliesOnSale.includes(s.id)) ??
      envelopes.find((s) => s.onHand > 0 && !needsLabel(s.envelope!)) ??
      envelopes[0];
    return first ? { kind: "supply", supplyId: first.id } : { kind: "size", format: "C6" };
  });
  const [address, setAddress] = useState("");
  const [country, setCountry] = useState("");
  // What is changed for this print, by the size of the envelope: each size has settings of its own (#3744).
  const [changes, setChanges] = useState<Readonly<Record<string, Partial<EnvelopeLook>>>>({});
  const [types, setTypes] = useState(settings.types);
  // Null until it is said here: the settings and the service of the sale decide.
  const [markPriority, setMarkPriority] = useState<boolean | null>(null);
  const [take, setTake] = useState(true);
  // Taken while this dialog is open, ahead of the page being read again.
  const [taken, setTaken] = useState<readonly string[]>([]);
  const sheet = labelSheet(settings.labelSheet);
  const [used, setUsed] = useState<readonly number[]>(settings.usedLabels);
  const [place, setPlace] = useState(() => nextLabelPlace(sheet, settings.usedLabels));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const supply = choice.kind === "supply" ? envelopes.find((s) => s.id === choice.supplyId) : undefined;
  const size: EnvelopeSize =
    supply?.envelope ??
    ENVELOPE_FORMATS.find((f) => choice.kind === "size" && f.key === choice.format) ??
    ENVELOPE_FORMATS[0];
  const onLabel = needsLabel(size);
  const sizeKey = `${size.widthMm}x${size.heightMm}`;
  const sizeName = envelopeFormatKey(size) ?? `${size.widthMm} × ${size.heightMm} mm`;
  const style = styleOf({ ...settings, types }, size);
  const changed = realChanges(style, changes[sizeKey] ?? {});
  const look: EnvelopeLook = { ...style, ...changed };
  const priority = markPriority ?? printsPriority(style.priorityMark, sentAs?.priority ?? false);
  const onSale = !!supply && (suppliesOnSale.includes(supply.id) || taken.includes(supply.id));
  const takes = !!supply && !onSale && take && supply.onHand > 0;

  const addresses = {
    recipient: address,
    // Until a country is chosen the picture shows the lines alone; nothing can be printed yet.
    country: country || settings.senderCountry,
    sender: look.printSender ? settings.senderAddress : null,
    senderCountry: settings.senderCountry,
    priority,
  };
  const layout = onLabel
    ? labelLayout(sheet, place ?? 1, addresses, look, measureText)
    : envelopeLayout(size, addresses, look);
  const warnings = layoutWarnings(layout, measureText);

  const missing =
    addressLines(address).length === 0
      ? "Paste the buyer’s address first."
      : !country
        ? "Choose the buyer’s country."
        : onLabel && place === null
          ? "Every label of this sheet is used. Start a new sheet."
          : null;

  async function print() {
    if (missing || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (takes) {
        const result = await takeSaleEnvelopeAction(collectionId, saleId, supply.id);
        if (result.status === "error") {
          setError(result.message);
          return;
        }
        setTaken([...taken, supply.id]);
        router.refresh();
      }
      await printHtml(printDocumentHtml(layout, `${onLabel ? "Label" : "Envelope"} – sale ${saleNo}`, style));
      if (onLabel && place !== null) await saveUsed([...new Set([...used, place])]);
    } catch {
      setError("The envelope could not be printed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveUsed(places: readonly number[]) {
    setUsed(places);
    setPlace(nextLabelPlace(sheet, places));
    const result = await saveEnvelopeSettingsAction(collectionId, { usedLabels: [...places] });
    if (result.status === "error") setError(result.message);
    else router.refresh();
  }

  function reset() {
    setChanges({ ...changes, [sizeKey]: {} });
  }

  /** What was changed here, kept for every envelope of this size. */
  async function saveForSize() {
    setBusy(true);
    setError(undefined);
    try {
      const result = await saveEnvelopeTypeSettingsAction(collectionId, size, changed);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      setTypes([...types.filter((t) => !sameSize(t, size)), { ...size, ...ownStyle(types, size), ...changed }]);
      reset();
      router.refresh();
    } catch {
      setError("The settings could not be saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const change = (part: Partial<EnvelopeLook>) =>
    setChanges({ ...changes, [sizeKey]: { ...changes[sizeKey], ...part } });
  const sizeField = (name: "textSize" | "senderTextSize", who: "recipient" | "sender") => (
    <TextSizeField
      label="text"
      value={look[name]}
      // On a label the text gets smaller where it does not fit, so no size can be promised.
      points={onLabel ? null : (textSize) => textSizePoints(who, textSize, size)}
      disabled={busy}
      selectStyle={{ ...SMALL_FIELD, cursor: "pointer" }}
      onChange={(textSize) => change({ [name]: textSize })}
    />
  );
  const distanceField = (name: keyof EnvelopePlaces, label: string) => (
    <LiveDistanceField
      label={label}
      value={look[name]}
      disabled={busy}
      inputStyle={{ ...SMALL_FIELD, width: "4rem" }}
      onChange={(value) => change({ [name]: value })}
    />
  );

  const settingsHref = `/c/${collectionSlug}/settings?tab=envelopes`;
  return (
    <DialogShell title={`Envelope · sale #${saleNo}`} onClose={onClose} maxWidth="78rem" height={HEIGHT}>
      <div
        style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr) 25rem" }}
      >
        <div
          style={{
            minHeight: 0,
            padding: "1.5rem",
            background: "var(--color-bg-page)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "0.75rem",
          }}
        >
          <EnvelopePreview
            layout={layout}
            maxHeight={PICTURE_HEIGHT}
            label={onLabel ? "The sheet of labels as it will be printed" : "The envelope as it will be printed"}
            onDrag={onLabel || busy ? undefined : (who, at) => change(placeSettings(who, at))}
          >
            {onLabel &&
              Array.from({ length: labelCount(sheet) }, (_, i) => i + 1).map((n) => {
                const on = n === place;
                const isUsed = used.includes(n);
                return (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={on}
                    aria-label={`Label ${n}${isUsed ? ", used" : ""}`}
                    disabled={busy}
                    onClick={() => setPlace(n)}
                    style={{
                      ...onPaper(SHEET, { ...labelPlace(sheet, n), widthMm: sheet.widthMm, heightMm: sheet.heightMm }),
                      border: "1px dashed #cbd5e1",
                      outline: on ? "3px solid var(--color-accent)" : "none",
                      outlineOffset: "-3px",
                      background: isUsed && !on ? "#e2e8f0" : "transparent",
                      color: "#64748b",
                      fontSize: "0.875rem",
                      cursor: "pointer",
                    }}
                  >
                    {on ? "" : isUsed ? "used" : n}
                  </button>
                );
              })}
          </EnvelopePreview>
          <p style={HINT}>
            {onLabel
              ? "Click the label to print on. On plain paper, cut it out at the corner marks."
              : `${envelopeSizeLabel(size)}. Drag what is printed to move it. The dashed lines are not printed.`}
          </p>
          <p style={{ ...HINT, textAlign: "center" }}>{paperAdvice(layout.page)}</p>
          {warnings.length > 0 && (
            <p role="status" style={{ ...HINT, color: "var(--color-warning)", textAlign: "center" }}>
              {warnings.join(" ")}
            </p>
          )}
          <div style={LOOK}>
            <span>Buyer’s address</span>
            {sizeField("textSize", "recipient")}
            {!onLabel && distanceField("recipientRightMm", "from the right")}
            {!onLabel && distanceField("recipientBottomMm", "from the bottom")}
            <span style={{ gridColumn: 1 }}>My address</span>
            {sizeField("senderTextSize", "sender")}
            {!onLabel && distanceField("senderLeftMm", "from the left")}
            {!onLabel && distanceField("senderTopMm", "from the top")}
            {priority && !onLabel && (
              <>
                <span style={{ gridColumn: 1 }}>Priority mark</span>
                <span />
                {distanceField("priorityLeftMm", "from the left")}
                {distanceField("priorityTopMm", "from the top")}
              </>
            )}
          </div>
          {/* Its place is kept while it is empty, so that the picture does not jump on the first change. */}
          <div style={{ minHeight: "2.25rem", display: "flex", alignItems: "center", gap: "0.75rem" }}>
            {Object.keys(changed).length > 0 && (
              <>
                <span style={HINT}>Changed for this print only.</span>
                <DialogSecondaryButton disabled={busy} onClick={reset}>
                  Reset
                </DialogSecondaryButton>
                <DialogSecondaryButton disabled={busy} onClick={() => void saveForSize()}>
                  Save for {sizeName} envelopes
                </DialogSecondaryButton>
              </>
            )}
          </div>
        </div>

        <div
          style={{
            minHeight: 0,
            borderLeft: "1px solid var(--color-border)",
            padding: "1rem 1.25rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.75rem",
          }}
        >
          <span style={CAPTION}>Envelope</span>
          <div
            role="radiogroup"
            aria-label="Envelope"
            style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: "0.375rem" }}
          >
            {envelopes.map((s) => (
              <EnvelopeRow
                key={s.id}
                on={supply?.id === s.id}
                disabled={busy}
                name={s.name}
                detail={`${envelopeSizeLabel(s.envelope!)}${needsLabel(s.envelope!) ? " · too wide for the printer, prints a label" : ""}`}
                aside={`${s.onHand} on hand`}
                onChoose={() => setChoice({ kind: "supply", supplyId: s.id })}
              />
            ))}
            <EnvelopeRow
              on={!supply}
              disabled={busy}
              name="Not from my supplies"
              detail={
                supply ? (
                  "Choose a size; nothing is taken from stock"
                ) : (
                  <select
                    aria-label="Envelope size"
                    value={choice.kind === "size" ? choice.format : "C6"}
                    disabled={busy}
                    onChange={(e) => setChoice({ kind: "size", format: e.target.value })}
                    style={{ ...INPUT_STYLE, marginTop: "0.375rem", cursor: "pointer" }}
                  >
                    {ENVELOPE_FORMATS.map((f) => (
                      <option key={f.key} value={f.key}>
                        {envelopeSizeLabel(f)}
                      </option>
                    ))}
                  </select>
                )
              }
              onChoose={() => setChoice({ kind: "size", format: "C6" })}
            />
            {envelopes.length === 0 && (
              <p style={HINT}>
                To take envelopes from your stock, give them a size in{" "}
                <Link href={`/c/${collectionSlug}/settings?tab=packing-supplies`} style={LINK}>
                  Packing supplies
                </Link>
                .
              </p>
            )}
          </div>
          {onLabel && used.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
              <span style={{ ...HINT, flex: 1 }}>
                {used.length} of {labelCount(sheet)} labels used
              </span>
              <DialogSecondaryButton disabled={busy} onClick={() => void saveUsed([])}>
                New sheet
              </DialogSecondaryButton>
            </div>
          )}

          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <LabelWithError htmlFor="envelope-to">To</LabelWithError>
              {transactionUrl && (
                <a href={transactionUrl} target="_blank" rel="noopener noreferrer" style={{ ...LINK, fontSize: "0.8125rem" }}>
                  Open transaction on {platformName} <Icon name="externalLink" size="sm" />
                </a>
              )}
            </div>
            <TextArea
              id="envelope-to"
              data-autofocus
              value={address}
              disabled={busy}
              rows={5}
              placeholder={"Paste the address, line by line as on the envelope"}
              onChange={(e) => {
                // A pasted address often ends with its country: that goes to the field below, since the
                // envelope says it in its own words.
                if ((e.nativeEvent as InputEvent).inputType === "insertFromPaste") {
                  const pasted = splitPastedAddress(e.target.value, settings.senderCountry);
                  setAddress(pasted.address);
                  if (pasted.country) setCountry(pasted.country);
                } else {
                  setAddress(e.target.value);
                }
              }}
              style={{ ...INPUT_STYLE, ...multiLineFormControl, ...UNBROKEN, resize: "none", lineHeight: 1.45, fontFamily: "inherit" }}
              {...NO_AUTOFILL}
            />
          </div>
          <CountrySelect
            aria-label="Country"
            value={country}
            placeholder="Country"
            disabled={busy}
            onChange={setCountry}
            style={INPUT_STYLE}
          />
          <label style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
            <input
              type="checkbox"
              checked={look.countryInTwoLanguages}
              disabled={busy}
              onChange={(e) => change({ countryInTwoLanguages: e.target.checked })}
            />
            Country in two languages
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
            <input type="checkbox" checked={priority} disabled={busy} onChange={(e) => setMarkPriority(e.target.checked)} />
            Priority mark
            {sentAs?.priority && <span style={HINT}>sent as {sentAs.serviceName}</span>}
          </label>
          <p style={HINT}>
            {country && country === settings.senderCountry
              ? `Within ${countryLabel(country)}, so the country is not printed. `
              : ""}
            The address is used for this print only and is not saved.
          </p>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
            <label style={{ flex: 1, display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
              <input
                type="checkbox"
                checked={look.printSender && !!settings.senderAddress}
                disabled={busy || !settings.senderAddress}
                onChange={(e) => change({ printSender: e.target.checked })}
              />
              Print my address
            </label>
            <Link href={settingsHref} style={{ ...LINK, fontSize: "0.8125rem" }}>
              {settings.senderAddress ? "Edit in Settings" : "Add it in Settings"}
            </Link>
          </div>
        </div>
      </div>

      <DialogFooter error={error}>
        <div style={{ ...DIALOG_FOOTER_LEADING, fontSize: "0.875rem" }}>
          {supply &&
            (onSale ? (
              <span style={{ color: "var(--color-text-muted)" }}>This sale already has 1 {supply.name}.</span>
            ) : (
              <label style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
                <input
                  type="checkbox"
                  checked={take && supply.onHand > 0}
                  disabled={busy || supply.onHand === 0}
                  onChange={(e) => setTake(e.target.checked)}
                />
                {supply.onHand > 0
                  ? `Take 1 ${supply.name} from my supplies`
                  : `No ${supply.name} on hand, so none is taken from my supplies`}
              </label>
            ))}
        </div>
        {missing && <span style={{ fontSize: "0.8125rem", color: "var(--color-warning)" }}>{missing}</span>}
        <DialogSecondaryButton disabled={busy} onClick={onClose}>
          Close
        </DialogSecondaryButton>
        <DialogPrimaryButton type="button" disabled={busy || missing !== null} onClick={() => void print()}>
          <Icon name="print" size="sm" />
          &nbsp;{onLabel ? "Print label" : "Print envelope"}
        </DialogPrimaryButton>
      </DialogFooter>
    </DialogShell>
  );
}

function EnvelopeRow({
  on,
  disabled,
  name,
  detail,
  aside,
  onChoose,
}: {
  on: boolean;
  disabled: boolean;
  name: string;
  detail: React.ReactNode;
  aside?: string;
  onChoose: () => void;
}) {
  return (
    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.625rem",
        padding: "0.5rem 0.75rem",
        borderRadius: "0.5rem",
        border: `1px solid ${on ? "var(--color-accent)" : "var(--color-border)"}`,
        background: on ? "var(--color-accent-soft)" : "var(--color-bg-elevated)",
        cursor: "pointer",
        fontSize: "0.875rem",
        flexShrink: 0,
      }}
    >
      <input type="radio" name="envelope" checked={on} disabled={disabled} onChange={onChoose} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "block", fontWeight: on ? 600 : 500 }}>{name}</span>
        <span style={{ display: "block", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>{detail}</span>
      </span>
      {aside && (
        <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>{aside}</span>
      )}
    </label>
  );
}

const CAPTION: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "var(--color-text-secondary)",
};

const HINT: React.CSSProperties = { margin: 0, fontSize: "0.75rem", color: "var(--color-text-muted)" };

/** One row for each address and the priority mark, its fields under those of the other. */
const LOOK: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "auto auto auto auto",
  alignItems: "center",
  gap: "0.5rem 1.25rem",
  justifyItems: "end",
  fontSize: "0.875rem",
};

const SMALL_FIELD: React.CSSProperties = { ...INPUT_STYLE, width: "auto", padding: "0.3125rem 0.5rem" };

/** A long line is one line here as on the envelope, so that it is seen where to break it. */
const UNBROKEN: React.CSSProperties = { whiteSpace: "pre", overflowX: "auto" };

const LINK: React.CSSProperties = { color: "var(--color-accent)" };
