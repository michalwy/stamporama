import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import {
  AI_MODELS,
  DEFAULT_AI_MODEL,
  ESCALATION_MODEL,
  REPLACED_AI_MODELS,
  aiModel,
  aiModelLabel,
  currentAiModelId,
  formatCents,
  formatUsd,
  monthKeyUtc,
  monthStartUtc,
  nextMonthStartUtc,
  parseLimitUsd,
  requestCostMicroUsd,
  withinMonthlyLimit,
} from "../../src/lib/ai-suggestions/models";
import { classifyAiError } from "../../src/lib/ai-suggestions/provider-errors";
import { aiPageState, aiSwitchStatusText } from "../../src/lib/ai-suggestions/status-text";

// The figures the monthly limit is checked with (#3180; ADR-0089). The ledger is what stops the
// spending, so where it is wrong it must be wrong on the side of stopping early: these pin the
// prices, the rounding and the month the spend is summed over.

const usage = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  inputTokens: input,
  outputTokens: output,
  cacheReadTokens: cacheRead,
  cacheWriteTokens: cacheWrite,
});

describe("AI models offered (#3180)", () => {
  it("starts with Haiku 5.5, the owner's choice, and offers Sonnet 5.6 (#3439)", () => {
    assert.equal(DEFAULT_AI_MODEL, "claude-haiku-5-5");
    assert.deepEqual(
      AI_MODELS.map((m) => m.id),
      ["claude-haiku-5-5", "claude-sonnet-5-6"]
    );
  });

  it("reads a chosen Sonnet 5.5 as Sonnet 5.6, and keeps its own name and prices for what it did (#3439)", () => {
    assert.equal(currentAiModelId("claude-sonnet-5-5"), "claude-sonnet-5-6");
    assert.equal(currentAiModelId("claude-sonnet-5-6"), "claude-sonnet-5-6");
    assert.equal(currentAiModelId("claude-haiku-5-5"), "claude-haiku-5-5");
    assert.equal(currentAiModelId("claude-unknown"), null);
    assert.equal(aiModelLabel("claude-sonnet-5-5"), "Claude Sonnet 5.5");
    assert.equal(aiModelLabel("claude-unknown"), "claude-unknown");
    for (const old of REPLACED_AI_MODELS) assert.ok(AI_MODELS.some((m) => m.id === old.replacedBy), old.id);
  });

  it("asks Sonnet 5.6 for a second read (#3439)", () => {
    assert.equal(ESCALATION_MODEL, "claude-sonnet-5-6");
  });

  it("falls back to the default for an id it does not know", () => {
    assert.equal(aiModel("claude-unknown").id, DEFAULT_AI_MODEL);
  });
});

describe("the cost of a request (#3180)", () => {
  it("prices Haiku 5.5 at 0.10 / 0.50 USD per million tokens", () => {
    // 100K input + 100K output = 0.01 + 0.05 USD = 60,000 micro-dollars (a prompt of exactly 100K
    // is still the ordinary price).
    assert.equal(requestCostMicroUsd("claude-haiku-5-5", usage(100_000, 100_000)), 60_000);
  });

  it("prices cache reads and writes at their own rates", () => {
    // Haiku: reads 0.01, writes 0.125 per million.
    assert.equal(requestCostMicroUsd("claude-haiku-5-5", usage(0, 0, 100_000, 0)), 1000);
    assert.equal(requestCostMicroUsd("claude-haiku-5-5", usage(0, 0, 0, 100_000)), 12_500);
  });

  it("prices Sonnet 5.6 at 2 / 10 USD per million tokens, and Sonnet 5.5 as it was", () => {
    for (const id of ["claude-sonnet-5-6", "claude-sonnet-5-5"]) {
      assert.equal(requestCostMicroUsd(id, usage(1000, 100)), 2000 + 1000);
      assert.equal(requestCostMicroUsd(id, usage(0, 0, 100_000, 100_000)), 10_000 + 250_000);
    }
  });

  it("rounds up, so a call of a few tokens is never free in the ledger", () => {
    // 3 input tokens on Haiku = 0.3 micro-dollars.
    assert.equal(requestCostMicroUsd("claude-haiku-5-5", usage(3, 0)), 1);
    assert.equal(requestCostMicroUsd("claude-haiku-5-5", usage(0, 0)), 0);
  });

  it("bills a prompt over 100K tokens on Haiku at the long-prompt price", () => {
    // 200K input at 0.50 + 1000 output at 2.50 per million.
    assert.equal(requestCostMicroUsd("claude-haiku-5-5", usage(200_000, 1000)), 100_000 + 2500);
  });
});

describe("the month the spend is summed over (#3180)", () => {
  it("is the UTC calendar month", () => {
    const late = new Date("2026-12-31T23:30:00Z");
    assert.equal(monthStartUtc(late).toISOString(), "2026-12-01T00:00:00.000Z");
    assert.equal(nextMonthStartUtc(late).toISOString(), "2027-01-01T00:00:00.000Z");
    assert.equal(monthKeyUtc(late), "2026-12");
    assert.equal(monthKeyUtc(new Date("2027-01-01T00:00:00Z")), "2027-01");
  });
});

describe("the monthly limit (#3180)", () => {
  it("leaves room under the limit", () => {
    assert.equal(withinMonthlyLimit(4_999_999, 500), true);
  });

  it("counts reaching the limit as over it", () => {
    assert.equal(withinMonthlyLimit(5_000_000, 500), false);
    assert.equal(withinMonthlyLimit(5_000_001, 500), false);
  });

  it("allows nothing at a limit of zero", () => {
    assert.equal(withinMonthlyLimit(0, 0), false);
  });
});

describe("amounts on the page (#3180)", () => {
  it("parses a limit typed with a comma or a point", () => {
    assert.equal(parseLimitUsd("5"), 500);
    assert.equal(parseLimitUsd("5.00"), 500);
    assert.equal(parseLimitUsd(" 12,5 "), 1250);
    assert.equal(parseLimitUsd("0"), 0);
    assert.equal(parseLimitUsd("-1"), null);
    assert.equal(parseLimitUsd("five"), null);
    assert.equal(parseLimitUsd(""), null);
  });

  it("shows a spend in dollars, rounding a started cent up", () => {
    assert.equal(formatUsd(840_000), "0.84");
    assert.equal(formatUsd(1), "0.01");
    assert.equal(formatUsd(0), "0.00");
  });

  it("shows a tile's cost in cents", () => {
    assert.equal(formatCents(1000), "0.1 ¢");
    assert.equal(formatCents(20_000), "2 ¢");
    assert.equal(formatCents(100), "< 0.1 ¢");
  });
});

describe("what a failed provider call means (#3180)", () => {
  const headers = new Headers();

  it("reads a 401 or 403 as a refused key", () => {
    assert.equal(classifyAiError(new Anthropic.AuthenticationError(401, {}, "no", headers)).kind, "refused");
    assert.equal(classifyAiError(new Anthropic.PermissionDeniedError(403, {}, "no", headers)).kind, "refused");
  });

  it("reads a 402 as an account with no credit", () => {
    assert.equal(classifyAiError(new Anthropic.PaymentRequiredError(402, {}, "no", headers)).kind, "billing");
  });

  it("reads a busy, failing or unreachable provider as unavailable", () => {
    assert.equal(classifyAiError(new Anthropic.RateLimitError(429, {}, "slow", headers)).kind, "unavailable");
    assert.equal(classifyAiError(new Anthropic.InternalServerError(500, {}, "oops", headers)).kind, "unavailable");
    assert.equal(classifyAiError(new Anthropic.APIConnectionError({ message: "down" })).kind, "unavailable");
  });

  it("knows when a key that is asked too much may be asked again, where the provider says so (#3724)", () => {
    const now = Date.parse("2026-12-28T12:00:00Z");
    const until = (said?: string, status = 429) => {
      const saying = new Headers(said === undefined ? {} : { "retry-after": said });
      const error = status === 429 ? new Anthropic.RateLimitError(429, {}, "slow", saying) : new Anthropic.InternalServerError(status, {}, "busy", saying);
      const { retryAt } = classifyAiError(error, now);
      return retryAt && (retryAt.getTime() - now) / 1_000;
    };
    assert.equal(until("12"), 12);
    assert.equal(until("Mon, 28 Dec 2026 12:01:30 GMT"), 90);
    assert.equal(until("0"), 1, "never at once");
    assert.equal(until("86400"), 3_600, "nor much later than somebody would look again");
    assert.equal(until(), undefined, "the account's spending limit says nothing, and is no matter of waiting");
    assert.equal(until("soon"), undefined);
    assert.equal(until("12", 529), undefined, "a busy provider is not about this key");
  });

  it("reads anything else as a failed request, and never repeats the provider's text", () => {
    const failure = classifyAiError(new Anthropic.BadRequestError(400, {}, "secret detail", headers));
    assert.equal(failure.kind, "failed");
    assert.doesNotMatch(failure.message, /secret detail/);
    assert.equal(classifyAiError(new Error("boom")).kind, "failed");
  });
});

describe("what the settings page says (#3180)", () => {
  const base = {
    enabled: true,
    hasKey: true,
    keyProblem: null,
    monthlyLimitCents: 500,
    thisMonth: { spentMicroUsd: 840_000 },
  } as const;

  it("asks for a key when there is none, whatever else is set", () => {
    assert.equal(aiPageState({ ...base, hasKey: false }), "no_key");
    assert.equal(aiSwitchStatusText({ ...base, hasKey: false }), "Off until you add your own API key.");
  });

  it("says off, on, paused at the limit, and not working with the provider's reason", () => {
    assert.equal(aiSwitchStatusText({ ...base, enabled: false }), "Off.");
    assert.equal(aiSwitchStatusText(base), "On.");
    assert.equal(
      aiSwitchStatusText({ ...base, thisMonth: { spentMicroUsd: 5_000_000 } }),
      "Paused: this month's limit is reached."
    );
    assert.equal(
      aiSwitchStatusText({ ...base, keyProblem: "refused" }),
      "Not working: the provider refused the API key."
    );
    assert.equal(
      aiSwitchStatusText({ ...base, keyProblem: "billing" }),
      "Not working: the provider account has no credit left."
    );
  });
});
