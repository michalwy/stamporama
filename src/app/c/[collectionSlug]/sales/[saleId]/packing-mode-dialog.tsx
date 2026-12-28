"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogDestructiveButton,
  DialogShell,
  DIALOG_MAX_HEIGHT,
  DIALOG_MAX_WIDTH,
} from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import { formatIssuedDate } from "@/app/stamp-display";
import { useToast } from "@/app/toast-provider";
import { photoFullUrl } from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import { CatalogNumberChips } from "@/app/c/[collectionSlug]/shared/catalog-number-chips";
import { CopyPicture, KeyHint } from "@/app/c/[collectionSlug]/shared/copy-picture";
import { CHIP, INPUT_STYLE } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { usePersistedCollectionValue } from "@/app/c/[collectionSlug]/shared/use-persisted-collection-value";
import { formatItemNo } from "@/lib/item-number";
import { formatEntityNo } from "@/lib/quick-jump";
import { countPackingFormats, type PackingFormatSummary } from "@/lib/packing-list";
import {
  DEFAULT_PACKING_WALK,
  PACKING_CARD_NAME_MAX,
  PACKING_MODE_ORDERS,
  countPackingLocations,
  leaveSkippedPacking,
  orderPackingWalk,
  packingCardName,
  packingMovedFrom,
  packingRound,
  parsePackingSession,
  reconcilePackingSession,
  revisitSkippedPacking,
  settlePackingCopy,
  skipPackingCopy,
  takePackingCopy,
  type PackingLocationCount,
  type PackingSession,
  type PackingState,
  type PackingWalk,
} from "@/lib/packing-mode";
import type { PackingModeCard, PackingModeCopy, PackingModeData } from "@/lib/sales/packing-mode-read";
import { useInvalidateSales } from "../use-sales-query";
import { LookAlikeCompareDialog } from "./look-alike-compare-dialog";
import { PackingCardDialog, type PackingCardAnswer } from "./packing-card-dialog";
import {
  LocationChanged,
  locationLater,
  locationName,
  PackingLocationList,
  PackingLocationsDialog,
} from "./packing-locations";
import {
  copies as copiesLabel,
  CopyLine,
  CopyThumb,
  LineButton,
  PLAIN_BUTTON,
  SECTION_CAPTION,
} from "./packing-mode-parts";
import { PackingModeEnd } from "./packing-mode-end";

type ActionResult = { status: string; message?: string };

/** The dialog standing over the mode: the first card, the next one, or what a card is. */
type CardQuestion = { kind: "start" } | { kind: "next" } | { kind: "change"; card: PackingModeCard };

/**
 * **Packing mode** (#3718): a sale packed at the computer, one copy at a time.
 *
 * The printed packing list sent the collector back to the computer for every postmark worth a look.
 * Here the copy is on screen, large, with where to take it from, the rest of its lot, and the card it
 * goes onto — built as Sort mode is (#3024), and as the owner approved it on 2026-12-28.
 *
 * **Everything is kept on the server as it happens.** *Packed* writes at once, so packing can stop
 * anywhere and go on at another computer; what this browser remembers is only the round — what was
 * skipped, and what *Back* undoes. The screen does not wait for a write: it shows the copy packed, the
 * writes go one after another, and a refused one says why and reads the sale again.
 *
 * The rules are pure and tested apart (`src/lib/packing-mode.ts`).
 */
export function PackingModeDialog({
  collectionId,
  saleId,
  saleNo,
  packingListHref,
  supplies,
  canMarkPacked,
  onMarkPacked,
  onEnvelope,
  onClose,
}: {
  collectionId: string;
  saleId: string;
  saleNo: number;
  packingListHref: string;
  /** The sale's own supplies card, drawn on the end screen: more can be added there. */
  supplies: React.ReactNode;
  /** The sale is not *Packed* yet, nor past it. */
  canMarkPacked: boolean;
  /** Move the sale to *Packed*; `left` copies are still to pack. */
  onMarkPacked: (left: number) => void;
  /** Address the parcel's envelope (#3722), over this dialog. */
  onEnvelope: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { invalidateAll } = useInvalidateSales();
  const queryKey = useMemo(() => ["packing-mode", collectionId, saleId] as const, [collectionId, saleId]);
  const { data, isError } = useQuery<PackingModeData>({
    queryKey,
    queryFn: async () => {
      const res = await fetch(`/api/collections/${collectionId}/sales/${saleId}/packing-mode`);
      if (!res.ok) throw new Error("Failed to read the sale to pack");
      return res.json();
    },
    // Read afresh each time the mode is opened, and never under a write still on its way.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // ── Writes, one after another ───────────────────────────────────────────────────────────────
  const writes = useRef<Promise<void>>(Promise.resolve());
  const reread = useCallback(() => queryClient.invalidateQueries({ queryKey }), [queryClient, queryKey]);
  const write = useCallback(
    (action: () => Promise<ActionResult>) => {
      writes.current = writes.current.then(async () => {
        let result: ActionResult;
        try {
          result = await action();
        } catch {
          result = { status: "error", message: "The sale could not be saved. Check the connection." };
        }
        if (result.status !== "success") {
          toast({ message: result.message ?? "The sale could not be saved.", tone: "error" });
          await reread();
        }
      });
      return writes.current;
    },
    [reread, toast]
  );
  /** The screen behind shows what was packed once the writes are through. */
  const refreshBehind = useCallback(
    () =>
      writes.current.then(() => {
        invalidateAll(collectionId);
        router.refresh();
      }),
    [collectionId, invalidateAll, router]
  );

  const patch = useCallback(
    (change: (d: PackingModeData) => PackingModeData) =>
      queryClient.setQueryData<PackingModeData>(queryKey, (d) => d && change(d)),
    [queryClient, queryKey]
  );
  const patchCopy = useCallback(
    (id: string, state: PackingState, cardId: string | null) =>
      patch((d) => ({
        ...d,
        copies: d.copies.map((c) =>
          c.id === id
            ? {
                ...c,
                state,
                cardId,
                packedSeq: cardId ? Math.max(0, ...d.copies.map((x) => x.packedSeq ?? 0)) + 1 : null,
              }
            : c
        ),
      })),
    [patch]
  );

  // ── The round ───────────────────────────────────────────────────────────────────────────────
  const [raw, setRaw] = usePersistedCollectionValue(`packing-mode:${saleId}`, collectionId);
  const walk = data?.walk ?? data?.lastWalk ?? DEFAULT_PACKING_WALK;
  const queue = useMemo(() => (data ? orderPackingWalk(data.copies, walk) : []), [data, walk]);
  // What the sale says stands over what the browser remembers, on every read.
  const session = useMemo(() => reconcilePackingSession(queue, parsePackingSession(raw)), [queue, raw]);
  const setSession = useCallback((next: PackingSession) => setRaw(JSON.stringify(next)), [setRaw]);
  const round = useMemo(() => packingRound(queue, session), [queue, session]);
  const current = round.kind === "copy" ? (queue.find((c) => c.id === round.id) ?? null) : null;

  // ── The locations (#3733) ───────────────────────────────────────────────────────────────────
  const locations = useMemo(() => countPackingLocations(queue, session.skipped), [queue, session]);
  const movedFrom = current && packingMovedFrom(queue, session, current);
  const [locationsOpen, setLocationsOpen] = useState(false);

  /** The number of the look-alike being compared with the copy on screen (#3734). */
  const [compared, setCompared] = useState<number | null>(null);
  const comparedWith = current?.lookAlikes.find((l) => l.itemNo === compared);

  const cards = useMemo(() => data?.cards ?? [], [data]);
  const [openCardId, setOpenCardId] = useState<string | null>(null);
  // An earlier card opened again, else the last one started.
  const card = cards.find((c) => c.id === openCardId) ?? cards[cards.length - 1] ?? null;
  const [asked, setAsked] = useState<CardQuestion | null>(null);
  const [busy, setBusy] = useState(false);
  const [cardError, setCardError] = useState<string>();
  const nothingToPack = round.kind === "done" && round.left === 0;
  const question: CardQuestion | null =
    asked ?? (data && cards.length === 0 && !nothingToPack ? { kind: "start" } : null);

  const pack = useCallback(() => {
    if (!current || !card) return;
    const { id } = current;
    const cardId = card.id;
    patchCopy(id, "packed", cardId);
    setSession(settlePackingCopy(session, id, "packed"));
    void write(async () => {
      const { packOntoCardAction } = await import("@/app/actions/sales");
      return packOntoCardAction(collectionId, cardId, id);
    });
  }, [card, collectionId, current, patchCopy, session, setSession, write]);

  /** Say or take back that a copy is not in the parcel. */
  const writeMark = useCallback(
    (id: string, mark: "missing" | "damaged", on: boolean) =>
      write(async () => {
        const { setSaleLineItemDamagedAction, setSaleLineItemMissingAction } = await import("@/app/actions/sales");
        return mark === "missing"
          ? setSaleLineItemMissingAction(collectionId, id, on)
          : setSaleLineItemDamagedAction(collectionId, id, on);
      }),
    [collectionId, write]
  );
  const leaveOut = useCallback(
    (mark: "missing" | "damaged") => {
      if (!current) return;
      patchCopy(current.id, mark, null);
      setSession(settlePackingCopy(session, current.id, mark));
      void writeMark(current.id, mark, true);
    },
    [current, patchCopy, session, setSession, writeMark]
  );

  /** A copy packed, missing or damaged is to pack again. */
  const undo = useCallback(
    (id: string, was: PackingState) => {
      if (was === "todo") return;
      patchCopy(id, "todo", null);
      if (was !== "packed") {
        void writeMark(id, was, false);
        return;
      }
      void write(async () => {
        const { setSaleLineItemPackedAction } = await import("@/app/actions/sales");
        return setSaleLineItemPackedAction(collectionId, id, false);
      });
    },
    [collectionId, patchCopy, write, writeMark]
  );

  const skip = useCallback(() => {
    if (current) setSession(skipPackingCopy(session, current.id));
  }, [current, session, setSession]);
  const back = useCallback(() => {
    const last = session.history[session.history.length - 1];
    if (!last) return;
    if (last.kind !== "skipped") undo(last.id, last.kind);
    setSession(takePackingCopy(session, last.id));
  }, [session, setSession, undo]);
  const take = (id: string) => setSession(takePackingCopy(session, id));

  function setWalk(next: PackingWalk) {
    patch((d) => ({ ...d, walk: next }));
    void write(async () => {
      const { setPackingWalkAction } = await import("@/app/actions/sales");
      return setPackingWalkAction(collectionId, saleId, next);
    });
  }

  // ── The cards ───────────────────────────────────────────────────────────────────────────────
  /** A card write is waited for: it takes a supply from stock, and stock can refuse. */
  async function runCard(action: () => Promise<ActionResult & { id?: string }>) {
    setBusy(true);
    setCardError(undefined);
    await writes.current;
    let result: ActionResult & { id?: string };
    try {
      result = await action();
    } catch {
      result = { status: "error", message: "The card could not be saved. Check the connection." };
    }
    if (result.status === "success") {
      await reread();
      if (result.id) setOpenCardId(result.id);
      setAsked(null);
      void refreshBehind();
    } else {
      setCardError(result.message ?? "The card could not be saved.");
    }
    setBusy(false);
  }
  function answerCard(q: CardQuestion, answer: PackingCardAnswer) {
    void runCard(async () => {
      const { startPackingCardAction, updatePackingCardAction } = await import("@/app/actions/sales");
      return q.kind === "change"
        ? updatePackingCardAction(collectionId, q.card.id, { supplyId: answer.supplyId })
        : startPackingCardAction(collectionId, saleId, answer);
    });
  }
  function removeCard(id: string) {
    void runCard(async () => {
      const { removePackingCardAction } = await import("@/app/actions/sales");
      return removePackingCardAction(collectionId, id);
    });
  }
  function renameCard(id: string, name: string) {
    patch((d) => ({
      ...d,
      cards: d.cards.map((c) => (c.id === id ? { ...c, name: name.trim() || packingCardName(c.cardNo) } : c)),
    }));
    void write(async () => {
      const { updatePackingCardAction } = await import("@/app/actions/sales");
      return updatePackingCardAction(collectionId, id, { name });
    });
  }
  function ask(q: CardQuestion) {
    setCardError(undefined);
    setAsked(q);
  }

  // ── Keys ────────────────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      // A dialog over this one keeps every key: Enter on its button must not also pack the copy.
      if (!packingModeOnTop()) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (t?.closest('[role="listbox"], [role="menu"]')) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (key === "Backspace") {
        e.preventDefault();
        // Held down it would run back through the whole parcel, one write each.
        if (!e.repeat) back();
        return;
      }
      const act: Record<string, () => void> = {
        Enter: pack,
        s: skip,
        m: () => leaveOut("missing"),
        d: () => leaveOut("damaged"),
        l: () => setLocationsOpen(true),
        n: () => {
          setCardError(undefined);
          setAsked({ kind: "next" });
        },
      };
      if (!current || !act[key]) return;
      e.preventDefault();
      if (!e.repeat) act[key]();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [back, current, leaveOut, pack, skip]);

  // The next picture is fetched while this copy is looked at, so it is there when it comes up.
  const nextPhotoId = useMemo(() => {
    if (!current) return null;
    const without = queue.filter((c) => c.id !== current.id);
    const after = packingRound(without, { ...session, current: null });
    return after.kind === "copy" ? (without.find((c) => c.id === after.id)?.photos[0]?.id ?? null) : null;
  }, [current, queue, session]);
  useEffect(() => {
    if (nextPhotoId) new Image().src = photoFullUrl(collectionId, nextPhotoId);
  }, [collectionId, nextPhotoId]);

  // At the end the screen behind is read again, so the supplies and the counts there are what was used.
  const ended = !!data && round.kind === "done";
  useEffect(() => {
    if (ended) void refreshBehind();
  }, [ended, refreshBehind]);

  function close() {
    void refreshBehind();
    onClose();
  }

  const count = (state: PackingState) => queue.filter((c) => c.state === state).length;
  const packed = count("packed");
  const missing = count("missing");
  const damaged = count("damaged");
  const through = packed + missing + damaged + session.skipped.length;

  return (
    <>
      <DialogShell title="Packing mode" onClose={close} maxWidth={DIALOG_MAX_WIDTH} height={DIALOG_MAX_HEIGHT}>
        <span hidden data-packing-mode="" />
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
            flexWrap: "wrap",
            padding: "0.75rem 1.5rem",
            borderBottom: "1px solid var(--color-border)",
            flexShrink: 0,
            fontSize: "0.8125rem",
          }}
        >
          <span style={CHIP}>Sale {formatEntityNo(saleNo)}</span>
          <span style={{ color: "var(--color-text-muted)", marginLeft: "0.5rem" }}>Order</span>
          <div role="group" aria-label="Order" style={{ display: "inline-flex", gap: "0.25rem", flexWrap: "wrap" }}>
            {PACKING_MODE_ORDERS.map((o) => (
              <ToggleChip
                key={o.key}
                on={walk.order === o.key}
                disabled={!data}
                onClick={() => setWalk({ ...walk, order: o.key })}
              >
                {o.label}
              </ToggleChip>
            ))}
          </div>
          <Tooltip content="Each sold set is packed whole, one after another">
            <ToggleChip
              on={walk.lotsTogether}
              disabled={!data}
              onClick={() => setWalk({ ...walk, lotsTogether: !walk.lotsTogether })}
            >
              Keep lots together
            </ToggleChip>
          </Tooltip>
          <div style={{ flex: 1, minWidth: "14rem", display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <div
              aria-hidden
              style={{
                flex: 1,
                height: "0.375rem",
                borderRadius: "999px",
                background: "var(--color-bg-page)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: queue.length ? `${(100 * through) / queue.length}%` : 0,
                  height: "100%",
                  background: "var(--color-accent)",
                }}
              />
            </div>
            <span style={{ color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
              <strong style={{ color: "var(--color-text-primary)" }}>
                {Math.min(queue.length, through + (current ? 1 : 0))}
              </strong>{" "}
              of {queue.length} · {packed} packed
              {session.skipped.length > 0 && ` · ${session.skipped.length} skipped`}
              {missing > 0 && ` · ${missing} missing`}
              {damaged > 0 && ` · ${damaged} damaged`}
            </span>
          </div>
        </div>

        {isError && !data ? (
          <p style={{ padding: "1.5rem", color: "var(--color-error)" }}>The sale could not be read.</p>
        ) : !data ? (
          <p style={{ padding: "1.5rem", color: "var(--color-text-muted)" }}>Reading the sale…</p>
        ) : round.kind === "done" ? (
          <PackingModeEnd
            collectionId={collectionId}
            queue={queue}
            cards={cards}
            left={round.left}
            supplies={supplies}
            onPackAfterAll={(copy) => {
              undo(copy.id, copy.state);
              setSession(takePackingCopy(session, copy.id));
            }}
            onRevisit={() => setSession(revisitSkippedPacking(session))}
          />
        ) : (
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) 20rem 22rem",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", padding: "1rem 1.5rem", minHeight: 0 }}>
              {current ? (
                <>
                  {movedFrom && (
                    <LocationChanged
                      code={current.location}
                      before={movedFrom.location}
                      left={locations.find((l) => l.id === movedFrom.locationId)?.count ?? 0}
                    />
                  )}
                  <CopyPicture key={current.id} collectionId={collectionId} photos={current.photos} />
                  <CopyFacts copy={current} />
                </>
              ) : (
                round.kind === "skipped" && (
                  <SkippedLeft
                    count={round.count}
                    extras={round.extras}
                    onRevisit={() => setSession(revisitSkippedPacking(session))}
                    onLeave={() => setSession(leaveSkippedPacking(session, round.extras > 0 ? "extras" : "end"))}
                  />
                )
              )}
            </div>
            <div style={{ ...COLUMN, overflowY: "auto" }}>
              {!current && (
                <>
                  <span style={SECTION_CAPTION}>Where they are</span>
                  <PackingLocationList locations={locations} />
                </>
              )}
              {current && (
                <>
                  <TakeItFrom
                    // A box of its own for each copy, so the mark of another location plays every time.
                    key={current.id}
                    copy={current}
                    moved={!!movedFrom}
                    others={
                      countPackingLocations(
                        queue.filter((c) => c.id !== current.id),
                        session.skipped
                      ).find((l) => l.id === current.locationId) ?? null
                    }
                    onAll={() => setLocationsOpen(true)}
                  />
                  <LookAlikes collectionId={collectionId} copy={current} onCompare={setCompared} />
                  <Lot
                    collectionId={collectionId}
                    copy={current}
                    lot={data.lots[current.lineId]}
                    queue={queue}
                    cards={cards}
                    skipped={session.skipped}
                    onTake={take}
                  />
                </>
              )}
            </div>
            <div style={COLUMN}>
              {card && (
                <CardColumn
                  key={card.id}
                  collectionId={collectionId}
                  card={card}
                  cards={cards}
                  queue={queue}
                  isPending={busy}
                  onOpen={setOpenCardId}
                  onRename={(name) => renameCard(card.id, name)}
                  onChange={() => ask({ kind: "change", card })}
                  onRemove={() => removeCard(card.id)}
                  onNext={() => ask({ kind: "next" })}
                  onTakeOff={(copy) => undo(copy.id, copy.state)}
                />
              )}
            </div>
          </div>
        )}

        {data && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.75rem",
              padding: "0.875rem 1.5rem",
              borderTop: "1px solid var(--color-border)",
              flexShrink: 0,
            }}
          >
            <DialogSecondaryButton disabled={session.history.length === 0} onClick={back}>
              <Icon name="previous" size="sm" /> Back <KeyHint>⌫</KeyHint>
            </DialogSecondaryButton>
            {round.kind === "done" ? (
              <>
                <span style={{ flex: 1 }} />
                <DialogSecondaryButton
                  onClick={() => void writes.current.then(() => window.open(packingListHref, "_blank", "noopener"))}
                >
                  <Icon name="print" size="sm" />
                  &nbsp;Packing list
                </DialogSecondaryButton>
                <DialogSecondaryButton onClick={onEnvelope}>
                  <Icon name="print" size="sm" />
                  &nbsp;Envelope…
                </DialogSecondaryButton>
                {canMarkPacked ? (
                  <DialogPrimaryButton
                    type="button"
                    data-autofocus
                    onClick={() => {
                      const { left } = round;
                      void refreshBehind().then(() => onMarkPacked(left));
                    }}
                  >
                    Mark sale as Packed
                  </DialogPrimaryButton>
                ) : (
                  <DialogPrimaryButton type="button" data-autofocus onClick={close}>
                    Close
                  </DialogPrimaryButton>
                )}
              </>
            ) : (
              <>
                <DialogSecondaryButton disabled={!current} onClick={skip}>
                  Skip <KeyHint>S</KeyHint>
                </DialogSecondaryButton>
                <span style={{ width: "1rem" }} />
                <DialogDestructiveButton type="button" disabled={!current} onClick={() => leaveOut("missing")}>
                  Missing <KeyHint>M</KeyHint>
                </DialogDestructiveButton>
                <DialogDestructiveButton type="button" disabled={!current} onClick={() => leaveOut("damaged")}>
                  Damaged <KeyHint>D</KeyHint>
                </DialogDestructiveButton>
                <span style={{ flex: 1 }} />
                {current && card && (
                  <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
                    Put it on {card.name}, then
                  </span>
                )}
                <DialogPrimaryButton type="button" data-autofocus disabled={!current || !card} onClick={pack}>
                  Packed — next <KeyHint>Enter</KeyHint>
                </DialogPrimaryButton>
              </>
            )}
          </div>
        )}
      </DialogShell>

      {/* After the mode in the page, so they stack over it and the mode's keys stand down. */}
      {current && comparedWith && (
        <LookAlikeCompareDialog
          collectionId={collectionId}
          copy={current}
          other={comparedWith}
          onClose={() => setCompared(null)}
        />
      )}
      {locationsOpen && (
        <PackingLocationsDialog
          locations={locations}
          currentId={current?.locationId}
          onClose={() => setLocationsOpen(false)}
        />
      )}
      {data && question && (
        <CardQuestionDialog
          key={question.kind}
          question={question}
          data={data}
          card={card}
          walk={walk}
          toPack={countPackingFormats(queue.filter((c) => c.state === "todo").map((c) => c.formatPlace))}
          locations={locations}
          isPending={busy}
          error={cardError}
          onAnswer={(answer) => answerCard(question, answer)}
          // Nothing can be packed before the first card, so leaving that question leaves the mode.
          onClose={() => (question.kind === "start" ? close() : setAsked(null))}
        />
      )}
    </>
  );
}

/** Whether Packing mode is the topmost dialog: dialogs stack in document order (`DialogShell`). */
function packingModeOnTop(): boolean {
  const dialogs = document.querySelectorAll('[role="dialog"]');
  return !!dialogs[dialogs.length - 1]?.querySelector("[data-packing-mode]");
}

function CardQuestionDialog({
  question,
  data,
  card,
  walk,
  toPack,
  locations,
  isPending,
  error,
  onAnswer,
  onClose,
}: {
  question: CardQuestion;
  data: PackingModeData;
  card: PackingModeCard | null;
  walk: PackingWalk;
  /** What is not packed yet, by issue format (#3732). */
  toPack: PackingFormatSummary;
  /** And by location (#3733). */
  locations: readonly PackingLocationCount[];
  isPending: boolean;
  error: string | undefined;
  onAnswer: (answer: PackingCardAnswer) => void;
  onClose: () => void;
}) {
  const shared = { isPending, error, onSubmit: onAnswer, onClose };
  if (question.kind === "change") {
    const { supplyId, supplyName, name } = question.card;
    // Its own supply stays on the list when it was the last one of it.
    const listed = data.choices.some((c) => c.id === supplyId);
    return (
      <PackingCardDialog
        {...shared}
        title={`Change ${name}`}
        intro="The supply it was goes back to stock, and the new one is taken."
        actionLabel="Change"
        choices={listed ? data.choices : [{ id: supplyId, name: supplyName ?? "", available: 0 }, ...data.choices]}
        initialSupplyId={supplyId}
      />
    );
  }
  const nextName = packingCardName(Math.max(0, ...data.cards.map((c) => c.cardNo)) + 1);
  if (question.kind === "start" || !card) {
    return (
      <PackingCardDialog
        {...shared}
        title="Start packing"
        actionLabel={`Start packing · ${toPack.total}`}
        toPack={toPack}
        locations={locations}
        choices={data.choices}
        initialSupplyId={data.lastUsed}
        initialName={nextName}
        initialWalk={walk}
      />
    );
  }
  const on = data.copies.filter((c) => c.cardId === card.id).length;
  return (
    <PackingCardDialog
      {...shared}
      title="Next card"
      intro={`${card.name} is closed with ${copiesLabel(on)}. You can still go back and add to it.`}
      actionLabel={`Start ${nextName}`}
      toPack={toPack}
      choices={data.choices}
      initialSupplyId={card.supplyId}
      initialName={nextName}
    />
  );
}

/** What the stamp is, under its picture. */
function CopyFacts({ copy }: { copy: PackingModeCopy }) {
  const issued = formatIssuedDate(copy.issued.day, copy.issued.month, copy.issued.year);
  return (
    <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", gap: "0.375rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
        {copy.numbers.length > 0 ? (
          <CatalogNumberChips chips={copy.numbers} />
        ) : (
          <strong style={{ fontSize: "0.875rem" }}>{copy.catalog}</strong>
        )}
        {copy.numbers.length > 0 && copy.stampName && (
          <span style={{ fontSize: "0.875rem", color: "var(--color-text-primary)" }}>{copy.stampName}</span>
        )}
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          flexWrap: "wrap",
          fontSize: "0.8125rem",
          color: "var(--color-text-secondary)",
        }}
      >
        <span>
          {[copy.areaPath, [issued, copy.issueName].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}
        </span>
        <strong style={{ color: "var(--color-text-primary)" }}>{formatItemNo(copy.itemNo)}</strong>
        {copy.conditionName && (
          <Tooltip content={copy.conditionName}>
            <span style={CHIP}>{copy.condition}</span>
          </Tooltip>
        )}
        {copy.certificateStatusName && <span style={CHIP}>{copy.certificateStatusName}</span>}
        {copy.issueFormatName && <span style={CHIP}>{copy.issueFormatName}</span>}
        {copy.freeExtra && <span style={{ ...CHIP, color: "var(--color-accent)" }}>free extra</span>}
      </div>
    </div>
  );
}

function TakeItFrom({
  copy,
  moved,
  others,
  onAll,
}: {
  copy: PackingModeCopy;
  /** The copy before it came from another location (#3733). */
  moved: boolean;
  /** What else is still to come from this location, or null for nothing. */
  others: PackingLocationCount | null;
  onAll: () => void;
}) {
  const later = others && locationLater(others);
  return (
    <div
      className={moved ? "field-arrival-flash" : undefined}
      style={
        moved ? { ...BOX, border: "2px solid var(--color-warning)", background: "var(--color-warning-soft)" } : BOX
      }
    >
      <div style={SECTION_CAPTION}>Take it from</div>
      <div style={{ fontSize: "1.25rem", fontWeight: 700, lineHeight: 1.3, overflowWrap: "anywhere" }}>
        {locationName(copy.location)}
        {copy.locationRef && (
          <>
            <span style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--color-text-muted)" }}> · ref </span>
            {copy.locationRef}
          </>
        )}
      </div>
      {copy.locationPath && copy.locationPath !== copy.location && (
        <div style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>{copy.locationPath}</div>
      )}
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: "0.5rem",
          marginTop: "0.5rem",
          fontSize: "0.8125rem",
        }}
      >
        <span>
          {others ? (
            <>
              <strong>{others.count} more</strong> {copy.locationId ? "from here" : "with no location"}
              {later && <span style={{ color: "var(--color-text-muted)" }}> · {later}</span>}
            </>
          ) : (
            <strong>{copy.locationId ? "The last one from here" : "The last one with no location"}</strong>
          )}
        </span>
        <button
          type="button"
          onClick={onAll}
          style={{ ...PLAIN_BUTTON, color: "var(--color-accent)", whiteSpace: "nowrap", flexShrink: 0 }}
        >
          All locations <KeyHint>L</KeyHint>
        </button>
      </div>
    </div>
  );
}

/** The same stamp more than once on this ref (#3383): which to pack, and which to leave. A click lays
 *  the clicked one beside the one to pack, and the one to pack beside the first to leave (#3734). */
function LookAlikes({
  collectionId,
  copy,
  onCompare,
}: {
  collectionId: string;
  copy: PackingModeCopy;
  onCompare: (itemNo: number) => void;
}) {
  if (copy.lookAlikes.length === 0) return null;
  const tile = (photoId: string | null | undefined, text: string, pack: boolean, compare: number) => (
    <button
      key={text}
      type="button"
      aria-label={`${text}, compare`}
      onClick={() => onCompare(compare)}
      style={{
        cursor: "pointer",
        fontFamily: "inherit",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "0.25rem",
        padding: "0.5rem",
        borderRadius: "0.375rem",
        border: `1px solid ${pack ? "var(--color-accent)" : "var(--color-border)"}`,
        background: "var(--color-bg-page)",
        fontSize: "0.75rem",
        fontWeight: 600,
        color: pack ? "var(--color-accent)" : "var(--color-text-muted)",
        opacity: pack ? 1 : 0.75,
      }}
    >
      <CopyThumb collectionId={collectionId} photoId={photoId} label={text} size="5rem" />
      {text}
    </button>
  );
  return (
    <div style={{ ...BOX, borderColor: "var(--color-warning-border)", background: "var(--color-warning-soft)" }}>
      <div style={{ fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-warning)" }}>
        <Icon name="warning" size="sm" /> Same stamp {copy.lookAlikes.length === 1 ? "twice" : `${copy.lookAlikes.length + 1} times`} on
        this ref
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem", marginTop: "0.5rem" }}>
        {tile(copy.photos[0]?.id, `Pack ${formatItemNo(copy.itemNo)}`, true, copy.lookAlikes[0].itemNo)}
        {copy.lookAlikes.map((l) => tile(l.photos[0]?.id, `Leave ${formatItemNo(l.itemNo)}`, false, l.itemNo))}
      </div>
    </div>
  );
}

/** The rest of the sold set this copy left in: what is packed and where, and what is still to come. */
function Lot({
  collectionId,
  copy,
  lot,
  queue,
  cards,
  skipped,
  onTake,
}: {
  collectionId: string;
  copy: PackingModeCopy;
  lot: PackingModeData["lots"][string] | undefined;
  queue: readonly PackingModeCopy[];
  cards: readonly PackingModeCard[];
  skipped: readonly string[];
  onTake: (id: string) => void;
}) {
  const own = queue.filter((c) => c.lineId === copy.lineId);
  if (!lot || own.length < 2) return null;
  const detail = (c: PackingModeCopy) => {
    if (c.id === copy.id) return "on screen";
    if (c.state === "packed") return cards.find((k) => k.id === c.cardId)?.name ?? "packed";
    if (c.state !== "todo") return c.state;
    const place = c.locationRef ?? c.location ?? "no location";
    return skipped.includes(c.id) ? `skipped · ${place}` : place;
  };
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.125rem" }}>
        <span style={SECTION_CAPTION}>{lot.freeExtra ? "Free extras" : "Lot"}</span>
        {!lot.freeExtra && (
          <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)", overflowWrap: "anywhere" }}>
            {lot.title}
          </span>
        )}
      </div>
      {own.map((c) => (
        <CopyLine
          key={c.id}
          collectionId={collectionId}
          copy={c}
          detail={`${formatItemNo(c.itemNo)} · ${detail(c)}`}
          current={c.id === copy.id}
          faded={c.state !== "todo"}
          hint="Take it next"
          onPick={c.state === "todo" && c.id !== copy.id ? () => onTake(c.id) : undefined}
          end={
            c.state === "packed" ? (
              <span style={{ color: "var(--color-accent)", display: "inline-flex" }}>
                <Icon name="check" size="sm" />
              </span>
            ) : undefined
          }
        />
      ))}
      <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
        {own.filter((c) => c.state === "packed").length} of {own.length} packed
      </span>
    </>
  );
}

/** The card being packed: its name and what it is, the way to the next one, and what lies on it. */
function CardColumn({
  collectionId,
  card,
  cards,
  queue,
  isPending,
  onOpen,
  onRename,
  onChange,
  onRemove,
  onNext,
  onTakeOff,
}: {
  collectionId: string;
  card: PackingModeCard;
  cards: readonly PackingModeCard[];
  queue: readonly PackingModeCopy[];
  isPending: boolean;
  onOpen: (cardId: string) => void;
  onRename: (name: string) => void;
  onChange: () => void;
  onRemove: () => void;
  onNext: () => void;
  onTakeOff: (copy: PackingModeCopy) => void;
}) {
  const [listed, setListed] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const on = queue
    .filter((c) => c.cardId === card.id)
    .sort((a, b) => (b.packedSeq ?? 0) - (a.packedSeq ?? 0));
  const isLast = card.id === cards[cards.length - 1]?.id;
  function saveName(name: string) {
    setRenaming(null);
    if (name.trim() !== card.name) onRename(name);
  }
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={SECTION_CAPTION}>Packing onto</span>
        <button
          type="button"
          aria-expanded={listed}
          onClick={() => setListed((v) => !v)}
          style={{ ...PLAIN_BUTTON, fontSize: "0.75rem", color: "var(--color-text-secondary)" }}
        >
          All cards · {cards.length} <Icon name="caret" size="xs" />
        </button>
      </div>
      {listed && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.25rem",
            maxHeight: "12rem",
            overflowY: "auto",
            flexShrink: 0,
          }}
        >
          {cards.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={c.id === card.id}
              onClick={() => {
                setListed(false);
                onOpen(c.id);
              }}
              style={{
                ...PLAIN_BUTTON,
                display: "flex",
                alignItems: "baseline",
                gap: "0.5rem",
                padding: "0.375rem 0.625rem",
                borderRadius: "0.375rem",
                border: `1px solid ${c.id === card.id ? "var(--color-accent)" : "var(--color-border)"}`,
                fontSize: "0.8125rem",
                flexShrink: 0,
              }}
            >
              <strong>{c.name}</strong>
              <span style={{ flex: 1, minWidth: 0, color: "var(--color-text-muted)", ...ONE_LINE }}>
                {c.supplyName ?? "not from my supplies"}
              </span>
              <span style={{ color: "var(--color-text-muted)" }}>{queue.filter((q) => q.cardId === c.id).length}</span>
            </button>
          ))}
        </div>
      )}
      <div style={{ ...BOX, borderColor: "var(--color-accent)", background: "var(--color-accent-soft)" }}>
        {renaming !== null ? (
          <TextInput
            aria-label="Name on the packing list"
            autoFocus
            value={renaming}
            maxLength={PACKING_CARD_NAME_MAX}
            onChange={(e) => setRenaming(e.target.value)}
            onBlur={(e) => saveName(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            style={INPUT_STYLE}
          />
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
            <span style={{ fontSize: "1.25rem", fontWeight: 700, overflowWrap: "anywhere" }}>{card.name}</span>
            <Tooltip content="Rename it — the buyer reads this name on the packing list">
              <button
                type="button"
                aria-label="Rename the card"
                onClick={() => setRenaming(card.name)}
                style={{ ...PLAIN_BUTTON, display: "inline-flex", color: "var(--color-text-muted)" }}
              >
                <Icon name="edit" size="sm" />
              </button>
            </Tooltip>
          </div>
        )}
        <div style={{ marginTop: "0.25rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
          {card.supplyName ?? "Not from my supplies"} ·{" "}
          <button
            type="button"
            disabled={isPending}
            onClick={onChange}
            style={{ ...PLAIN_BUTTON, color: "var(--color-accent)" }}
          >
            Change
          </button>
          {on.length === 0 && (
            <>
              {" · "}
              <button
                type="button"
                disabled={isPending}
                onClick={onRemove}
                style={{ ...PLAIN_BUTTON, color: "var(--color-accent)" }}
              >
                Remove
              </button>
            </>
          )}
        </div>
      </div>
      <DialogSecondaryButton disabled={isPending} onClick={onNext} style={{ width: "100%", justifyContent: "center" }}>
        {isLast ? `Close ${card.name}, start the next…` : "Start the next card…"} <KeyHint>N</KeyHint>
      </DialogSecondaryButton>
      <span style={SECTION_CAPTION}>
        On {card.name} — {copiesLabel(on.length)}
      </span>
      <div
        style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: "0.375rem" }}
      >
        {on.length === 0 && (
          <p style={{ margin: 0, fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
            Nothing yet. The copies you pack gather here, latest first.
          </p>
        )}
        {on.map((c) => (
          <CopyLine
            key={c.id}
            collectionId={collectionId}
            copy={c}
            detail={[formatItemNo(c.itemNo), c.locationRef].filter(Boolean).join(" · ")}
            end={
              <LineButton
                label="Take it off the card"
                hint="Take it off the card — it is to pack again"
                onClick={() => onTakeOff(c)}
              />
            }
          />
        ))}
      </div>
    </>
  );
}

/** Every other sold copy is through; the skipped are asked about before the free extras, or the end. */
function SkippedLeft({
  count,
  extras,
  onRevisit,
  onLeave,
}: {
  count: number;
  extras: number;
  onRevisit: () => void;
  onLeave: () => void;
}) {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.875rem",
        textAlign: "center",
      }}
    >
      <span style={{ fontSize: "1.25rem", fontWeight: 700 }}>
        {count} skipped {count === 1 ? "copy" : "copies"} left
      </span>
      <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
        Every other copy is through.{" "}
        {extras > 0 && `The ${extras === 1 ? "free extra comes" : `${extras} free extras come`} last.`}
      </span>
      <DialogPrimaryButton type="button" onClick={onRevisit}>
        Go through the {count} skipped
      </DialogPrimaryButton>
      <DialogSecondaryButton onClick={onLeave}>
        {extras > 0 ? "Go on to the free extras" : "Finish without them"}
      </DialogSecondaryButton>
    </div>
  );
}

function ToggleChip({
  on,
  disabled,
  onClick,
  children,
}: {
  on: boolean;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      style={{
        ...CHIP,
        cursor: "pointer",
        fontWeight: on ? 600 : 500,
        color: on ? "var(--color-accent)" : "var(--color-text-secondary)",
        borderColor: on ? "var(--color-accent)" : "var(--color-border)",
        background: on ? "var(--color-accent-soft)" : "var(--color-bg-page)",
      }}
    >
      {on && <Icon name="check" size="xs" />} {children}
    </button>
  );
}

const COLUMN: React.CSSProperties = {
  borderLeft: "1px solid var(--color-border)",
  padding: "1rem 1.25rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.75rem",
  minHeight: 0,
};

const BOX: React.CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  padding: "0.625rem 0.75rem",
  background: "var(--color-bg-page)",
  color: "var(--color-text-primary)",
  flexShrink: 0,
};

const ONE_LINE: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
