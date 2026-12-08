import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buyerPaidCurrencyOf,
  buyerPaidInBase,
  buyerPaidInOtherCurrency,
  buyerPaidInSaleCurrency,
  buyerPaidRateMissing,
  storedBuyerPaidCurrency,
  type BuyerPaidSale,
} from "../../src/lib/sale-buyer-paid";
import { saleRateMissing } from "../../src/lib/sale-profit";
import { currencyChoices } from "../../src/lib/currencies";

// The total a buyer paid, in the currency it was paid in (#2888): an offer in EUR paid in PLN.

function sale(overrides: Partial<BuyerPaidSale> = {}): BuyerPaidSale {
  return {
    currency: "EUR",
    fxRateToBase: "4",
    buyerPaidTotal: "52.00",
    buyerPaidCurrency: null,
    buyerPaidFxRateToBase: null,
    ...overrides,
  };
}

const close = (actual: number | null, expected: number) => {
  assert.ok(actual != null && Math.abs(actual - expected) < 1e-9, `${actual} ≉ ${expected}`);
};

describe("buyer-paid currency (#2888)", () => {
  it("reads a total with no currency of its own as the sale's", () => {
    const s = sale({ buyerPaidTotal: "13.77" });
    assert.equal(buyerPaidCurrencyOf(s), "EUR");
    assert.equal(buyerPaidInOtherCurrency(s), false);
    close(buyerPaidInSaleCurrency(s, "PLN"), 13.77);
    // Converted at the sale's own rate.
    close(buyerPaidInBase(s, "PLN"), 55.08);
  });

  it("takes a total paid in the base as it is, and converts it to the sale's at the sale's rate", () => {
    const s = sale({ buyerPaidCurrency: "PLN" });
    assert.equal(buyerPaidInOtherCurrency(s), true);
    close(buyerPaidInBase(s, "PLN"), 52);
    close(buyerPaidInSaleCurrency(s, "PLN"), 13);
    assert.equal(buyerPaidRateMissing(s, "PLN"), false);
  });

  it("converts a third currency through its own frozen rate", () => {
    const s = sale({ buyerPaidTotal: "16.00", buyerPaidCurrency: "USD", buyerPaidFxRateToBase: "3.2" });
    close(buyerPaidInBase(s, "PLN"), 51.2);
    close(buyerPaidInSaleCurrency(s, "PLN"), 12.8);
  });

  it("converts into a sale in the base currency without the sale's rate", () => {
    const s = sale({ currency: "PLN", fxRateToBase: null, buyerPaidTotal: "13.00", buyerPaidCurrency: "EUR", buyerPaidFxRateToBase: "4" });
    close(buyerPaidInSaleCurrency(s, "PLN"), 52);
  });

  it("has no figure where a rate it needs is missing", () => {
    const noOwnRate = sale({ buyerPaidCurrency: "USD" });
    assert.equal(buyerPaidInBase(noOwnRate, "PLN"), null);
    assert.equal(buyerPaidInSaleCurrency(noOwnRate, "PLN"), null);
    assert.equal(buyerPaidRateMissing(noOwnRate, "PLN"), true);
    const noSaleRate = sale({ fxRateToBase: null, buyerPaidCurrency: "PLN" });
    assert.equal(buyerPaidInSaleCurrency(noSaleRate, "PLN"), null);
    assert.equal(buyerPaidRateMissing(noSaleRate, "PLN"), true);
  });

  it("has nothing to convert without a total", () => {
    const s = sale({ buyerPaidTotal: null, buyerPaidCurrency: "PLN" });
    assert.equal(buyerPaidInBase(s, "PLN"), null);
    assert.equal(buyerPaidInSaleCurrency(s, "PLN"), null);
    assert.equal(buyerPaidInOtherCurrency(s), false);
    assert.equal(buyerPaidRateMissing(s, "PLN"), false);
  });

  it("stores the sale's own currency, or none named, as null", () => {
    assert.equal(storedBuyerPaidCurrency("EUR", "EUR"), null);
    assert.equal(storedBuyerPaidCurrency("", "EUR"), null);
    assert.equal(storedBuyerPaidCurrency(null, "EUR"), null);
    assert.equal(storedBuyerPaidCurrency(" pln ", "EUR"), "PLN");
  });

  it("leaves a sale with no base figure when the total's own rate is missing", () => {
    const base = {
      baseCurrency: "PLN",
      currency: "EUR",
      fxRateToBase: "4",
      shippingCost: null,
      shippingCurrency: null,
      shippingFxRateToBase: null,
    };
    assert.equal(saleRateMissing({ ...base, buyerPaidTotal: "16.00", buyerPaidCurrency: "USD" }), true);
    assert.equal(
      saleRateMissing({ ...base, buyerPaidTotal: "16.00", buyerPaidCurrency: "USD", buyerPaidFxRateToBase: "3.2" }),
      false
    );
    // Paid in the base: no rate is needed.
    assert.equal(saleRateMissing({ ...base, buyerPaidTotal: "52.00", buyerPaidCurrency: "PLN" }), false);
    assert.equal(saleRateMissing(base), false);
  });

  it("offers the sale's currency first, then the base, then the rest, each once", () => {
    const choices = currencyChoices("EUR", "PLN", "PLN");
    assert.deepEqual(choices.slice(0, 2), ["EUR", "PLN"]);
    assert.equal(new Set(choices).size, choices.length);
    assert.ok(choices.includes("USD"));
    assert.ok(currencyChoices("EUR", "PLN", "XYZ").includes("XYZ"));
  });
});
