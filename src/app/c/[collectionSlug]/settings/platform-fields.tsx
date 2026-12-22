"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LabelWithError } from "@/app/dialog-shell";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { TextArea, TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { CoverColorPicker } from "@/app/c/[collectionSlug]/shared/photo-cover-editor";
import { BuyerMessageTemplateField } from "@/app/c/[collectionSlug]/shared/buyer-message-template-field";
import { ProposalMessageTemplateFields } from "@/app/c/[collectionSlug]/shared/proposal-message-template-field";
import { multiLineFormControl } from "@/app/control-style";
import { COMMON_CURRENCIES } from "@/lib/currencies";
import { COMMON_LANGUAGES } from "@/lib/languages";
import { COMMON_MARKETS } from "@/lib/market-anchoring";
import {
  DESCRIPTION_FORMAT_LABELS,
  normalizeDescriptionFormat,
  type DescriptionFormat,
} from "@/lib/description-format";
import { getCollageTemplatesAction } from "@/app/actions/collage-templates";
import { getShippingOptionsAction } from "@/app/actions/shipping-options";
import type { CollageTemplateData } from "@/lib/collage-templates";
import { normalizeCollageGridMode } from "@/lib/collage-template-rules";
import {
  DEFAULT_PHOTO_SIDES,
  MAX_PHOTO_COUNT_LIMIT,
  MAX_PHOTO_EDGE_LIMIT,
  MAX_PHOTO_FILE_SIZE_MIB_LIMIT,
  PHOTO_SIDES,
  PHOTO_SIDES_LABELS,
} from "@/lib/offer-photo-config";
import { MAX_LISTING_TEXT_LENGTH_LIMIT } from "@/lib/listing-text-limits";
import { OFFER_LISTING_TYPES, OFFER_LISTING_TYPE_LABEL } from "@/lib/offer-rules";
import { REFRESH_QUICK_BUYS_DAYS_MAX } from "@/lib/offer-refresh-rules";
import { PRICE_REVIEW_DAYS_MAX } from "@/lib/price-review";
import { BUYER_LINK_EXPIRY_HOURS_MAX } from "@/lib/sale-share-rules";
import {
  COLNECT_PLATFORM_MODULE,
  DIRECT_PLATFORM_MODULE,
  FACEBOOK_PLATFORM_MODULE,
  platformUsesSetting,
} from "@/lib/platform-modules";
import {
  DEFAULT_PHOTO_COVER_COLOR,
  DEFAULT_PHOTO_COVER_STYLE,
  PHOTO_COVER_STYLE_LABELS,
  PHOTO_COVER_STYLES,
} from "@/lib/photo-cover-rules";
import type { PlatformData } from "@/lib/platforms";
import { ListingTemplatesDialog, type ListingTemplates } from "./listing-templates-dialog";
import { ShippingOptionsDialog } from "./shipping-options-dialog";
import { DetailSections, FieldNote, INPUT_STYLE, InfoHint } from "./list-detail";

// A platform's settings (#1955; ADR-0071) — the fields the contact form's Platform tab carried until
// platforms became their own entity, market and currency included. One component, drawn inside a
// `DetailForm`: a generic platform's detail on Settings → Platforms, and each module platform's
// Platform tab on its own page. The form around it is the one Save; the field names are what
// `updatePlatformAction` reads.
//
// Six sections, two side by side where the pane has the room (`DetailSections`), so a pair is of
// like length (#3066): the platform itself and its pricing, its sales and the message to a buyer,
// the listing texts and the photos. A setting is a row — its name on the left, a narrow control
// with its unit on the right — and what it does is in the ⓘ beside the name, not a line under it.

/** How many listing templates the platform can configure — the summary row counts against it. */
const TEMPLATE_COUNT = 4;

const SECTION_HEADING: React.CSSProperties = {
  margin: "0 0 0.875rem",
  fontSize: "0.8125rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--color-text-secondary)",
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section
      aria-label={title}
      style={{
        border: "1px solid var(--color-border)",
        borderRadius: "0.5rem",
        padding: "0.875rem 1rem 1rem",
      }}
    >
      <h4 style={SECTION_HEADING}>{title}</h4>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.625rem" }}>{children}</div>
    </section>
  );
}

/** A number of a few digits: narrow, right-aligned, its unit beside it. */
const COMPACT_INPUT: React.CSSProperties = {
  ...INPUT_STYLE,
  width: "7rem",
  padding: "0.375rem 0.625rem",
  textAlign: "right",
};

/** A pick from a list, as wide as its longest everyday option. */
const SELECT_STYLE: React.CSSProperties = {
  ...INPUT_STYLE,
  width: "16rem",
  maxWidth: "100%",
  padding: "0.375rem 0.625rem",
  cursor: "pointer",
};

/** The right-hand cell of a setting row: the control, then its unit. */
const CONTROL_CELL: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
  flexShrink: 0,
  minWidth: 0,
};

const UNIT_STYLE: React.CSSProperties = {
  width: "2.5rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
};

/**
 * One setting as a row: the name (with its ⓘ) on the left, the control and its unit on the right.
 * `sub` indents a part of the row above it (free extras, the limits); with no children it is a
 * heading row for such parts. `wide` lets the control take the rest of the row (a summary with its
 * button) and drops the unit cell.
 */
function SettingRow({
  label,
  htmlFor,
  hint,
  unit,
  sub,
  wide,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: React.ReactNode;
  unit?: string;
  sub?: boolean;
  wide?: boolean;
  children?: React.ReactNode;
}) {
  const name = (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
      {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label}
      {hint && <InfoHint>{hint}</InfoHint>}
    </span>
  );
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", minHeight: "2.125rem" }}>
      <div
        style={{
          flex: wide ? "0 0 auto" : 1,
          minWidth: 0,
          paddingLeft: sub ? "0.875rem" : 0,
          fontSize: "0.875rem",
          fontWeight: sub ? 400 : 500,
          color: sub ? "var(--color-text-muted)" : "var(--color-text-secondary)",
        }}
      >
        {name}
      </div>
      {children &&
        (wide ? (
          <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
        ) : (
          <span style={CONTROL_CELL}>
            {children}
            <span style={UNIT_STYLE}>{unit ?? ""}</span>
          </span>
        ))}
    </div>
  );
}

/** One optional hard platform limit — a photo limit (#308) or a listing-text cap (#403). Blank
 * means the platform states no limit, which is why the placeholder says so rather than showing 0. */
function LimitField({
  id,
  name,
  label,
  unit,
  max,
  defaultValue,
}: {
  id: string;
  name: string;
  label: string;
  unit?: string;
  max: number;
  defaultValue: number | null | undefined;
}) {
  return (
    <SettingRow htmlFor={id} label={label} unit={unit} sub>
      <input
        id={id}
        name={name}
        type="number"
        step={1}
        min={1}
        max={max}
        defaultValue={defaultValue ?? ""}
        placeholder="no limit"
        style={COMPACT_INPUT}
      />
    </SettingRow>
  );
}

const CHECK_LABEL: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.4375rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-secondary)",
  cursor: "pointer",
};

/** A summary of something kept in its own dialog, with the button that opens it. */
function SummaryRow({
  summary,
  muted,
  button,
  onOpen,
  disabled,
}: {
  summary: string;
  muted: boolean;
  button: string;
  onOpen: () => void;
  disabled?: boolean;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
      <div
        style={{
          ...INPUT_STYLE,
          flex: 1,
          minWidth: 0,
          color: muted ? "var(--color-text-muted)" : "var(--color-text-primary)",
        }}
      >
        {summary}
      </div>
      <button
        type="button"
        onClick={onOpen}
        disabled={disabled}
        style={{
          ...INPUT_STYLE,
          width: "auto",
          fontWeight: 600,
          cursor: disabled ? "not-allowed" : "pointer",
          whiteSpace: "nowrap",
          color: disabled ? "var(--color-text-muted)" : "var(--color-text-primary)",
        }}
      >
        {button}
      </button>
    </div>
  );
}

export interface PlatformFieldsProps {
  collectionId: string;
  /** The platform being edited; null while a generic platform is being added. */
  platform: PlatformData | null;
}

export function PlatformFields({ collectionId, platform }: PlatformFieldsProps) {
  const isModule = !!platform?.platformModule;
  const isFacebook = platform?.platformModule === FACEBOOK_PLATFORM_MODULE;
  const isDirect = platform?.platformModule === DIRECT_PLATFORM_MODULE;
  const isColnect = platform?.platformModule === COLNECT_PLATFORM_MODULE;
  // What this platform's module does not use is not offered (#1944): Delcampe and Allegro have no
  // private note (#1957, #1956); Colnect no listing type, description format or title cap (#1959).
  // Nothing stored is left to show: `platforms.ts` writes such a setting empty on every save.
  const usesPrivateNote = platformUsesSetting(platform?.platformModule, "privateNoteTemplate");
  const usesPrivateNoteLimit = platformUsesSetting(platform?.platformModule, "maxPrivateNoteLength");
  // Allegro's quick buys never sink, so it has no refresh threshold (#1956).
  const usesRefresh = platformUsesSetting(platform?.platformModule, "refreshQuickBuysAfterDays");
  const templateCount = usesPrivateNote ? TEMPLATE_COUNT : TEMPLATE_COUNT - 1;
  const usesListingType = platformUsesSetting(platform?.platformModule, "defaultListingType");
  const usesFormat = platformUsesSetting(platform?.platformModule, "descriptionFormat");
  const usesTitleLimit = platformUsesSetting(platform?.platformModule, "maxTitleLength");
  const [coverColor, setCoverColor] = useState(platform?.coverColor ?? DEFAULT_PHOTO_COVER_COLOR);
  // The listing templates (#210, #266, #267) live in their own dialog — held here and submitted
  // through hidden fields, so the one Save carries them.
  const [templates, setTemplates] = useState<ListingTemplates>({
    titleTemplate: platform?.titleTemplate ?? "",
    descriptionTemplate: platform?.descriptionTemplate ?? "",
    privateNoteTemplate: usesPrivateNote ? (platform?.privateNoteTemplate ?? "") : "",
    tileLabelLeftTemplate: platform?.tileLabelLeftTemplate ?? "",
    tileLabelRightTemplate: platform?.tileLabelRightTemplate ?? "",
  });
  const [descriptionFormat, setDescriptionFormat] = useState<DescriptionFormat>(
    normalizeDescriptionFormat(usesFormat ? platform?.descriptionFormat : null)
  );
  // Decides whether the default **starting price** exists at all (#449): that figure belongs to an
  // auction, and offering it on a quick-buy platform would ask for a number nothing reads.
  const [defaultListingType, setDefaultListingType] = useState(platform?.defaultListingType ?? "");
  const [templatesOpen, setTemplatesOpen] = useState(false);
  // The shipping options (#468, #1909) are records of their own, saved as they are edited — so only
  // a platform that already exists has them, and only their count is kept here for the summary.
  const [shippingOpen, setShippingOpen] = useState(false);
  const [shippingOptionCount, setShippingOptionCount] = useState<number | null>(null);
  // Controlled so a new shipping option defaults to the currency being configured right now.
  const [platformCurrency, setPlatformCurrency] = useState(platform?.platformCurrency ?? "");
  // So the template previews render in the language being configured.
  const [titleLanguage, setTitleLanguage] = useState(platform?.titleLanguage ?? "");
  const [collageTemplates, setCollageTemplates] = useState<CollageTemplateData[]>([]);
  const [defaultCollageTemplateId, setDefaultCollageTemplateId] = useState(
    platform?.defaultCollageTemplateId ?? ""
  );
  const [defaultGroupCollageTemplateId, setDefaultGroupCollageTemplateId] = useState(
    platform?.defaultGroupCollageTemplateId ?? ""
  );
  const configuredTemplates = Object.values(templates).filter((t) => t.trim()).length;
  // The form measures what is unsaved on its own input events; a value set from a dialog fires none,
  // so one is fired for it once the hidden fields hold the new value.
  const templatesFieldRef = useRef<HTMLInputElement>(null);
  function announceChange() {
    setTimeout(() => templatesFieldRef.current?.dispatchEvent(new Event("input", { bubbles: true })), 0);
  }

  useEffect(() => {
    let cancelled = false;
    getCollageTemplatesAction(collectionId)
      .then((rows) => {
        if (!cancelled) setCollageTemplates(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [collectionId]);

  const platformId = platform?.id;
  useEffect(() => {
    if (!platformId) return;
    let cancelled = false;
    getShippingOptionsAction(collectionId, platformId)
      .then((rows) => {
        if (!cancelled) setShippingOptionCount(rows.length);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [collectionId, platformId]);

  const templateLabel = (t: CollageTemplateData) =>
    `${t.name} (${
      normalizeCollageGridMode(t.gridMode) === "auto"
        ? `auto, up to ${t.rows} × ${t.columns}`
        : `${t.rows} × ${t.columns}`
    })`;

  // The unit beside an amount: the platform's currency, once one is picked.
  const money = platformCurrency || undefined;

  return (
    <>
      <DetailSections>
        <Section title="Platform">
          {/* A module platform carries its module's name, fixed; a generic one is named here. */}
          {isModule ? (
            <input type="hidden" name="name" value={platform?.name ?? ""} />
          ) : (
            <div>
              <LabelWithError htmlFor="platform-name">Name</LabelWithError>
              <TextInput
                id="platform-name"
                name="name"
                defaultValue={platform?.name ?? ""}
                placeholder="e.g. eBay, a forum, a club's sales list"
                autoFocus={!platform}
                required
                style={INPUT_STYLE}
              />
              <FieldNote>Unique within the collection, and none of the module platforms&rsquo; names.</FieldNote>
            </div>
          )}

          <label style={CHECK_LABEL}>
            <input
              type="checkbox"
              name="enabled"
              value="true"
              defaultChecked={platform?.enabled ?? true}
              style={{ cursor: "pointer" }}
            />
            Switched on
            <InfoHint>
              A platform switched off is offered in no platform picker for a new offer, sale, purchase
              or auction. Everything already recorded on it keeps showing it.
            </InfoHint>
          </label>

          {/* Where results on it count when their auction house names no market (#1634). */}
          <SettingRow
            htmlFor="platform-market"
            label="Market"
            hint="The country it sells in, for results whose auction house names none."
          >
            <select
              id="platform-market"
              name="market"
              defaultValue={platform?.market ?? ""}
              style={SELECT_STYLE}
            >
              <option value="">— not known (home market) —</option>
              {platform?.market && !COMMON_MARKETS.some((m) => m.code === platform.market) && (
                <option value={platform.market}>{platform.market}</option>
              )}
              {COMMON_MARKETS.map((m) => (
                <option key={m.code} value={m.code}>
                  {m.label} ({m.code})
                </option>
              ))}
            </select>
          </SettingRow>

          <SettingRow
            htmlFor="platform-currency"
            label="Currency"
            hint="Every offer and sale on this platform uses it, and is locked to it. Changing it later leaves existing offers and sales untouched."
          >
            <select
              id="platform-currency"
              name="platformCurrency"
              value={platformCurrency}
              onChange={(e) => setPlatformCurrency(e.target.value)}
              style={SELECT_STYLE}
            >
              <option value="">— not set yet —</option>
              {COMMON_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </SettingRow>

          <SettingRow
            htmlFor="platform-title-language"
            label="Listing language"
            hint="Generated text for this platform uses this language, falling back to the default text where no translation is set."
          >
            <select
              id="platform-title-language"
              name="titleLanguage"
              value={titleLanguage}
              onChange={(e) => setTitleLanguage(e.target.value)}
              style={SELECT_STYLE}
            >
              <option value="">— default language —</option>
              {COMMON_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label} ({l.code})
                </option>
              ))}
            </select>
          </SettingRow>

          <div>
            <LabelWithError htmlFor="platform-notes">Notes</LabelWithError>
            <TextArea
              id="platform-notes"
              name="notes"
              rows={2}
              defaultValue={platform?.notes ?? ""}
              style={{ ...INPUT_STYLE, ...multiLineFormControl, resize: "vertical", minHeight: "3rem" }}
            />
          </div>
        </Section>

        <Section title="Pricing">
          {/* What a new offer here starts as (#449). Not on Facebook, which offers only what it uses
              (#1958): a new offer there is sold as its group says (#1671), and the opening figure,
              the refresh and the buyer's message are Facebook defaults its groups follow (#1661).
              This note is where the four went. Nor on Colnect, which sells at a fixed price only
              (#1959). */}
          {isFacebook ? (
            <FieldNote>
              How a new offer starts, what an auction opens at, when a quick buy is refreshed and the
              message to a buyer are Facebook defaults, on the Groups tab.
            </FieldNote>
          ) : !usesListingType ? null : (
            <>
              <SettingRow
                htmlFor="platform-default-listing-type"
                label="Default listing type"
                hint="Pre-selects how a new offer here is sold. Optional."
              >
                <select
                  id="platform-default-listing-type"
                  name="defaultListingType"
                  value={defaultListingType}
                  onChange={(e) => setDefaultListingType(e.target.value)}
                  style={SELECT_STYLE}
                >
                  <option value="">— no preference —</option>
                  {OFFER_LISTING_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {OFFER_LISTING_TYPE_LABEL[t]}
                    </option>
                  ))}
                </select>
              </SettingRow>
              {defaultListingType === "auction" && (
                <SettingRow
                  htmlFor="platform-default-starting-price"
                  label="Default starting price"
                  unit={money}
                  hint="For a house you always open at the same figure. Pre-fills a new auction only when neither the lot nor the copies' catalog value suggests a price — always editable afterwards."
                >
                  <NumericInput
                    kind="amount"
                    id="platform-default-starting-price"
                    name="defaultStartingPrice"
                    defaultValue={platform?.defaultStartingPrice ?? ""}
                    placeholder="—"
                    style={COMPACT_INPUT}
                  />
                </SettingRow>
              )}
            </>
          )}

          {/* The floor this platform lists at (#731): advisory, applied by hand beside a price. */}
          <SettingRow
            htmlFor="platform-minimum-price"
            label="Minimum price"
            unit={money}
            hint={
              <>
                Optional. Fills nothing on its own: click <strong>min</strong> beside an offer&rsquo;s
                price to apply it.
              </>
            }
          >
            <NumericInput
              kind="amount"
              id="platform-minimum-price"
              name="minimumPrice"
              defaultValue={platform?.minimumPrice ?? ""}
              placeholder="—"
              style={COMPACT_INPUT}
            />
          </SettingRow>

          {/* How far under a Colnect market price a click on it prices an offer (#2454). */}
          {isColnect && (
            <SettingRow
              htmlFor="platform-market-price-step"
              label="Market price step"
              unit={money}
              hint="Clicking a price on an offer's Colnect market card sets the offer's price this much under it. 0.01 when left blank."
            >
              <NumericInput
                kind="amount"
                id="platform-market-price-step"
                name="marketPriceStep"
                defaultValue={platform?.marketPriceStep ?? ""}
                placeholder="0.01"
                style={COMPACT_INPUT}
              />
            </SettingRow>
          )}

          {/* When a live Colnect price is due for a fresh look, and how far it must move (#3046). */}
          {isColnect && (
            <SettingRow
              htmlFor="platform-price-review-days"
              label="Review prices after"
              unit="days"
              hint="An active or paused offer here whose price was set or last reviewed this many days ago shows on Listing → Price review. Blank: prices are never due for review."
            >
              <input
                id="platform-price-review-days"
                name="priceReviewDays"
                type="number"
                step={1}
                min={1}
                max={PRICE_REVIEW_DAYS_MAX}
                defaultValue={platform?.priceReviewDays ?? ""}
                placeholder="never"
                style={COMPACT_INPUT}
              />
            </SettingRow>
          )}

          {isColnect && (
            <SettingRow
              htmlFor="platform-price-review-threshold"
              label="Update a reviewed price when it moves by"
              unit="%"
              hint="A reviewed price that moves less than this is kept and only marked reviewed. Moving into or out of first place on Colnect always updates. Blank: every move updates."
            >
              <NumericInput
                kind="amount"
                id="platform-price-review-threshold"
                name="priceReviewThresholdPct"
                defaultValue={platform?.priceReviewThresholdPct ?? ""}
                placeholder="0"
                style={COMPACT_INPUT}
              />
            </SettingRow>
          )}
        </Section>

        <Section title="Sales">
          {/* When a sale here is due free extras and how generous they are (#2409): they prefill the
              free-extras action on the sale (#2408), on every platform, Facebook's included. */}
          <SettingRow
            label="Free extras"
            hint="Optional. What the Add free extras action on a sale here opens with. Below the minimum order the sale says no free extra is due, but one can still be added by hand. The budget is the percentage of the order, capped at the maximum; with the maximum alone, the maximum is the budget."
          />
          <SettingRow htmlFor="platform-free-extras-minimum-order" label="from an order of" unit={money} sub>
            <NumericInput
              kind="amount"
              id="platform-free-extras-minimum-order"
              name="freeExtrasMinimumOrder"
              defaultValue={platform?.freeExtrasMinimumOrder ?? ""}
              placeholder="any"
              style={COMPACT_INPUT}
            />
          </SettingRow>
          <SettingRow htmlFor="platform-free-extras-budget-percent" label="budget, share of the order" unit="%" sub>
            <NumericInput
              kind="number"
              id="platform-free-extras-budget-percent"
              name="freeExtrasBudgetPercent"
              defaultValue={platform?.freeExtrasBudgetPercent ?? ""}
              placeholder="—"
              style={COMPACT_INPUT}
            />
          </SettingRow>
          <SettingRow htmlFor="platform-free-extras-maximum-budget" label="at most" unit={money} sub>
            <NumericInput
              kind="amount"
              id="platform-free-extras-maximum-budget"
              name="freeExtrasMaximumBudget"
              defaultValue={platform?.freeExtrasMaximumBudget ?? ""}
              placeholder="no cap"
              style={COMPACT_INPUT}
            />
          </SettingRow>

          {/* Not on Facebook: there the refresh is Facebook's own setting, which its groups follow
              (#1661). */}
          {!isFacebook && usesRefresh && (
            <SettingRow
              htmlFor="platform-refresh-quick-buys"
              label="Refresh quick buys after"
              unit="days"
              hint="Optional. Marks an active quick buy up this long since it was posted, to post it again."
            >
              <input
                id="platform-refresh-quick-buys"
                name="refreshQuickBuysAfterDays"
                type="number"
                step={1}
                min={1}
                max={REFRESH_QUICK_BUYS_DAYS_MAX}
                defaultValue={platform?.refreshQuickBuysAfterDays ?? ""}
                placeholder="never"
                style={COMPACT_INPUT}
              />
            </SettingRow>
          )}

          {/* How long a new buyer link runs by default (#2893) — every platform, Facebook's included:
              the link is a sale's, whatever it was sold on. */}
          <SettingRow
            htmlFor="platform-buyer-link-expiry"
            label="Buyer link expires after"
            unit="hours"
            hint="Optional. Prefills a new Ask the buyer link's expiry, rounded up to a full hour."
          >
            <input
              id="platform-buyer-link-expiry"
              name="buyerLinkExpiryHours"
              type="number"
              step={1}
              min={1}
              max={BUYER_LINK_EXPIRY_HOURS_MAX}
              defaultValue={platform?.buyerLinkExpiryHours ?? ""}
              placeholder="no expiry"
              style={COMPACT_INPUT}
            />
          </SettingRow>

          {/* Shipping options (#468, #1909): records of their own, saved as they are edited. */}
          <SettingRow
            label="Shipping options"
            hint="The shipping buyers on this platform choose from, at what they pay for it, each linked to a carrier service. Picking one on a sale fills in the postage from that service."
            wide
          >
            <SummaryRow
              summary={
                platform
                  ? shippingOptionCount == null
                    ? "…"
                    : shippingOptionCount === 0
                      ? "None — a sale names its own"
                      : `${shippingOptionCount} option${shippingOptionCount === 1 ? "" : "s"}`
                  : "Available once the platform is added"
              }
              muted={!shippingOptionCount}
              button="Options…"
              onOpen={() => setShippingOpen(true)}
              disabled={!platform}
            />
          </SettingRow>
        </Section>

        {/* The buyer's message is not on Facebook, where it is Facebook's own setting (#1661); the
            proposal message (#2288) is Direct's alone, one text per language (#2603). */}
        {(!isFacebook || isDirect) && (
          <Section title="Message to buyer">
            {!isFacebook && (
              <div>
                <BuyerMessageTemplateField
                  id="platform-buyer-message"
                  ariaLabel="Message to buyer"
                  foldPlaceholders
                  defaultValue={platform?.buyerMessageTemplate ?? ""}
                  style={{ ...INPUT_STYLE, ...multiLineFormControl, resize: "vertical", minHeight: "8rem" }}
                />
              </div>
            )}

            {isDirect && (
              <div>
                <LabelWithError>Proposal message (optional)</LabelWithError>
                <ProposalMessageTemplateFields
                  collectionId={collectionId}
                  idPrefix="platform-proposal-message"
                  templates={platform?.proposalMessageTemplates ?? []}
                  style={{ ...INPUT_STYLE, ...multiLineFormControl, resize: "vertical", minHeight: "8rem" }}
                />
              </div>
            )}
          </Section>
        )}

        <Section title="Listing texts">
          {/* Listing templates (#210, #266, #267, #312) and the description format (#319). */}
          <input ref={templatesFieldRef} type="hidden" name="titleTemplate" value={templates.titleTemplate} />
          <input type="hidden" name="descriptionTemplate" value={templates.descriptionTemplate} />
          {usesPrivateNote && (
            <input type="hidden" name="privateNoteTemplate" value={templates.privateNoteTemplate} />
          )}
          {usesFormat && <input type="hidden" name="descriptionFormat" value={descriptionFormat} />}
          <input type="hidden" name="tileLabelLeftTemplate" value={templates.tileLabelLeftTemplate} />
          <input type="hidden" name="tileLabelRightTemplate" value={templates.tileLabelRightTemplate} />
          <SettingRow
            label="Listing templates"
            hint={
              <>
                Title, description{usesPrivateNote ? ", private note" : ""} and photo tile label for
                this platform&rsquo;s listings, each generated from a {"{token}"} template with a live preview
                {usesFormat ? " — and what the description field accepts: plain text, HTML or Markdown." : "."}
              </>
            }
            wide
          >
            <SummaryRow
              summary={
                configuredTemplates
                  ? `${configuredTemplates} of ${templateCount} configured${
                      usesFormat ? ` · ${DESCRIPTION_FORMAT_LABELS[descriptionFormat]} description` : ""
                    }`
                  : "None — listings use the catalog/copy label"
              }
              muted={!configuredTemplates}
              button="Templates…"
              onOpen={() => setTemplatesOpen(true)}
            />
          </SettingRow>

          {/* Listing text limits (#403): read live, never seeded; nothing is truncated against them. */}
          <SettingRow
            label="Listing text limits"
            hint="How long this platform lets each text be, in characters — a character counter appears wherever the offer's texts are written or copied. Blank where the platform states no limit. Delcampe refuses an upload row whose title is over its cap, so the export refuses it first."
          />
          {usesTitleLimit && (
            <LimitField
              id="platform-max-title-length"
              name="maxTitleLength"
              label="max title"
              unit="chars"
              max={MAX_LISTING_TEXT_LENGTH_LIMIT}
              defaultValue={platform?.maxTitleLength}
            />
          )}
          <LimitField
            id="platform-max-description-length"
            name="maxDescriptionLength"
            label="max description"
            unit="chars"
            max={MAX_LISTING_TEXT_LENGTH_LIMIT}
            defaultValue={platform?.maxDescriptionLength}
          />
          {usesPrivateNoteLimit && (
            <LimitField
              id="platform-max-private-note-length"
              name="maxPrivateNoteLength"
              label="max private note"
              unit="chars"
              max={MAX_LISTING_TEXT_LENGTH_LIMIT}
              defaultValue={platform?.maxPrivateNoteLength}
            />
          )}
        </Section>

        <Section title="Photos">
          {/* The limits are what the platform accepts, read live (#308); the defaults below are
              seeded onto every new offer and never reach back into prepared ones. */}
          <SettingRow
            label="Platform limits"
            hint="What this platform accepts. Blank where it states no limit."
          />
          <LimitField
            id="platform-max-photos"
            name="maxPhotos"
            label="max photos"
            max={MAX_PHOTO_COUNT_LIMIT}
            defaultValue={platform?.maxPhotos}
          />
          <LimitField
            id="platform-max-photo-edge"
            name="maxPhotoEdge"
            label="max longest edge"
            unit="px"
            max={MAX_PHOTO_EDGE_LIMIT}
            defaultValue={platform?.maxPhotoEdge}
          />
          <LimitField
            id="platform-max-photo-size"
            name="maxPhotoFileSizeMib"
            label="max file size"
            unit="MiB"
            max={MAX_PHOTO_FILE_SIZE_MIB_LIMIT}
            defaultValue={platform?.maxPhotoFileSizeMib}
          />

          <SettingRow
            htmlFor="platform-photo-sides"
            label="Sides to photograph"
            hint="Copied onto every new offer here; prepared offers keep theirs."
          >
            <select
              id="platform-photo-sides"
              name="photoSides"
              defaultValue={platform?.photoSides ?? DEFAULT_PHOTO_SIDES}
              style={SELECT_STYLE}
            >
              {PHOTO_SIDES.map((side) => (
                <option key={side} value={side}>
                  {PHOTO_SIDES_LABELS[side]}
                </option>
              ))}
            </select>
          </SettingRow>

          <SettingRow htmlFor="platform-default-collage" label="Collage template">
            {/* Carried by a hidden field: the select is disabled until the templates load, and a
                disabled control submits nothing — which would clear the setting. */}
            <input type="hidden" name="defaultCollageTemplateId" value={defaultCollageTemplateId} />
            <select
              id="platform-default-collage"
              value={defaultCollageTemplateId}
              onChange={(e) => setDefaultCollageTemplateId(e.target.value)}
              disabled={collageTemplates.length === 0}
              style={SELECT_STYLE}
            >
              <option value="">
                {collageTemplates.length === 0 ? "— none defined yet —" : "— none —"}
              </option>
              {collageTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {templateLabel(t)}
                </option>
              ))}
            </select>
          </SettingRow>

          {/* #521: single-copy sets on photos of their own while the limit above has room. */}
          <label style={CHECK_LABEL}>
            <input
              type="checkbox"
              name="photoPreferSingles"
              value="true"
              defaultChecked={platform?.photoPreferSingles ?? true}
              style={{ cursor: "pointer" }}
            />
            Single photos while the photo limit allows
          </label>

          {/* #1673: a set's series on photos of their own, laid out with the template beside. */}
          <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
            <label style={{ ...CHECK_LABEL, flex: 1 }}>
              <input
                type="checkbox"
                name="photoGroupByChecklist"
                value="true"
                defaultChecked={platform?.photoGroupByChecklist ?? false}
                style={{ cursor: "pointer" }}
              />
              Group series on their own photos
              <InfoHint>
                Every series a set holds two or more stamps of gets photos of its own, in the
                series&rsquo; order, laid out with the template beside; with none, the collage
                template above.
              </InfoHint>
            </label>
            <span style={CONTROL_CELL}>
              <input
                type="hidden"
                name="defaultGroupCollageTemplateId"
                value={defaultGroupCollageTemplateId}
              />
              <select
                aria-label="Series template"
                value={defaultGroupCollageTemplateId}
                onChange={(e) => setDefaultGroupCollageTemplateId(e.target.value)}
                disabled={collageTemplates.length === 0}
                style={SELECT_STYLE}
              >
                <option value="">Series: same as the collage template</option>
                {collageTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    Series: {templateLabel(t)}
                  </option>
                ))}
              </select>
            </span>
          </div>

          {/* Covering symbols (#1665): read live, like the limits. */}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem 0.75rem" }}>
            <label style={{ ...CHECK_LABEL, flex: 1, whiteSpace: "nowrap" }}>
              <input
                type="checkbox"
                name="coverSymbols"
                value="true"
                defaultChecked={platform?.coverSymbols ?? false}
                style={{ cursor: "pointer" }}
              />
              Cover symbols on offer photos
            </label>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
              <label
                htmlFor="platform-cover-style"
                style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}
              >
                New covers start as
              </label>
              <select
                id="platform-cover-style"
                name="coverStyle"
                defaultValue={platform?.coverStyle ?? DEFAULT_PHOTO_COVER_STYLE}
                style={{ ...INPUT_STYLE, width: "auto", cursor: "pointer" }}
              >
                {PHOTO_COVER_STYLES.map((style) => (
                  <option key={style} value={style}>
                    {PHOTO_COVER_STYLE_LABELS[style]}
                  </option>
                ))}
              </select>
              <Tooltip content="The colour of the first solid bar drawn. After that a new bar starts in the colour last used on this browser.">
                <label
                  htmlFor="platform-cover-color"
                  style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}
                >
                  Bars in
                </label>
              </Tooltip>
              <CoverColorPicker id="platform-cover-color" value={coverColor} onChange={setCoverColor} />
              <input type="hidden" name="coverColor" value={coverColor} />
            </span>
          </div>
        </Section>
      </DetailSections>

      {/* Portalled: the detail pane is sticky, a stacking context of its own, and a dialog left inside
          it would rank only within the pane. Outside the form, too, so its buttons submit nothing. */}
      {shippingOpen &&
        platform &&
        createPortal(
          <ShippingOptionsDialog
            collectionId={collectionId}
            platformId={platform.id}
            platformName={platform.name}
            defaultCurrency={platformCurrency || COMMON_CURRENCIES[0]}
            onClose={() => setShippingOpen(false)}
            onCountChange={setShippingOptionCount}
          />,
          document.body
        )}

      {templatesOpen &&
        createPortal(
          <ListingTemplatesDialog
            collectionId={collectionId}
            language={titleLanguage || null}
            templates={templates}
            descriptionFormat={usesFormat ? descriptionFormat : null}
            privateNote={usesPrivateNote}
            onCancel={() => setTemplatesOpen(false)}
            onSave={(next, format) => {
              setTemplates(next);
              setDescriptionFormat(format);
              setTemplatesOpen(false);
              announceChange();
            }}
          />,
          document.body
        )}
    </>
  );
}
