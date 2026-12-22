"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  LabelWithError,
  ConfirmDialog,
  DialogPrimaryButton,
  DialogSecondaryButton,
} from "@/app/dialog-shell";
import {
  createRefSchemeAction,
  updateRefSchemeAction,
  deleteRefSchemeAction,
  type RefSchemeActionState,
} from "@/app/actions/ref-schemes";
import type { RefSchemeData } from "@/lib/ref-schemes";
import {
  MAX_CARD_COUNT,
  MAX_STRIPS_PER_PAGE,
  formatStockbookRef,
  lastPageOf,
  refSchemeSummary,
  stripCountOf,
  type RefSchemeShape,
} from "@/lib/ref-scheme";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";
import { Icon } from "@/app/icons";
import { ListBesidePreview, useSettingsSelection } from "./list-beside-preview";
import { SettingsPageAction } from "./settings-page-frame";
import { formControl } from "@/app/control-style";

// The collection's stockbook ref numbering schemes (#2928): the list beside the selected scheme
// (`list-beside-preview.tsx`, the ref card templates' shape), drawn as the first two pages of the
// stockbook and its last one, with the locations numbering by it. Unlike a template, a scheme is
// **referenced** — a location points at it — so an edit reaches every location using it and the
// editor says so when there are any.

const INPUT_STYLE: React.CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0.5rem 0.75rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

const FORM_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  flex: 1,
  minHeight: 0,
  overflow: "hidden",
};

const HINT_STYLE: React.CSSProperties = {
  margin: "0.375rem 0 0",
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
};

/** The prefix the drawings use: any will do, and this is the one the user guide's examples use. */
const SAMPLE_PREFIX = "K1";

type DialogState =
  | { kind: "none" }
  | { kind: "add" }
  | { kind: "edit"; scheme: RefSchemeData }
  | { kind: "delete"; scheme: RefSchemeData };

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** What the numbers add up to, in one short line — the editor's live hint (#2940); the rest is in
 *  its ⓘ. */
function sizeSentence(shape: RefSchemeShape): string {
  const last = lastPageOf(shape);
  const strips = stripCountOf(shape);
  const ref = (page: number, strip: number) => formatStockbookRef("…", { page, strip });
  return last == null || strips == null
    ? `No limit: refs ${ref(1, 1)}, ${ref(1, shape.stripsPerPage)}, ${ref(2, 1)} and on.`
    : `Refs ${ref(1, 1)} to ${ref(last, shape.stripsPerPage)} · ${plural(strips, "strip", "strips")}.`;
}

/** The scheme's numbers as the form holds them, or null while a field does not read as one. */
function readShape(form: HTMLFormElement): RefSchemeShape | null {
  const fd = new FormData(form);
  const strips = Number(((fd.get("stripsPerPage") as string | null) ?? "").trim());
  const cardsRaw = ((fd.get("cardCount") as string | null) ?? "").trim();
  const cards = cardsRaw ? Number(cardsRaw) : null;
  if (!Number.isInteger(strips) || strips < 1) return null;
  if (cards != null && (!Number.isInteger(cards) || cards < 1)) return null;
  return { stripsPerPage: strips, cardCount: cards };
}

function RefSchemeForm({ scheme, isPending }: { scheme?: RefSchemeData; isPending: boolean }) {
  const [shape, setShape] = useState<RefSchemeShape | null>(
    scheme ?? { stripsPerPage: 8, cardCount: null }
  );
  const users = scheme?.usedBy.length ?? 0;
  return (
    <div
      style={{ display: "flex", flexDirection: "column", gap: "1rem" }}
      onChange={(e) => {
        const form = (e.target as HTMLInputElement).form;
        if (form) setShape(readShape(form));
      }}
    >
      <div>
        <LabelWithError htmlFor="f-refscheme-name">Name</LabelWithError>
        <TextInput
          id="f-refscheme-name"
          name="name"
          defaultValue={scheme?.name}
          disabled={isPending}
          placeholder="e.g. Stockbook, 16 cards"
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
          <div>
            <LabelWithError htmlFor="f-refscheme-strips">Strips per page</LabelWithError>
            <input
              id="f-refscheme-strips"
              name="stripsPerPage"
              type="number"
              min={1}
              max={MAX_STRIPS_PER_PAGE}
              step={1}
              defaultValue={scheme?.stripsPerPage ?? 8}
              disabled={isPending}
              style={INPUT_STYLE}
            />
          </div>
          <div>
            <LabelWithError htmlFor="f-refscheme-cards">Cards (optional)</LabelWithError>
            <input
              id="f-refscheme-cards"
              name="cardCount"
              type="number"
              min={1}
              max={MAX_CARD_COUNT}
              step={1}
              defaultValue={scheme?.cardCount ?? ""}
              disabled={isPending}
              style={INPUT_STYLE}
            />
          </div>
        </div>
        <p style={{ ...HINT_STYLE, display: "flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
          {shape ? sizeSentence(shape) : "Whole numbers from 1."}
          <InfoHint>
            A card has two pages, so {shape?.cardCount ?? 16} cards are {(shape?.cardCount ?? 16) * 2} pages.
            Leave Cards empty for no limit. Each location adds its own prefix in front (K2-1-1), or none.
          </InfoHint>
        </p>
      </div>
      {users > 0 && (
        <p
          style={{
            margin: 0,
            padding: "0.5rem 0.75rem",
            fontSize: "0.8125rem",
            color: "var(--color-text-secondary)",
            background: "var(--color-warning-soft)",
            border: "1px solid var(--color-warning-border)",
            borderRadius: "0.5rem",
          }}
        >
          Used by {plural(users, "location", "locations")} — a change applies to{" "}
          {users === 1 ? "it" : users === 2 ? "both" : "all of them"}. Refs already written stay as they
          are.
        </p>
      )}
    </div>
  );
}

/** One page of the stockbook, its strips labelled as their refs read. */
function PageDrawing({
  title,
  refs,
  dim = false,
}: {
  title: string;
  refs: readonly (string | null)[];
  dim?: boolean;
}) {
  return (
    <div
      style={{
        flex: "1 1 0",
        minWidth: 0,
        maxWidth: "12rem",
        border: "1px solid var(--color-border-strong)",
        borderRadius: "0.375rem",
        padding: "0.5rem",
        background: "var(--color-bg-subtle)",
        opacity: dim ? 0.6 : 1,
      }}
    >
      <div style={{ fontSize: "0.6875rem", fontWeight: 600, color: "var(--color-text-muted)", marginBottom: "0.25rem" }}>
        {title}
      </div>
      {refs.map((ref, i) => (
        <div
          key={i}
          style={{
            height: "1.3rem",
            borderBottom: "2px solid var(--color-border-strong)",
            display: "flex",
            alignItems: "flex-end",
            fontSize: "0.6875rem",
            color: "var(--color-text-secondary)",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {ref}
        </div>
      ))}
    </div>
  );
}

/** The selected scheme: its first two pages and its last, and where it is used. A page has at most a
 *  dozen strips drawn, so a 40-strip page still fits the column; the rest is said in words. */
function RefSchemePreview({ scheme }: { scheme: RefSchemeData }) {
  const drawn = Math.min(scheme.stripsPerPage, 12);
  const page = (n: number) =>
    Array.from({ length: drawn }, (_, i) =>
      i === drawn - 1 && drawn < scheme.stripsPerPage
        ? `… ${formatStockbookRef(SAMPLE_PREFIX, { page: n, strip: scheme.stripsPerPage })}`
        : formatStockbookRef(SAMPLE_PREFIX, { page: n, strip: i + 1 })
    );
  const last = lastPageOf(scheme);
  const lastRefs: (string | null)[] = Array.from({ length: drawn }, (_, i) =>
    i === 0 || i === drawn - 1 ? page(last ?? 3)[i] : null
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", minHeight: 0, overflowY: "auto" }}>
      <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
        Refs read <strong>PREFIX-page-strip</strong>; with prefix {SAMPLE_PREFIX}:
      </p>
      <div style={{ display: "flex", gap: "0.625rem" }}>
        <PageDrawing title="Card 1 · page 1" refs={page(1)} />
        <PageDrawing title="Card 1 · page 2" refs={page(2)} />
        {last != null && last > 2 ? (
          <PageDrawing title={`… Card ${scheme.cardCount} · page ${last}`} refs={lastRefs} dim />
        ) : last == null ? (
          <PageDrawing title="… and on, no limit" refs={lastRefs.map(() => null)} dim />
        ) : null}
      </div>
      <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
        {scheme.usedBy.length === 0 ? (
          "No location uses it yet. A location picks a scheme in its Edit dialog."
        ) : (
          <>
            Used by <strong>{plural(scheme.usedBy.length, "location", "locations")}</strong>:{" "}
            {scheme.usedBy.map((u, i) => (
              <span key={u.id}>
                {i > 0 && ", "}
                {u.path} ({u.prefix})
              </span>
            ))}
          </>
        )}
      </p>
    </div>
  );
}

export function RefSchemesPanel({
  collectionId,
  initialSchemes,
}: {
  collectionId: string;
  initialSchemes: RefSchemeData[];
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<DialogState>({ kind: "none" });
  const [actionState, setActionState] = useState<RefSchemeActionState>({ status: "idle" });
  const [isPending, startTransition] = useTransition();
  const [selectedId, select] = useSettingsSelection(initialSchemes);
  const selected = initialSchemes.find((s) => s.id === selectedId) ?? null;

  function openDialog(d: DialogState) {
    setActionState({ status: "idle" });
    setDialog(d);
  }

  function closeDialog() {
    if (!isPending) setDialog({ kind: "none" });
  }

  function handleSuccess(result: Extract<RefSchemeActionState, { status: "success" }>) {
    if (result.id) select(result.id);
    else if (dialog.kind === "delete") select(null);
    setDialog({ kind: "none" });
    router.refresh();
  }

  function submitAction(
    action: (fd: FormData) => Promise<RefSchemeActionState>,
    e: React.FormEvent<HTMLFormElement>
  ) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await action(fd);
      setActionState(result);
      if (result.status === "success") handleSuccess(result);
    });
  }

  function submitDelete(id: string) {
    startTransition(async () => {
      const result = await deleteRefSchemeAction(collectionId, id);
      setActionState(result);
      if (result.status === "success") handleSuccess(result);
    });
  }

  const error = actionState.status === "error" ? actionState.message : undefined;

  return (
    <>
      <SettingsPageAction>
        <DialogPrimaryButton type="button" onClick={() => openDialog({ kind: "add" })}>
          <Icon name="add" /> Add scheme
        </DialogPrimaryButton>
      </SettingsPageAction>

      {/* The running counter is built in and has no settings, so it is said rather than listed. */}
      <p style={{ margin: "0 0 1rem", fontSize: "0.875rem", color: "var(--color-text-muted)", maxWidth: "48rem" }}>
        A location without a scheme numbers its refs with the built-in counter (A1, A2, A3 …). A location
        picks a scheme, and its own prefix, in its Edit dialog.
      </p>

      {initialSchemes.length === 0 ? (
        <p style={{ color: "var(--color-text-muted)", fontSize: "0.9375rem", maxWidth: "40rem" }}>
          No schemes yet. Add one for each make of stockbook you use, such as “Stockbook, 16 cards”.
        </p>
      ) : (
        <ListBesidePreview
          label="Ref numbering schemes"
          items={initialSchemes.map((scheme) => ({
            id: scheme.id,
            name: scheme.name,
            note: `Stockbook · ${refSchemeSummary(scheme)}`,
            actions: [
              {
                key: "edit",
                label: "Edit…",
                icon: "edit",
                onSelect: () => openDialog({ kind: "edit", scheme }),
              },
              {
                key: "delete",
                label: "Delete",
                icon: "delete",
                danger: true,
                separatorBefore: true,
                onSelect: () => openDialog({ kind: "delete", scheme }),
              },
            ],
          }))}
          selectedId={selectedId}
          onSelect={select}
          selected={
            selected && {
              title: selected.name,
              actions: (
                <DialogSecondaryButton onClick={() => openDialog({ kind: "edit", scheme: selected })}>
                  <Icon name="edit" /> Edit…
                </DialogSecondaryButton>
              ),
              summary: [
                { label: "Strips per page", value: String(selected.stripsPerPage) },
                { label: "Cards", value: selected.cardCount == null ? "no limit" : String(selected.cardCount) },
                {
                  label: "Pages",
                  value: lastPageOf(selected) == null ? "no limit" : `${lastPageOf(selected)} (2 per card)`,
                },
                {
                  label: "Strips in all",
                  value: stripCountOf(selected) == null ? "no limit" : String(stripCountOf(selected)),
                },
              ],
              preview: <RefSchemePreview scheme={selected} />,
            }
          }
        />
      )}

      {(dialog.kind === "add" || dialog.kind === "edit") && (
        <DialogShell
          title={dialog.kind === "add" ? "Add ref scheme" : "Edit ref scheme"}
          onClose={closeDialog}
          maxWidth="34rem"
        >
          <form
            style={FORM_STYLE}
            onSubmit={(e) =>
              submitAction(
                (fd) =>
                  dialog.kind === "edit"
                    ? updateRefSchemeAction(collectionId, dialog.scheme.id, fd)
                    : createRefSchemeAction(collectionId, fd),
                e
              )
            }
          >
            <DialogBody>
              <RefSchemeForm scheme={dialog.kind === "edit" ? dialog.scheme : undefined} isPending={isPending} />
            </DialogBody>
            <DialogActions
              actionLabel={isPending ? "Saving…" : "Save"}
              onCancel={closeDialog}
              disabled={isPending}
              error={error}
            />
          </form>
        </DialogShell>
      )}

      {dialog.kind === "delete" && (
        <ConfirmDialog
          title="Delete ref scheme"
          message={
            <>
              Delete ref scheme <strong>{dialog.scheme.name}</strong>? Refs already written and cards
              already printed are unaffected.
            </>
          }
          actionLabel="Delete"
          pendingLabel="Deleting…"
          onClose={closeDialog}
          onConfirm={() => submitDelete(dialog.scheme.id)}
          isPending={isPending}
          error={error}
        />
      )}
    </>
  );
}
