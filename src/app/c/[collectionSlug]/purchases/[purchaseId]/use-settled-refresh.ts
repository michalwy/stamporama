"use client";

import { useEffect, useRef, useState } from "react";
import { createSettledRefresh, type PostponedRefresh, type SettledRefresh } from "./settled-refresh";

/**
 * The page behind the identification windows, read again once they have all been closed for a moment
 * (#3758; `settled-refresh.ts`). `busy` is whether one is open. Leaving the page earlier hands what was
 * still waiting to `onLeave`, so that nothing left stale is met on the way back.
 */
export function useSettledRefresh(
  busy: boolean,
  onSettled: (refresh: PostponedRefresh) => void,
  onLeave: (refresh: PostponedRefresh) => void
): SettledRefresh["request"] {
  const [settled] = useState(() => createSettledRefresh());
  const leave = useRef(onLeave);
  useEffect(() => {
    settled.onSettled(onSettled);
    leave.current = onLeave;
  });
  useEffect(() => settled.setBusy(busy), [settled, busy]);
  useEffect(
    () => () => {
      const left = settled.take();
      if (left) leave.current(left);
    },
    [settled]
  );
  return settled.request;
}
