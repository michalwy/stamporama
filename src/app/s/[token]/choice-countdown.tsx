"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/app/icons";
import { formatSaleChoiceCountdown } from "@/lib/sale-share-rules";
import type { SaleShareLabels } from "@/lib/sale-share-labels";

// **How long the buyer has left** (#2886). Shown while the choice is open and the seller gave the
// link an expiry: the closing date and time, and a clock counting down to it every second.
//
// When it reaches zero the page asks the server for itself again (`router.refresh()`), and the
// server, which reads the expiry on every request, draws the page closed: the locked banner, the
// picks read-only, no radios. The clock is only the announcement; the server is what refuses a
// pick that arrives after the moment, whatever this component still shows.
//
// The first render uses the server's clock and UTC, so the server's HTML and the browser's first
// render agree; once hydrated the buyer's own clock and time zone take over. Both are read through
// `useSyncExternalStore` with a server snapshot, the app's way of telling the two renders apart
// without a state flipped in an effect (`toast-provider.tsx`).

/** The browser's clock, ticked once a second while a countdown is on the page. Cached between ticks,
 *  because `useSyncExternalStore` needs the same value back until something has changed. */
let clock = 0;
function subscribeClock(onTick: () => void): () => void {
  const timer = window.setInterval(() => {
    clock = Date.now();
    onTick();
  }, 1000);
  return () => window.clearInterval(timer);
}
function readClock(): number {
  if (clock === 0) clock = Date.now();
  return clock;
}
function subscribeNever(): () => void {
  return () => {};
}

export function ChoiceCountdown({
  closesAt,
  serverNow,
  language,
  labels,
}: {
  /** ISO time the choice closes. */
  closesAt: string;
  /** The server's clock when it drew the page, in ms. */
  serverNow: number;
  language: string;
  labels: SaleShareLabels;
}) {
  const router = useRouter();
  const closes = Date.parse(closesAt);
  const now = useSyncExternalStore(subscribeClock, readClock, () => serverNow);
  const local = useSyncExternalStore(subscribeNever, () => true, () => false);
  const left = closes - now;

  // The moment the clock runs out, the server draws the closed page. Asked again every few seconds
  // while this is still on screen, in case the server's clock is a moment behind the browser's and
  // drew the page open once more.
  const runOut = left <= 0;
  useEffect(() => {
    if (!runOut) return;
    router.refresh();
    const retry = window.setInterval(() => router.refresh(), 5000);
    return () => window.clearInterval(retry);
  }, [runOut, router]);

  // The day and the time apart, joined by a comma (*10 grudnia 2026, 15:00*, #2910): run together, as
  // `dateStyle` + `timeStyle` give them in several languages, the time reads like part of the date.
  const zone = local ? {} : { timeZone: "UTC" };
  const date = `${new Intl.DateTimeFormat(language, { dateStyle: "long", ...zone }).format(
    new Date(closes)
  )}, ${new Intl.DateTimeFormat(language, { timeStyle: "short", ...zone }).format(new Date(closes))}`;

  return (
    <div className="ss-countdown" role="timer" aria-live="off">
      <Icon name="deadline" size="lg" color="var(--color-info)" style={{ marginTop: "0.1rem" }} />
      <div>
        <p className="ss-countdown-title">{labels.countdownTitle}</p>
        <p className="ss-countdown-clock">{formatSaleChoiceCountdown(left, language)}</p>
        <p className="ss-countdown-text">{labels.countdownCloses.replace("{date}", date)}</p>
      </div>
    </div>
  );
}
