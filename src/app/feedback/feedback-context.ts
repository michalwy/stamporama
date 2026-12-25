"use client";

import { FEEDBACK_ERRORS_MAX, type FeedbackContext } from "@/lib/feedback-rules";

// What rides along with a report (#2720): gathered in the browser as the dialog opens, so the person
// reporting does not have to describe their own machine. The dialog names every field here (`attached` in
// `feedback-labels.ts`, #3641) and shows its value (`feedback-sent-along.ts`, #3642): a new one is added
// to both and to the user guide.

/** The page's last few script errors. Kept from the moment this module loads — which is when a
 *  screen carrying the entry point is first drawn — so an error that happened before the dialog was
 *  opened is still there to send. */
const recentErrors: string[] = [];

function remember(line: string) {
  recentErrors.push(line);
  if (recentErrors.length > FEEDBACK_ERRORS_MAX) recentErrors.shift();
}

const globalForFeedback = globalThis as unknown as { stamporamaFeedbackListening?: boolean };

if (typeof window !== "undefined" && !globalForFeedback.stamporamaFeedbackListening) {
  globalForFeedback.stamporamaFeedbackListening = true;
  window.addEventListener("error", (event) => {
    remember(event.message || "Script error");
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason: unknown = event.reason;
    remember(`Unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`);
  });
}

export function collectFeedbackContext(): FeedbackContext {
  return {
    // The server replaces a share link's token before anything is stored (`redactRoute`).
    route: window.location.pathname + window.location.search,
    userAgent: navigator.userAgent,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    language: navigator.language,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "",
    theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
    recentErrors: [...recentErrors],
  };
}
