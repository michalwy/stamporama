import { AI_KEY_PROBLEM_TEXT, type AiKeyProblem } from "./models";

/**
 * What the settings page says about the switch and the key (#3180), as pure functions of the
 * status, so the page's states — no key, saved, refused, paused — are tested without rendering it.
 */

export interface AiStatusFacts {
  enabled: boolean;
  hasKey: boolean;
  keyProblem: AiKeyProblem | null;
  monthlyLimitCents: number;
  thisMonth: { spentMicroUsd: number };
}

export type AiPageState = "no_key" | "off" | "on" | "paused" | "not_working";

export function aiPageState(s: AiStatusFacts): AiPageState {
  if (!s.hasKey) return "no_key";
  if (!s.enabled) return "off";
  if (s.keyProblem) return "not_working";
  if (s.thisMonth.spentMicroUsd >= s.monthlyLimitCents * 10_000) return "paused";
  return "on";
}

/** The line under the switch. */
export function aiSwitchStatusText(s: AiStatusFacts): string {
  switch (aiPageState(s)) {
    case "no_key":
      return "Off until you add your own API key.";
    case "off":
      return "Off.";
    case "not_working":
      return `Not working: ${AI_KEY_PROBLEM_TEXT[s.keyProblem!]}.`;
    case "paused":
      return "Paused: this month's limit is reached.";
    case "on":
      return "On.";
  }
}
