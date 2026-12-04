import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  THEME_CYCLE,
  currentThemeEntry,
  nextThemeEntry,
  themeCycleLabel,
} from "../../src/app/c/[collectionSlug]/theme-cycle";

// The sidebar's one-button theme switch (#2778).

describe("theme cycle button (#2778)", () => {
  it("steps Light → Dark → Auto → Light", () => {
    assert.equal(nextThemeEntry("light").value, "dark");
    assert.equal(nextThemeEntry("dark").value, "system");
    assert.equal(nextThemeEntry("system").value, "light");
  });

  it("reads an unset or unknown theme as Auto", () => {
    assert.equal(currentThemeEntry(undefined).value, "system");
    assert.equal(currentThemeEntry("sepia").value, "system");
    assert.equal(nextThemeEntry(undefined).value, "light");
  });

  it("draws a different icon for each mode", () => {
    assert.equal(new Set(THEME_CYCLE.map((entry) => entry.icon)).size, THEME_CYCLE.length);
  });

  it("names the mode in force and the one a click switches to", () => {
    assert.equal(themeCycleLabel("dark"), "Theme: Dark (click for Auto)");
    assert.equal(themeCycleLabel("system"), "Theme: Auto (click for Light)");
  });
});
