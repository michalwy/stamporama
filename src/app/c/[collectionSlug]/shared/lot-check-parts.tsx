"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { baseBtn } from "@/app/button-style";
import { Icon } from "@/app/icons";
import { PHONE_TAP_TARGET } from "@/app/phone-screen";
import type { LotCheckPhotoView, LotCheckView } from "@/lib/ai-suggestions/lot-check";
import type { LotStampLabel } from "@/lib/ai-suggestions/lot-check-assess";
import { LOT_GROUPS, LOT_GROUP_LABEL, type LotGroup, type LotPriceVerdict } from "@/lib/ai-suggestions/lot-check-verdict";
import { lotRangeText, lotStampTitle, notNeededFolds, priceSaid, type LotRow, type LotRows } from "@/lib/ai-suggestions/lot-check-view";
import type { CollectionSearchResult } from "@/lib/collection-search";
import { COMMON_CURRENCIES } from "@/lib/currencies";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { phoneSearchHit, phoneSearchMiss } from "@/lib/phone-search-view";
import { ColnectChip } from "./colnect-chip";
import { OWN_PICTURE_REM, type DrawnPicture } from "./colnect-photo-panel";
import { LOT_GROUP_TONE, LotNumber, LotStampCut } from "./lot-check-photo";
import { NO_AUTOFILL } from "./no-autofill";
import { NumericInput } from "./numeric-input";
import { TextInput } from "./text-input";
import type { LotCheckScreen, LotPicking, PickedLotStamp } from "./use-lot-check";

// The pieces a lot check's screens are made of (#3816, #3817), one set for the phone and the desk. `thumb`
// draws what is pressed at a thumb's height; the words and the order are the same on both.

/** A condition of the collection, as the switch offers it. */
export interface LotCondition {
  id: string;
  name: string;
  abbreviation: string;
}

// ── How many of each ─────────────────────────────────────────────────────────────────────────────

/** The four counts. A press goes to the first stamp of the group. */
export function LotCounts({ counts, onPick }: { counts: LotCheckView["counts"]; onPick: (group: LotGroup) => void }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "0.375rem" }}>
      {LOT_GROUPS.map((group) => {
        const some = counts[group] > 0;
        return (
          <button
            key={group}
            type="button"
            disabled={!some}
            onClick={() => onPick(group)}
            style={{
              padding: "0.4375rem 0.25rem",
              borderRadius: "0.5rem",
              border: `1px solid ${some && group !== "no" ? LOT_GROUP_TONE[group].border : "var(--color-border)"}`,
              background: some && group !== "no" ? LOT_GROUP_TONE[group].soft : "var(--color-bg-elevated)",
              color: some ? LOT_GROUP_TONE[group].strong : "var(--color-text-muted)",
              font: "inherit",
              fontSize: "0.8125rem",
              lineHeight: 1.25,
              cursor: some ? "pointer" : "default",
            }}
          >
            <span style={{ display: "block", fontSize: "1.3125rem", fontWeight: 700 }}>{counts[group]}</span>
            {group === "better" ? "Better" : LOT_GROUP_LABEL[group]}
          </button>
        );
      })}
    </div>
  );
}

// ── The condition ────────────────────────────────────────────────────────────────────────────────

/** In which condition the whole lot is judged: as its postmarks say, or the one chosen. */
export function LotConditionSwitch({
  conditions,
  chosen,
  onChoose,
  thumb,
}: {
  conditions: readonly LotCondition[];
  chosen: string | null;
  onChoose: (conditionId: string | null) => void;
  thumb: boolean;
}) {
  const options = [{ id: null, name: "As seen on the photo", abbreviation: "As seen" }, ...conditions];
  return (
    <div
      role="radiogroup"
      aria-label="Condition the stamps are judged in"
      style={{
        display: "flex",
        // It scrolls sideways, so a column that scrolls would otherwise squeeze it to nothing.
        flexShrink: 0,
        overflowX: "auto",
        border: "1px solid var(--color-border-strong)",
        borderRadius: "0.5rem",
        background: "var(--color-bg-elevated)",
      }}
    >
      {options.map((c, i) => {
        const on = c.id === chosen;
        return (
          <button
            key={c.id ?? "seen"}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={c.name}
            onClick={() => onChoose(c.id)}
            style={{
              flex: "1 0 auto",
              minHeight: thumb ? "2.75rem" : "2rem",
              padding: "0 0.75rem",
              border: "none",
              borderLeft: i === 0 ? "none" : "1px solid var(--color-border)",
              background: on ? "var(--color-action-primary)" : "transparent",
              color: on ? "#fff" : "var(--color-text-secondary)",
              font: "inherit",
              fontSize: thumb ? "0.9375rem" : "0.8125rem",
              fontWeight: 500,
              whiteSpace: "nowrap",
              cursor: "pointer",
            }}
          >
            {c.abbreviation || c.name}
          </button>
        );
      })}
    </div>
  );
}

// ── The price ────────────────────────────────────────────────────────────────────────────────────

const VERDICT_TONE: Record<LotPriceVerdict, { background: string; color: string }> = {
  collection: { background: "var(--color-success-soft)", color: "var(--color-success)" },
  with_rest: { background: "var(--color-warning-soft)", color: "var(--color-warning)" },
  stretch: { background: "var(--color-warning-soft)", color: "var(--color-warning)" },
  too_dear: { background: "var(--color-error-soft)", color: "var(--color-error)" },
  unknown: { background: "var(--color-bg-muted)", color: "var(--color-text-secondary)" },
};

/** How long after the last key a price is saved; what it comes to is said at once. */
const SAVE_PRICE_MS = 800;

/** What is asked, what the stamps are worth, and what the one comes to beside the other. */
export function LotPrice({
  check,
  onTerms,
  disabled,
  thumb,
}: {
  check: LotCheckView;
  onTerms: LotCheckScreen["setTerms"];
  disabled: boolean;
  thumb: boolean;
}) {
  const { price } = check;
  const [typed, setTyped] = useState(price.asked === null ? "" : price.asked.toFixed(2));
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The amount last sent, and the one typed since. */
  const sent = useRef(price.asked);
  const unsent = useRef<number | null | undefined>(undefined);
  useEffect(() => () => clearTimeout(waiting.current), []);

  const amountOf = (text: string): number | null | undefined => {
    if (text.trim() === "") return null;
    const value = Number(normalizeDecimalInput(text));
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  };
  const asked = amountOf(typed);
  const said = check.stamps.length > 0 ? priceSaid(asked ?? null, check) : null;

  function save() {
    clearTimeout(waiting.current);
    const amount = unsent.current;
    unsent.current = undefined;
    if (amount === undefined || amount === sent.current) return;
    sent.current = amount;
    onTerms({ amount });
  }
  function type(text: string) {
    setTyped(text);
    clearTimeout(waiting.current);
    unsent.current = amountOf(text);
    waiting.current = setTimeout(save, SAVE_PRICE_MS);
  }

  const control: CSSProperties = {
    boxSizing: "border-box",
    height: thumb ? PHONE_TAP_TARGET : "2.25rem",
    padding: "0 0.625rem",
    border: "1px solid var(--color-border-strong)",
    borderRadius: "0.375rem",
    fontSize: thumb ? "1.0625rem" : "0.875rem",
    color: "var(--color-text-primary)",
    background: "var(--color-bg-elevated)",
  };
  const figure = (label: string, value: string, muted = false) => (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: "1rem",
        color: muted ? "var(--color-text-muted)" : "var(--color-text-secondary)",
      }}
    >
      <span>{label}</span>
      <span style={{ fontWeight: muted ? 400 : 600, color: muted ? "inherit" : "var(--color-text-primary)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
        {value}
      </span>
    </div>
  );

  return (
    <section aria-label="The price" style={{ ...LOT_CARD, display: "flex", flexDirection: "column", gap: "0.5625rem", fontSize: thumb ? "0.9375rem" : "0.875rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
        <label htmlFor="lot-price" style={{ flex: 1, minWidth: 0 }}>
          The seller asks
        </label>
        <NumericInput
          id="lot-price"
          kind="amount"
          value={typed}
          disabled={disabled}
          placeholder="0.00"
          onChange={(e) => type(e.target.value)}
          onBlur={save}
          style={{ ...control, width: "7rem", textAlign: "right" }}
        />
        <select
          aria-label="Currency"
          value={price.currency}
          disabled={disabled}
          onChange={(e) => {
            save();
            onTerms({ currency: e.target.value });
          }}
          style={control}
        >
          {COMMON_CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      {check.stamps.length > 0 && (
        <>
          {figure("What you need is worth", price.needed ? lotRangeText(price.needed, price.currency) : "–")}
          {figure("The whole lot is worth", price.whole ? lotRangeText(price.whole, price.currency) : "–")}
          {price.toCheck && figure("of which the ones to check", lotRangeText(price.toCheck, price.currency), true)}
          {price.withoutValue > 0 && (
            <p style={LOT_NOTE}>
              {price.withoutValue === 1 ? "One stamp has" : `${price.withoutValue} stamps have`} no value in your catalogue and{" "}
              {price.withoutValue === 1 ? "is" : "are"} not counted.
            </p>
          )}
        </>
      )}
      {said && (
        <div role="status" style={{ ...VERDICT_TONE[said.verdict], borderRadius: "0.375rem", padding: "0.5625rem 0.6875rem", fontWeight: 600, lineHeight: 1.35 }}>
          {said.title}
          <span style={{ display: "block", marginTop: "0.125rem", fontWeight: 400, fontSize: "0.875em" }}>{said.detail}</span>
        </div>
      )}
    </section>
  );
}

// ── The stamps ───────────────────────────────────────────────────────────────────────────────────

/** How a stamp is named on a button: its first number, or what it is called. */
const labelOf = (stamp: LotStampLabel) => stamp.numbers[0] ?? stamp.name ?? `#${stamp.stampNo}`;

const MAX_COLNECT_LINKS = 4;

/** Where to look the stamp up: its own page, and one for each it may also be. At the desk each shows Colnect's
 *  picture beside the stamp on the photo. */
function LotColnectLinks({
  collectionId,
  photo,
  row,
  thumb,
}: {
  collectionId: string;
  photo: LotCheckPhotoView | undefined;
  row: LotRow;
  thumb: boolean;
}) {
  const { stamp, named, candidates } = row.entry;
  const all = new Map([...(stamp && named.length === 0 ? [stamp] : []), ...named, ...candidates].map((s) => [s.stampId, s]));
  const shown = [...all.values()].slice(0, MAX_COLNECT_LINKS);
  const own: DrawnPicture = {
    label: "On the photo",
    drawn: <LotStampCut collectionId={collectionId} photo={photo} place={row.entry.place} size={OWN_PICTURE_REM} />,
  };
  return shown.map((s) => (
    <ColnectChip
      key={s.stampId}
      colnectId={s.colnectId}
      searchQuery={s.colnectSearch}
      look={thumb ? "phone" : "link"}
      label={shown.length === 1 ? "Colnect" : labelOf(s)}
      picture={thumb ? undefined : { own }}
    />
  ));
}

export function LotStampRow({
  collectionId,
  check,
  row,
  screen,
  selected,
  onLocate,
  stampHref,
  thumb,
}: {
  collectionId: string;
  check: LotCheckView;
  row: LotRow;
  screen: LotCheckScreen;
  selected: boolean;
  /** Show where on the photo it is. */
  onLocate: (entryId: string) => void;
  /** Where the stamp's own screen is. */
  stampHref: (stampId: string) => string;
  thumb: boolean;
}) {
  const { entry, number, photo, again } = row;
  const { stamp } = entry;
  const [changing, setChanging] = useState(false);
  const picture = check.photos.find((p) => p.id === entry.checkPhotoId);
  const button = { ...SMALL_BUTTON, minHeight: thumb ? "2.5rem" : "1.875rem", fontSize: thumb ? "0.9375rem" : "0.8125rem" };
  const second = [stamp?.numbers.join(" · "), stamp?.year].filter(Boolean).join(" · ");
  const title = lotStampTitle(entry);
  const worth = [
    entry.value && `Worth ${lotRangeText(entry.value, check.price.currency)}${entry.conditions.length === 1 ? ` as ${entry.conditions[0]}` : ""}`,
    check.photos.length > 1 && `Photo ${photo}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li
      id={`lot-stamp-${entry.id}`}
      style={{
        ...LOT_CARD,
        scrollMargin: "5rem",
        borderColor: selected ? "var(--color-ring-strong)" : "var(--color-border)",
        boxShadow: selected ? "0 0 0 2px var(--color-ring)" : undefined,
      }}
    >
      <div style={{ display: "flex", gap: "0.625rem", alignItems: "flex-start" }}>
        <button type="button" aria-label={`Show stamp ${number} on the photo`} onClick={() => onLocate(entry.id)} style={LOCATE}>
          <LotNumber n={number} group={entry.group} />
          <LotStampCut collectionId={collectionId} photo={picture} place={entry.place} size={thumb ? 3.75 : 4.5} />
        </button>
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "0.1875rem", fontSize: "0.8125rem", lineHeight: 1.4, color: "var(--color-text-secondary)" }}>
          <span style={{ fontSize: "0.9375rem", fontWeight: 500, lineHeight: 1.3, color: "var(--color-text-primary)" }}>
            {stamp ? (
              <Link href={stampHref(stamp.stampId)} style={{ color: "inherit", textDecoration: "none" }}>
                {title}
              </Link>
            ) : (
              title
            )}
          </span>
          {second && <span>{second}</span>}
          {!thumb && stamp?.name && stamp.issue && stamp.issue !== stamp.name && <span style={MUTED}>{stamp.issue}</span>}
          {entry.reasonText && <span>{entry.reasonText}.</span>}
          {entry.goal && <span style={MUTED}>{entry.goal.text}</span>}
          {worth && <span style={MUTED}>{worth}</span>}
        </div>
      </div>
      <div style={UNDER}>
        {again.map((seen) => (
          <span key={seen.entryId} style={SEEN_AGAIN}>
            Also on photo {seen.photo}, counted once
            <button type="button" style={button} disabled={screen.saving} onClick={() => screen.correct(seen.entryId, { countedApart: true })}>
              Two stamps
            </button>
          </span>
        ))}
        {entry.countedApart && (
          <span style={SEEN_AGAIN}>
            Counted as another copy
            <button type="button" style={button} disabled={screen.saving} onClick={() => screen.correct(entry.id, { countedApart: false })}>
              The same one
            </button>
          </span>
        )}
        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.375rem" }}>
          {entry.goal && entry.group !== "no" && (
            <span style={{ ...GOAL_CHIP, color: LOT_GROUP_TONE[entry.group].strong, background: LOT_GROUP_TONE[entry.group].soft, borderColor: LOT_GROUP_TONE[entry.group].border }}>
              <Icon name="goals" size="sm" />
              {entry.goal.mark}
            </span>
          )}
          <LotColnectLinks collectionId={collectionId} photo={picture} row={row} thumb={thumb} />
          {entry.leftOut ? (
            <button type="button" style={button} disabled={screen.saving} onClick={() => screen.correct(entry.id, { leftOut: false })}>
              Put back
            </button>
          ) : (
            <button type="button" style={button} aria-expanded={changing} onClick={() => setChanging((on) => !on)}>
              {changing ? "Close" : "Change"}
            </button>
          )}
        </span>
      </div>
      {changing && !entry.leftOut && (
        <LotStampChange collectionId={collectionId} row={row} screen={screen} thumb={thumb} button={button} onDone={() => setChanging(false)} />
      )}
    </li>
  );
}

/** Putting a stamp right: one of those it may be, another from the catalogue, none of it, or out of the lot. */
function LotStampChange({
  collectionId,
  row: { entry },
  screen,
  thumb,
  button,
  onDone,
}: {
  collectionId: string;
  row: LotRow;
  screen: LotCheckScreen;
  thumb: boolean;
  button: CSSProperties;
  onDone: () => void;
}) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const search = useQuery<CollectionSearchResult>({
    queryKey: ["lotCheck", collectionId, "stampSearch", query] as const,
    queryFn: async () => {
      const res = await fetch(`/api/collections/${collectionId}/search?${new URLSearchParams({ q: query }).toString()}`);
      if (!res.ok) throw new Error("Failed to search stamps");
      return res.json();
    },
    enabled: query.length > 0,
  });
  const offered = new Map([...entry.named, ...entry.candidates].filter((s) => s.stampId !== entry.stamp?.stampId).map((s) => [s.stampId, s]));
  const take = (change: { stampId?: string | null; leftOut?: boolean }) => {
    screen.correct(entry.id, change);
    onDone();
  };
  const option: CSSProperties = { ...button, width: "100%", justifyContent: "flex-start", whiteSpace: "normal", textAlign: "left", padding: "0.375rem 0.75rem" };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "0.625rem", paddingTop: "0.625rem", borderTop: "1px solid var(--color-border)" }}>
      <p style={LOT_NOTE}>Read on the photo: {entry.seen || "nothing"}</p>
      {[...offered.values()].map((s) => (
        <button key={s.stampId} type="button" disabled={screen.saving} style={option} onClick={() => take({ stampId: s.stampId })}>
          It is {[labelOf(s), s.value, s.name ?? s.issue, s.year].filter(Boolean).join(" · ")}
        </button>
      ))}
      <div style={{ display: "flex", gap: "0.5rem" }}>
        <TextInput
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              setQuery(text.trim());
            }
          }}
          aria-label="Find the stamp it is"
          placeholder="Another stamp: a number, a name"
          enterKeyHint="search"
          {...NO_AUTOFILL}
          style={{
            flex: 1,
            minWidth: 0,
            boxSizing: "border-box",
            height: thumb ? "2.75rem" : "2rem",
            padding: "0 0.625rem",
            border: "1px solid var(--color-border-strong)",
            borderRadius: "0.375rem",
            fontSize: thumb ? "1rem" : "0.875rem",
            color: "var(--color-text-primary)",
            background: "var(--color-bg-elevated)",
          }}
        />
        <button type="button" aria-label="Search" style={button} onClick={() => setQuery(text.trim())}>
          <Icon name="search" />
        </button>
      </div>
      {query && search.isPending && <p style={LOT_NOTE}>Searching…</p>}
      {query && search.isError && <p style={{ ...LOT_NOTE, color: "var(--color-error)" }}>The search failed. Try again.</p>}
      {query && search.data?.stamps.length === 0 && <p style={LOT_NOTE}>{phoneSearchMiss(query)}</p>}
      {query &&
        search.data?.stamps.map((s) => {
          const hit = phoneSearchHit(s);
          return (
            <button key={s.stampId} type="button" disabled={screen.saving} style={option} onClick={() => take({ stampId: s.stampId })}>
              <span>
                {hit.title}
                <span style={{ display: "block", fontWeight: 400, color: "var(--color-text-muted)" }}>{hit.numbers}</span>
              </span>
            </button>
          );
        })}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        {entry.stamp && (
          <button type="button" disabled={screen.saving} style={button} onClick={() => take({ stampId: null })}>
            Not in my catalogue
          </button>
        )}
        <button type="button" disabled={screen.saving} style={button} onClick={() => take({ leftOut: true })}>
          Leave out of the lot
        </button>
      </div>
    </div>
  );
}

const GROUP_HEADING: Record<Exclude<LotGroup, "no">, string> = {
  wanted: "Wanted",
  better: "Better than yours",
  check: "Check before you decide",
};

/** Every stamp of the lot: what is needed first, what is not folded away by why. */
export function LotStampList({
  collectionId,
  check,
  rows,
  screen,
  picking,
  stampHref,
  thumb,
}: {
  collectionId: string;
  check: LotCheckView;
  rows: LotRows;
  screen: LotCheckScreen;
  picking: LotPicking;
  stampHref: (stampId: string) => string;
  thumb: boolean;
}) {
  const { picked } = picking;
  const isPicked = (row: LotRow) => picked !== null && (row.entry.id === picked.entryId || row.again.some((a) => a.entryId === picked.entryId));
  const draw = (row: LotRow) => (
    <LotStampRow
      key={row.entry.id}
      collectionId={collectionId}
      check={check}
      row={row}
      screen={screen}
      selected={isPicked(row)}
      onLocate={picking.pickInList}
      stampHref={stampHref}
      thumb={thumb}
    />
  );
  const folds = notNeededFolds(rows.groups.no);
  if (rows.leftOut.length > 0) folds.push({ label: "Left out of the lot", rows: rows.leftOut });
  return (
    <>
      {(["wanted", "better", "check"] as const).map(
        (group) =>
          rows.groups[group].length > 0 && (
            <section key={group} id={`lot-group-${group}`} style={GROUP}>
              <h2 style={HEADING}>{GROUP_HEADING[group]}</h2>
              <ul style={LIST}>{rows.groups[group].map(draw)}</ul>
            </section>
          )
      )}
      {folds.length > 0 && (
        <section id="lot-group-no" style={GROUP}>
          <h2 style={HEADING}>Not needed</h2>
          {folds.map(({ label, rows: of }) => (
            <LotFold key={label} label={label} count={of.length} opens={of.some(isPicked) ? picked : null}>
              <ul style={LIST}>{of.map(draw)}</ul>
            </LotFold>
          ))}
        </section>
      )}
    </>
  );
}

/** Some of the stamps not needed, closed until asked for, or until one of them is picked on the photo. */
function LotFold({ label, count, opens, children }: { label: string; count: number; opens: PickedLotStamp | null; children: ReactNode }) {
  const [shown, setShown] = useState(opens !== null);
  const [openedBy, setOpenedBy] = useState(opens);
  if (opens !== openedBy) {
    setOpenedBy(opens);
    if (opens) setShown(true);
  }
  return (
    <>
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => setShown(!shown)}
        style={{ ...LOT_CARD, display: "flex", alignItems: "center", gap: "0.5rem", minHeight: "2.75rem", width: "100%", font: "inherit", fontSize: "0.9375rem", fontWeight: 500, color: "var(--color-text-secondary)", cursor: "pointer", textAlign: "left" }}
      >
        <span style={{ flex: 1 }}>{label}</span>
        <span style={{ fontWeight: 400, color: "var(--color-text-muted)" }}>{count}</span>
        <Icon name={shown ? "collapse" : "expand"} />
      </button>
      {shown && children}
    </>
  );
}

/** What is going on with the photos: which is being read, which could not be. */
export function LotPhotoStates({ check, screen, button }: { check: LotCheckView; screen: LotCheckScreen; button: CSSProperties }) {
  const reading = check.photos.filter((p) => p.status === "reading");
  const open = check.purchaseId === null;
  const which = (p: LotCheckPhotoView) => (check.photos.length > 1 ? `Photo ${check.photos.indexOf(p) + 1}` : "The photo");
  return (
    <>
      {reading.length > 0 && (
        <p role="status" style={LOT_NOTE}>
          {reading.length === 1 ? `${which(reading[0])} is being read` : `${reading.length} photos are being read`}. A page of twenty
          stamps takes about half a minute.
        </p>
      )}
      {check.photos
        .filter((p) => p.status === "failed" || p.status === "no_answer")
        .map((p) => (
          <div key={p.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem", maxWidth: "44rem" }}>
            <span style={{ ...LOT_NOTE, color: "var(--color-error)", flex: "1 1 12rem" }}>
              {which(p)}: {p.message ?? "it could not be read."}
            </span>
            {open && p.photoId !== null && (
              <button type="button" style={button} disabled={screen.saving} onClick={() => screen.readAgain(p.id)}>
                Read again
              </button>
            )}
          </div>
        ))}
    </>
  );
}

export const LOT_CARD: CSSProperties = {
  boxSizing: "border-box",
  background: "var(--color-bg-elevated)",
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  padding: "0.625rem 0.75rem",
};
export const LOT_NOTE: CSSProperties = { margin: 0, fontSize: "0.875rem", lineHeight: 1.45, color: "var(--color-text-muted)" };
const MUTED: CSSProperties = { color: "var(--color-text-muted)" };
const GROUP: CSSProperties = { display: "flex", flexDirection: "column", gap: "0.5rem", scrollMargin: "4rem" };
const HEADING: CSSProperties = { margin: 0, fontSize: "0.9375rem", fontWeight: 600, color: "var(--color-text-secondary)" };
const LOCATE: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: "0.625rem",
  flexShrink: 0,
  padding: 0,
  border: "none",
  background: "none",
  font: "inherit",
  cursor: "pointer",
};
const LIST: CSSProperties = { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "0.5rem" };
/** Below the picture and the words, over the card's whole width: what can be pressed stays on one line. */
const UNDER: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "0.375rem",
  marginTop: "0.5rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-secondary)",
};
const SEEN_AGAIN: CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" };
const SMALL_BUTTON: CSSProperties = {
  ...baseBtn,
  padding: "0 0.75rem",
  border: "1px solid var(--color-border-strong)",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
};
const GOAL_CHIP: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  padding: "0.125rem 0.5rem",
  borderRadius: "0.25rem",
  border: "1px solid transparent",
  fontSize: "0.8125rem",
  fontWeight: 500,
  whiteSpace: "nowrap",
};
