"use client";

import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";
import { Icon } from "@/app/icons";
import { Tooltip, type TooltipPlacement } from "./shared/tooltip";
import { railIconButtonStyle } from "./sidebar-rail-style";
import { currentThemeEntry, nextThemeEntry, themeCycleLabel } from "./theme-cycle";

const subscribe = () => () => {};
const getSnapshot = () => true;
const getServerSnapshot = () => false;

/**
 * The sidebar's theme switch as one icon button (#2778): it shows the mode in force and steps
 * Light → Dark → Auto on a click. The theme is only known in the browser, so until the client has
 * mounted it draws an empty slot of the same size rather than a guess that would flash.
 */
export function ThemeCycleButton({ placement, size }: { placement: TooltipPlacement; size?: string }) {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const style = railIconButtonStyle(false, size);

  if (!mounted) return <span aria-hidden style={{ ...style, cursor: "default" }} />;

  const label = themeCycleLabel(theme);
  return (
    <Tooltip content={label} placement={placement}>
      <button type="button" aria-label={label} onClick={() => setTheme(nextThemeEntry(theme).value)} style={style}>
        <Icon name={currentThemeEntry(theme).icon} />
      </button>
    </Tooltip>
  );
}
