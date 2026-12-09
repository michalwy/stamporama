"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { LocationData } from "@/lib/locations";
import type { RefCardTemplateData } from "@/lib/ref-card-templates";
import { MAX_REF_CARDS } from "@/lib/location-ref";
import { flattenLocationTree } from "@/app/c/[collectionSlug]/shared/location-helpers";
import {
  LS_LAST_REF_CARD_TEMPLATE,
  readLast,
  writeLast,
} from "@/app/c/[collectionSlug]/shared/add-copy-defaults";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";

const FIELD: React.CSSProperties = {
  padding: "0.3125rem 0.5rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

/** How long a typed value waits for the next keystroke before the sheet re-renders with it. */
const TYPING_DEBOUNCE_MS = 400;

const LABEL: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--color-text-muted)",
};

/**
 * Screen-only controls for the blank ref-card sheet (#565): which location the strip is for, the ref
 * it starts at, and how many cards to print. They rewrite the URL rather than hold state, so the
 * sheet stays a plain server render (the packing list's rule, #330) and a strip can be bookmarked
 * or reprinted from history exactly as it came out.
 *
 * Changing the **location** deliberately drops the start ref: the counter belongs to the location,
 * so carrying `A147` over to another box would suggest a strip that box knows nothing about.
 *
 * The **card format** (#569) is remembered per collection the way the add-copy defaults are — a
 * collector prints onto one kind of stationery, so the last one used leads the next strip. It is
 * remembered in the browser and *carried into the URL*, never applied behind the sheet's back: the
 * page is a plain server render, and what it printed has to be readable off the address it printed
 * from.
 *
 * There is **no Update button** (#2941): a pick (location, print mode, card format) applies at once,
 * and a typed value (start ref, card count, page range) applies once typing pauses for
 * {@link TYPING_DEBOUNCE_MS} — or at once on Enter — so the preview follows the controls without
 * reloading the sheet on every keystroke.
 */
export function RefCardsControls({
  collectionSlug,
  collectionId,
  locations,
  locationId,
  start,
  count,
  templates,
  templateId,
  stockbook,
}: {
  collectionSlug: string;
  collectionId: string;
  locations: LocationData[];
  locationId: string;
  start: string;
  count: number;
  templates: RefCardTemplateData[];
  /** What the sheet actually rendered with — the URL's template when it names one, else the first. */
  templateId: string;
  /** Set when the location numbers by a stockbook scheme (#2928): the sheet then offers its two modes,
   *  the next free strips (the default) and whole pages. Null for the running counter. */
  stockbook: { name: string | null; mode: "free" | "pages"; fromPage: number; toPage: number } | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [draftStart, setDraftStart] = useState(start);
  const [draftCount, setDraftCount] = useState(String(count));
  const [draftFromPage, setDraftFromPage] = useState(String(stockbook?.fromPage ?? 1));
  const [draftToPage, setDraftToPage] = useState(String(stockbook?.toPage ?? 1));
  const pagesMode = stockbook?.mode === "pages";

  // A location change drops the start ref, and the server answers with that location's own next
  // free ref — which the field then shows, so the collector sees where the strip starts.
  const [shownLocationId, setShownLocationId] = useState(locationId);
  if (shownLocationId !== locationId) {
    setShownLocationId(locationId);
    setDraftStart(start);
  }

  function go(next: {
    locationId?: string;
    start?: string;
    count?: string;
    templateId?: string;
    mode?: "free" | "pages";
  }) {
    const sp = new URLSearchParams();
    const loc = next.locationId ?? locationId;
    if (loc) sp.set("locationId", loc);
    const s = next.start ?? draftStart;
    if (s.trim()) sp.set("start", s.trim());
    sp.set("count", next.count ?? draftCount);
    const tpl = next.templateId ?? templateId;
    if (tpl) sp.set("templateId", tpl);
    // A stockbook's page range rides along only in its *Pages* mode, and a location change drops the
    // mode with the start ref: what fits one stockbook means nothing for the next.
    const mode = next.mode ?? (next.locationId !== undefined ? "free" : stockbook?.mode);
    if (mode === "pages") {
      sp.set("mode", "pages");
      sp.set("fromPage", draftFromPage);
      sp.set("toPage", draftToPage);
    }
    router.replace(`/c/${collectionSlug}/locations/ref-cards?${sp.toString()}`);
  }

  // Once, on arrival: if the address does not name a format, the one last printed on takes over.
  // A remembered id that no longer exists is ignored — `readAddCopyDefaults`' rule for a deleted
  // condition or location, and the same reason: the dictionary is the authority, the memory is a
  // convenience.
  const applied = useRef(false);
  useEffect(() => {
    if (applied.current) return;
    applied.current = true;
    // An address that names a format is the collector's own choice — a bookmarked or reprinted
    // strip states what it was printed on, and a memory must not overrule it.
    if (searchParams.get("templateId")) return;
    const remembered = readLast(LS_LAST_REF_CARD_TEMPLATE, collectionId);
    if (!remembered || remembered === templateId) return;
    if (!templates.some((t) => t.id === remembered)) return;
    go({ templateId: remembered });
    // Mount only: this is the arrival default, and re-running it would undo an explicit pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A typed value applies once typing pauses. Only a value that differs from what the sheet already
  // shows navigates, and an empty or unreadable number waits for the collector to finish typing.
  const fromPageProp = String(stockbook?.fromPage ?? 1);
  const toPageProp = String(stockbook?.toPage ?? 1);
  const typed = pagesMode
    ? draftFromPage !== fromPageProp || draftToPage !== toPageProp
    : draftStart.trim() !== start || draftCount !== String(count);
  const typedValid = pagesMode
    ? isWholeNumber(draftFromPage) && isWholeNumber(draftToPage)
    : isWholeNumber(draftCount);
  useEffect(() => {
    if (!typed || !typedValid) return;
    const timer = setTimeout(() => go({}), TYPING_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // `go` reads the drafts this effect is keyed on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftStart, draftCount, draftFromPage, draftToPage, typed, typedValid]);

  function chooseTemplate(id: string) {
    writeLast(LS_LAST_REF_CARD_TEMPLATE, collectionId, id);
    go({ templateId: id });
  }

  return (
    <form
      className="no-print"
      onSubmit={(e) => {
        e.preventDefault();
        // Enter applies a typed value without waiting for the pause.
        if (typedValid) go({});
      }}
      style={{ display: "flex", alignItems: "flex-end", gap: "0.75rem", flexWrap: "wrap" }}
    >
      <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
        <span style={LABEL}>Location</span>
        <select
          value={locationId}
          onChange={(e) => {
            setDraftStart("");
            go({ locationId: e.target.value, start: "" });
          }}
          style={{ ...FIELD, minWidth: "14rem" }}
        >
          <option value="">— Choose a location</option>
          {flattenLocationTree(locations).map(({ location, depth }) => (
            <option
              key={location.id}
              value={location.id}
              // A grouping node holds no copies, so it has no ref counter to continue.
              disabled={!location.assignable}
            >
              {"  ".repeat(depth)}
              {location.name}
            </option>
          ))}
        </select>
      </label>

      {/* A stockbook prints either its next free strips or whole pages (#2928). */}
      {stockbook && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
          <span style={LABEL}>Print</span>
          <div
            role="group"
            aria-label="What to print"
            style={{
              display: "inline-flex",
              border: "1px solid var(--color-border-strong)",
              borderRadius: "0.375rem",
              overflow: "hidden",
            }}
          >
            {(["free", "pages"] as const).map((m) => {
              const on = (stockbook.mode === "pages") === (m === "pages");
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={on}
                  onClick={() => go({ mode: m })}
                  style={{
                    padding: "0.3125rem 0.625rem",
                    fontSize: "0.8125rem",
                    border: "none",
                    borderLeft: m === "pages" ? "1px solid var(--color-border-strong)" : "none",
                    background: on ? "var(--color-action-primary)" : "var(--color-bg-elevated)",
                    color: on ? "#fff" : "var(--color-text-primary)",
                    fontWeight: on ? 600 : 400,
                    cursor: "pointer",
                  }}
                >
                  {m === "free" ? "Next free strips" : "Pages"}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {pagesMode ? (
        <>
          <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
            <span style={LABEL}>From page</span>
            <input
              type="number"
              min={1}
              value={draftFromPage}
              onChange={(e) => setDraftFromPage(e.target.value)}
              style={{ ...FIELD, width: "5rem" }}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
            <span style={LABEL}>To page</span>
            <input
              type="number"
              min={1}
              value={draftToPage}
              onChange={(e) => setDraftToPage(e.target.value)}
              style={{ ...FIELD, width: "5rem" }}
            />
          </label>
        </>
      ) : (
        <>
        <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
          <span style={LABEL}>Start at</span>
          <TextInput
            value={draftStart}
            onChange={(e) => setDraftStart(e.target.value)}
            placeholder="A147"
            style={{ ...FIELD, width: "7rem", fontVariantNumeric: "tabular-nums" }}
          />
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
          <span style={LABEL}>Cards</span>
          <input
            type="number"
            min={1}
            max={MAX_REF_CARDS}
            value={draftCount}
            onChange={(e) => setDraftCount(e.target.value)}
            style={{ ...FIELD, width: "5rem" }}
          />
        </label>
        </>
      )}

      {/* With no template in the collection the sheet prints its built-in card, so the picker has
          nothing to offer and says where formats come from instead. */}
      {templates.length > 0 ? (
        <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
          <span style={LABEL}>Card format</span>
          <select
            value={templateId}
            onChange={(e) => chooseTemplate(e.target.value)}
            style={{ ...FIELD, minWidth: "11rem" }}
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.cardWidthMm} × {t.cardHeightMm} mm)
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", paddingBottom: "0.4rem" }}>
          Printing the built-in card. Add your own sizes in Settings → Ref card templates.
        </span>
      )}

      {/* Not a button anyone sees: a form with several typed fields submits on Enter only when it
          has a submit button, and Enter is the way to apply a value without waiting. */}
      <button type="submit" hidden aria-hidden tabIndex={-1} />

      {stockbook && (
        <p style={{ flexBasis: "100%", margin: 0, fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          {pagesMode
            ? `Every strip of the pages, in use or not — up to ${MAX_REF_CARDS} cards a sheet.`
            : "Strips that already hold copies are skipped. Start at is the first free strip; type another to start later."}
        </p>
      )}
    </form>
  );
}

/** A whole number from 1 — what the count and page fields accept before the sheet re-renders. */
function isWholeNumber(raw: string): boolean {
  return /^\d+$/.test(raw.trim()) && parseInt(raw, 10) >= 1;
}
