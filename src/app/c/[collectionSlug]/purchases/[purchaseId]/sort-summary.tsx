"use client";

import { Fragment, useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { PhotoLightbox, type ViewablePhoto } from "@/app/photo-viewer";
import { countUnderRef, type LocationRefUsage } from "@/lib/location-ref";
import type { LocationData } from "@/lib/locations";
import { parseStoredSortMode, summarizeSortLog, type SortSummary, type SortSummaryRef } from "@/lib/sort-mode";
import { locationRefUsageQueryOptions } from "@/app/c/[collectionSlug]/shared/location-ref-usage-query";
import { usePersistedCollectionValue } from "@/app/c/[collectionSlug]/shared/use-persisted-collection-value";
import { PrintButton } from "@/app/c/[collectionSlug]/shared/print-button";
import { photoFullUrl, photoThumbUrl } from "@/app/c/[collectionSlug]/inventory/photo-thumb";

/** Where Sort mode keeps an order's session, its log included (#3024, #3026). */
export function sortModeNamespace(purchaseId: string): string {
  return `sort-mode:${purchaseId}`;
}

/** What every ref of the session's locations holds **now** (#3026) — read afresh, like the Store
 *  fields read it, since that is the figure the strip is counted against. Keyed by location; a
 *  location still being read is absent. */
export function useSortRefTotals(
  collectionId: string,
  locationIds: readonly string[]
): Map<string, LocationRefUsage> {
  const results = useQueries({
    queries: locationIds.map((id) => locationRefUsageQueryOptions(collectionId, id)),
  });
  const out = new Map<string, LocationRefUsage>();
  results.forEach((r, i) => {
    if (r.data) out.set(locationIds[i], r.data);
  });
  return out;
}

function locationTitle(locations: readonly LocationData[], id: string): { name: string; code: string } {
  const loc = locations.find((l) => l.id === id);
  return loc ? { name: loc.name, code: loc.fullCode } : { name: "A location since removed", code: "" };
}

function onTheRef(totals: Map<string, LocationRefUsage>, locationId: string, ref: string): number | null {
  if (!ref) return null;
  const usage = totals.get(locationId);
  return usage ? countUnderRef(usage.refs, ref) : null;
}

/** *12 Dec, 00:41* — in the collector's own zone. */
function formatWhen(iso: string | null, withYear = false): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
  });
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

const NUM: React.CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums", width: "7rem" };
const TH: React.CSSProperties = {
  textAlign: "left",
  fontWeight: 500,
  fontSize: "0.6875rem",
  textTransform: "uppercase",
  letterSpacing: "0.03em",
  color: "var(--color-text-muted)",
  padding: "0.375rem 0.75rem",
  borderBottom: "1px solid var(--color-border)",
};
const TD: React.CSSProperties = { padding: "0.4375rem 0.75rem", borderBottom: "1px solid var(--color-border)" };
const MONO: React.CSSProperties = { fontFamily: "var(--font-mono, ui-monospace, monospace)" };

/**
 * The **session summary** inside Sort mode (#3026): where this session's stamps went, for counting
 * the strips straight after sorting. One block per location, one row per ref, with what this
 * session put on it and what the ref holds now — the figure a count of the strip must match. Under
 * each ref, on demand, the **thumbnails** of the stamps put on it, each enlarged with a click (the
 * owner, 2026-12-12: pictures, not a list of numbers).
 */
export function SortSummaryPanel({
  collectionId,
  summary,
  locations,
}: {
  collectionId: string;
  summary: SortSummary;
  locations: readonly LocationData[];
}) {
  const locationIds = useMemo(() => summary.locations.map((l) => l.locationId), [summary]);
  const totals = useSortRefTotals(collectionId, locationIds);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [viewing, setViewing] = useState<{ photos: ViewablePhoto[]; index: number } | null>(null);

  function toggle(key: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function view(row: SortSummaryRef, index: number) {
    const photos = row.copies
      .filter((c) => c.photoId)
      .map((c) => ({ key: c.id, src: photoFullUrl(collectionId, c.photoId!), label: row.ref || "No ref" }));
    setViewing({ photos, index });
  }

  if (summary.count === 0) {
    return (
      <p style={{ margin: 0, padding: "1.5rem", color: "var(--color-text-muted)" }}>
        Nothing has been stored in this session yet.
      </p>
    );
  }

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "1rem 1.5rem", display: "flex", flexDirection: "column", gap: "0.875rem" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: "0.75rem" }}>
        <h3 style={{ margin: 0, fontSize: "1rem" }}>This session</h3>
        <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          since {formatWhen(summary.startedAt)} · {plural(summary.stores, "Store", "Stores")}
        </span>
      </div>
      <div style={{ display: "flex", gap: "2rem" }}>
        <Figure value={summary.count} label={summary.count === 1 ? "stamp stored" : "stamps stored"} />
        <Figure value={summary.refCount} label={summary.refCount === 1 ? "ref" : "refs"} />
        <Figure value={summary.locations.length} label={summary.locations.length === 1 ? "location" : "locations"} />
      </div>

      {summary.locations.map((loc) => {
        const title = locationTitle(locations, loc.locationId);
        return (
          <section
            key={loc.locationId}
            style={{ border: "1px solid var(--color-border)", borderRadius: "0.5rem" }}
          >
            <header
              style={{
                display: "flex",
                justifyContent: "space-between",
                padding: "0.5rem 0.75rem",
                background: "var(--color-bg-subtle)",
                borderRadius: "0.5rem 0.5rem 0 0",
                fontWeight: 600,
              }}
            >
              <span>
                {title.name}
                {title.code && (
                  <span style={{ ...MONO, fontWeight: 400, color: "var(--color-text-muted)" }}> · {title.code}</span>
                )}
              </span>
              <span style={{ fontWeight: 400, fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
                {plural(loc.count, "stamp", "stamps")}
              </span>
            </header>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
              <thead>
                <tr>
                  <th style={TH}>Ref</th>
                  <th style={{ ...TH, ...NUM }}>Stored now</th>
                  <th style={{ ...TH, ...NUM }}>On the ref</th>
                  <th style={TH} />
                </tr>
              </thead>
              <tbody>
                {loc.refs.map((row) => {
                  const key = `${loc.locationId}\u0000${row.ref}`;
                  const now = onTheRef(totals, loc.locationId, row.ref);
                  const before = now !== null ? now - row.copies.length : 0;
                  const isOpen = open.has(key);
                  return (
                    <Fragment key={key}>
                      <tr>
                        <td style={{ ...TD, ...MONO }}>{row.ref || <em style={{ fontFamily: "inherit" }}>No ref</em>}</td>
                        <td style={{ ...TD, ...NUM }}>{row.copies.length}</td>
                        <td
                          style={{
                            ...TD,
                            ...NUM,
                            color: now !== null && now !== row.copies.length ? "var(--color-warning)" : undefined,
                          }}
                        >
                          {!row.ref ? "—" : now === null ? "…" : now}
                        </td>
                        <td style={TD}>
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={() => toggle(key)}
                            style={{
                              border: "none",
                              background: "none",
                              padding: 0,
                              cursor: "pointer",
                              color: "var(--color-text-muted)",
                              fontSize: "0.8125rem",
                            }}
                          >
                            {isOpen ? "▾" : "▸"} thumbnails
                            {before > 0 && ` · ${before} ${before === 1 ? "was" : "were"} there before`}
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td colSpan={4} style={{ ...TD, padding: "0.5rem 0.75rem 0.75rem 2rem" }}>
                            <Thumbnails
                              collectionId={collectionId}
                              row={row}
                              height="4rem"
                              onView={(i) => view(row, i)}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </section>
        );
      })}
      <p style={{ margin: 0, fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
        <em>On the ref</em> is read now from the collection: everything that sits on that ref, also from
        earlier sessions — what you will count on the strip.
      </p>
      {viewing && viewing.photos.length > 0 && (
        <PhotoLightbox
          photos={viewing.photos}
          index={viewing.index}
          onIndex={(index) => setViewing({ ...viewing, index })}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

function Figure({ value, label }: { value: number; label: string }) {
  return (
    <div>
      <div style={{ fontSize: "1.375rem", fontWeight: 700, color: "var(--color-text-primary)" }}>{value}</div>
      <div style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>{label}</div>
    </div>
  );
}

/** The stamps put on one ref, as pictures. With `onView`, a click enlarges one (index among the
 *  copies that have a photo); without, they are only shown — the printed sheet. */
function Thumbnails({
  collectionId,
  row,
  height,
  onView,
}: {
  collectionId: string;
  row: SortSummaryRef;
  height: string;
  onView?: (index: number) => void;
}) {
  // Each pictured copy's place among the pictured ones — the lightbox shows only those.
  const photoIndex = new Map(row.copies.filter((c) => c.photoId).map((c, i) => [c.id, i]));
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem" }}>
      {row.copies.map((c) => {
        if (!c.photoId) {
          return (
            <span
              key={c.id}
              style={{
                height,
                aspectRatio: "1",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "0.625rem",
                color: "var(--color-text-muted)",
                border: "1px dashed var(--color-border)",
                borderRadius: "0.25rem",
              }}
            >
              No photo
            </span>
          );
        }
        const index = photoIndex.get(c.id) ?? 0;
        // eslint-disable-next-line @next/next/no-img-element
        const img = <img src={photoThumbUrl(collectionId, c.photoId)} alt="" style={{ height, display: "block", borderRadius: "0.25rem" }} />;
        return onView ? (
          <button
            key={c.id}
            type="button"
            onClick={() => onView(index)}
            aria-label="Enlarge"
            style={{ padding: 0, border: "1px solid var(--color-border)", borderRadius: "0.25rem", background: "none", cursor: "zoom-in" }}
          >
            {img}
          </button>
        ) : (
          <span key={c.id} style={{ border: "1px solid var(--color-border)", borderRadius: "0.25rem" }}>
            {img}
          </span>
        );
      })}
    </div>
  );
}

const P_TH: React.CSSProperties = {
  textAlign: "left",
  fontWeight: 600,
  fontSize: "0.6875rem",
  textTransform: "uppercase",
  color: "var(--color-text-secondary)",
  padding: "0.25rem 0.375rem",
  borderBottom: "1.5px solid var(--color-border-strong)",
};
const P_TD: React.CSSProperties = { padding: "0.3125rem 0.375rem", borderBottom: "1px solid var(--color-border)" };
const P_NUM: React.CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums", width: "5rem" };

/**
 * The **printed** session summary (#3026): the same refs and figures, an empty *Counted* box per
 * ref for the pen, and the thumbnails when asked for. The session lives in this browser, so the
 * sheet reads it from there, as Sort mode does; the totals are read now.
 */
export function SortSummarySheet({
  collectionId,
  purchaseId,
  purchaseLabel,
  locations,
  initialThumbnails,
}: {
  collectionId: string;
  purchaseId: string;
  purchaseLabel: string;
  locations: LocationData[];
  initialThumbnails: boolean;
}) {
  const [raw] = usePersistedCollectionValue(sortModeNamespace(purchaseId), collectionId);
  const summary = useMemo(() => summarizeSortLog(parseStoredSortMode(raw).log), [raw]);
  const locationIds = useMemo(() => summary.locations.map((l) => l.locationId), [summary]);
  const totals = useSortRefTotals(collectionId, locationIds);
  const [thumbnails, setThumbnails] = useState(initialThumbnails);

  return (
    <>
      <div className="no-print" style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginBottom: "1.25rem" }}>
        <label style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem", fontSize: "0.8125rem" }}>
          <input type="checkbox" checked={thumbnails} onChange={(e) => setThumbnails(e.target.checked)} />
          With thumbnails
        </label>
        <span style={{ marginLeft: "auto" }} />
        <PrintButton />
      </div>
      <header style={{ borderBottom: "2px solid var(--color-border-strong)", paddingBottom: "0.5rem", marginBottom: "0.75rem" }}>
        <h1 style={{ margin: 0, fontSize: "1.25rem" }}>Sort session — {purchaseLabel}</h1>
        <div style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)", marginTop: "0.25rem" }}>
          {summary.count === 0
            ? "Nothing has been stored in this session."
            : `${formatWhen(summary.startedAt, true)}–${formatWhen(summary.endedAt)} · ${plural(summary.count, "stamp", "stamps")} · ${plural(summary.refCount, "ref", "refs")} · ${plural(summary.locations.length, "location", "locations")}`}
        </div>
      </header>
      {summary.count > 0 && (
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
          <thead>
            <tr>
              <th style={P_TH}>Ref</th>
              <th style={{ ...P_TH, ...P_NUM }}>Stored</th>
              <th style={{ ...P_TH, ...P_NUM }}>On the ref</th>
              <th style={{ ...P_TH, ...P_NUM }}>Counted</th>
            </tr>
          </thead>
          {summary.locations.map((loc) => {
            const title = locationTitle(locations, loc.locationId);
            return (
              <tbody key={loc.locationId}>
                <tr className="print-group-anchor">
                  <td colSpan={4} style={{ ...P_TD, fontWeight: 700, paddingTop: "0.75rem", borderBottom: "1.5px solid var(--color-border-strong)" }}>
                    {title.name}
                    {title.code && ` · ${title.code}`}
                    <span style={{ fontWeight: 400, color: "var(--color-text-muted)" }}> — {plural(loc.count, "stamp", "stamps")}</span>
                  </td>
                </tr>
                {loc.refs.map((row) => {
                  const now = onTheRef(totals, loc.locationId, row.ref);
                  return (
                    <Fragment key={row.ref}>
                      <tr>
                        <td style={{ ...P_TD, ...MONO }}>{row.ref || "No ref"}</td>
                        <td style={{ ...P_TD, ...P_NUM }}>{row.copies.length}</td>
                        <td style={{ ...P_TD, ...P_NUM }}>{!row.ref ? "—" : now === null ? "…" : now}</td>
                        <td style={{ ...P_TD, ...P_NUM }}>
                          <span style={{ display: "inline-block", width: "2.5rem", height: "1.1rem", border: "1px solid var(--color-border-strong)", verticalAlign: "middle" }} />
                        </td>
                      </tr>
                      {thumbnails && (
                        <tr>
                          <td colSpan={4} style={{ ...P_TD, padding: "0.25rem 0.375rem 0.5rem" }}>
                            <Thumbnails collectionId={collectionId} row={row} height="2.5rem" />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            );
          })}
        </table>
      )}
    </>
  );
}
