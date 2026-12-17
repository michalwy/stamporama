import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { getLocations, getLocationRefUsage } from "@/lib/locations";
import { getRefCardTemplates } from "@/lib/ref-card-templates";
import { DEFAULT_REF_CARD_GEOMETRY, type RefCardGeometry } from "@/lib/ref-card-template-rules";
import { buildLocationPath } from "@/lib/location-path";
import { locationRefStrip, parseRefCardCount, MAX_REF_CARDS } from "@/lib/location-ref";
import {
  freeStockbookRefs,
  formatStockbookRef,
  parseStockbookRef,
  skippedStrips,
  stockbookPageRefs,
} from "@/lib/ref-scheme";
import { getAppVersionLabel } from "@/lib/version";
import { PrintButton } from "@/app/c/[collectionSlug]/shared/print-button";
import { GeneratedAt } from "@/app/c/[collectionSlug]/shared/generated-at";
import { RefCard, REF_CARD_CUT_RULE } from "@/app/c/[collectionSlug]/shared/ref-card";
import { RefCardsControls } from "./ref-cards-controls";
import { Screen } from "@/app/screen";

export const metadata: Metadata = { title: "Blank ref cards" };

interface RefCardsPageProps {
  params: Promise<{ collectionSlug: string }>;
  searchParams: Promise<{
    locationId?: string;
    start?: string;
    count?: string;
    templateId?: string;
    /** A stockbook's sheet (#2928): `pages` prints every strip of `fromPage`–`toPage`; anything else
     *  is the default run of free strips. */
    mode?: string;
    fromPage?: string;
    toPage?: string;
  }>;
}

/**
 * A printable strip of **blank ref cards** (#565) — the index cards a collector calls *fiszki*,
 * carrying a running ref and nothing else, cut apart and slipped onto transport cards before any
 * stamp is packed.
 *
 * The physical act leads here, which is the whole point: the cards exist on paper first, the stamps
 * are packed onto them, and only then is the filing recorded. So this sheet allocates nothing — it
 * prints a run of numbers, and a ref becomes real when copies are filed under it. The run starts
 * where the location's own counter is up to ({@link getLocationRefUsage}), never a per-lot one: the
 * box is shared across purchases.
 *
 * Built on the packing list's pattern (#330): a plain server render, `.no-print` chrome, a
 * `.print-footer` naming the sheet's provenance. What the collector can change lives in the URL, so
 * a strip is reprintable exactly as it came out.
 *
 * The card's **format is a template** (#569), read live from the collection's dictionary at print
 * time and copied nowhere — a sheet is paper, so an edit has no past act to contradict. The layout
 * is derived from it and never configured: `repeat(auto-fill, <cardWidth>)` fits as many cards per
 * row as the paper allows, so nothing here knows the page size and A4 and Letter both work.
 */
/** A page number from the address: a whole number from 1, or `fallback` for none or nonsense. */
function parsePageNumber(raw: string | undefined, fallback: number): number {
  const n = raw ? parseInt(raw, 10) : NaN;
  return Number.isFinite(n) && n >= 1 ? n : fallback;
}

export default async function RefCardsPage({ params, searchParams }: RefCardsPageProps) {
  const { collectionSlug } = await params;
  const sp = await searchParams;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  const locations = await getLocations(session.user.id, collection.id);
  const location = sp.locationId ? locations.find((l) => l.id === sp.locationId) : undefined;
  const locationId = location?.assignable ? location.id : "";
  const locationPath = locationId ? buildLocationPath(locations, locationId) : null;

  // The suggestion is only ever a *default*: an explicit `start` is the collector telling us where
  // their strip actually is, which the box has no way of knowing until copies are filed under it.
  const usage = locationId
    ? await getLocationRefUsage(session.user.id, collection.id, locationId)
    : null;
  const start = (sp.start ?? usage?.suggestion ?? "").trim();
  const count = parseRefCardCount(sp.count);

  // A stockbook (#2928) is printed by strip: by default the next free strips from `start`, stepping
  // over the strips that already hold copies (their card is in the pocket), or every strip of a page
  // range. Any other location prints a running strip, exactly as before.
  const scheme = usage?.scheme ?? null;
  const pagesMode = scheme != null && sp.mode === "pages";
  const fromPage = parsePageNumber(sp.fromPage, 1);
  const toPage = parsePageNumber(sp.toPage, fromPage);
  let strip: string[];
  if (!scheme) {
    strip = locationRefStrip(start, count);
  } else if (pagesMode) {
    strip = stockbookPageRefs(scheme, fromPage, toPage, MAX_REF_CARDS);
  } else {
    const from = parseStockbookRef(start, scheme.prefix);
    strip = from ? freeStockbookRefs(scheme, usage?.refs.map((r) => r.ref) ?? [], count, from) : [];
  }
  const skipped = scheme && !pagesMode ? skippedStrips(scheme, strip) : 0;

  // The format is read *now*, not remembered from when the strip was described: the sheet keeps no
  // copy of it, so a template edited in Settings takes effect on the next print and on nothing else.
  // With no template at all the built-in card prints — a collector who has never opened Settings
  // still gets a usable sheet, and no row is written on their behalf to say so.
  const templates = await getRefCardTemplates(session.user.id, collection.id);
  const chosen =
    (sp.templateId ? templates.find((t) => t.id === sp.templateId) : undefined) ?? templates[0];
  const card: RefCardGeometry = chosen ?? DEFAULT_REF_CARD_GEOMETRY;

  return (
    <Screen cap="sheet" className="print-sheet">
      <div
        className="no-print"
        style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginBottom: "1rem" }}
      >
        <span style={{ marginLeft: "auto" }} />
        <PrintButton />
      </div>

      <div className="no-print" style={{ marginBottom: "1.25rem" }}>
        <RefCardsControls
          collectionSlug={collectionSlug}
          collectionId={collection.id}
          locations={locations}
          locationId={locationId}
          start={start}
          count={count}
          stockbook={scheme ? { name: scheme.name, mode: pagesMode ? "pages" : "free", fromPage, toPage } : null}
          templates={templates}
          templateId={chosen?.id ?? ""}
        />
      </div>

      <header style={{ borderBottom: "2px solid var(--color-border-strong)", paddingBottom: "0.75rem" }}>
        <h1 style={{ margin: 0, fontSize: "1.375rem", fontWeight: 700, color: "var(--color-text-primary)" }}>
          Blank ref cards
        </h1>
        <p style={{ margin: "0.375rem 0 0", fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
          {locationPath ?? "No location chosen"}
          {strip.length > 0 && (
            <>
              {" · "}
              {scheme?.name && <>{scheme.name} · </>}
              {strip[0]}–{strip[strip.length - 1]} · {strip.length}{" "}
              {strip.length === 1 ? "card" : "cards"}
              {skipped > 0 && ` · skips ${skipped} ${skipped === 1 ? "strip" : "strips"} in use`}
              {/* Which stationery this sheet is cut for — the one thing about a printed strip that
                  cannot be read off the paper once it is cut apart. */}
              {" · "}
              {chosen?.name ?? "Default card"} ({card.cardWidthMm} × {card.cardHeightMm} mm)
            </>
          )}
        </p>
      </header>

      {strip.length === 0 ? (
        <p className="no-print" style={{ marginTop: "1.5rem", fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
          {!locationId
            ? "Choose a location to print a strip for."
            : scheme && pagesMode
              ? "No strips in that page range. Check From page and To page above."
              : scheme
                ? usage?.suggestion == null && !sp.start
                  ? `Every strip of this stockbook holds copies, so there is no free strip to print.`
                  : `Start at a strip of this stockbook, like ${formatStockbookRef(scheme.prefix, { page: 1, strip: 1 })}.`
            : usage?.suggestion == null && !sp.start
              ? "Nothing has been ref’d in this location yet, so there is no counter to continue. Type the ref your strip starts at — something ending in a number, like A1."
              : "A strip counts up from a ref ending in a number, like A147. Adjust “Start at” above."}
        </p>
      ) : (
        <div
          style={{
            marginTop: "1.25rem",
            display: "grid",
            // No column count anywhere: the browser fits as many cards per row as the paper takes
            // and flows the rest below, so this sheet needs to know neither the page size nor the
            // margins, and A4 and Letter both come out right.
            gridTemplateColumns: `repeat(auto-fill, ${card.cardWidthMm}mm)`,
            justifyContent: "start",
            // A strip can never need more columns than it has cards; without this a strip of three
            // would sit in a grid as wide as the page.
            //
            // `content-box` against the app's global `border-box` (globals.css): the sheet has no
            // border of its own now (each card draws all four rules, below), but should one ever
            // come back, `border-box` would shave it off the cap and `auto-fill` would fit one
            // column fewer — a run of four with room for four would print 3 + 1. The cards' 1px
            // overhang (below) is outside the tracks, so it never costs a column either.
            boxSizing: "content-box",
            maxWidth: `${card.cardWidthMm * strip.length}mm`,
            // Every row is exactly one card high; the card itself is 1px taller and wider (below).
            gridAutoRows: `${card.cardHeightMm}mm`,
          }}
        >
          {strip.map((ref) => (
            // The card itself is `RefCard`, the drawing the Settings preview shows too (#1478).
            //
            // Each card draws **all four** cut rules and is 1px wider and taller than its grid cell,
            // so its right and bottom rules land exactly on its neighbours' left and top ones: every
            // interior line is still one line (two rules side by side would print a double line, and
            // a cut down the middle of it leaves ink on both halves), and the pitch is still exactly
            // one card. The card draws its own top rather than the sheet closing the top (#2941): a
            // row the printer carries onto a new page starts that page, and a top rule drawn by the
            // sheet stays behind on the first page with it.
            <RefCard
              key={ref}
              card={card}
              refText={ref}
              // Dashed, because the rule is a cut guide rather than part of the card.
              edges={{ border: REF_CARD_CUT_RULE }}
              style={{
                width: `calc(${card.cardWidthMm}mm + 1px)`,
                height: `calc(${card.cardHeightMm}mm + 1px)`,
                // Cards never straddle a page break — half a card is waste paper.
                breakInside: "avoid",
              }}
            />
          ))}
        </div>
      )}

      <div
        className="print-footer"
        style={{
          marginTop: "0.5rem",
          fontSize: "0.6875rem",
          color: "var(--color-text-muted)",
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: "0.75rem",
          flexWrap: "wrap",
        }}
      >
        <span>
          <strong style={{ fontWeight: 600, color: "var(--color-text-secondary)" }}>
            {locationPath ?? "—"}
          </strong>
          {strip.length > 0 ? ` · ${strip[0]}–${strip[strip.length - 1]}` : ""}
        </span>
        <span>
          Stamporama {getAppVersionLabel()} · {collection.name} · generated{" "}
          <GeneratedAt iso={new Date().toISOString()} />
        </span>
      </div>
    </Screen>
  );
}
