"use client";

import { useId, useMemo, useState, useTransition } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type {
  ComposeSeriesResult,
  RecombinationFiller,
  RecombinationOfferRef,
  RecombinationSeriesView,
  RecombinationStampName,
  RecombinationTargetRef,
  SeriesRecombinationResult,
} from "@/lib/series-recombination";
import {
  chooseOneOfEach,
  collapsedChoice,
  composeTargetOf,
  composeTargets,
  compositionConsequenceOf,
  compositionConsequences,
  compositionOutcome,
  heldSeriesPicks,
  isLiveForRecombination,
  planSeriesComposition,
  offersToChangeGiven,
  parseSeriesCriteria,
  SERIES_FILTER_PARAMS,
  SERIES_MIXING_PARAMS,
  seriesCriteriaParams,
  type ComposeTargets,
  type CompositionConsequence,
  type CompositionOfferChange,
  type SeriesCompositionPlan,
} from "@/lib/series-recombination-rules";
import { formatItemNo } from "@/lib/item-number";
import { OFFER_STATE_LABEL } from "@/lib/offer-rules";
import { isListedState } from "@/lib/offer-listing-drift";
import { Icon } from "@/app/icons";
import { FILTER_CONTROL_STYLE, FilterChip } from "@/app/c/[collectionSlug]/shared/filter-chip";
import { IssueFormatFilter } from "@/app/c/[collectionSlug]/shared/issue-format-filter";
import { MultiSelectFilter } from "@/app/c/[collectionSlug]/shared/multi-select-filter";
import { ROW_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { PhotoThumb } from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import { EntityNoChip } from "@/app/c/[collectionSlug]/shared/entity-no-chip";
import {
  DialogActions,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogShell,
  FORM_DIALOG_COLUMNS_WIDTH,
} from "@/app/dialog-shell";
import { OfferStateChip } from "../offer-badges";
import {
  BAND,
  Callout,
  CreatedInSitting,
  Empty,
  NOTE,
  SectionHeading,
  SkeletonBlock,
  type CreatedInSittingEntry,
} from "../lot-builder/lot-builder-chrome";
import { seriesFromSinglesQuery, useInvalidateOffers, useSeriesFromSingles } from "../use-offers-query";
import { SpecialisedChecklistsToggle } from "@/app/c/[collectionSlug]/shared/specialised-checklists";
import { NO_FACEBOOK_CHOICE } from "@/lib/facebook-post-rules";
import { FacebookGroupSelect } from "../facebook-group-select";
import { useFacebookGroupChoice } from "../use-facebook-group-choice";
import { useToast } from "@/app/toast-provider";

// The series-recombination screen (#1210). The platform comes first, as on the lot builder, because
// availability is a per-platform question; it lives in the URL, so a refresh or a shared link lands on
// the same answer.
//
// Each series is a card, a row per slot, and each slot names **every** copy that can fill it — an
// available copy, or the single offer that holds one. Where there is more than one, the collector
// picks (#1211) — nothing is pre-selected, since conditions are not ranked (#570, ADR-0032) — and the
// card composes the series as one offer, after a dialog saying which offers lose a set, which of those
// are live and which are withdrawn. **Choose one of each** fills every slot still unchosen in one
// click (#1375) by a mechanical rule — available first, then the fewest offers changed, then the
// lowest number — and every pick stays changeable.
//
// A card is one **combination** (#1265): by default one condition, one certificate status and one
// format, named in its heading, so one checklist can be two cards. The *Copies* band steers it — four
// filters narrowing the candidates and a mixing switch per axis — and all of it lives in the URL
// beside the platform, spelled as the Copies list spells its filters.
//
// A slot's candidates are **collapsed** when identical (#1266) — same stamp, condition, certificate,
// format and source, the rule being `collapseCandidates` on the server — into one line with a count
// that chooses the lowest-numbered copy and names it, and expands to pick another. Every candidate
// shows its photo, and each slot's row leads with the photo of the copy chosen for it, so the column
// down the card's left edge is the set being assembled.
//
// Where an offer on the platform already lists the same series (#1369; #732's rule, read as each copy
// will be listed, #1347), composing **adds it there as a further set** rather than making a second
// offer the marketplace would refuse: the card says *would be added to #N* once every slot is chosen,
// and the dialog proposes the lowest-numbered such offer, lets another be picked, and keeps a new
// offer as a choice. An offer in active bidding is named and never receives one (#334).
//
// **The screen stays where it is after composing** (#1830), as the Lot builder does (#1680): a
// confirmation names the offer with a plain link, every setting stays — it is all in the address, and
// the Facebook group is remembered — and the series are read again, so the copies just composed drop
// out. The offers made since the screen was opened are listed above the series until it is left.
//
// **Compose all** (#3392) composes every listed series after one confirmation, each exactly as its own
// card would with the defaults taken: the copies chosen on the card stay, the slots still open are
// filled by *Choose one of each*, and the series goes where the card proposes. Each series is re-read
// just before its commit, so one series taking a copy or changing an offer never leaves the next one
// to be refused on a stale read; the picks are therefore held here, above the cards.

/** The chosen copy's photo leading a slot's row, and a candidate's beside its line (#1266). */
const CHOSEN_PHOTO = "4.5rem";
const CANDIDATE_PHOTO = "2.75rem";

const CARD: React.CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.75rem",
  overflow: "clip",
  background: "var(--color-bg-elevated)",
};

const SERIES_CARD: React.CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  overflow: "clip",
  background: "var(--color-bg-elevated)",
};

const SERIES_HEADING: React.CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: "0.5rem",
  flexWrap: "wrap",
  padding: "0.5rem 0.75rem",
  fontSize: "0.8125rem",
  fontWeight: 600,
  color: "var(--color-text-primary)",
  background: "var(--color-bg-subtle)",
  borderBottom: "1px solid var(--color-border)",
};

const SLOT_ROW: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: `${CHOSEN_PHOTO} minmax(10rem, 16rem) 1fr`,
  alignItems: "start",
  gap: "0.75rem",
  padding: "0.5rem 0.75rem",
  fontSize: "0.8125rem",
};

const TEXT_BUTTON: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  padding: 0,
  border: "none",
  background: "none",
  font: "inherit",
  fontSize: "0.75rem",
  color: "var(--color-accent)",
  cursor: "pointer",
};

const LINK: React.CSSProperties = { color: "var(--color-accent)", textDecoration: "none" };

type Named = { id: string; name: string };

interface SeriesFromSinglesPanelProps {
  collectionId: string;
  collectionSlug: string;
  platforms: Named[];
  conditions: Named[];
  certificateStatuses: Named[];
  formats: Named[];
  subtypes: Named[];
}

const FILTER_ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.5rem",
  flexWrap: "wrap",
};

export function SeriesFromSinglesPanel({
  collectionId,
  collectionSlug,
  platforms,
  conditions,
  certificateStatuses,
  formats,
  subtypes,
}: SeriesFromSinglesPanelProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requested = searchParams.get("platformId") ?? "";
  const platformId = platforms.some((p) => p.id === requested) ? requested : "";
  const criteria = parseSeriesCriteria(new URLSearchParams(searchParams.toString()));
  const criteriaQuery = new URLSearchParams(seriesCriteriaParams(criteria)).toString();
  const query = useSeriesFromSingles(collectionId, platformId, criteriaQuery);
  const filtered = SERIES_FILTER_PARAMS.some((key) => criteria[key].length > 0);
  // The offers composed since the screen was opened (#1830), newest first. Component state and not
  // the address, as on the Lot builder (#1680): a record of what this sitting did, not a question the
  // screen answers, and meant to go when the screen is left.
  const [created, setCreated] = useState<CreatedInSittingEntry[]>([]);
  // Each card's own choices, by the series' key (#3392): held above the cards so *Compose all* takes
  // the copies the collector already picked. A key that is no longer listed is simply never read.
  const [chosenBySeries, setChosenBySeries] = useState<Record<string, Record<string, string>>>({});
  // What *Compose all* was opened on (#3392), kept while it runs: each commit re-reads the series, so
  // the list behind the dialog shrinks as it goes and the dialog must not follow it.
  const [composingAll, setComposingAll] = useState<SeriesRecombinationResult | null>(null);
  const onComposed = (result: ComposeSeriesResult, checklistName: string) =>
    setCreated((prev) => [
      {
        // One offer can receive several series in a sitting; each is its own line.
        key: `${result.offerId}:${prev.length}`,
        offerId: result.offerId,
        offerNo: result.offerNo,
        detail:
          result.addedToOfferNo !== null
            ? `${checklistName} added as a further set`
            : `${checklistName}, ${result.copies} ${result.copies === 1 ? "copy" : "copies"}`,
      },
      ...prev,
    ]);

  /** Set or clear parameters; an empty value removes its key, so the default screen's address stays
   *  bare. */
  function updateParams(patch: Record<string, string>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    const qs = params.toString();
    router.replace(`/c/${collectionSlug}/offers/series-from-singles${qs ? `?${qs}` : ""}`, {
      scroll: false,
    });
  }

  function choosePlatform(id: string) {
    updateParams({ platformId: id });
  }

  return (
    <div style={CARD}>
      <div style={BAND}>
        <SectionHeading
          title="Platform"
          note="A series and its singles compete for the same buyers, so only offers on this platform count."
        />
        <select
          aria-label="Platform"
          value={platformId}
          onChange={(e) => choosePlatform(e.currentTarget.value)}
          style={{ ...FILTER_CONTROL_STYLE, minWidth: "14rem" }}
        >
          <option value="">Choose a platform…</option>
          {platforms.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      <div style={BAND}>
        <SectionHeading
          title="Copies"
          note="By default a series holds one condition, one certificate status and one format. Filters narrow the copies considered before a series counts as complete."
        />
        <div style={FILTER_ROW}>
          <MultiSelectFilter
            options={conditions.map((c) => ({ id: c.id, label: c.name }))}
            selected={criteria.conditionIds}
            onChange={(ids) => updateParams({ conditionIds: ids.join(",") })}
            allLabel="All conditions"
            itemNoun="conditions"
            ariaLabel="Filter by condition"
          />
          {/* "No certificate", "Single" and "No subtype" are tickable values, not the absence of a
              filter — the Copies list's reading of each null-bearing axis, to the parameter. */}
          {certificateStatuses.length > 0 ? (
            <MultiSelectFilter
              options={[
                { id: "none", label: "No certificate" },
                ...certificateStatuses.map((c) => ({ id: c.id, label: c.name })),
              ]}
              selected={criteria.certificateStatusIds}
              onChange={(ids) => updateParams({ certificateStatusIds: ids.join(",") })}
              allLabel="All certificates"
              itemNoun="certificates"
              ariaLabel="Filter by certificate status"
            />
          ) : null}
          {formats.length > 0 ? (
            <MultiSelectFilter
              options={[{ id: "single", label: "Single" }, ...formats.map((f) => ({ id: f.id, label: f.name }))]}
              selected={criteria.formatIds}
              onChange={(ids) => updateParams({ formatIds: ids.join(",") })}
              allLabel="All formats"
              itemNoun="formats"
              ariaLabel="Filter by format"
            />
          ) : null}
          {subtypes.length > 0 ? (
            <MultiSelectFilter
              options={[{ id: "none", label: "No subtype" }, ...subtypes.map((s) => ({ id: s.id, label: s.name }))]}
              selected={criteria.subtypeIds}
              onChange={(ids) => updateParams({ subtypeIds: ids.join(",") })}
              allLabel="All subtypes"
              itemNoun="subtypes"
              ariaLabel="Filter by stamp subtype"
            />
          ) : null}
          {/* The stamps' issue format (#2440), narrowing the candidates like the axes before it. */}
          <IssueFormatFilter
            collectionId={collectionId}
            selected={criteria.issueFormatIds}
            onChange={(ids) => updateParams({ issueFormatIds: ids.join(",") })}
          />
          <span style={{ ...NOTE, marginLeft: "0.5rem" }}>A series may mix:</span>
          {/* One switch per axis, independent of each other — so *any certificate, but all MNH
              singles* can be said. An axis with nothing defined has only one value, so its switch
              could change nothing and is not drawn. */}
          <FilterChip
            label="Conditions"
            toggle
            active={criteria.mixing.condition}
            onClick={() =>
              updateParams({ [SERIES_MIXING_PARAMS.condition]: criteria.mixing.condition ? "" : "true" })
            }
          />
          {certificateStatuses.length > 0 ? (
            <FilterChip
              label="Certificates"
              toggle
              active={criteria.mixing.certificate}
              onClick={() =>
                updateParams({ [SERIES_MIXING_PARAMS.certificate]: criteria.mixing.certificate ? "" : "true" })
              }
            />
          ) : null}
          {formats.length > 0 ? (
            <FilterChip
              label="Formats"
              toggle
              active={criteria.mixing.format}
              onClick={() =>
                updateParams({ [SERIES_MIXING_PARAMS.format]: criteria.mixing.format ? "" : "true" })
              }
            />
          ) : null}
          {/* Whether a specialised checklist is a series to recombine into too (#1617). */}
          <SpecialisedChecklistsToggle />
        </div>
      </div>

      <CreatedInSitting collectionSlug={collectionSlug} entries={created} leaving="this screen" />

      <div style={{ padding: "0.875rem 1.25rem", display: "flex", flexDirection: "column", gap: "0.75rem" }}>
        {!platformId ? (
          <Empty>
            Choose a platform. The screen then lists every series that the copies not offered there
            yet, together with the copies already offered there one at a time, could complete — and
            that the available copies could not complete on their own.
          </Empty>
        ) : query.isPending ? (
          <SkeletonBlock style={{ height: "6rem", width: "100%" }} />
        ) : query.isError ? (
          <Callout tone="warning">The series could not be read. Try again in a moment.</Callout>
        ) : query.data.series.length === 0 ? (
          <Empty>
            No series on {query.data.platformName} can be completed by recombining single offers
            {filtered ? " out of the copies these filters keep" : ""}. A series the available copies
            complete on their own is not listed here — the lot builder already offers it whole.
          </Empty>
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
              <span style={NOTE}>
                {query.data.series.length === 1
                  ? "1 series"
                  : `${query.data.series.length} series`}{" "}
                on {query.data.platformName} could be listed whole out of the singles there and the
                copies not offered there yet.
              </span>
              <span style={{ flex: 1 }} />
              {query.data.series.length > 1 ? (
                <DialogPrimaryButton type="button" onClick={() => setComposingAll(query.data)}>
                  <Icon name="newOffer" /> Compose all {query.data.series.length} series…
                </DialogPrimaryButton>
              ) : null}
            </div>
            {query.data.series.map((series) => (
              <SeriesCard
                key={series.key}
                series={series}
                collectionId={collectionId}
                collectionSlug={collectionSlug}
                platformId={platformId}
                platformName={query.data.platformName}
                criteriaQuery={criteriaQuery}
                chosen={chosenBySeries[series.key] ?? NOTHING_CHOSEN}
                setChosen={(update) =>
                  setChosenBySeries((prev) => ({ ...prev, [series.key]: update(prev[series.key] ?? NOTHING_CHOSEN) }))
                }
                onComposed={(result) => onComposed(result, series.checklistName)}
              />
            ))}
          </>
        )}
      </div>
      {composingAll ? (
        <ComposeAllDialog
          series={composingAll.series}
          chosenBySeries={chosenBySeries}
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          platformId={platformId}
          platformName={composingAll.platformName}
          criteriaQuery={criteriaQuery}
          onComposed={onComposed}
          onClose={() => setComposingAll(null)}
        />
      ) : null}
    </div>
  );
}

const NOTHING_CHOSEN: Record<string, string> = {};

function SeriesCard({
  series,
  collectionId,
  collectionSlug,
  platformId,
  platformName,
  criteriaQuery,
  chosen,
  setChosen,
  onComposed,
}: {
  series: RecombinationSeriesView;
  collectionId: string;
  collectionSlug: string;
  platformId: string;
  platformName: string;
  criteriaQuery: string;
  chosen: Record<string, string>;
  setChosen: (update: (prev: Record<string, string>) => Record<string, string>) => void;
  onComposed: (result: ComposeSeriesResult) => void;
}) {
  const cardId = useId();
  const [composing, setComposing] = useState(false);
  // Which groups of identical candidates are open, by slot and group (#1266). Collapsed by default:
  // the flood of identical lines is what collapsing exists to stop.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggleExpanded = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  // A slot with one copy is taken as is. A choice survives a refetch only while its copy is still
  // listed for the slot, so the card never composes out of a copy it no longer shows.
  const picks = useMemo(() => heldSeriesPicks(series, chosen), [series, chosen]);
  const unchosen = series.slots.filter((slot) => !picks[slot.stamp.stampId]).length;
  // What the pick rules read of the slots (#1375): where each candidate comes from, and which offers
  // are live — the heading's figure and *Choose one of each* are one derivation over it.
  const pickable = useMemo(
    () =>
      series.slots.map((slot) => ({
        stampId: slot.stamp.stampId,
        copies: slot.fillers.map((filler) => ({
          itemId: filler.itemId,
          itemNo: filler.itemNo,
          offerIds: filler.offers.map((offer) => offer.offerId),
        })),
      })),
    [series.slots]
  );
  const isLive = useMemo(() => {
    const live = new Set(
      series.slots.flatMap((slot) =>
        slot.fillers.flatMap((filler) =>
          filler.offers.filter((offer) => isLiveForRecombination(offer.state)).map((offer) => offer.offerId)
        )
      )
    );
    return (offerId: string) => live.has(offerId);
  }, [series.slots]);
  // Best case over the slots still open, exact once every slot is chosen.
  const change = useMemo(() => offersToChangeGiven(pickable, picks, isLive), [pickable, picks, isLive]);
  const chooseRest = () => setChosen((prev) => ({ ...prev, ...chooseOneOfEach(pickable, picks, isLive) }));
  const similarById = useMemo(
    () => new Map(series.similar.offers.map((offer) => [offer.offerId, offer])),
    [series.similar.offers]
  );
  // The similar offers for the copies chosen (#1369) — the commit asks the same rule of a fresh read.
  const targets = useMemo(() => {
    if (unchosen > 0) return null;
    const chosenCopies = series.slots.flatMap((slot) => {
      const filler = slot.fillers.find((f) => f.itemId === picks[slot.stamp.stampId]);
      return filler ? [filler.collision] : [];
    });
    return composeTargets(chosenCopies, series.similar.members, similarById);
  }, [unchosen, series.slots, series.similar.members, similarById, picks]);
  const proposed = targets ? composeTargetOf(targets, undefined) : null;
  const proposedRef = proposed ? similarById.get(proposed) : undefined;
  const biddingRef = targets?.biddingMatches.length ? similarById.get(targets.biddingMatches[0]) : undefined;

  const issueName = series.issue
    ? (series.issue.name ?? (series.issue.year !== null ? String(series.issue.year) : "Unnamed issue"))
    : null;
  const changeCount = change.offerIds.length;
  const offers = changeCount === 1 ? "1 offer" : `${changeCount} offers`;
  return (
    <div style={SERIES_CARD}>
      <div style={SERIES_HEADING}>
        {series.issue ? (
          <>
            <Link href={`/c/${collectionSlug}/issues/${series.issue.issueId}`} style={LINK}>
              {issueName}
            </Link>
            <span style={{ color: "var(--color-text-muted)" }}>·</span>
          </>
        ) : null}
        <span>{series.checklistName}</span>
        {/* The combination this card holds (#1265) — what tells two cards of one checklist apart. */}
        {series.combinationLabels.map((label) => (
          <span key={label} style={{ ...ROW_CHIP, fontWeight: 400 }}>
            {label}
          </span>
        ))}
        <span style={{ flex: 1 }} />
        <span style={{ ...NOTE, fontWeight: 400 }}>
          {series.slots.length} stamps · {unchosen > 0 ? "at least " : ""}
          {offers} would change
          {changeCount > 0 ? `, ${change.liveCount} of them live` : ""}
        </span>
      </div>
      {series.slots.map((slot, index) => {
        const choosing = slot.fillers.length > 1;
        const stampId = slot.stamp.stampId;
        const pick = picks[stampId];
        const fillerById = new Map(slot.fillers.map((filler) => [filler.itemId, filler]));
        const choose = (itemId: string) => setChosen((prev) => ({ ...prev, [stampId]: itemId }));
        // Keyed by the card, not the checklist: two cards of one checklist must not share a radio group.
        const radioName = `${series.key}:${stampId}`;
        const line = (filler: RecombinationFiller, collapsed?: CollapsedLine) => (
          <CandidateLine
            key={collapsed ? `group:${collapsed.groupKey}` : filler.itemId}
            inputId={`${cardId}-${stampId}-${collapsed ? `g${collapsed.groupKey}` : filler.itemId}`}
            radio={
              choosing
                ? {
                    name: radioName,
                    checked: collapsed ? collapsed.itemIds.includes(pick ?? "") : pick === filler.itemId,
                    onChoose: () => choose(filler.itemId),
                  }
                : null
            }
            filler={filler}
            collapsed={collapsed}
            collectionId={collectionId}
            collectionSlug={collectionSlug}
          />
        );
        return (
          <div
            key={stampId}
            style={{ ...SLOT_ROW, borderTop: index === 0 ? undefined : "1px solid var(--color-border)" }}
          >
            {/* The copy this slot will hold, so the set reads down the card as a whole (#1266). */}
            {pick && fillerById.get(pick) ? (
              <CopyPhoto collectionId={collectionId} filler={fillerById.get(pick)!} size={CHOSEN_PHOTO} />
            ) : (
              <PhotoPlaceholder size={CHOSEN_PHOTO} text="Not chosen" />
            )}
            <StampName stamp={slot.stamp} />
            <div
              role={choosing ? "radiogroup" : undefined}
              aria-label={choosing ? `Copy for ${slot.stamp.catalogNumber ?? slot.stamp.name ?? "this stamp"}` : undefined}
              style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}
            >
              {slot.candidates.map((group, groupIndex) => {
                const members = group.itemIds.flatMap((itemId) => fillerById.get(itemId) ?? []);
                if (members.length === 0) return null;
                if (members.length === 1) return line(members[0]);
                const expansionKey = `${stampId}:${group.key}`;
                if (!expanded.has(expansionKey)) {
                  const choice = fillerById.get(collapsedChoice(group.itemIds, pick));
                  if (!choice) return null;
                  return line(choice, {
                    groupKey: String(groupIndex),
                    itemIds: group.itemIds,
                    count: members.length,
                    lowest: choice.itemId === group.itemIds[0],
                    onExpand: () => toggleExpanded(expansionKey),
                  });
                }
                return (
                  <div key={group.key} style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
                    <button type="button" onClick={() => toggleExpanded(expansionKey)} style={TEXT_BUTTON}>
                      <Icon name="collapse" size="xs" /> {members.length} identical copies — collapse
                    </button>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.375rem",
                        paddingLeft: "0.75rem",
                        borderLeft: "2px solid var(--color-border)",
                      }}
                    >
                      {members.map((filler) => line(filler))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.75rem",
          padding: "0.5rem 0.75rem",
          borderTop: "1px solid var(--color-border)",
        }}
      >
        <DialogPrimaryButton type="button" disabled={unchosen > 0} onClick={() => setComposing(true)}>
          <Icon name="newOffer" /> {proposedRef ? "Compose the series…" : "Compose one offer…"}
        </DialogPrimaryButton>
        {unchosen > 0 ? (
          <DialogSecondaryButton type="button" onClick={chooseRest}>
            Choose one of each
          </DialogSecondaryButton>
        ) : null}
        {unchosen > 0 ? (
          <span style={NOTE}>
            {`Choose which copy fills ${unchosen === 1 ? "the stamp" : `each of the ${unchosen} stamps`} with more than one.`}
          </span>
        ) : proposedRef ? (
          <span style={{ ...NOTE, display: "inline-flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
            Would be added to
            <EntityNoChip entity="offer" no={proposedRef.offerNo} prefix="o" />
            <Link href={`/c/${collectionSlug}/offers/${proposedRef.offerId}`} style={LINK}>
              {proposedRef.label}
            </Link>
            <OfferStateChip state={proposedRef.state} />
            as a further set — it already lists this series.
          </span>
        ) : biddingRef ? (
          <span style={{ ...NOTE, display: "inline-flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
            One new Preparing offer:
            <EntityNoChip entity="offer" no={biddingRef.offerNo} prefix="o" />
            already lists this series but is in active bidding, so it receives nothing.
          </span>
        ) : (
          <span style={NOTE}>One new Preparing offer holding the whole series as one set.</span>
        )}
      </div>
      {composing ? (
        <ComposeSeriesDialog
          series={series}
          picks={picks}
          targets={targets ?? { matches: [], biddingMatches: [] }}
          similarById={similarById}
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          platformId={platformId}
          platformName={platformName}
          criteriaQuery={criteriaQuery}
          onComposed={onComposed}
          onClose={() => setComposing(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * What composing is about to do, and the commit (#1211). The outcome is the same pure
 * `compositionOutcome` the commit carries out, over the offers as the screen last read them; the
 * commit re-reads, so a copy that changed since is refused by name rather than composed around.
 *
 * Where the series goes is chosen here (#1369): the lowest-numbered similar offer is proposed, another
 * can be picked, and a new offer stays a choice. What the card read of those offers goes back with the
 * commit, which refuses by name if any of them changed.
 */
function ComposeSeriesDialog({
  series,
  picks,
  targets,
  similarById,
  collectionId,
  collectionSlug,
  platformId,
  platformName,
  criteriaQuery,
  onComposed,
  onClose,
}: {
  series: RecombinationSeriesView;
  picks: Record<string, string>;
  targets: ComposeTargets;
  similarById: ReadonlyMap<string, RecombinationTargetRef>;
  collectionId: string;
  collectionSlug: string;
  platformId: string;
  platformName: string;
  criteriaQuery: string;
  onComposed: (result: ComposeSeriesResult) => void;
  onClose: () => void;
}) {
  const { invalidateAll } = useInvalidateOffers();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  // Undefined: the proposal (the lowest-numbered match); null: a new offer, asked for.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const targetId = composeTargetOf(targets, picked);
  const target = targetId ? similarById.get(targetId) : undefined;
  const radioName = useId();
  // A new offer on Facebook is in a group (#1663), asked here; a similar offer already has
  // its own, so the question goes away when the series is going into one.
  const facebook = useFacebookGroupChoice(collectionId, platformId);
  const asksGroup = !target && facebook.isFacebook;
  const groupMissing = target ? null : facebook.missing;

  const chosen = series.slots.flatMap((slot) => {
    const filler = slot.fillers.find((f) => f.itemId === picks[slot.stamp.stampId]);
    return filler ? [filler] : [];
  });
  const offerRefs = new Map<string, RecombinationOfferRef>();
  for (const filler of chosen) for (const offer of filler.offers) offerRefs.set(offer.offerId, offer);
  const outcome = compositionOutcome(
    chosen.map((filler) => ({ offerIds: filler.offers.map((offer) => offer.offerId) })),
    new Map([...offerRefs].map(([id, offer]) => [id, { state: offer.state, setCount: offer.setCount }]))
  );

  function commit() {
    setError(undefined);
    startTransition(async () => {
      const { composeSeriesOfferAction } = await import("@/app/actions/offers");
      const result = await composeSeriesOfferAction(
        collectionId,
        platformId,
        series.checklistId,
        series.combination,
        criteriaQuery,
        picks,
        {
          offerId: targetId,
          matches: targets.matches.flatMap((offerId) => {
            const offer = similarById.get(offerId);
            return offer
              ? [
                  {
                    offerId: offer.offerId,
                    offerNo: offer.offerNo,
                    state: offer.state,
                    inActiveBidding: offer.inActiveBidding,
                    setCount: offer.setCount,
                  },
                ]
              : [];
          }),
        },
        target ? NO_FACEBOOK_CHOICE : facebook.choice()
      );
      if (result.status !== "success") {
        setError(result.message);
        return;
      }
      if (!target) facebook.remember();
      // **The screen stays where it is** (#1830), as the Lot builder does (#1680): composing several
      // series in a row used to mean coming back from each new offer and setting the screen up again.
      // The offer is named in a confirmation whose link is a plain one, so ⌘ or Ctrl opens it beside.
      toast({
        message:
          result.addedToOfferNo !== null
            ? `Series added to offer #${result.offerNo}`
            : `Offer #${result.offerNo} created`,
        href: `/c/${collectionSlug}/offers/${result.offerId}`,
        linkLabel: "Open",
      });
      onComposed(result);
      // The series are read again before the dialog goes, so the card it closes onto already shows
      // what is left: the copies composed sit in a multi-copy set on this platform now, which is
      // neither available here nor a single, so they drop out of every series without a filter.
      await invalidateAll(collectionId);
      onClose();
    });
  }

  const hasMatches = targets.matches.length > 0;
  const changes = outcome.flatMap((change) => {
    const offer = offerRefs.get(change.offerId);
    return offer ? [{ change, offer }] : [];
  });
  const consequences = compositionConsequences(outcome);
  const facebookGroup = asksGroup ? (
    <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
      <span style={{ fontWeight: 600, color: "var(--color-text-secondary)" }}>Facebook group</span>
      <FacebookGroupSelect
        ariaLabel="Facebook group the new offer is in"
        groups={facebook.groups}
        value={facebook.groupId}
        onChange={facebook.choose}
        disabled={pending}
        style={{ ...FILTER_CONTROL_STYLE, cursor: "pointer" }}
      />
    </label>
  ) : null;

  return (
    <DialogShell title="Compose the series as one offer" onClose={onClose} maxWidth={FORM_DIALOG_COLUMNS_WIDTH}>
      {/* Not `DialogBody`: that scrolls as one block, and here only the table of single offers
          scrolls (#2472) — the destination and the buttons stay in view however many offers it is. */}
      <div style={COMPOSE_BODY}>
        <p style={{ margin: 0, color: "var(--color-text-primary)", flexShrink: 0 }}>
          <strong>{series.checklistName}</strong>
          <span style={{ color: "var(--color-text-muted)" }}>
            {" · "}
            {chosen.length} {chosen.length === 1 ? "copy" : "copies"} · {platformName}
          </span>
        </p>
        <div
          role={hasMatches ? "radiogroup" : undefined}
          aria-label={hasMatches ? "Where the series goes" : undefined}
          style={DESTINATIONS}
        >
          {targets.matches.map((offerId) => {
            const offer = similarById.get(offerId);
            if (!offer) return null;
            return (
              <DestinationCard
                key={offerId}
                id={`${radioName}-${offerId}`}
                radioName={radioName}
                chosen={targetId === offerId}
                onChoose={() => setPicked(offerId)}
                heading={
                  <>
                    Add to <EntityNoChip entity="offer" no={offer.offerNo} prefix="o" />
                    <OfferStateChip state={offer.state} />
                  </>
                }
              >
                <OneLine text={offer.label} />
                <span style={NOTE}>
                  Quantity {offer.setCount} → {offer.setCount + 1}
                </span>
                {isListedState(offer.state) ? (
                  <span style={{ ...NOTE, color: "var(--color-warning)" }}>
                    Live: flagged as changed — update the listing on {platformName}.
                  </span>
                ) : null}
              </DestinationCard>
            );
          })}
          <DestinationCard
            id={`${radioName}-new`}
            radioName={hasMatches ? radioName : undefined}
            chosen={targetId === null}
            onChoose={() => setPicked(null)}
            heading="New offer"
          >
            <span style={NOTE}>
              Created as <strong>Preparing</strong> on {platformName}, holding the series as one set.
            </span>
            {facebookGroup}
          </DestinationCard>
        </div>
        {targets.biddingMatches.map((offerId) => {
          const offer = similarById.get(offerId);
          return offer ? (
            <span
              key={offerId}
              style={{ ...NOTE, display: "inline-flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap", flexShrink: 0 }}
            >
              <EntityNoChip entity="offer" no={offer.offerNo} prefix="o" />
              {offer.label} already lists this series but is in active bidding, so it receives nothing.
            </span>
          ) : null;
        })}
        {changes.length === 0 ? (
          <span style={{ ...NOTE, flexShrink: 0 }}>Every chosen copy is available, so no other offer changes.</span>
        ) : (
          <>
            {consequences.map((group) => (
              <div key={group.kind} style={{ flexShrink: 0 }}>
                <Callout tone={group.kind === "withdrawn" ? "neutral" : "warning"}>
                  {consequenceNote(
                    group.kind,
                    group.offerIds.flatMap((id) => offerRefs.get(id) ?? []),
                    changes.length,
                    platformName
                  )}
                </Callout>
              </div>
            ))}
            <div style={{ display: "flex", alignItems: "baseline", gap: "0.5rem", flexWrap: "wrap", flexShrink: 0 }}>
              <span style={{ fontWeight: 600, color: "var(--color-text-primary)" }}>
                Taken from {changes.length === 1 ? "1 single offer" : `${changes.length} single offers`}
              </span>
              <span style={NOTE}>
                {changes.length === 1
                  ? "— its other sets stay where they are."
                  : "— the other sets in them stay where they are."}
              </span>
            </div>
            <div style={OFFERS_TABLE_SCROLL}>
              <table style={OFFERS_TABLE}>
                <colgroup>
                  <col style={{ width: "6rem" }} />
                  <col />
                  <col style={{ width: "8rem" }} />
                  <col style={{ width: "10rem" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th style={OFFERS_TH}>Offer</th>
                    <th style={OFFERS_TH}>Title</th>
                    <th style={OFFERS_TH}>Status</th>
                    <th style={OFFERS_TH}>After</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.map(({ change, offer }) => (
                    <tr key={change.offerId}>
                      <td style={OFFERS_TD}>
                        <Link href={`/c/${collectionSlug}/offers/${offer.offerId}`} style={LINK}>
                          <EntityNoChip entity="offer" no={offer.offerNo} prefix="o" />
                        </Link>
                      </td>
                      <td style={OFFERS_TD}>
                        <OneLine text={offer.label} />
                      </td>
                      <td style={OFFERS_TD}>
                        <OfferStateChip state={offer.state} />
                      </td>
                      <td
                        style={{
                          ...OFFERS_TD,
                          color: change.live && change.emptied ? "var(--color-warning)" : "var(--color-text-secondary)",
                        }}
                      >
                        {afterLabel(change)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <DialogActions
        actionLabel={pending ? "Composing…" : target ? "Add to the offer" : "Compose offer"}
        onCancel={onClose}
        onAction={commit}
        disabled={pending || (!target && facebook.loading) || groupMissing !== null}
        cancelDisabled={pending}
        // Why the action is off, beside it, rather than a refusal after the click (#1663).
        leading={
          groupMissing ? <span style={{ ...NOTE, color: "var(--color-warning)" }}>{groupMissing}</span> : undefined
        }
        error={error}
      />
    </DialogShell>
  );
}

/** How one series fared under *Compose all* (#3392). */
type ComposeAllStatus =
  | { kind: "waiting" }
  | { kind: "running" }
  | { kind: "composed"; result: ComposeSeriesResult }
  | { kind: "skipped"; message: string }
  | { kind: "refused"; message: string };

interface ComposeAllRow {
  series: RecombinationSeriesView;
  /** As the screen read it when the dialog opened; each commit plans again over a fresh read. */
  plan: SeriesCompositionPlan | null;
}

/**
 * Every listed series composed after one confirmation (#3392). The preview is each series planned the
 * way its card would compose it with the defaults taken ({@link planSeriesComposition}); the commit
 * then goes series by series, **re-reading the screen's series before each one** and planning it again
 * over that read, so a copy or an offer an earlier series took never makes a later one refuse on what
 * it showed. A series no longer listed by then is skipped and named; a refusal is named and the rest
 * carry on — each commit is its own, as on its card.
 */
function ComposeAllDialog({
  series,
  chosenBySeries,
  collectionId,
  collectionSlug,
  platformId,
  platformName,
  criteriaQuery,
  onComposed,
  onClose,
}: {
  series: readonly RecombinationSeriesView[];
  chosenBySeries: Readonly<Record<string, Record<string, string>>>;
  collectionId: string;
  collectionSlug: string;
  platformId: string;
  platformName: string;
  criteriaQuery: string;
  onComposed: (result: ComposeSeriesResult, checklistName: string) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { invalidateAll } = useInvalidateOffers();
  const { toast } = useToast();
  // Planned once, on what the dialog opened over: the preview must not move under the cursor.
  const [rows] = useState<ComposeAllRow[]>(() =>
    series.map((one) => ({ series: one, plan: planSeriesComposition(one, chosenBySeries[one.key] ?? {}) }))
  );
  const [chosenAtOpen] = useState(chosenBySeries);
  const [phase, setPhase] = useState<"review" | "running" | "done">("review");
  const [statuses, setStatuses] = useState<Record<string, ComposeAllStatus>>({});
  const setStatus = (key: string, status: ComposeAllStatus) => setStatuses((prev) => ({ ...prev, [key]: status }));

  const facebook = useFacebookGroupChoice(collectionId, platformId);
  const anyNew = rows.some((row) => row.plan && row.plan.target.offerId === null);
  const asksGroup = anyNew && facebook.isFacebook;
  const groupMissing = anyNew ? facebook.missing : null;

  // The single offers changed, each counted once across the series, in the dialog's three notes.
  const offerRefs = new Map<string, RecombinationOfferRef>();
  for (const row of rows) {
    for (const slot of row.series.slots) {
      for (const filler of slot.fillers) for (const offer of filler.offers) offerRefs.set(offer.offerId, offer);
    }
  }
  const byKind = new Map<string, Set<string>>();
  for (const row of rows) {
    for (const change of row.plan?.outcome ?? []) {
      const kind = compositionConsequenceOf(change);
      if (!kind) continue;
      const ids = byKind.get(kind) ?? new Set<string>();
      ids.add(change.offerId);
      byKind.set(kind, ids);
    }
  }
  const count = (kind: string) => byKind.get(kind)?.size ?? 0;
  const offersWord = (n: number) => (n === 1 ? "1 offer" : `${n} offers`);
  const notes: { tone: "warning" | "neutral"; text: string }[] = [];
  if (count("live-emptied") > 0) {
    notes.push({
      tone: "warning",
      text: `${offersWord(count("live-emptied"))} live on ${platformName} end up empty. They stay as they are and appear in Needs action: take each listing down on ${platformName}, then withdraw the offer.`,
    });
  }
  if (count("live-kept") > 0) {
    notes.push({
      tone: "warning",
      text: `${offersWord(count("live-kept"))} live on ${platformName} keep other sets and are flagged as changed: update each listing on ${platformName}.`,
    });
  }
  if (count("withdrawn") > 0) {
    notes.push({
      tone: "neutral",
      text: `${offersWord(count("withdrawn"))} not listed yet end up empty, so they are withdrawn.`,
    });
  }

  const ready = rows.filter((row) => row.plan !== null);
  const done = Object.values(statuses).filter((status) => status.kind !== "waiting" && status.kind !== "running").length;

  async function run() {
    setPhase("running");
    const groupChoice = facebook.choice();
    const { composeSeriesOfferAction } = await import("@/app/actions/offers");
    let composed = 0;
    let newOffers = 0;
    for (const row of ready) {
      const key = row.series.key;
      setStatus(key, { kind: "running" });
      try {
        const fresh = await queryClient.fetchQuery({
          ...seriesFromSinglesQuery(collectionId, platformId, criteriaQuery),
          staleTime: 0,
        });
        const now = fresh.series.find((one) => one.key === key);
        const plan = now ? planSeriesComposition(now, chosenAtOpen[key] ?? {}) : null;
        if (!now || !plan) {
          setStatus(key, {
            kind: "skipped",
            message: "No longer complete here — a series composed before it took a copy it needed, or its copies changed.",
          });
          continue;
        }
        const result = await composeSeriesOfferAction(
          collectionId,
          platformId,
          now.checklistId,
          now.combination,
          criteriaQuery,
          plan.picks,
          plan.target,
          plan.target.offerId ? NO_FACEBOOK_CHOICE : groupChoice
        );
        if (result.status !== "success") {
          setStatus(key, { kind: "refused", message: result.message });
          continue;
        }
        composed += 1;
        if (result.addedToOfferNo === null) newOffers += 1;
        setStatus(key, { kind: "composed", result });
        onComposed(result, now.checklistName);
      } catch {
        setStatus(key, { kind: "refused", message: "Could not be composed. Try it again from its card." });
      }
    }
    if (newOffers > 0) facebook.remember();
    await invalidateAll(collectionId);
    setPhase("done");
    if (composed > 0) {
      toast({ message: composed === 1 ? "1 series composed" : `${composed} series composed` });
    }
  }

  const running = phase === "running";
  return (
    <DialogShell
      title={`Compose all ${rows.length} series`}
      onClose={running ? () => {} : onClose}
      dismissable={!running}
      maxWidth={FORM_DIALOG_COLUMNS_WIDTH}
    >
      <div style={COMPOSE_BODY}>
        <span style={{ ...NOTE, flexShrink: 0 }}>
          Each series is composed as its own card would compose it: the copies chosen on a card stay,
          the rest are chosen as <em>Choose one of each</em> chooses them, and a series goes into the
          offer that already lists it where there is one — otherwise into a new Preparing offer.
        </span>
        {phase === "review"
          ? notes.map((note) => (
              <div key={note.text} style={{ flexShrink: 0 }}>
                <Callout tone={note.tone}>{note.text}</Callout>
              </div>
            ))
          : null}
        {asksGroup && phase === "review" ? (
          <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", flexShrink: 0 }}>
            <span style={{ fontWeight: 600, color: "var(--color-text-secondary)" }}>Facebook group of the new offers</span>
            <FacebookGroupSelect
              ariaLabel="Facebook group the new offers are in"
              groups={facebook.groups}
              value={facebook.groupId}
              onChange={facebook.choose}
              style={{ ...FILTER_CONTROL_STYLE, cursor: "pointer" }}
            />
          </label>
        ) : null}
        <div style={OFFERS_TABLE_SCROLL}>
          <table style={OFFERS_TABLE}>
            <colgroup>
              <col />
              <col style={{ width: "5rem" }} />
              <col style={{ width: "11rem" }} />
              <col style={{ width: phase === "review" ? "10rem" : "16rem" }} />
            </colgroup>
            <thead>
              <tr>
                <th style={OFFERS_TH}>Series</th>
                <th style={OFFERS_TH}>Copies</th>
                <th style={OFFERS_TH}>Goes to</th>
                <th style={OFFERS_TH}>{phase === "review" ? "Single offers changed" : "Outcome"}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const target = row.plan?.target.offerId
                  ? row.series.similar.offers.find((offer) => offer.offerId === row.plan!.target.offerId)
                  : undefined;
                const changed = row.plan?.outcome ?? [];
                const live = changed.filter((change) => change.live).length;
                return (
                  <tr key={row.series.key}>
                    <td style={OFFERS_TD}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
                        <span style={{ color: "var(--color-text-primary)" }}>{row.series.checklistName}</span>
                        {row.series.combinationLabels.map((label) => (
                          <span key={label} style={ROW_CHIP}>
                            {label}
                          </span>
                        ))}
                      </span>
                    </td>
                    <td style={OFFERS_TD}>{row.series.slots.length}</td>
                    <td style={OFFERS_TD}>
                      {!row.plan ? (
                        <span style={NOTE}>—</span>
                      ) : target ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
                          Add to <EntityNoChip entity="offer" no={target.offerNo} prefix="o" />
                          <OfferStateChip state={target.state} />
                        </span>
                      ) : (
                        "New offer"
                      )}
                    </td>
                    <td style={OFFERS_TD}>
                      {phase === "review" ? (
                        !row.plan ? (
                          <span style={{ ...NOTE, color: "var(--color-warning)" }}>Cannot be planned; compose it from its card.</span>
                        ) : changed.length === 0 ? (
                          <span style={NOTE}>none</span>
                        ) : (
                          <span style={{ color: live > 0 ? "var(--color-warning)" : "var(--color-text-secondary)" }}>
                            {changed.length}
                            {live > 0 ? `, ${live} live` : ""}
                          </span>
                        )
                      ) : (
                        <ComposeAllOutcome
                          status={statuses[row.series.key] ?? { kind: row.plan ? "waiting" : "skipped", message: "Not planned." }}
                          collectionSlug={collectionSlug}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {phase === "done" ? (
        <DialogFooter>
          <DialogPrimaryButton type="button" onClick={onClose}>
            Close
          </DialogPrimaryButton>
        </DialogFooter>
      ) : (
        <DialogActions
          actionLabel={
            running
              ? `Composing ${Math.min(done + 1, ready.length)} of ${ready.length}…`
              : `Compose ${ready.length} series`
          }
          onCancel={onClose}
          onAction={run}
          disabled={running || ready.length === 0 || (anyNew && facebook.loading) || groupMissing !== null}
          cancelDisabled={running}
          leading={
            groupMissing && !running ? (
              <span style={{ ...NOTE, color: "var(--color-warning)" }}>{groupMissing}</span>
            ) : undefined
          }
        />
      )}
    </DialogShell>
  );
}

function ComposeAllOutcome({ status, collectionSlug }: { status: ComposeAllStatus; collectionSlug: string }) {
  switch (status.kind) {
    case "waiting":
      return <span style={NOTE}>Waiting</span>;
    case "running":
      return <span style={NOTE}>Composing…</span>;
    case "composed":
      return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
          <Icon name="check" size="xs" />
          {status.result.addedToOfferNo !== null ? "Added to" : "Created"}
          <Link href={`/c/${collectionSlug}/offers/${status.result.offerId}`} style={LINK}>
            <EntityNoChip entity="offer" no={status.result.offerNo} prefix="o" />
          </Link>
        </span>
      );
    case "skipped":
      return <span style={NOTE}>Skipped. {status.message}</span>;
    case "refused":
      return <span style={{ ...NOTE, color: "var(--color-warning)" }}>{status.message}</span>;
  }
}

// The compose dialog's layout (#2472, from the mockup approved on 2026-11-09). The body is a column
// whose only shrinking, scrolling part is the table of single offers.
const COMPOSE_BODY: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  display: "flex",
  flexDirection: "column",
  gap: "0.875rem",
  padding: "1.5rem",
  fontSize: "0.875rem",
};

const DESTINATIONS: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: "0.75rem",
  flexShrink: 0,
};

const OFFERS_TABLE_SCROLL: React.CSSProperties = {
  flex: "0 1 auto",
  minHeight: "6rem",
  overflowY: "auto",
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
};

const OFFERS_TABLE: React.CSSProperties = {
  width: "100%",
  tableLayout: "fixed",
  borderCollapse: "collapse",
  fontSize: "0.8125rem",
};

const OFFERS_TH: React.CSSProperties = {
  position: "sticky",
  top: 0,
  zIndex: 1,
  padding: "0.375rem 0.75rem",
  textAlign: "left",
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-subtle)",
  borderBottom: "1px solid var(--color-border)",
};

const OFFERS_TD: React.CSSProperties = {
  padding: "0.375rem 0.75rem",
  borderBottom: "1px solid var(--color-border)",
  verticalAlign: "middle",
};

/** One destination the series can go to, a card outlined when chosen (#2472). With a single
 *  destination there is nothing to choose, so it draws no radio. */
function DestinationCard({
  id,
  radioName,
  chosen,
  onChoose,
  heading,
  children,
}: {
  id: string;
  radioName: string | undefined;
  chosen: boolean;
  onChoose: () => void;
  heading: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      onClick={radioName ? onChoose : undefined}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.375rem",
        minWidth: 0,
        padding: "0.75rem 0.875rem",
        border: `1px solid ${chosen ? "var(--color-accent)" : "var(--color-border)"}`,
        boxShadow: chosen ? "0 0 0 1px var(--color-accent)" : undefined,
        borderRadius: "0.5rem",
        background: chosen ? "var(--color-accent-soft)" : "var(--color-bg-elevated)",
        cursor: radioName ? "pointer" : undefined,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
        {radioName ? (
          <input id={id} type="radio" name={radioName} checked={chosen} onChange={onChoose} style={{ margin: 0 }} />
        ) : null}
        <label
          htmlFor={radioName ? id : undefined}
          style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", cursor: radioName ? "pointer" : undefined }}
        >
          {heading}
        </label>
      </div>
      {children}
    </div>
  );
}

/** A title cut to one line; a hover shows it whole (#2472). */
function OneLine({ text }: { text: string }) {
  return (
    <Tooltip content={text} style={{ display: "block", minWidth: 0 }}>
      <span
        style={{
          display: "block",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          color: "var(--color-text-primary)",
        }}
      >
        {text}
      </span>
    </Tooltip>
  );
}

/** What a single offer is left with, under *After* (#2472). */
function afterLabel(change: CompositionOfferChange): string {
  const lost = change.setsLost > 1 ? `loses ${change.setsLost}, ` : "";
  if (change.withdrawn) return `${lost}withdrawn`;
  if (change.emptied) return `${lost}empty`;
  return `${lost}keeps ${change.setsLeft === 1 ? "1 set" : `${change.setsLeft} sets`}`;
}

/**
 * One consequence said once for the offers it covers (#2472), naming how many — *All 8 are live and
 * end up empty…* — instead of under every offer.
 */
function consequenceNote(
  kind: CompositionConsequence,
  offers: readonly RecombinationOfferRef[],
  total: number,
  platformName: string
): string {
  const n = offers.length;
  const one = n === 1;
  const subject = n === total ? (one ? "The offer is" : `All ${n} are`) : one ? "1 is" : `${n} are`;
  const pronoun = one ? "It" : "They";
  const listing = one ? "the listing" : "each listing";
  switch (kind) {
    case "live-emptied": {
      const states = [...new Set(offers.map((offer) => OFFER_STATE_LABEL[offer.state]))].join(" or ");
      return `${subject} live and ${one ? "ends" : "end"} up empty. ${pronoun} ${one ? "stays" : "stay"} ${states} and ${one ? "appears" : "appear"} in Needs action: take ${listing} down on ${platformName}, then withdraw the offer.`;
    }
    case "live-kept":
      return `${subject} live and ${one ? "keeps" : "keep"} other sets. ${pronoun} ${one ? "is" : "are"} flagged as changed: update ${listing} on ${platformName}.`;
    case "withdrawn":
      return `${subject} not listed yet and ${one ? "ends" : "end"} up empty, so ${one ? "it is" : "they are"} withdrawn.`;
  }
}

function StampName({ stamp }: { stamp: RecombinationStampName }) {
  return (
    <span style={{ color: "var(--color-text-primary)", minWidth: 0 }}>
      {stamp.catalogNumber ? (
        <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>{stamp.catalogNumber} </span>
      ) : null}
      <span style={{ color: "var(--color-text-secondary)" }}>{stamp.name ?? ""}</span>
    </span>
  );
}

/** A group of identical candidates drawn as one line (#1266). */
interface CollapsedLine {
  groupKey: string;
  /** Lowest number first. */
  itemIds: readonly string[];
  count: number;
  /** Whether the copy the line stands for is the group's lowest-numbered one. */
  lowest: boolean;
  onExpand: () => void;
}

/**
 * One candidate for a slot: its radio where there is a choice, its photo, and what it is. The photo sits
 * outside the label, so enlarging it — hover, or a click for the lightbox — never changes the choice.
 * A collapsed line stands for one named copy and says how many identical ones it holds.
 */
function CandidateLine({
  inputId,
  radio,
  filler,
  collapsed,
  collectionId,
  collectionSlug,
}: {
  inputId: string;
  radio: { name: string; checked: boolean; onChoose: () => void } | null;
  filler: RecombinationFiller;
  collapsed?: CollapsedLine;
  collectionId: string;
  collectionSlug: string;
}) {
  const body = (
    <>
      <FillerLine filler={filler} collectionSlug={collectionSlug} />
      {collapsed ? (
        <span style={NOTE}>
          {collapsed.lowest
            ? `the lowest number of ${collapsed.count} identical copies`
            : `chosen from ${collapsed.count} identical copies`}
        </span>
      ) : null}
    </>
  );
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
      {radio ? (
        <input
          id={inputId}
          type="radio"
          name={radio.name}
          checked={radio.checked}
          onChange={radio.onChoose}
          style={{ margin: 0 }}
        />
      ) : null}
      <CopyPhoto collectionId={collectionId} filler={filler} size={CANDIDATE_PHOTO} />
      {collapsed ? (
        <span style={{ ...ROW_CHIP, fontVariantNumeric: "tabular-nums" }}>×{collapsed.count}</span>
      ) : null}
      {radio ? (
        <label
          htmlFor={inputId}
          style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", cursor: "pointer", minWidth: 0 }}
        >
          {body}
        </label>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", minWidth: 0 }}>{body}</div>
      )}
      {collapsed ? (
        <button type="button" onClick={collapsed.onExpand} style={{ ...TEXT_BUTTON, marginLeft: "auto" }}>
          <Icon name="expand" size="xs" /> Show all {collapsed.count}
        </button>
      ) : null}
    </div>
  );
}

/** A copy's own photo (#1266) — the shared row thumbnail, so hovering enlarges it and a click opens
 *  the lightbox — or, where the copy has none, a frame that says so. */
function CopyPhoto({
  collectionId,
  filler,
  size,
}: {
  collectionId: string;
  filler: RecombinationFiller;
  size: string;
}) {
  if (filler.photos.length === 0) return <PhotoPlaceholder size={size} text="No photo" />;
  return <PhotoThumb collectionId={collectionId} photos={filler.photos} size={size} plain />;
}

function PhotoPlaceholder({ size, text }: { size: string; text: string }) {
  return (
    <div
      style={{
        flexShrink: 0,
        width: size,
        height: size,
        borderRadius: "0.375rem",
        border: "1px dashed var(--color-border)",
        background: "var(--color-bg-page)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        fontSize: "0.625rem",
        lineHeight: 1.2,
        color: "var(--color-text-muted)",
      }}
    >
      {text}
    </div>
  );
}

function FillerLine({ filler, collectionSlug }: { filler: RecombinationFiller; collectionSlug: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
      <Link
        href={`/c/${collectionSlug}/inventory/${filler.itemId}`}
        style={{ ...LINK, fontFamily: "monospace", fontVariantNumeric: "tabular-nums" }}
      >
        {formatItemNo(filler.itemNo)}
      </Link>
      {filler.condition ? <span style={ROW_CHIP}>{filler.condition}</span> : null}
      {filler.variant ? (
        <span style={NOTE}>
          variant {filler.variant.catalogNumber ?? filler.variant.name ?? ""}
        </span>
      ) : null}
      {filler.offers.length === 0 ? (
        <span style={NOTE}>not offered here yet</span>
      ) : (
        filler.offers.map((offer) => (
          <span
            key={offer.offerId}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem", minWidth: 0 }}
          >
            <span style={NOTE}>alone in</span>
            <EntityNoChip entity="offer" no={offer.offerNo} prefix="o" />
            <Link href={`/c/${collectionSlug}/offers/${offer.offerId}`} style={LINK}>
              {offer.label}
            </Link>
            <OfferStateChip state={offer.state} />
          </span>
        ))
      )}
      {/* The copy row's own *Promised* chip (#639), to the character: a promise is counted and named
          here, never a reason to leave the copy out. */}
      {filler.promisedIn ? (
        <Tooltip
          content={`Promised to ${filler.promisedIn.partnerName} in trade #${filler.promisedIn.tradeNo}, which has been agreed. It cannot go live on a marketplace while that stands.`}
        >
          <span
            style={{
              ...ROW_CHIP,
              color: "var(--color-accent)",
              borderColor: "var(--color-accent-border)",
              background: "var(--color-accent-soft)",
            }}
          >
            <Icon name="trades" size="sm" /> Promised · #{filler.promisedIn.tradeNo}
          </span>
        </Tooltip>
      ) : null}
    </div>
  );
}
