import type { IconName } from "@/app/icons";

/**
 * The sidebar's one-button theme switch (#2778): the three modes the text switch offers, in the
 * order a click steps through them. Pure, so the order and the wording are unit-tested.
 */
export const THEME_CYCLE = [
  { value: "light", label: "Light", icon: "themeLight" },
  { value: "dark", label: "Dark", icon: "themeDark" },
  { value: "system", label: "Auto", icon: "themeAuto" },
] as const satisfies readonly { value: string; label: string; icon: IconName }[];

export type ThemeCycleEntry = (typeof THEME_CYCLE)[number];

/** The mode in force — an unknown or unset theme reads as Auto, `next-themes`' own default. */
export function currentThemeEntry(theme: string | undefined): ThemeCycleEntry {
  return THEME_CYCLE.find((entry) => entry.value === theme) ?? THEME_CYCLE[2];
}

/** The mode a click switches to. */
export function nextThemeEntry(theme: string | undefined): ThemeCycleEntry {
  const index = THEME_CYCLE.indexOf(currentThemeEntry(theme));
  return THEME_CYCLE[(index + 1) % THEME_CYCLE.length];
}

/** The button's name and hint: what is on now, and what a click does. */
export function themeCycleLabel(theme: string | undefined): string {
  return `Theme: ${currentThemeEntry(theme).label} (click for ${nextThemeEntry(theme).label})`;
}
