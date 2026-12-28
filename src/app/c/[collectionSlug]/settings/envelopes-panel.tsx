"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveEnvelopeSettingsAction } from "@/app/actions/envelopes";
import { DialogSecondaryButton } from "@/app/dialog-shell";
import { multiLineFormControl } from "@/app/control-style";
import { Icon } from "@/app/icons";
import { CountrySelect } from "@/app/c/[collectionSlug]/shared/country-select";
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
  LABEL_SHEETS,
  labelSheet,
  needsLabel,
  printDocumentHtml,
  TEST_CROSS,
  testEnvelopeLayout,
  type EnvelopeTextSize,
} from "@/lib/envelope-layout";
import type { EnvelopeSettingsChange, EnvelopeSettingsData } from "@/lib/envelope-settings";
import {
  SETTINGS_FIELD_NUMBER_STYLE,
  SETTINGS_FIELD_SELECT_STYLE,
  SettingsFieldCard,
  SettingsFieldGrid,
} from "./settings-field-grid";

type Field = "sender" | "country" | "printSender" | "textSize" | "labels" | "offset";

const PRINTABLE = ENVELOPE_FORMATS.filter((f) => !needsLabel(f));

/** Settings → Envelopes (#3722): the collector's own address, and what fits the print to their printer
 *  and their labels. Set once; each field is saved as it is left. */
export function EnvelopesPanel({ collectionId, initial }: { collectionId: string; initial: EnvelopeSettingsData }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [address, setAddress] = useState(initial.senderAddress ?? "");
  const [offsetX, setOffsetX] = useState(String(initial.offsetXMm));
  const [offsetY, setOffsetY] = useState(String(initial.offsetYMm));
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

  function saveOffset(which: "offsetXMm" | "offsetYMm", raw: string) {
    const value = Number(normalizeDecimalInput(raw) || "0");
    if (!Number.isFinite(value)) setError({ field: "offset", message: "Enter a number of millimetres." });
    else if (value !== saved[which]) save("offset", { [which]: value });
  }

  return (
    <SettingsFieldGrid>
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

      <SettingsFieldCard label="Text size" error={errorOf("textSize")}>
        <Segmented<EnvelopeTextSize>
          label="Text size"
          value={saved.textSize}
          onChange={(textSize) => save("textSize", { textSize })}
          options={ENVELOPE_TEXT_SIZES.map((s) => ({ value: s.key, label: s.label }))}
        />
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
        <div style={{ display: "flex", gap: "1.25rem", flexWrap: "wrap" }}>
          <label style={OFFSET}>
            right
            <NumericInput
              kind="number"
              value={offsetX}
              onChange={(e) => setOffsetX(e.target.value)}
              onBlur={(e) => saveOffset("offsetXMm", e.currentTarget.value)}
              style={SETTINGS_FIELD_NUMBER_STYLE}
            />
            mm
          </label>
          <label style={OFFSET}>
            down
            <NumericInput
              kind="number"
              value={offsetY}
              onChange={(e) => setOffsetY(e.target.value)}
              onBlur={(e) => saveOffset("offsetYMm", e.currentTarget.value)}
              style={SETTINGS_FIELD_NUMBER_STYLE}
            />
            mm
          </label>
        </div>
      </SettingsFieldCard>

      <SettingsFieldCard
        label="Test print"
        hint={`Measure the cross: it should be ${TEST_CROSS.leftMm} mm from the left edge and ${TEST_CROSS.topMm} mm from the top.`}
        tooltip="In the print window choose the envelope's size as the paper, no margins and a scale of 100%. What the cross is off by goes into Move the print."
      >
        <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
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
            onClick={() => {
              const size = PRINTABLE.find((f) => f.key === testFormat) ?? PRINTABLE[0];
              const sender = { address: saved.senderAddress, country: saved.senderCountry };
              void printHtml(printDocumentHtml(testEnvelopeLayout(size, sender, saved), "Test envelope"));
            }}
          >
            <Icon name="print" size="sm" />
            &nbsp;Print a test envelope
          </DialogSecondaryButton>
        </div>
      </SettingsFieldCard>
    </SettingsFieldGrid>
  );
}

const OFFSET: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
  fontSize: "0.875rem",
  color: "var(--color-text-secondary)",
};
