"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveEnvelopeSettingsAction } from "@/app/actions/envelopes";
import { DialogSecondaryButton } from "@/app/dialog-shell";
import { multiLineFormControl } from "@/app/control-style";
import { Icon } from "@/app/icons";
import { CountrySelect } from "@/app/c/[collectionSlug]/shared/country-select";
import { EnvelopePreview } from "@/app/c/[collectionSlug]/shared/envelope-preview";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { printHtml } from "@/app/c/[collectionSlug]/shared/print-html";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import { TextArea } from "@/app/c/[collectionSlug]/shared/text-input";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import {
  ENVELOPE_FORMATS,
  ENVELOPE_TEXT_SIZES,
  envelopeSizeLabel,
  envelopeTextSize,
  LABEL_SHEETS,
  labelSheet,
  needsLabel,
  printDocumentHtml,
  TEST_CROSS,
  testEnvelopeLayout,
  textSizePoints,
  type EnvelopePlaces,
  type EnvelopeTextSizes,
  type PrinterCorrection,
} from "@/lib/envelope-layout";
import type { EnvelopeSettingsChange, EnvelopeSettingsData } from "@/lib/envelope-settings";
import {
  SETTINGS_FIELD_NUMBER_STYLE,
  SETTINGS_FIELD_SELECT_STYLE,
  SettingsFieldCard,
  SettingsFieldGrid,
} from "./settings-field-grid";

type Field = "sender" | "country" | "printSender" | "recipientPlace" | "senderPlace" | "textSize" | "labels" | "offset";
/** The settings that are a length. */
type Length = keyof EnvelopePlaces | keyof PrinterCorrection;

const PRINTABLE = ENVELOPE_FORMATS.filter((f) => !needsLabel(f));

/** Settings → Envelopes (#3722): the collector's own address, and what fits the print to their printer
 *  and their labels. Set once; each field is saved as it is left. */
export function EnvelopesPanel({ collectionId, initial }: { collectionId: string; initial: EnvelopeSettingsData }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [address, setAddress] = useState(initial.senderAddress ?? "");
  const [testFormat, setTestFormat] = useState<string>(PRINTABLE[0].key);
  const [error, setError] = useState<{ field: Field; message: string } | null>(null);
  const [isPending, startTransition] = useTransition();
  const errorOf = (field: Field) => (error?.field === field ? error.message : null);

  function save(field: Field, change: EnvelopeSettingsChange) {
    const before = saved;
    setSaved({ ...saved, ...change });
    setError(null);
    startTransition(async () => {
      const result = await saveEnvelopeSettingsAction(collectionId, change);
      if (result.status === "error") {
        setSaved(before);
        setError({ field, message: result.message });
        return;
      }
      // Read again, so that leaving this page and coming back shows what was saved.
      router.refresh();
    });
  }

  /** One length of a card, saved as it is left. */
  const length = (field: Field, name: Length, label: string) => (
    <MmField
      label={label}
      value={saved[name]}
      onSave={(value) => save(field, { [name]: value })}
      onInvalid={() => setError({ field, message: "Enter a number of millimetres." })}
    />
  );

  const textSize = (name: keyof EnvelopeTextSizes, who: "recipient" | "sender", label: string) => (
    <label style={LENGTH}>
      {label}
      <select
        value={saved[name]}
        disabled={isPending}
        onChange={(e) => save("textSize", { [name]: envelopeTextSize(e.target.value) })}
        style={SETTINGS_FIELD_SELECT_STYLE}
      >
        {ENVELOPE_TEXT_SIZES.map((s) => (
          <option key={s.key} value={s.key}>
            {s.label} · {textSizePoints(who, s.key)} pt
          </option>
        ))}
      </select>
    </label>
  );

  const testSize = PRINTABLE.find((f) => f.key === testFormat) ?? PRINTABLE[0];
  const test = testEnvelopeLayout(testSize, { address: saved.senderAddress, country: saved.senderCountry }, saved);

  return (
    <SettingsFieldGrid contentHeight>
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
        tooltip="The countries are printed in capitals, in this country's language and in English, as its post and every post on the way can read them. Within the country none is printed."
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

      <SettingsFieldCard
        label="Print my address"
        hint="What the Envelope dialog starts with; each print can change it."
        error={errorOf("printSender")}
      >
        <Segmented<"on" | "off">
          label="Print my address"
          value={saved.printSender ? "on" : "off"}
          onChange={(value) => save("printSender", { printSender: value === "on" })}
          options={[
            { value: "on", label: "Print" },
            { value: "off", label: "Leave out" },
          ]}
        />
      </SettingsFieldCard>

      <SettingsFieldCard
        label="Place of the buyer’s address"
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
        hint="From the top left corner of the envelope."
        error={errorOf("senderPlace")}
      >
        <div style={LENGTHS}>
          {length("senderPlace", "senderLeftMm", "from the left")}
          {length("senderPlace", "senderTopMm", "from the top")}
        </div>
      </SettingsFieldCard>

      <SettingsFieldCard
        label="Text size"
        hint="In points on a C6; it grows with the envelope."
        error={errorOf("textSize")}
      >
        <div style={LENGTHS}>
          {textSize("textSize", "recipient", "buyer’s address")}
          {textSize("senderTextSize", "sender", "my address")}
        </div>
      </SettingsFieldCard>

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

      <SettingsFieldCard
        label="Move the print"
        hint="Where this printer puts it a little off; minus moves left or up."
        error={errorOf("offset")}
      >
        <div style={LENGTHS}>
          {length("offset", "offsetXMm", "right")}
          {length("offset", "offsetYMm", "down")}
        </div>
      </SettingsFieldCard>

      <SettingsFieldCard
        label="Test print"
        hint={`Measure the cross: it should be ${TEST_CROSS.leftMm} mm from the left edge and ${TEST_CROSS.topMm} mm from the top.`}
        tooltip="In the print window choose the envelope's size as the paper, and leave the margins and the scale at their defaults. What the cross is off by goes into Move the print."
      >
        <EnvelopePreview layout={test} maxHeight="16rem" label="The test envelope" />
        <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", marginTop: "0.75rem" }}>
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
          <DialogSecondaryButton
            onClick={() => void printHtml(printDocumentHtml(test, "Test envelope", saved))}
          >
            <Icon name="print" size="sm" />
            &nbsp;Print a test envelope
          </DialogSecondaryButton>
        </div>
      </SettingsFieldCard>
    </SettingsFieldGrid>
  );
}

const LENGTHS: React.CSSProperties = { display: "flex", gap: "0.75rem 1.25rem", flexWrap: "wrap" };

/** A length in millimetres, handed over when the field is left and it changed. */
function MmField({
  label,
  value,
  onSave,
  onInvalid,
}: {
  label: string;
  value: number;
  onSave: (value: number) => void;
  onInvalid: () => void;
}) {
  const [text, setText] = useState(String(value));
  return (
    <label style={LENGTH}>
      {label}
      <NumericInput
        kind="number"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => {
          const next = Number(normalizeDecimalInput(e.currentTarget.value) || "0");
          if (!Number.isFinite(next)) onInvalid();
          else if (next !== value) onSave(next);
        }}
        style={SETTINGS_FIELD_NUMBER_STYLE}
      />
      mm
    </label>
  );
}

const LENGTH: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
  fontSize: "0.875rem",
  color: "var(--color-text-secondary)",
};
