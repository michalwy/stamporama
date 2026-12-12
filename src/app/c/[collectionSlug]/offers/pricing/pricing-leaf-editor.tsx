"use client";

import { useState } from "react";
import {
  PRICING_FIGURES,
  PRICING_FIGURE_LABEL,
  type PriceRecipe,
  type PricingFigure,
  type PricingLeafNode,
} from "@/lib/pricing-strategy";
import {
  addPriceLimit,
  CHANGE_DIRECTION_LABEL,
  changeOfParts,
  changeParts,
  NEW_PRICE_CHANGE,
  priceChangeProblem,
  priceLimitChoices,
  removePriceLimit,
  typedDecimal,
  withChangeParts,
  withPriceBase,
  withPriceChange,
  type ChangeDirection,
  type ChangeUnit,
  type PriceLimitSide,
} from "@/lib/pricing-strategy-edit";
import { DecimalField, RemoveToken, TokenSelect } from "./pricing-controls";
import {
  KEYWORD,
  LINK_BUTTON,
  TOKEN_HEIGHT,
  TOKEN_LINE,
} from "./pricing-styles";

// What a rule does when it matches (#2952): build a price — a figure, changed or not, kept within
// others or not — or leave the offer as it is. The same editor draws the *otherwise* line.

const LEAF_TYPES = [
  { value: "price" as const, label: "Price" },
  { value: "keep" as const, label: "Leave the offer as it is" },
];

const DIRECTIONS = (
  Object.keys(CHANGE_DIRECTION_LABEL) as ChangeDirection[]
).map((direction) => ({
  value: direction,
  label: CHANGE_DIRECTION_LABEL[direction],
}));

const UNITS: { value: ChangeUnit; label: string }[] = [
  { value: "amount", label: "amount" },
  { value: "percent", label: "%" },
];

const LIMIT_WORD: Record<PriceLimitSide, string> = {
  notAbove: "not above",
  notBelow: "not below",
};

/** A limit's place in the *+ limit* dropdown: its side and its figure, as one value. */
type LimitChoice = `${PriceLimitSide}:${PricingFigure}`;

export function PricingLeafEditor({
  leaf,
  onType,
  onPrice,
}: {
  leaf: PricingLeafNode;
  onType: (type: PricingLeafNode["type"]) => void;
  onPrice: (change: (price: PriceRecipe) => PriceRecipe) => void;
}) {
  return (
    <div style={TOKEN_LINE}>
      <TokenSelect
        label="What the rule does"
        value={leaf.type}
        onChange={onType}
        choices={LEAF_TYPES}
      />
      {leaf.type === "price" && (
        <PriceTokens price={leaf.price} onPrice={onPrice} />
      )}
    </div>
  );
}

function PriceTokens({
  price,
  onPrice,
}: {
  price: PriceRecipe;
  onPrice: (change: (price: PriceRecipe) => PriceRecipe) => void;
}) {
  const change = price.change ?? null;
  // *+ limit* is a link like *+ change*: only once it is clicked does the choice of limit appear,
  // so nothing reads as already chosen (#3031).
  const [pickingLimit, setPickingLimit] = useState(false);
  const parts = change ? changeParts(change) : null;
  const limitGroups = (["notAbove", "notBelow"] as const)
    .map((side) => ({
      label: `Keep it ${LIMIT_WORD[side]}`,
      choices: priceLimitChoices(price, side).map((figure) => ({
        value: `${side}:${figure}` as LimitChoice,
        label: PRICING_FIGURE_LABEL[figure],
      })),
    }))
    .filter((group) => group.choices.length > 0);

  return (
    <>
      <TokenSelect
        label="The figure the price starts from"
        value={price.base}
        onChange={(base) => onPrice((p) => withPriceBase(p, base))}
        choices={PRICING_FIGURES.map((figure) => ({
          value: figure,
          label: PRICING_FIGURE_LABEL[figure],
        }))}
        figure
      />
      {change && parts ? (
        <>
          <TokenSelect
            label="How the figure is changed"
            value={parts.direction}
            onChange={(direction) =>
              onPrice((p) =>
                withPriceChange(
                  p,
                  withChangeParts(change, direction, parts.unit),
                ),
              )
            }
            choices={DIRECTIONS}
          />
          <DecimalField
            label={
              parts.unit === "amount"
                ? "The amount it is changed by"
                : "The percentage it is changed by"
            }
            kind={parts.unit === "amount" ? "amount" : "number"}
            value={change.value}
            // A value the parser would refuse — a cut of 100% — is not one the strategy can keep.
            parse={(text) => {
              const value = typedDecimal(text);
              if (value === null) return undefined;
              return priceChangeProblem(
                changeOfParts(parts.direction, parts.unit, value),
              ) === null
                ? value
                : undefined;
            }}
            onCommit={(value) =>
              onPrice((p) => withPriceChange(p, { ...change, value }))
            }
          />
          {parts.direction === "times" ? (
            <span
              style={{
                fontSize: "0.8125rem",
                color: "var(--color-text-secondary)",
              }}
            >
              %
            </span>
          ) : (
            <TokenSelect
              label="What the change is counted in"
              value={parts.unit}
              onChange={(unit) =>
                onPrice((p) =>
                  withPriceChange(
                    p,
                    withChangeParts(change, parts.direction, unit),
                  ),
                )
              }
              choices={UNITS}
            />
          )}
          <RemoveToken
            label="Remove the change"
            onRemove={() => onPrice((p) => withPriceChange(p, null))}
          />
        </>
      ) : (
        <button
          type="button"
          onClick={() => onPrice((p) => withPriceChange(p, NEW_PRICE_CHANGE))}
          style={LINK_BUTTON}
        >
          + change
        </button>
      )}
      {(["notAbove", "notBelow"] as const).flatMap((side) =>
        (price[side] ?? []).map((figure) => (
          <span
            key={`${side}:${figure}`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.25rem",
              height: TOKEN_HEIGHT,
              boxSizing: "border-box",
              padding: "0 0.25rem 0 0.5rem",
              border: "1px solid var(--color-border)",
              borderRadius: "0.375rem",
              background: "var(--color-bg-subtle)",
              fontSize: "0.8125rem",
              color: "var(--color-text-secondary)",
              whiteSpace: "nowrap",
            }}
          >
            <span style={KEYWORD}>{LIMIT_WORD[side]}</span>
            <span style={{ color: "var(--color-info)", fontWeight: 600 }}>
              {PRICING_FIGURE_LABEL[figure]}
            </span>
            <RemoveToken
              label={`Remove the limit ${LIMIT_WORD[side]} ${PRICING_FIGURE_LABEL[figure]}`}
              onRemove={() => onPrice((p) => removePriceLimit(p, side, figure))}
            />
          </span>
        )),
      )}
      {limitGroups.length > 0 &&
        (pickingLimit ? (
          <>
            <TokenSelect<LimitChoice | "">
              label="Add a limit to the price"
              value=""
              onChange={(choice) => {
                if (choice === "") return;
                const [side, figure] = choice.split(":") as [
                  PriceLimitSide,
                  PricingFigure,
                ];
                onPrice((p) => addPriceLimit(p, side, figure));
                setPickingLimit(false);
              }}
              choices={[{ value: "", label: "Choose a limit…" }]}
              groups={limitGroups}
            />
            <RemoveToken
              label="Do not add a limit"
              onRemove={() => setPickingLimit(false)}
            />
          </>
        ) : (
          <button
            type="button"
            onClick={() => setPickingLimit(true)}
            style={LINK_BUTTON}
          >
            + limit
          </button>
        ))}
    </>
  );
}
