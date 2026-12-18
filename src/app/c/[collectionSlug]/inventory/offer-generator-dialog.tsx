"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import type { GeneratorCombinationPart, GeneratorLineView, GeneratorOfferRef } from "@/lib/offer-generator";
import {
  GENERATOR_MODES,
  GENERATOR_PACKAGINGS,
  generatorLotPlaces,
  generatorPostRefusal,
  generatorPostSizes,
  generatorPostTitles,
  generatorRequestParams,
  generatorSelection,
  keptResultingSetCount,
  listsCompleteSets,
  setsThenSinglesSummary,
  type GeneratorMode,
  type GeneratorPackaging,
  type GeneratorPostSplit,
  type GeneratorSelection,
  type MixPriority,
} from "@/lib/offer-generator-rules";
import { NO_MIXING, type SeriesMixing } from "@/lib/series-recombination-rules";
import type { CollectionAreaData } from "@/lib/areas";
import type { LocationData } from "@/lib/locations";
import { OFFER_STATE_LABEL } from "@/lib/offer-rules";
import type { FacebookCreateChoice } from "@/lib/facebook-post-rules";
import { suggestGeneratorPostTitle } from "@/lib/generator-post-title";
import { formatEntityNo } from "@/lib/quick-jump";
import { generationProgressLine, type GenerationProgressView } from "@/lib/offer-generation-progress-rules";
import { IndeterminateBar, ProgressBar } from "@/app/progress-bar";
import { DIALOG_MAX_HEIGHT, DIALOG_MAX_WIDTH, DialogActions, DialogBody, DialogShell } from "@/app/dialog-shell";
import { formControl } from "@/app/control-style";
import { Icon } from "@/app/icons";
import { ROW_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { CertificateStatusChip, ConditionChip } from "@/app/c/[collectionSlug]/shared/dictionary-chip";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { FilterChip } from "@/app/c/[collectionSlug]/shared/filter-chip";
import { useCollectionCertificateStatuses } from "@/app/c/[collectionSlug]/shared/use-certificate-statuses";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import { Callout, Empty, SkeletonBlock } from "@/app/c/[collectionSlug]/offers/lot-builder/lot-builder-chrome";
import { OfferStateChip } from "@/app/c/[collectionSlug]/offers/offer-badges";
import {
  ListedElsewhereCopyNote,
  ListedElsewhereMarker,
  ListedElsewhereSummary,
} from "@/app/c/[collectionSlug]/offers/listed-elsewhere-note";
import type { ListedElsewhereCopy } from "@/lib/listed-elsewhere-rules";
import { useOfferGeneratorPreview } from "@/app/c/[collectionSlug]/offers/use-offers-query";
import { useProposalChoice } from "@/app/c/[collectionSlug]/offers/proposals/use-proposal-choice";
import { CheckCell } from "@/app/c/[collectionSlug]/shared/cell-target";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { SpecialisedChecklistsToggle } from "@/app/c/[collectionSlug]/shared/specialised-checklists";
import { usePersistedFlag } from "@/app/c/[collectionSlug]/shared/use-persisted-flag";
import { usePersistedCollectionValue } from "@/app/c/[collectionSlug]/shared/use-persisted-collection-value";
import { InventoryItemRow } from "./inventory-item-row";
import { useCollectionFormats } from "./use-inventory-query";
import { SELECT_STRIP } from "./inventory-copy-list";

// Generating offers in bulk (#1287): quick offer mode's platform and status (#537), applied to every
// copy the collector can see in one pass instead of one click per offer. The dialog asks the two
// questions the pass needs — complete series or singles, one multi-quantity offer or an offer per set —
// and shows the whole plan before anything is written: every offer on one line, new or added to an
// existing one (#1368), its copies a click away, and the copies left out and why. Confirming sends the plan
// back only to be compared with a fresh one (#717).
//
// Every proposed offer is ticked to begin with and can be left out (#1887). A tick asks for no fresh
// plan — an unticked offer's copies go to no other offer, they stay where they are — so the ticks are
// this dialog's own state, the counts follow them through `generatorSelection`, and only the commit
// carries them (`skip`). An expanded offer draws its copies with the app's own copy row.
//
// A complete set may mix conditions, certificates or formats (#2102), with Series from Singles' own
// switches (#1265), and with one on, the collector says which sets come first. The switches belong to
// Complete sets: Singles is sent no mixing, so it lists what it always listed.
//
// *Complete sets, then singles* (#2567) lists both halves of one split in one run — the sets first,
// the sets' rules (mixing included) deciding them, then every copy they left as a single — each line
// marked Set or Single. It is the mode the dialog first opens in; after that, the last one chosen,
// remembered per collection like the packing.
//
// A checklist of a single stamp can count as a complete set (#2202), so a collector listing complete
// series only does not lose every one-stamp issue. The switch starts on and is remembered in this
// browser. Unlike mixing it travels with both modes: a copy it makes a set is no longer a single, so
// running both passes still lists that copy once.
//
// On Facebook, a pass whose offers are not yet up can put the offers it creates into one new post
// (#2030), as its lots in the preview's order — the batch gathered from the start, with no *Post
// together…* afterwards. Like the ticks, the post's title is carried by the commit alone.
//
// The option starts ticked wherever a post can be made (#2105) — offers for a group nearly always go up
// together — and its title is suggested from the area and the years of what the pass puts into new
// offers. Both follow the plan and the ticks until the collector touches them; from then on theirs stands.
//
// On Direct, the offers it creates can instead become the lots of an open proposal (#2287) — the
// lots for one buyer generated straight from the copies ticked for them. Picked here, none by default,
// and like the post carried by the commit alone.

/** Which copies the pass is over: the ticked ones in view, or everything the list's filters show. */
export type OfferGeneratorInput =
  | { kind: "ticked"; itemIds: string[] }
  | { kind: "filtered"; filters: string };

export interface OfferGeneratorOutcome {
  createdOffers: number;
  changedOffers: number;
  /** The new posts the created offers are the lots of (#2030), in order — several where the limit on
   *  lots per post split them (#2480); empty when none was asked for. */
  posts: { postNo: number }[];
  /** The proposal the created offers became lots of (#2287), when one was picked. */
  proposal: { proposalNo: number } | null;
}

const MODES: { value: GeneratorMode; label: string; hint: string }[] = [
  {
    value: "checklists",
    label: "Complete sets",
    hint: "Every complete checklist becomes one set — in one condition, certificate and format, unless it may mix them.",
  },
  {
    value: "singles",
    label: "Singles",
    hint: "Every copy left once the complete sets are taken out becomes a set of its own.",
  },
  {
    value: "sets-then-singles",
    label: "Complete sets, then singles",
    hint: "Both in one run: the complete sets first, then every copy left over as a single.",
  },
];

const PACKAGINGS: { value: GeneratorPackaging; label: string; hint: string }[] = [
  {
    value: "multi",
    label: "Multi-quantity",
    hint: "Identical sets share one offer — added to an existing offer where one already lists them.",
  },
  {
    value: "separate",
    label: "Separate offers",
    hint: "Every set gets a new offer of its own, even where a similar offer already exists.",
  },
  {
    value: "one",
    label: "One of each",
    hint: "Of identical sets only one is listed; the rest stay where they are.",
  },
];

const PRIORITIES: { value: MixPriority; label: string; hint: string }[] = [
  {
    value: "same-first",
    label: "Same value first",
    hint: "Sets in one value are formed first; only the copies left over are mixed.",
  },
  {
    value: "free",
    label: "Mix freely",
    hint: "Sets are formed in the usual order, pure or mixed.",
  },
];

/** Where the one-stamp switch is remembered (#2202): a standing preference, not a pass's. */
const ONE_STAMP_SETS_KEY = "stamporama:offer-generator:one-stamp-sets";

/** Where the last mode chosen is remembered (#2567), per collection; absent, Complete sets, then singles. */
const MODE_NAMESPACE = "offer-generator-mode";

/** Where the packing of identical sets is remembered (#2485), per collection; absent, Multi-quantity. */
const PACKAGING_NAMESPACE = "offer-generator-packaging";

const FIELDSET: React.CSSProperties = {
  border: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: "0.375rem",
  minWidth: 0,
};

const LEGEND: React.CSSProperties = {
  padding: 0,
  marginBottom: "0.25rem",
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "var(--color-text-secondary)",
};

const OPTION: React.CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: "0.5rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-primary)",
  cursor: "pointer",
};

const HINT: React.CSSProperties = { fontSize: "0.75rem", color: "var(--color-text-secondary)" };

/** The two ways the limit spreads the lots (#2480); the first is chosen when the dialog opens. */
const POST_SPLITS: { value: GeneratorPostSplit; label: string }[] = [
  { value: "fill", label: "Fill to the limit" },
  { value: "even", label: "Even" },
];

/** 40, 40 and 5 — each post's lots, as the hint names them. */
function listSizes(sizes: readonly number[]): string {
  return sizes.length < 2 ? sizes.join("") : `${sizes.slice(0, -1).join(", ")} and ${sizes[sizes.length - 1]}`;
}

const TITLE_INPUT: React.CSSProperties = {
  ...formControl,
  width: "24rem",
  padding: "0.375rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

const LIMIT_INPUT: React.CSSProperties = { ...TITLE_INPUT, width: "5.5rem" };

// Fixed columns, so fifty lines read as a table: tick, toggle, name, combination, catalogue, quantity,
// outcome (#1368, the tick #1887). The tick is the copy list's own strip, so it runs from the row's
// left edge and the row pads only on the right.
const LINE: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "2.5rem 1.25rem minmax(0, 1fr) 8rem minmax(0, 1fr) 2.5rem 16rem",
  alignItems: "center",
  columnGap: "0.75rem",
  padding: "0.375rem 0.75rem 0.375rem 0",
  fontSize: "0.8125rem",
  cursor: "pointer",
};

const CELL: React.CSSProperties = {
  display: "block",
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const TOGGLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "1.25rem",
  height: "1.25rem",
  padding: 0,
  border: "none",
  background: "none",
  color: "var(--color-text-secondary)",
  cursor: "pointer",
};

const SELECT: React.CSSProperties = {
  maxWidth: "100%",
  padding: "0.25rem 0.375rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.75rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

const NONE_LISTED: readonly ListedElsewhereCopy[] = [];

/** A preview query with its swaps left out: what a swap keeps the plan on screen across (#2479). */
function withoutSwaps(query: string): string {
  const params = new URLSearchParams(query);
  params.delete("swaps");
  return params.toString();
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function OfferGeneratorDialog({
  collectionId,
  areas,
  locations,
  baseCurrency,
  platformId,
  platformName,
  facebook,
  groupMaxLotsPerPost = null,
  direct = false,
  input,
  onClose,
  onDone,
}: {
  collectionId: string;
  /** What an expanded offer's copy rows are drawn with (#1887). */
  areas: CollectionAreaData[];
  locations: LocationData[];
  baseCurrency: string;
  platformId: string;
  platformName: string;
  /** On Facebook, the group every new offer is in and when an auction there closes (#1663). */
  facebook: FacebookCreateChoice;
  /** The group's *Max lots per post* (#2480), what this run's limit starts from; null is none. */
  groupMaxLotsPerPost?: number | null;
  /** The platform is Direct, whose new offers may become the lots of a proposal (#2287). */
  direct?: boolean;
  input: OfferGeneratorInput;
  onClose: () => void;
  onDone: (outcome: OfferGeneratorOutcome) => void;
}) {
  const [storedMode, setMode] = usePersistedCollectionValue(MODE_NAMESPACE, collectionId);
  const mode: GeneratorMode = GENERATOR_MODES.includes(storedMode as GeneratorMode)
    ? (storedMode as GeneratorMode)
    : "sets-then-singles";
  const [storedPackaging, setPackaging] = usePersistedCollectionValue(PACKAGING_NAMESPACE, collectionId);
  const packaging: GeneratorPackaging = GENERATOR_PACKAGINGS.includes(storedPackaging as GeneratorPackaging)
    ? (storedPackaging as GeneratorPackaging)
    : "multi";
  const [mixing, setMixing] = useState<SeriesMixing>(NO_MIXING);
  const [priority, setPriority] = useState<MixPriority>("same-first");
  const [oneStampSets, setOneStampSets] = usePersistedFlag(ONE_STAMP_SETS_KEY, true);
  // An axis the collection defines nothing on has one value, so its switch is not drawn (#1265's rule).
  const { data: certificateStatuses = [] } = useCollectionCertificateStatuses(collectionId);
  const { data: formats = [] } = useCollectionFormats(collectionId);
  const mixesAny = mixing.condition || mixing.certificate || mixing.format;
  const [targets, setTargets] = useState<Record<string, string>>({});
  // Copies already in an open offer elsewhere swapped for a twin listed nowhere (#2339), copy → twin.
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  // The lines left out, by id — kept rather than the ticked ones, so every offer starts ticked and a
  // line the plan newly proposes after a change of mode or packaging is ticked too (#1887).
  const [skip, setSkip] = useState<ReadonlySet<string>>(() => new Set());
  // In a new post (#2030): offered on Facebook only. The offers a pass creates start Preparing (#2322),
  // so none of them is up yet.
  const offerPost = !!facebook.facebookGroupId;
  // Null until the collector ticks, unticks or types: until then the plan decides (#2105).
  const [inPostChoice, setInPostChoice] = useState<boolean | null>(null);
  const [typedTitle, setTypedTitle] = useState<string | null>(null);
  // The most lots in one post (#2480): the group's, changed here for this run only; empty is no limit.
  const [limitText, setLimitText] = useState(groupMaxLotsPerPost == null ? "" : String(groupMaxLotsPerPost));
  const [postSplit, setPostSplit] = useState<GeneratorPostSplit>("fill");
  const maxLotsPerPost = limitText.trim() === "" ? null : Number(limitText);
  // Into a proposal (#2287): on Direct only, among the proposals being prepared (#2307); empty is none.
  // It starts on the proposal last chosen here or in *New offer* (#2304), and remembers the choice.
  const proposalChoice = useProposalChoice(collectionId, direct);
  const openProposals = proposalChoice.proposals;
  const [chosenProposal, setChosenProposal] = useState<string | null>(null);
  const proposalId = chosenProposal ?? proposalChoice.remembered;
  const intoProposal = direct && openProposals.some((p) => p.proposalId === proposalId) ? proposalId : "";
  const [error, setError] = useState<string | undefined>();
  const [isPending, startTransition] = useTransition();
  // The confirmed pass being written (#3394): its id, and how far the server says it has got.
  const [runId, setRunId] = useState<string | null>(null);
  const [progress, setProgress] = useState<GenerationProgressView | null>(null);
  useGenerationProgress(collectionId, isPending ? runId : null, setProgress);
  const vendorMaps = useAreaVendorMaps(areas, collectionId);

  const request = useMemo(
    () => ({
      platformId,
      mode,
      packaging,
      mixing: listsCompleteSets(mode) ? mixing : NO_MIXING,
      priority,
      oneStampSets,
      itemIds: input.kind === "ticked" ? input.itemIds : null,
      filters: input.kind === "filtered" ? input.filters : "",
      targets,
      skip: [] as string[],
      facebook,
      swaps,
    }),
    [platformId, mode, packaging, mixing, priority, oneStampSets, input, targets, facebook, swaps]
  );
  // The preview's query never carries the ticks: a tick changes what is written, not the plan.
  const query = useMemo(() => generatorRequestParams(request).toString(), [request]);
  // A swap re-plans with the twin in (#2339), but the plan on screen stays until the new one is read,
  // so an expanded line stays open where the Swap was clicked (#2479). Any other change shows the wait.
  const { data: preview, isLoading, isError, isPlaceholderData } = useOfferGeneratorPreview(
    collectionId,
    query,
    (previous) => withoutSwaps(previous) === withoutSwaps(query)
  );

  const lines = useMemo(() => preview?.lines ?? [], [preview]);
  const selection = useMemo(() => generatorSelection(lines, skip), [lines, skip]);
  const { newOffers, changedOffers } = selection;
  // What the plan says about a post, kept from the last plan read, so a mode change does not untick the
  // option and empty the title while the next plan loads.
  const suggestedTitle = useMemo(
    () =>
      suggestGeneratorPostTitle(
        areas,
        lines.flatMap((line) => (line.target.kind === "new" && !skip.has(line.id) ? line.sets.flat() : []))
      ),
    [areas, lines, skip]
  );
  const planNow = preview ? { possible: newOffers >= 2, title: suggestedTitle } : null;
  const [plan, setPlan] = useState({ possible: false, title: "" });
  if (planNow && (planNow.possible !== plan.possible || planNow.title !== plan.title)) setPlan(planNow);
  const inPost = inPostChoice ?? plan.possible;
  const postTitle = typedTitle ?? plan.title;
  const intoPost = offerPost && inPost;
  const postRefusal = intoPost
    ? generatorPostRefusal({ facebookGroupId: facebook.facebookGroupId, newOffers, title: postTitle, maxLotsPerPost })
    : null;
  // How many lots each new post takes (#2480): one post with no limit or a pass that fits under it.
  const postSizes = useMemo(
    () => (intoPost ? generatorPostSizes(newOffers, maxLotsPerPost, postSplit) : []),
    [intoPost, newOffers, maxLotsPerPost, postSplit]
  );
  const canConfirm =
    !!preview &&
    !isPlaceholderData &&
    newOffers + changedOffers > 0 &&
    !preview.creationBlock &&
    !postRefusal &&
    !isPending;
  // Each ticked new offer's lot, in the preview's order — the order the lots are written — and its post
  // when the limit makes several (#2480), each post's lots numbered from 1.
  const lotPlaces = useMemo(() => {
    const places = generatorLotPlaces(postSizes);
    const byLine = new Map<string, string>();
    for (const line of lines) {
      if (line.target.kind !== "new" || skip.has(line.id)) continue;
      const place = places[byLine.size];
      if (!place) break;
      byLine.set(line.id, postSizes.length > 1 ? `post ${place.post} · lot ${place.lot}` : `lot ${place.lot}`);
    }
    return byLine;
  }, [lines, skip, postSizes]);
  const allTicked = lines.length > 0 && selection.leftOffers === 0;
  // The copies already in an open offer, by the line they are on: the ticked lines only, as the note
  // spoke of the copies the ticked lines would list (#2339). A copy swapped out goes at once, before
  // the plan with its twin is read (#2479).
  const listedByLine = useMemo(() => {
    const byItem = new Map((preview?.listedElsewhere ?? []).map((copy) => [copy.itemId, copy]));
    const byLine = new Map<string, ListedElsewhereCopy[]>();
    for (const line of lines) {
      if (skip.has(line.id)) continue;
      const listed = line.sets.flatMap((set) =>
        set.flatMap((copy) => {
          const entry = byItem.get(copy.id);
          return entry && !(copy.id in swaps) ? [entry] : [];
        })
      );
      if (listed.length > 0) byLine.set(line.id, listed);
    }
    return byLine;
  }, [lines, skip, preview, swaps]);
  const listedElsewhere = useMemo(() => [...listedByLine.values()].flat(), [listedByLine]);

  function swap(pairs: { from: string; to: string }[]) {
    setSwaps((prev) => ({ ...prev, ...Object.fromEntries(pairs.map(({ from, to }) => [from, to])) }));
  }

  function toggleLine(lineId: string) {
    setSkip((prev) => {
      const next = new Set(prev);
      if (next.has(lineId)) next.delete(lineId);
      else next.add(lineId);
      return next;
    });
  }

  function toggleAll() {
    setSkip(allTicked ? new Set(lines.map((line) => line.id)) : new Set());
  }

  const created = `Create ${plural(newOffers, "offer", "offers")}${
    intoPost
      ? postSizes.length > 1
        ? ` in ${postSizes.length} new posts`
        : " in a new post"
      : intoProposal
        ? " in the proposal"
        : ""
  }`;
  const actionLabel =
    changedOffers > 0 && newOffers > 0
      ? `${created}, add to ${changedOffers}`
      : changedOffers > 0
        ? `Add to ${plural(changedOffers, "offer", "offers")}`
        : created;

  function confirm() {
    if (!preview) return;
    setError(undefined);
    const shown = preview.fingerprint;
    // Only the ids of lines on screen: one left over from another mode names nothing in this plan.
    const commitQuery = generatorRequestParams({
      ...request,
      skip: lines.flatMap((line) => (skip.has(line.id) ? [line.id] : [])),
      ...(intoPost
        ? { postTitle, ...(maxLotsPerPost !== null ? { maxLotsPerPost, postSplit } : {}) }
        : {}),
      ...(intoProposal ? { proposalId: intoProposal } : {}),
    }).toString();
    const run =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    setRunId(run);
    setProgress(null);
    startTransition(async () => {
      const { generateOffersAction } = await import("@/app/actions/offers");
      const result = await generateOffersAction(collectionId, commitQuery, shown, run);
      if (result.status === "success") {
        if (direct) proposalChoice.remember(intoProposal);
        onDone({
          createdOffers: result.createdOffers,
          changedOffers: result.changedOffers,
          posts: result.posts.map((post) => ({ postNo: post.postNo })),
          proposal: intoProposal
            ? { proposalNo: openProposals.find((p) => p.proposalId === intoProposal)!.proposalNo }
            : null,
        });
      } else {
        setError(result.message);
      }
    });
  }

  return (
    <DialogShell
      title={`Generate offers on ${platformName}`}
      onClose={() => {
        if (!isPending) onClose();
      }}
      maxWidth={DIALOG_MAX_WIDTH}
      height={DIALOG_MAX_HEIGHT}
    >
      <DialogBody>
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <div style={{ ...HINT, fontSize: "0.8125rem" }}>
            From{" "}
            {input.kind === "ticked"
              ? `the ${plural(input.itemIds.length, "ticked copy", "ticked copies")} in view`
              : "the copies the list's filters show"}
            , as <strong>{OFFER_STATE_LABEL.preparing}</strong> offers with no asking price and no listing URL — the
            same as quick offer mode.
          </div>
          {/* Which checklists count as sets an offer may be built on (#1617). */}
          <div>
            <SpecialisedChecklistsToggle />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1.5rem" }}>
            <fieldset style={FIELDSET}>
              <legend style={LEGEND}>What to list</legend>
              {MODES.map((option) => (
                <label key={option.value} style={OPTION}>
                  <input
                    type="radio"
                    name="generator-mode"
                    checked={mode === option.value}
                    onChange={() => setMode(option.value)}
                    disabled={isPending}
                  />
                  <span>
                    {option.label} <span style={HINT}>— {option.hint}</span>
                  </span>
                </label>
              ))}
              {listsCompleteSets(mode) && (
                <MixingSwitches
                  mixing={mixing}
                  priority={priority}
                  showCertificates={certificateStatuses.length > 0}
                  showFormats={formats.length > 0}
                  disabled={isPending}
                  onMixing={setMixing}
                  onPriority={setPriority}
                />
              )}
              <label style={{ ...OPTION, alignItems: "center", marginTop: "0.25rem" }}>
                <input
                  type="checkbox"
                  checked={oneStampSets}
                  onChange={(e) => setOneStampSets(e.target.checked)}
                  disabled={isPending}
                />
                <span>
                  One-stamp series count as complete sets{" "}
                  <span style={HINT}>— a copy of the stamp is then a set, not a single.</span>
                </span>
              </label>
            </fieldset>
            <fieldset style={FIELDSET}>
              <legend style={LEGEND}>How to pack identical sets</legend>
              {PACKAGINGS.map((option) => (
                <label key={option.value} style={OPTION}>
                  <input
                    type="radio"
                    name="generator-packaging"
                    checked={packaging === option.value}
                    onChange={() => setPackaging(option.value)}
                    disabled={isPending}
                  />
                  <span>
                    {option.label} <span style={HINT}>— {option.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          </div>

          {offerPost && (
            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
              <label style={{ ...OPTION, alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={inPost}
                  onChange={(e) => setInPostChoice(e.target.checked)}
                  disabled={isPending}
                />
                <span>
                  In a new post <span style={HINT}>— the new offers become its lots, in this order.</span>
                </span>
              </label>
              {inPost && (
                <>
                  <TextInput
                    aria-label="The post's title"
                    value={postTitle}
                    onChange={(e) => setTypedTitle(e.target.value)}
                    disabled={isPending}
                    placeholder="The post's title, e.g. Generalgouvernement 1940–44"
                    style={TITLE_INPUT}
                    {...NO_AUTOFILL}
                  />
                  <label style={{ ...OPTION, alignItems: "center" }}>
                    <span>Max lots per post</span>
                    <input
                      type="number"
                      aria-label="Max lots per post"
                      min={1}
                      step={1}
                      value={limitText}
                      onChange={(e) => setLimitText(e.target.value)}
                      disabled={isPending}
                      placeholder="No limit"
                      style={LIMIT_INPUT}
                    />
                  </label>
                  {maxLotsPerPost !== null && (
                    <span role="radiogroup" aria-label="How the lots are split" style={{ display: "flex", gap: "0.75rem" }}>
                      {POST_SPLITS.map((option) => (
                        <label key={option.value} style={{ ...OPTION, alignItems: "center" }}>
                          <input
                            type="radio"
                            name="generator-post-split"
                            checked={postSplit === option.value}
                            onChange={() => setPostSplit(option.value)}
                            disabled={isPending}
                          />
                          <span>{option.label}</span>
                        </label>
                      ))}
                    </span>
                  )}
                  {postRefusal ? (
                    <span style={HINT}>{postRefusal}</span>
                  ) : (
                    postSizes.length > 1 && (
                      <span style={HINT}>
                        — {postSizes.length} posts of {listSizes(postSizes)} lots, titled “
                        {generatorPostTitles(postTitle, postSizes.length)[0]}” to “
                        {generatorPostTitles(postTitle, postSizes.length)[postSizes.length - 1]}”.
                      </span>
                    )
                  )}
                </>
              )}
              {!inPost && preview && newOffers < 2 && (
                <span style={HINT}>
                  {generatorPostRefusal({ facebookGroupId: facebook.facebookGroupId, newOffers, title: "" })}
                </span>
              )}
            </div>
          )}

          {direct && openProposals.length > 0 && (
            <label style={{ ...OPTION, alignItems: "center", gap: "0.5rem" }}>
              <span>Into proposal</span>
              <select
                aria-label="The proposal the new offers become lots of"
                value={intoProposal}
                onChange={(e) => setChosenProposal(e.target.value)}
                disabled={isPending}
                style={{ ...formControl, ...SELECT, fontSize: "0.8125rem" }}
              >
                <option value="">None</option>
                {openProposals.map((p) => (
                  <option key={p.proposalId} value={p.proposalId}>
                    {`Proposal #${p.proposalNo} · ${p.contactName}`}
                  </option>
                ))}
              </select>
              {intoProposal && <span style={HINT}>— the new offers become its lots.</span>}
            </label>
          )}

          {isLoading ? (
            <SkeletonBlock style={{ height: "12rem" }} />
          ) : isError || !preview ? (
            <Callout tone="warning">The offers could not be planned. Close the dialog and try again.</Callout>
          ) : (
            <>
              <Summary
                preview={preview}
                selection={selection}
                mode={mode}
                halves={mode === "sets-then-singles" ? setsThenSinglesSummary(lines, skip) : null}
                postSizes={postSizes}
              />
              {preview.creationBlock && <Callout tone="warning">{preview.creationBlock}</Callout>}
              <ListedElsewhereSummary
                copies={listedElsewhere}
                offers={listedByLine.size}
                disabled={isPending}
                onSwap={swap}
              />
              {preview.lines.length === 0 ? (
                <Empty>
                  {mode === "checklists"
                    ? mixesAny
                      ? "None of these copies completes a set, even with the mixing allowed."
                      : "None of these copies completes a set in one condition, certificate and format."
                    : mode === "singles"
                      ? "Every one of these copies belongs to a complete set — generate the complete sets instead."
                      : "None of these copies makes an offer."}
                </Empty>
              ) : (
                <div style={{ border: "1px solid var(--color-border)", borderRadius: "0.5rem", overflow: "clip" }}>
                  <SelectAllStrip
                    ticked={lines.length - selection.leftOffers}
                    total={lines.length}
                    allTicked={allTicked}
                    disabled={isPending}
                    onToggle={toggleAll}
                  />
                  {lines.map((line) => (
                    <Line
                      key={line.id}
                      collectionId={collectionId}
                      areas={areas}
                      locations={locations}
                      baseCurrency={baseCurrency}
                      vendorMaps={vendorMaps}
                      line={line}
                      markKind={mode === "sets-then-singles"}
                      ticked={!skip.has(line.id)}
                      lotPlace={intoPost ? (lotPlaces.get(line.id) ?? null) : null}
                      resultingSetCount={keptResultingSetCount(lines, skip, line.id)}
                      listed={listedByLine.get(line.id) ?? NONE_LISTED}
                      onSwap={swap}
                      disabled={isPending}
                      onToggleTick={() => toggleLine(line.id)}
                      onChooseTarget={(offerId) => setTargets((prev) => ({ ...prev, [line.id]: offerId }))}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </DialogBody>
      <DialogActions
        leading={isPending ? <GenerationProgress progress={progress} /> : undefined}
        actionLabel={isPending ? "Generating…" : actionLabel}
        disabled={!canConfirm}
        cancelDisabled={isPending}
        error={error}
        onCancel={onClose}
        onAction={confirm}
      />
    </DialogShell>
  );
}

/** How often the dialog asks how far the pass has got. */
const PROGRESS_POLL_MS = 750;

/**
 * Follow a confirmed pass on the server while it runs (#3394): ask every {@link PROGRESS_POLL_MS}
 * how far it has got, and put the count in the tab's title, so a long pass can be followed from
 * another tab. A failed read keeps the last answer; the pass's own result is what ends it.
 */
function useGenerationProgress(
  collectionId: string,
  runId: string | null,
  onProgress: (progress: GenerationProgressView | null) => void
) {
  useEffect(() => {
    if (!runId) return;
    let stopped = false;
    const title = document.title;
    const ask = async () => {
      try {
        const res = await fetch(`/api/collections/${collectionId}/offers/generator/progress?run=${runId}`, {
          cache: "no-store",
        });
        if (!res.ok || stopped) return;
        const { progress } = (await res.json()) as { progress: GenerationProgressView | null };
        if (stopped || !progress) return;
        onProgress(progress);
        // Its progress first, where a narrow tab still shows it (as `runProgressTitle` does).
        if (progress.fraction !== null) {
          document.title = `(${Math.floor(progress.fraction * 100)}%) Generating offers · ${title}`;
        }
      } catch {
        // The next ask may answer; the bar keeps what it last showed.
      }
    };
    void ask();
    const timer = window.setInterval(() => void ask(), PROGRESS_POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.title = title;
    };
  }, [collectionId, runId, onProgress]);
}

/** The bar and its line in the footer while a pass is written (#3394). */
function GenerationProgress({ progress }: { progress: GenerationProgressView | null }) {
  const fraction = progress?.fraction ?? null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem", minWidth: "24rem" }} aria-live="polite">
      {fraction === null ? <IndeterminateBar /> : <ProgressBar fraction={fraction} />}
      <span style={{ ...HINT, fontSize: "0.8125rem" }}>{generationProgressLine(progress)}</span>
    </div>
  );
}

/**
 * Whether a complete set may mix an axis (#2102): Series from Singles' switches, one per axis and
 * independent; an axis the collection defines nothing on is not drawn. While any is on, which sets
 * come first — pure ones, or whatever completes a set in the usual order.
 */
function MixingSwitches({
  mixing,
  priority,
  showCertificates,
  showFormats,
  disabled,
  onMixing,
  onPriority,
}: {
  mixing: SeriesMixing;
  priority: MixPriority;
  showCertificates: boolean;
  showFormats: boolean;
  disabled: boolean;
  onMixing: (mixing: SeriesMixing) => void;
  onPriority: (priority: MixPriority) => void;
}) {
  const axes: { axis: keyof SeriesMixing; label: string; shown: boolean }[] = [
    { axis: "condition", label: "Conditions", shown: true },
    { axis: "certificate", label: "Certificates", shown: showCertificates },
    { axis: "format", label: "Formats", shown: showFormats },
  ];
  const mixesAny = mixing.condition || mixing.certificate || mixing.format;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem", paddingLeft: "1.375rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
        <span style={HINT}>A set may mix:</span>
        {axes
          .filter((entry) => entry.shown)
          .map((entry) => (
            <FilterChip
              key={entry.axis}
              label={entry.label}
              toggle
              active={mixing[entry.axis]}
              onClick={() => {
                if (!disabled) onMixing({ ...mixing, [entry.axis]: !mixing[entry.axis] });
              }}
            />
          ))}
      </div>
      {mixesAny &&
        PRIORITIES.map((option) => (
          <label key={option.value} style={OPTION}>
            <input
              type="radio"
              name="generator-mix-priority"
              checked={priority === option.value}
              onChange={() => onPriority(option.value)}
              disabled={disabled}
            />
            <span>
              {option.label} <span style={HINT}>— {option.hint}</span>
            </span>
          </label>
        ))}
    </div>
  );
}

/** What the ticked offers make; then what was left out and why, the unticked offers among it. */
function Summary({
  preview,
  selection,
  mode,
  halves,
  postSizes,
}: {
  preview: NonNullable<ReturnType<typeof useOfferGeneratorPreview>["data"]>;
  selection: GeneratorSelection;
  mode: GeneratorMode;
  /** In *complete sets, then singles* (#2567), the two halves counted — *42 sets in 30 offers, 83
   *  singles* — in place of the plain count of sets; null in the other modes. */
  halves: string | null;
  /** The lots of each new post (#2480); empty when the new offers go into none. */
  postSizes: readonly number[];
}) {
  const { skipped, otherModeCopies } = preview;
  const skippedCount = skipped.reduce((n, entry) => n + entry.count, 0);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem", fontSize: "0.8125rem" }}>
      <div style={{ fontWeight: 600, color: "var(--color-text-primary)" }}>
        {plural(selection.newOffers, "new offer", "new offers")}
        {selection.changedOffers > 0 &&
          `, ${plural(selection.changedOffers, "existing offer", "existing offers")} receiving sets`}
        {" · "}
        {halves ?? plural(selection.sets, "set", "sets")} · {plural(selection.copies, "copy", "copies")}
        {postSizes.length > 0 && ` · ${plural(postSizes.length, "new post", "new posts")}`}
      </div>
      {skippedCount > 0 && (
        <div style={HINT}>
          {plural(skippedCount, "copy", "copies")} of the {preview.askedCopies} left out:{" "}
          {skipped.map((entry) => `${entry.count} ${entry.label}`).join("; ")}.
        </div>
      )}
      {(preview.identicalLeftOut > 0 || preview.alreadyListed > 0) && (
        <div style={HINT}>
          {[
            preview.identicalLeftOut > 0 &&
              `${plural(preview.identicalLeftOut, "identical set", "identical sets")} left out — one of each is listed.`,
            preview.alreadyListed > 0 &&
              `${plural(preview.alreadyListed, "set is", "sets are")} already listed on ${preview.platformName}.`,
          ]
            .filter(Boolean)
            .join(" ")}
        </div>
      )}
      {otherModeCopies > 0 && (
        <div style={HINT}>
          {mode === "checklists"
            ? `${plural(otherModeCopies, "copy completes", "copies complete")} no set here and ${otherModeCopies === 1 ? "is" : "are"} left for Singles.`
            : `${plural(otherModeCopies, "copy belongs", "copies belong")} to complete sets and ${otherModeCopies === 1 ? "is" : "are"} left for Complete sets.`}
        </div>
      )}
      {/* Not added to the count above (#1887, confirmed with the collector): these copies do make an
          offer in this mode, so the other one would not list them either. */}
      {selection.leftOffers > 0 && (
        <div style={HINT}>
          {plural(selection.leftCopies, "copy", "copies")} in {plural(selection.leftOffers, "unticked offer", "unticked offers")}{" "}
          {selection.leftCopies === 1 ? "stays" : "stay"} where {selection.leftCopies === 1 ? "it is" : "they are"}.
        </div>
      )}
    </div>
  );
}

/** The list's own select-all box (#1887), drawn as the offers list draws it: the whole strip toggles
 *  it, and it reads partial while some offers are unticked. */
function SelectAllStrip({
  ticked,
  total,
  allTicked,
  disabled,
  onToggle,
}: {
  ticked: number;
  total: number;
  allTicked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.75rem",
        padding: "0.375rem 0.75rem 0.375rem 0",
        borderBottom: "1px solid var(--color-border)",
        background: "var(--color-bg-page)",
        fontSize: "0.8125rem",
      }}
    >
      <Tooltip content={allTicked ? "Unselect all" : "Select all"} style={{ ...SELECT_STRIP, alignSelf: "stretch" }}>
        <CheckCell disabled={disabled} bleed={{ top: "0.375rem", bottom: "0.375rem" }} style={{ flex: 1 }}>
          <input
            type="checkbox"
            checked={allTicked}
            ref={(el) => {
              if (el) el.indeterminate = ticked > 0 && !allTicked;
            }}
            onChange={onToggle}
            disabled={disabled}
            aria-label={allTicked ? "Unselect all offers" : "Select all offers"}
            style={{ cursor: disabled ? "default" : "pointer" }}
          />
        </CheckCell>
      </Tooltip>
      <span style={{ color: "var(--color-text-secondary)" }}>
        {ticked === total ? `All ${plural(total, "offer", "offers")} ticked` : `${ticked} of ${plural(total, "offer", "offers")} ticked`}
      </span>
    </div>
  );
}

function offerOption(offer: GeneratorOfferRef): string {
  return `${formatEntityNo(offer.offerNo)} ${offer.label} (${OFFER_STATE_LABEL[offer.state]})`;
}

type VendorMaps = ReturnType<typeof useAreaVendorMaps>;

/** One proposed offer on one line (#1368): its tick (#1887), the name once, the combination short,
 * what a set is by catalogue number, the quantity and the outcome — collapsed, so fifty offers read
 * as fifty lines. Expanding it shows the copies as full copy rows, to check a set against the desk. */
function Line({
  collectionId,
  areas,
  locations,
  baseCurrency,
  vendorMaps,
  line,
  markKind,
  ticked,
  lotPlace,
  resultingSetCount,
  listed,
  onSwap,
  disabled,
  onToggleTick,
  onChooseTarget,
}: {
  collectionId: string;
  areas: CollectionAreaData[];
  locations: LocationData[];
  baseCurrency: string;
  vendorMaps: VendorMaps;
  line: GeneratorLineView;
  /** Whether the line says it is a set or a single — when the pass lists both (#2567). */
  markKind: boolean;
  ticked: boolean;
  /** The new offer's lot in the new post (#2030) — *lot 5*, or *post 2 · lot 5* where the limit makes
   *  several posts (#2480) — or null when there is no post or it is no lot. */
  lotPlace: string | null;
  /** What the receiving offer will hold, the unticked lines before it left out. */
  resultingSetCount: number;
  /** Its copies already in an open offer (#2479) — none while it is unticked. */
  listed: readonly ListedElsewhereCopy[];
  onSwap: (pairs: { from: string; to: string }[]) => void;
  disabled: boolean;
  onToggleTick: () => void;
  onChooseTarget: (offerId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const targetId = line.target.kind === "existing" ? line.target.offerId : null;
  const target = line.matches.find((offer) => offer.offerId === targetId) ?? null;
  // A line with no name (#2046) is spoken of by its catalogue numbers.
  const subject = line.title || line.catalog;
  const catalog = line.variantLabels.length > 0 ? `${line.catalog}, with ${line.variantLabels.join(", ")}` : line.catalog;
  return (
    <div style={{ borderTop: "1px solid var(--color-border)" }}>
      <div style={LINE} onClick={() => setOpen((o) => !o)}>
        {/* The whole strip, to the row's top and bottom, ticks it (#1589); the cell stops the click,
            so ticking never also expands the line. */}
        <CheckCell disabled={disabled} bleed={{ top: "0.375rem", bottom: "0.375rem" }} style={SELECT_STRIP}>
          <input
            type="checkbox"
            checked={ticked}
            onChange={onToggleTick}
            disabled={disabled}
            aria-label={`Create the offer of ${subject}`}
            style={{ cursor: disabled ? "default" : "pointer" }}
          />
        </CheckCell>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${open ? "Hide" : "Show"} the copies of ${subject}`}
          onClick={(e) => {
            e.stopPropagation();
            setOpen((o) => !o);
          }}
          style={TOGGLE}
        >
          <Icon name={open ? "collapse" : "expand"} size="sm" />
        </button>
        {/* The marker sits beside the title; a click on it is the line's, so it expands it (#2479). */}
        <span style={{ display: "flex", alignItems: "center", gap: "0.375rem", minWidth: 0 }}>
          {markKind && <span style={{ ...ROW_CHIP, flexShrink: 0 }}>{line.kind === "series" ? "Set" : "Single"}</span>}
          <Tooltip content={line.title} style={{ ...CELL, flex: "0 1 auto" }}>
            <span style={{ fontWeight: 600, color: "var(--color-text-primary)" }}>{line.title}</span>
          </Tooltip>
          <ListedElsewhereMarker copies={listed} />
        </span>
        <span style={{ display: "inline-flex", gap: "0.2rem", minWidth: 0, overflow: "hidden" }}>
          {line.kind === "carrier" && <span style={ROW_CHIP}>Several stamps</span>}
          {line.combination.map((part) => (
            <CombinationChip key={part.axis} collectionId={collectionId} part={part} />
          ))}
        </span>
        <Tooltip content={catalog} style={{ ...CELL, fontVariantNumeric: "tabular-nums" }}>
          {line.catalog}
          {line.variantLabels.length > 0 && <span style={HINT}>, with {line.variantLabels.join(", ")}</span>}
        </Tooltip>
        <span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", color: "var(--color-text-secondary)" }}>
          {line.sets.length > 1 ? `×${line.sets.length}` : ""}
        </span>
        <span
          style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem", minWidth: 0 }}
          onClick={(e) => e.stopPropagation()}
        >
          {target ? (
            line.matches.length > 1 ? (
              <>
                <span style={{ flexShrink: 0 }}>Add to</span>
                <select
                  value={target.offerId}
                  onChange={(e) => onChooseTarget(e.target.value)}
                  disabled={disabled}
                  aria-label={`Offer receiving ${subject}`}
                  style={{ ...SELECT, flex: 1, minWidth: 0 }}
                >
                  {line.matches.map((offer) => (
                    <option key={offer.offerId} value={offer.offerId}>
                      {offerOption(offer)}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <Tooltip content={`${target.label} — it will then have ${plural(resultingSetCount, "set", "sets")}.`}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
                  Added to {formatEntityNo(target.offerNo)} <OfferStateChip state={target.state} />
                </span>
              </Tooltip>
            )
          ) : (
            <>
              <span style={{ fontWeight: 600, color: "var(--color-accent)" }}>New offer</span>
              {lotPlace !== null && <span style={HINT}>· {lotPlace}</span>}
              {line.biddingMatches.length > 0 && (
                <Tooltip content={biddingNote(line.biddingMatches)}>
                  <Icon name="warning" size="sm" color="var(--color-text-muted)" />
                </Tooltip>
              )}
            </>
          )}
        </span>
      </div>
      {open && (
        <LineCopies
          collectionId={collectionId}
          areas={areas}
          locations={locations}
          baseCurrency={baseCurrency}
          vendorMaps={vendorMaps}
          line={line}
          target={target}
          resultingSetCount={resultingSetCount}
          listed={listed}
          onSwap={onSwap}
          disabled={disabled}
        />
      )}
    </div>
  );
}

function biddingNote(offers: GeneratorOfferRef[]): string {
  const one = offers.length === 1;
  return `${offers.map((offer) => formatEntityNo(offer.offerNo)).join(", ")} ${one ? "lists" : "list"} the same, but ${one ? "is" : "are"} in active bidding, so nothing is added there.`;
}

/** Condition and certificate in the dictionary's own colours (#728); a format carries none. On an axis
 *  the set mixes, each value says how many of its copies are in it — *MH ×11* (#2102). */
function CombinationChip({ collectionId, part }: { collectionId: string; part: GeneratorCombinationPart }) {
  const label = part.count === null ? part.label : `${part.label} ×${part.count}`;
  const tooltip = part.count === null ? part.name : `${part.name} — ${plural(part.count, "copy", "copies")} of the set`;
  if (part.axis === "condition") {
    return <ConditionChip collectionId={collectionId} conditionId={part.id} label={label} tooltip={tooltip} />;
  }
  if (part.axis === "certificate") {
    return (
      <CertificateStatusChip collectionId={collectionId} certificateStatusId={part.id} label={label} tooltip={tooltip} />
    );
  }
  return (
    <Tooltip content={tooltip}>
      <span style={ROW_CHIP}>{label}</span>
    </Tooltip>
  );
}

/** The expanded line: every set's copies, each as the app's own copy row (#1887) — read-only, as the
 *  add-to-offer dialog draws a set's copies — with the set's number above it where there are several. */
function LineCopies({
  collectionId,
  areas,
  locations,
  baseCurrency,
  vendorMaps,
  line,
  target,
  resultingSetCount,
  listed,
  onSwap,
  disabled,
}: {
  collectionId: string;
  areas: CollectionAreaData[];
  locations: LocationData[];
  baseCurrency: string;
  vendorMaps: VendorMaps;
  line: GeneratorLineView;
  target: GeneratorOfferRef | null;
  resultingSetCount: number;
  listed: readonly ListedElsewhereCopy[];
  onSwap: (pairs: { from: string; to: string }[]) => void;
  disabled: boolean;
}) {
  const listedById = new Map(listed.map((copy) => [copy.itemId, copy]));
  return (
    <div style={{ background: "var(--color-bg-page)", padding: "0 0.75rem 0.625rem 3.75rem" }}>
      {line.sets.map((set, index) => (
        <div key={set.map((copy) => copy.id).join(",")}>
          {line.sets.length > 1 && <div style={{ ...HINT, padding: "0.5rem 0 0.25rem" }}>Set {index + 1}</div>}
          <div style={{ border: "1px solid var(--color-border)", borderRadius: "0.375rem", overflow: "clip" }}>
            {set.map((copy, i) => {
              const listedCopy = listedById.get(copy.id);
              const isLast = i === set.length - 1;
              return (
                <div
                  key={copy.id}
                  style={{ borderBottom: listedCopy && !isLast ? "1px solid var(--color-border)" : undefined }}
                >
                  <InventoryItemRow
                    collectionId={collectionId}
                    item={copy}
                    areas={areas}
                    locations={locations}
                    baseCurrency={baseCurrency}
                    primaryVendorId={copy.areaId ? (vendorMaps.primaryVendorByArea.get(copy.areaId) ?? null) : null}
                    vendorMap={vendorMaps.vendorMapFor(copy.areaId, copy.issueId)}
                    isLast={isLast || !!listedCopy}
                    readOnly
                  />
                  {listedCopy && <ListedElsewhereCopyNote copy={listedCopy} onSwap={onSwap} disabled={disabled} />}
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {target && (
        <div style={{ ...HINT, paddingTop: "0.5rem" }}>
          Added to {formatEntityNo(target.offerNo)} {target.label} — it will then have{" "}
          {plural(resultingSetCount, "set", "sets")}.
        </div>
      )}
      {!target && line.biddingMatches.length > 0 && (
        <div style={{ ...HINT, paddingTop: "0.5rem" }}>{biddingNote(line.biddingMatches)}</div>
      )}
    </div>
  );
}
