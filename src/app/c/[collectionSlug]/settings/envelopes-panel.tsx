"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  saveEnvelopeSettingsAction,
  saveEnvelopeTypeSettingsAction,
  type EnvelopeActionState,
} from "@/app/actions/envelopes";
import { DialogSecondaryButton } from "@/app/dialog-shell";
import { multiLineFormControl } from "@/app/control-style";
import { Icon } from "@/app/icons";
import { CountrySelect } from "@/app/c/[collectionSlug]/shared/country-select";
import { MmField, TextSizeField } from "@/app/c/[collectionSlug]/shared/envelope-fields";
import { EnvelopePreview } from "@/app/c/[collectionSlug]/shared/envelope-preview";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import { printHtml } from "@/app/c/[collectionSlug]/shared/print-html";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import { TextArea } from "@/app/c/[collectionSlug]/shared/text-input";
import {
  ENVELOPE_FORMATS,
  envelopeFormatKey,
  envelopeSizeLabel,
  LABEL_SHEETS,
  labelSheet,
  needsLabel,
  ownStyle,
  placeSettings,
  PRIORITY_MARKS,
  priorityMark,
  printDocumentHtml,
  sameSize,
  styleOf,
  TEST_CROSS,
  testEnvelopeLayout,
  textSizePoints,
  type EnvelopePlaces,
  type EnvelopeSize,
  type EnvelopeStyle,
  type EnvelopeTextSizes,
  type EnvelopeTypeStyle,
  type PlacedBlock,
  type PrinterCorrection,
} from "@/lib/envelope-layout";
import { countryLines } from "@/lib/countries";
import type { EnvelopeSettingsChange, EnvelopeSettingsData, EnvelopeTypeSettingsChange } from "@/lib/envelope-settings";
import {
  SETTINGS_FIELD_NUMBER_STYLE,
  SETTINGS_FIELD_SELECT_STYLE,
  SettingsFieldCard,
  SettingsFieldGrid,
} from "./settings-field-grid";

type Field = "sender" | "country" | "labels" | StyleField;
/** The cards a size of envelope can have for itself, and what is on each. */
const STYLE_FIELDS = {
  countryNames: ["countryInTwoLanguages"],
  printSender: ["printSender"],
  recipientPlace: ["recipientRightMm", "recipientBottomMm"],
  senderPlace: ["senderLeftMm", "senderTopMm"],
  textSize: ["textSize", "senderTextSize"],
  priority: ["priorityMark", "priorityLeftMm", "priorityTopMm"],
  offset: ["offsetXMm", "offsetYMm"],
} as const satisfies Record<string, readonly (keyof EnvelopeStyle)[]>;
type StyleField = keyof typeof STYLE_FIELDS;
const PLACE_FIELD: Record<PlacedBlock, StyleField> = {
  recipient: "recipientPlace",
  sender: "senderPlace",
  priority: "priority",
};
/** The settings that are a length. */
type Length = keyof EnvelopePlaces | keyof PrinterCorrection;

const PRINTABLE = ENVELOPE_FORMATS.filter((f) => !needsLabel(f));

/** The sizes that can have settings: the usual ones, the collector's own envelopes, and those that have some. */
function sizesOf(own: readonly EnvelopeSize[], types: readonly EnvelopeTypeStyle[]): EnvelopeSize[] {
  const sizes: EnvelopeSize[] = [];
  for (const { widthMm, heightMm } of [...ENVELOPE_FORMATS, ...own, ...types]) {
    if (!sizes.some((s) => sameSize(s, { widthMm, heightMm }))) sizes.push({ widthMm, heightMm });
  }
  return sizes.sort((a, b) => a.widthMm * a.heightMm - b.widthMm * b.heightMm);
}

const sizeName = (size: EnvelopeSize) => envelopeFormatKey(size) ?? `${size.widthMm} × ${size.heightMm} mm`;
const sizeKey = (size: EnvelopeSize) => `${size.widthMm}x${size.heightMm}`;

/** Settings → Envelopes (#3722): the collector's own address, and what fits the print to their printer
 *  and their labels. Set once; each field is saved as it is left. A size of envelope can have settings of
 *  its own over the common ones (#3744). */
export function EnvelopesPanel({
  collectionId,
  initial,
  envelopes,
}: {
  collectionId: string;
  initial: EnvelopeSettingsData;
  /** The sizes of the envelopes among the packing supplies. */
  envelopes: readonly EnvelopeSize[];
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  // The size whose settings are shown; null for the common ones.
  const [type, setType] = useState<EnvelopeSize | null>(null);
  const [address, setAddress] = useState(initial.senderAddress ?? "");
  const [testFormat, setTestFormat] = useState<string>(PRINTABLE[0].key);
  // Where an address is while it is dragged on the picture; saved once it is let go.
  const [dragged, setDragged] = useState<Partial<EnvelopePlaces>>({});
  const [error, setError] = useState<{ field: Field; message: string } | null>(null);
  const [isPending, startTransition] = useTransition();
  const errorOf = (field: Field) => (error?.field === field ? error.message : null);

  function store(field: Field, next: EnvelopeSettingsData, send: () => Promise<EnvelopeActionState>) {
    const before = saved;
    setSaved(next);
    setError(null);
    startTransition(async () => {
      const result = await send();
      if (result.status === "error") {
        setSaved(before);
        setError({ field, message: result.message });
        return;
      }
      // Read again, so that leaving this page and coming back shows what was saved.
      router.refresh();
    });
  }

  function save(field: Field, change: EnvelopeSettingsChange) {
    store(field, { ...saved, ...change }, () => saveEnvelopeSettingsAction(collectionId, change));
  }

  /** Save to the settings shown: the common ones, or those of the size. Null goes back to the common one. */
  function saveStyle(field: StyleField, change: EnvelopeTypeSettingsChange) {
    if (!type) {
      save(field, change as Partial<EnvelopeStyle>);
      return;
    }
    const own = Object.fromEntries(
      Object.entries({ ...ownStyle(saved.types, type), ...change }).filter(([, value]) => value !== null)
    ) as Partial<EnvelopeStyle>;
    const types = saved.types.filter((t) => !sameSize(t, type));
    if (Object.keys(own).length > 0) types.push({ ...type, ...own });
    store(field, { ...saved, types }, () => saveEnvelopeTypeSettingsAction(collectionId, type, change));
  }

  const own = type ? ownStyle(saved.types, type) : {};
  /** Under a card of a size: whose setting it shows, and the way back to the common one. */
  function whose(field: StyleField) {
    if (!type) return undefined;
    const keys: readonly (keyof EnvelopeStyle)[] = STYLE_FIELDS[field];
    if (!keys.some((key) => key in own)) return "The same as for all envelopes.";
    return (
      <>
        Own for {sizeName(type)}.{" "}
        <button
          type="button"
          disabled={isPending}
          onClick={() => saveStyle(field, Object.fromEntries(keys.map((key) => [key, null])))}
          style={BACK}
        >
          Use the common setting
        </button>
      </>
    );
  }

  const style = type ? styleOf(saved, type) : saved;
  const shown = { ...style, ...dragged };
  const onLabel = !!type && needsLabel(type);

  /** One length of a card, saved as it is left. */
  const length = (field: StyleField, name: Length, label: string) => (
    <MmField
      label={label}
      value={shown[name]}
      inputStyle={SETTINGS_FIELD_NUMBER_STYLE}
      onSave={(value) => saveStyle(field, { [name]: value })}
      onInvalid={() => setError({ field, message: "Enter a number of millimetres." })}
    />
  );

  const textSize = (name: keyof EnvelopeTextSizes, who: "recipient" | "sender", label: string) => (
    <TextSizeField
      label={label}
      value={style[name]}
      points={onLabel ? null : (size) => textSizePoints(who, size, type ?? undefined)}
      disabled={isPending}
      selectStyle={SETTINGS_FIELD_SELECT_STYLE}
      onChange={(size) => saveStyle("textSize", { [name]: size })}
    />
  );

  // An example in the collector's own language, of a country that is not theirs.
  const example = saved.senderCountry === "DE" ? "PL" : "DE";
  const [both, english] = [true, false].map((two) => countryLines(example, saved.senderCountry, two).join(" / "));

  const testSize = type ?? PRINTABLE.find((f) => f.key === testFormat) ?? PRINTABLE[0];
  const sizes = sizesOf(envelopes, saved.types);
  const test = testEnvelopeLayout(testSize, { address: saved.senderAddress, country: saved.senderCountry }, shown);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem 1rem" }}>
        <Segmented
          label="Settings for"
          inline
          value={type ? sizeKey(type) : "all"}
          disabled={isPending}
          onChange={(key) => {
            setType(sizes.find((s) => sizeKey(s) === key) ?? null);
            setError(null);
          }}
          options={[
            { value: "all", label: "All envelopes" },
            ...sizes.map((size) => {
              const has = saved.types.some((t) => sameSize(t, size));
              return {
                value: sizeKey(size),
                label: has ? `${sizeName(size)} •` : sizeName(size),
                title: `${envelopeSizeLabel(size)}${has ? ", has settings of its own" : ""}`,
              };
            }),
          ]}
        />
        <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
          {type
            ? "What you change here holds for this size only; the rest follows All envelopes."
            : "They hold for every size that has none of its own."}
        </span>
      </div>
      <SettingsFieldGrid contentHeight key={type ? sizeKey(type) : "all"}>
        {!type && (
          <>
            <SettingsFieldCard
              label="My address"
              hint="Printed top left, line by line as here, without the country."
              error={errorOf("sender")}
            >
              <TextArea
                aria-label="My address"
                value={address}
                rows={4}
                placeholder={"Name\nStreet and number\nPostcode and town"}
                onChange={(e) => setAddress(e.target.value)}
                onBlur={(e) => {
                  const next = e.currentTarget.value.trim() || null;
                  if (next !== saved.senderAddress) save("sender", { senderAddress: next });
                }}
                style={{
                  ...SETTINGS_FIELD_SELECT_STYLE,
                  ...multiLineFormControl,
                  width: "100%",
                  cursor: "text",
                  whiteSpace: "pre",
                  overflowX: "auto",
                  resize: "vertical",
                  lineHeight: 1.45,
                  fontFamily: "inherit",
                }}
                {...NO_AUTOFILL}
              />
            </SettingsFieldCard>

            <SettingsFieldCard
              label="My country"
              hint="A letter that leaves it has both countries on it."
              tooltip="The countries are printed in capitals. Within the country none is printed."
              error={errorOf("country")}
            >
              <CountrySelect
                aria-label="My country"
                value={saved.senderCountry}
                disabled={isPending}
                onChange={(senderCountry) => save("country", { senderCountry })}
                style={SETTINGS_FIELD_SELECT_STYLE}
              />
            </SettingsFieldCard>

          </>
        )}

        <SettingsFieldCard
          label="Names of the countries"
          status={whose("countryNames")}
          hint={
            both === english
              ? "Your country's language is English, so there is one name either way."
              : `${both} or ${english}; each print can change it.`
          }
          tooltip="Your own post reads its own language best, and every post on the way reads English."
          error={errorOf("countryNames")}
        >
          <Segmented<"two" | "one">
            label="Names of the countries"
            value={style.countryInTwoLanguages ? "two" : "one"}
            onChange={(value) => saveStyle("countryNames", { countryInTwoLanguages: value === "two" })}
            options={[
              { value: "two", label: "Two languages" },
              { value: "one", label: "English only" },
            ]}
          />
        </SettingsFieldCard>

        <SettingsFieldCard
          label="Print my address"
          status={whose("printSender")}
          hint="What the Envelope dialog starts with; each print can change it."
          error={errorOf("printSender")}
        >
          <Segmented<"on" | "off">
            label="Print my address"
            value={style.printSender ? "on" : "off"}
            onChange={(value) => saveStyle("printSender", { printSender: value === "on" })}
            options={[
              { value: "on", label: "Print" },
              { value: "off", label: "Leave out" },
            ]}
          />
        </SettingsFieldCard>

        {!onLabel && (
          <>
            <SettingsFieldCard
              label="Place of the buyer’s address"
              status={whose("recipientPlace")}
              hint="From the bottom right corner of the envelope."
              tooltip="The address grows from there, up and to the left, with more and longer lines. Its lines are never broken. The post keeps the lowest 15 mm clear."
              error={errorOf("recipientPlace")}
            >
              <div style={LENGTHS}>
                {length("recipientPlace", "recipientRightMm", "from the right")}
                {length("recipientPlace", "recipientBottomMm", "from the bottom")}
              </div>
            </SettingsFieldCard>

            <SettingsFieldCard
              label="Place of my address"
              status={whose("senderPlace")}
              hint="From the top left corner of the envelope."
              error={errorOf("senderPlace")}
            >
              <div style={LENGTHS}>
                {length("senderPlace", "senderLeftMm", "from the left")}
                {length("senderPlace", "senderTopMm", "from the top")}
              </div>
            </SettingsFieldCard>

          </>
        )}

        <SettingsFieldCard
          label="Text size"
          status={whose("textSize")}
          hint={
            onLabel
              ? "On a label, and smaller where an address does not fit."
              : type
                ? "In points on this envelope."
                : "In points on a C6; it grows with the envelope."
          }
          error={errorOf("textSize")}
        >
          <div style={LENGTHS}>
            {textSize("textSize", "recipient", "buyer’s address")}
            {textSize("senderTextSize", "sender", "my address")}
          </div>
        </SettingsFieldCard>

        <SettingsFieldCard
          label="Priority mark"
          status={whose("priority")}
          hint="PRIORYTET / PRIORITAIRE, in a blue frame."
          tooltip="Which services are priority ones is said under Settings → Carriers. Posted outside Poland, the mark reads PRIORITY / PRIORITAIRE."
          error={errorOf("priority")}
        >
          <select
            aria-label="When the priority mark is printed"
            value={style.priorityMark}
            disabled={isPending}
            onChange={(e) => saveStyle("priority", { priorityMark: priorityMark(e.target.value) })}
            style={SETTINGS_FIELD_SELECT_STYLE}
          >
            {PRIORITY_MARKS.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
          {!onLabel && style.priorityMark !== "never" && (
            <div style={{ ...LENGTHS, marginTop: "0.75rem" }}>
              {length("priority", "priorityLeftMm", "from the left")}
              {length("priority", "priorityTopMm", "from the top")}
            </div>
          )}
        </SettingsFieldCard>

        {!type && (
          <SettingsFieldCard
            label="Labels on a sheet"
            hint="For an envelope too wide for the printer, such as C4."
            tooltip="A4 sheets of self-adhesive labels. Plain paper works too: the label is printed with corner marks to cut along."
            error={errorOf("labels")}
          >
            <select
              aria-label="Labels on a sheet"
              value={saved.labelSheet}
              disabled={isPending}
              onChange={(e) => save("labels", { labelSheet: labelSheet(e.target.value).key, usedLabels: [] })}
              style={SETTINGS_FIELD_SELECT_STYLE}
            >
              {LABEL_SHEETS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.key} · {s.widthMm} × {s.heightMm} mm
                </option>
              ))}
            </select>
          </SettingsFieldCard>
        )}

        <SettingsFieldCard
          label="Move the print"
          status={whose("offset")}
          hint="Where this printer puts it a little off; minus moves left or up."
          error={errorOf("offset")}
        >
          <div style={LENGTHS}>
            {length("offset", "offsetXMm", "right")}
            {length("offset", "offsetYMm", "down")}
          </div>
        </SettingsFieldCard>

        {!onLabel && (
          <SettingsFieldCard
            label="Test print"
            hint={`Measure the cross: it should be ${TEST_CROSS.leftMm} mm from the left edge and ${TEST_CROSS.topMm} mm from the top. Drag what is printed to move it.`}
            tooltip="In the print window choose the envelope's size as the paper, and leave the margins and the scale at their defaults. What the cross is off by goes into Move the print."
          >
            <EnvelopePreview
              layout={test}
              maxHeight="16rem"
              label="The test envelope"
              onDrag={
                isPending
                  ? undefined
                  : (what, at, done) => {
                      setDragged(done ? {} : placeSettings(what, at));
                      if (done) saveStyle(PLACE_FIELD[what], placeSettings(what, at));
                    }
              }
            />
            <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", marginTop: "0.75rem" }}>
              {!type && (
              <select
                aria-label="Envelope to test"
                value={testFormat}
                onChange={(e) => setTestFormat(e.target.value)}
                style={SETTINGS_FIELD_SELECT_STYLE}
              >
                {PRINTABLE.map((f) => (
                  <option key={f.key} value={f.key}>
                    {envelopeSizeLabel(f)}
                  </option>
                ))}
              </select>
              )}
              <DialogSecondaryButton
                onClick={() => void printHtml(printDocumentHtml(test, "Test envelope", style))}
              >
                <Icon name="print" size="sm" />
                &nbsp;Print a test envelope
              </DialogSecondaryButton>
            </div>
          </SettingsFieldCard>
        )}
      </SettingsFieldGrid>
    </div>
  );
}

/** A button that reads as a link in a line of text. */
const BACK: React.CSSProperties = {
  padding: 0,
  border: "none",
  background: "none",
  font: "inherit",
  color: "var(--color-accent)",
  textDecoration: "underline",
  cursor: "pointer",
};

const LENGTHS: React.CSSProperties = { display: "flex", gap: "0.75rem 1.25rem", flexWrap: "wrap" };
