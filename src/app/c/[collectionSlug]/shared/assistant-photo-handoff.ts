"use client";

import { useSyncExternalStore } from "react";
import { parseColnectVariants, type ColnectPhotoAnswer } from "./colnect-photo-reads";

// The page half of the **Colnect photo handoff** (#3788): how "which picture does Colnect show for this
// stamp" crosses from a *Colnect* button into the Assistant, and how the answer comes back.
//
// The market handoff's contract (#2454) — a task as JSON in a hidden node, the answer as `data-*`
// attributes on that same node — with the node made for the one read and removed after it, since no
// part of the screen draws it.
//
// Mirrored by hand in `extension/src/core/colnect-photo-handoff.ts` — separate builds, no import path
// between them.

/** The element the extension looks for. Part of the contract. */
const PHOTO_ELEMENT_ID = "stamporama-assistant-colnect-photo";

/** Set on `<html>` by an Assistant that reads pictures. An older one is there but ignores the node, so
 *  its bare presence is not enough to ask on a hover. */
const CAPABLE_ATTRIBUTE = "data-stamporama-assistant-colnect-photo";

const STATE_ATTRIBUTE = "data-photo-state";
const REQUEST_ATTRIBUTE = "data-photo-request";
const MESSAGE_ATTRIBUTE = "data-photo-message";
const URL_ATTRIBUTE = "data-photo-url";
const VARIANTS_ATTRIBUTE = "data-photo-variants";

/** How long a read may go unanswered: a Colnect tab may take thirty seconds to open and ten more to
 *  take the script, and the Assistant gives the read itself twenty — so its own error comes first. */
const PHOTO_TIMEOUT_MS = 70_000;

const htmlListeners = new Set<() => void>();
let htmlObserver: MutationObserver | null = null;

/** One observer for the page, however many buttons ask: a list draws one on every row (#3818). */
function subscribeToHtml(onChange: () => void): () => void {
  htmlListeners.add(onChange);
  if (!htmlObserver) {
    htmlObserver = new MutationObserver(() => htmlListeners.forEach((listener) => listener()));
    htmlObserver.observe(document.documentElement, { attributes: true, attributeFilter: [CAPABLE_ATTRIBUTE] });
  }
  return () => {
    htmlListeners.delete(onChange);
    if (htmlListeners.size > 0) return;
    htmlObserver?.disconnect();
    htmlObserver = null;
  };
}

/** Whether the Assistant here reads Colnect's pictures. Watched, because the extension states it as its
 *  content script loads, which may be after this screen renders. */
export function useAssistantReadsColnectPhotos(): boolean {
  return useSyncExternalStore(
    subscribeToHtml,
    () => document.documentElement.hasAttribute(CAPABLE_ATTRIBUTE),
    () => false
  );
}

/** Ask the Assistant for one stamp's picture. Never rejects. One at a time: the reads' own rule
 *  (`colnect-photo-reads.ts`), and there is one node. */
export function askAssistantForColnectPhoto(colnectId: string): Promise<ColnectPhotoAnswer> {
  return new Promise((resolve) => {
    const requestId = crypto.randomUUID?.() ?? `photo-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    const el = document.createElement("div");
    el.id = PHOTO_ELEMENT_ID;
    el.hidden = true;
    el.textContent = JSON.stringify({ v: 1, requestId, task: { colnectId } });

    const finish = (answer: ColnectPhotoAnswer) => {
      observer.disconnect();
      clearTimeout(timer);
      el.remove();
      resolve(answer);
    };
    const observer = new MutationObserver(() => {
      if (el.getAttribute(REQUEST_ATTRIBUTE) !== requestId) return;
      const state = el.getAttribute(STATE_ATTRIBUTE);
      const message = el.getAttribute(MESSAGE_ATTRIBUTE) ?? "";
      if (state === "done") {
        finish({
          state: "done",
          imageUrl: el.getAttribute(URL_ATTRIBUTE),
          variants: parseColnectVariants(el.getAttribute(VARIANTS_ATTRIBUTE)),
        });
      }
      else if (state === "challenged") finish({ state: "challenged" });
      else if (state === "error") finish({ state: "error", message });
    });
    const timer = setTimeout(
      () => finish({ state: "error", message: "The Assistant did not answer." }),
      PHOTO_TIMEOUT_MS
    );
    observer.observe(el, { attributes: true, attributeFilter: [STATE_ATTRIBUTE] });
    document.body.appendChild(el);
  });
}
