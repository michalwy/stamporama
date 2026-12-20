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

/** A month's hit rate (#3182) as the page prints it, or null when no tile read that month has been
 *  identified yet. Percentages are whole, rounded. */
export interface AiHitRate {
  identified: number;
  firstRight: number;
  onList: number;
  firstPct: string;
  onListPct: string;
}

export function aiHitRate(m: { identified: number; firstRight: number; onList: number }): AiHitRate | null {
  if (m.identified <= 0) return null;
  const pct = (n: number) => `${Math.round((100 * n) / m.identified)}%`;
  return { ...m, firstPct: pct(m.firstRight), onListPct: pct(m.onList) };
}

/** The middle of a month's read times (#3191), in whole milliseconds; null for none. */
export function medianMs(durations: readonly number[]): number | null {
  if (durations.length === 0) return null;
  const sorted = [...durations].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

/** A month's typical read as the page prints it (#3191): `a read takes about 6.4 s`, whole seconds
 *  from ten up; null before any read's time was kept. */
export function aiTypicalReadText(ms: number | null): string | null {
  if (ms === null) return null;
  const s = ms / 1000;
  return `a read takes about ${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
}

/** A month's second reads by Sonnet (#3272) as the usage line prints it — `3 second reads by Sonnet
 *  (0.08 USD)` — or null for none. */
export function aiEscalationText(m: { escalations: number; escalationMicroUsd: number }): string | null {
  if (m.escalations <= 0) return null;
  const usd = (Math.ceil(m.escalationMicroUsd / 10_000) / 100).toFixed(2);
  return `${m.escalations} second ${m.escalations === 1 ? "read" : "reads"} by Sonnet (${usd} USD)`;
}

/** The flag precision (#3427): of the red frames the collector answered, how many were a real
 *  mistake (the mark changed) and how many *Mark is right*. Null before any was answered. */
export function conditionPrecision(m: { conditionChanged: number; conditionKept: number }): {
  answered: number;
  changed: number;
  kept: number;
  rightPct: string;
} | null {
  const answered = m.conditionChanged + m.conditionKept;
  if (answered <= 0) return null;
  return {
    answered,
    changed: m.conditionChanged,
    kept: m.conditionKept,
    rightPct: `${Math.round((100 * m.conditionChanged) / answered)}%`,
  };
}

/** The month's condition checks as the page prints them: `412 tiles checked · 0.27 USD`; null
 *  before any. */
export function conditionChecksText(m: { conditionTiles: number; conditionMicroUsd: number }): string | null {
  if (m.conditionTiles <= 0 && m.conditionMicroUsd <= 0) return null;
  const usd = (Math.ceil(m.conditionMicroUsd / 10_000) / 100).toFixed(2);
  return `${m.conditionTiles} ${m.conditionTiles === 1 ? "tile" : "tiles"} checked · ${usd} USD`;
}
