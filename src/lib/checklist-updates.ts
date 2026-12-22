import "server-only";
import type { DbTransaction } from "./db";
import { collectionDb, personDb } from "./db-handles";
import { asChecklistKind } from "./checklist-kind";
import {
  addStampsToChecklistIn,
  createChecklistIn,
  orderedChecklistStampIds,
  renameChecklistIn,
  reorderChecklistStampsIn,
  setChecklistStampsIn,
} from "./checklists";
import {
  checkChecklistUpdateShape,
  checklistUpdateWarnings,
  planChecklistStamps,
  sameChecklistState,
  translationsChange,
  type ChecklistMembership,
  type ChecklistState,
  type ChecklistUpdate,
  type ChecklistUpdateRefusal,
  type ChecklistUpdateWarning,
} from "./checklist-update-rules";
import { translationsByLanguage } from "./translations";

// Many checklists changed in one call (#3106): the core of `update_checklists`, and of a file import
// that carries checklists later — so it takes stamps already resolved to ids and answers in ids,
// leaving each surface to name a stamp its own way.
//
// **Entries run in the order given, in one transaction, each inside a savepoint**: an entry is
// written whole or rolled back to the savepoint whole, and a refused one stops nothing. A later entry
// sees what an earlier one wrote. **A preview runs exactly the same writes and rolls the whole
// transaction back at the end**, so what it answers — statuses, stamps, warnings — is what the same
// call with `apply` would do against the collection as it stands.
//
// **Every write is the checklist editors' own** (`createChecklistIn`, `renameChecklistIn`,
// `setChecklistStampsIn`, `addStampsToChecklistIn` — the transaction-taking halves of the functions
// the screens and the single operations call), so an issue's checklist that follows its issue's order
// still does (#2208), and the rules below are the single operations' (#1512): an add or a `set` with a
// stamp an issue's checklist may not hold refuses the entry; a remove reports a stamp it did not hold.
//
// **For a file import (#3109)** a change answers the checklist as the entry found it (`before`), an
// entry may carry that back as what the checklist must still be (`expect`, refused `changed` when it
// is not), and a caller may write something of its own in the same transaction (`alongside`) — the
// import's record that a row was written, which must be there exactly when the row's writes are.

/** Long enough for fifty entries of a few hundred stamps; the default five seconds is not. */
const UPDATE_TRANSACTION_TIMEOUT_MS = 2 * 60 * 1000;

export type ChecklistUpdateOutcome =
  | {
      readonly index: number;
      readonly status: "created" | "updated" | "unchanged";
      /** The checklist's id — absent for one a preview created, which does not exist afterwards. */
      readonly checklistId?: string;
      readonly name: string;
      /** Which of its own fields the entry changed: `name`, `names`, `type`. */
      readonly changed: readonly ("name" | "names" | "type")[];
      readonly added: readonly string[];
      readonly removed: readonly string[];
      readonly notOnChecklist: readonly string[];
      /** The checklist as the entry found it — absent for a new one, which had no state (#3109). */
      readonly before?: ChecklistState;
    }
  | { readonly index: number; readonly status: "refused"; readonly refusal: ChecklistUpdateRefusal };

export interface ChecklistUpdatesResult {
  readonly applied: boolean;
  readonly outcomes: readonly ChecklistUpdateOutcome[];
  readonly warnings: readonly ChecklistUpdateWarning[];
}

/** Thrown inside an entry's savepoint to roll it back with a reason. */
class EntryRefused extends Error {
  constructor(readonly refusal: ChecklistUpdateRefusal) {
    super(refusal.code);
  }
}

/** Thrown at the end of a preview to roll the whole transaction back. */
class PreviewDone extends Error {
  constructor(readonly result: ChecklistUpdatesResult) {
    super("preview");
  }
}

/**
 * Apply `updates` in order to the collection's checklists — or, without `apply`, work out what they
 * would do and write nothing. Owner-checked once for the whole call.
 */
export async function runChecklistUpdates(
  ownerId: string,
  collectionId: string,
  updates: readonly ChecklistUpdate[],
  options: {
    readonly apply: boolean;
    /** Run in the same transaction after the entries, before it commits, when applying (#3109):
     *  what must be written exactly when they are. If it throws, nothing of the call is written. */
    readonly alongside?: (tx: DbTransaction, result: ChecklistUpdatesResult) => Promise<void>;
  }
): Promise<ChecklistUpdatesResult> {
  const owned = await personDb(ownerId).collection.findFirst({
    where: { id: collectionId, ownerId },
    select: { id: true },
  });
  if (!owned) throw new Error("Collection not found or access denied.");
  try {
    return await collectionDb(collectionId).$transaction(
      async (tx) => {
        const outcomes: ChecklistUpdateOutcome[] = [];
        const added = new Set<string>();
        const removed = new Set<string>();
        const createdBy = new Map<string, number>();
        for (const [index, update] of updates.entries()) {
          await tx.$executeRawUnsafe("SAVEPOINT checklist_update");
          try {
            const outcome = await applyOne(tx, collectionId, index, update);
            await tx.$executeRawUnsafe("RELEASE SAVEPOINT checklist_update");
            outcomes.push(outcome.answer);
            for (const id of outcome.touched) added.add(id);
            for (const id of outcome.answer.removed) removed.add(id);
            if (outcome.answer.status === "created" && outcome.answer.checklistId) {
              createdBy.set(outcome.answer.checklistId, index);
            }
          } catch (err) {
            await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT checklist_update");
            if (err instanceof EntryRefused) {
              outcomes.push({ index, status: "refused", refusal: err.refusal });
            } else {
              console.error("[checklist-updates] entry failed", err);
              outcomes.push({ index, status: "refused", refusal: { code: "failed" } });
            }
          }
        }
        const warnings = checklistUpdateWarnings(
          added,
          removed,
          await readMembership(tx, collectionId, [...added, ...removed], createdBy, options.apply)
        );
        const result: ChecklistUpdatesResult = {
          applied: options.apply,
          // A checklist a preview created is taken back with it: its id would name nothing.
          outcomes: options.apply
            ? outcomes
            : outcomes.map((o) => (o.status === "created" ? withoutId(o) : o)),
          warnings,
        };
        if (!options.apply) throw new PreviewDone(result);
        if (options.alongside) await options.alongside(tx, result);
        return result;
      },
      { timeout: UPDATE_TRANSACTION_TIMEOUT_MS }
    );
  } catch (err) {
    if (err instanceof PreviewDone) return err.result;
    throw err;
  }
}

function withoutId<T extends { checklistId?: string }>(outcome: T): T {
  const rest = { ...outcome };
  delete rest.checklistId;
  return rest;
}

type Answered = Extract<ChecklistUpdateOutcome, { status: "created" | "updated" | "unchanged" }>;

/** One entry, inside its savepoint: the answer, and the stamps whose company changed — those added,
 *  and every stamp of a checklist whose type changed — for the warnings. */
async function applyOne(
  tx: DbTransaction,
  collectionId: string,
  index: number,
  update: ChecklistUpdate
): Promise<{ answer: Answered; touched: readonly string[] }> {
  const shape = checkChecklistUpdateShape(update);
  if (shape) throw new EntryRefused(shape);
  return update.kind === "create" ? create(tx, collectionId, index, update) : change(tx, collectionId, index, update);
}

async function create(
  tx: DbTransaction,
  collectionId: string,
  index: number,
  update: Extract<ChecklistUpdate, { kind: "create" }>
): Promise<{ answer: Answered; touched: readonly string[] }> {
  let issueName: string | null = null;
  if (update.issueId !== null) {
    const issue = await tx.issue.findFirst({
      where: { id: update.issueId, collectionId },
      select: { name: true },
    });
    if (!issue) throw new EntryRefused({ code: "unknown_issue", issueId: update.issueId });
    issueName = issue.name;
  }
  const stampIds = [...new Set(update.stampIds ?? [])];
  await checkStampsMayJoin(tx, collectionId, { name: update.name.trim(), issueId: update.issueId, issueName }, stampIds);
  const checklistId = await createChecklistIn(tx, collectionId, {
    issueId: update.issueId,
    name: update.name,
    translations: update.translations,
    kind: update.type,
  });
  if (stampIds.length > 0) {
    await addStampsToChecklistIn(tx, collectionId, { id: checklistId, issueId: update.issueId }, stampIds);
  }
  return {
    answer: {
      index,
      status: "created",
      checklistId,
      name: update.name.trim(),
      changed: [],
      added: await heldInOrder(tx, checklistId),
      removed: [],
      notOnChecklist: [],
    },
    touched: stampIds,
  };
}

async function change(
  tx: DbTransaction,
  collectionId: string,
  index: number,
  update: Extract<ChecklistUpdate, { kind: "change" }>
): Promise<{ answer: Answered; touched: readonly string[] }> {
  const checklist = await tx.checklist.findFirst({
    where: { id: update.checklistId, collectionId },
    select: {
      id: true,
      name: true,
      kind: true,
      issueId: true,
      issue: { select: { name: true } },
      translations: { select: { language: true, name: true } },
      stamps: { select: { stampId: true, sortOrder: true } },
    },
  });
  if (!checklist) throw new EntryRefused({ code: "unknown_checklist", checklistId: update.checklistId });

  const held = orderedChecklistStampIds(checklist.stamps);
  const names = translationsByLanguage(checklist.translations, (t) => t.name);
  const before: ChecklistState = { name: checklist.name, type: asChecklistKind(checklist.kind), names, stampIds: held };
  if (update.expect && !sameChecklistState(update.expect, before)) {
    throw new EntryRefused({ code: "changed", checklistId: checklist.id, checklistName: checklist.name });
  }

  // Its own fields: written only when one of them differs from what it has.
  const changed: ("name" | "names" | "type")[] = [];
  const name = update.name?.trim();
  if (name !== undefined && name !== checklist.name) changed.push("name");
  if (translationsChange(names, update.translations)) {
    changed.push("names");
  }
  if (update.type !== undefined && update.type !== asChecklistKind(checklist.kind)) changed.push("type");
  if (changed.length > 0) {
    await renameChecklistIn(
      tx,
      checklist.id,
      name ?? checklist.name,
      changed.includes("names") ? update.translations : undefined,
      changed.includes("type") ? update.type : undefined
    );
  }

  // Its stamps: a remove first, then an add — or the whole content at once.
  const plan = planChecklistStamps(held, update);
  await checkStampsMayJoin(
    tx,
    collectionId,
    { name: checklist.name, issueId: checklist.issueId, issueName: checklist.issue?.name ?? null },
    plan.add
  );
  if (plan.set !== undefined) {
    await setChecklistStampsIn(tx, collectionId, checklist.id, [...plan.set]);
  } else {
    if (plan.remove.length > 0) {
      const off = new Set(plan.remove);
      await setChecklistStampsIn(tx, collectionId, checklist.id, held.filter((id) => !off.has(id)));
    }
    if (plan.add.length > 0) {
      await addStampsToChecklistIn(tx, collectionId, checklist, [...plan.add]);
    }
  }

  let after = plan.add.length > 0 || plan.remove.length > 0 ? await heldInOrder(tx, checklist.id) : held;
  // An order asked for (#3111): written only where the stamps do not already read so.
  let reordered = false;
  if (update.order !== undefined) {
    const now = await heldInOrder(tx, checklist.id);
    if (now.length !== update.order.length || now.some((id, i) => id !== update.order![i])) {
      await reorderChecklistStampsIn(tx, checklist.id, update.order);
      after = await heldInOrder(tx, checklist.id);
      reordered = true;
    }
  }
  const nowOn = new Set(after);
  return {
    answer: {
      index,
      status: changed.length > 0 || plan.add.length > 0 || plan.remove.length > 0 || reordered ? "updated" : "unchanged",
      checklistId: checklist.id,
      name: name ?? checklist.name,
      changed,
      // The order it now reads in, the ones joined only.
      added: after.filter((id) => plan.add.includes(id)),
      removed: plan.remove.filter((id) => !nowOn.has(id)),
      notOnChecklist: plan.notOnChecklist,
      before,
    },
    touched: changed.includes("type") ? after : plan.add,
  };
}

/**
 * Refuse the entry when a stamp it puts on a checklist is not the collection's, or — on an issue's
 * own checklist — is not filed under that issue: the single add's refusal (#1512), checked before
 * anything is written so the answer names every such stamp.
 */
async function checkStampsMayJoin(
  tx: DbTransaction,
  collectionId: string,
  checklist: { name: string; issueId: string | null; issueName: string | null },
  stampIds: readonly string[]
): Promise<void> {
  if (stampIds.length === 0) return;
  const known = new Set(
    (await tx.stamp.findMany({ where: { id: { in: [...stampIds] }, collectionId }, select: { id: true } })).map((s) => s.id)
  );
  const strangers = stampIds.filter((id) => !known.has(id));
  if (strangers.length > 0) throw new EntryRefused({ code: "not_in_collection", stampIds: strangers });
  if (checklist.issueId === null) return;
  const members = new Set(
    (
      await tx.issueMember.findMany({
        where: { issueId: checklist.issueId, stampId: { in: [...stampIds] } },
        select: { stampId: true },
      })
    ).map((m) => m.stampId)
  );
  const outside = stampIds.filter((id) => !members.has(id));
  if (outside.length > 0) {
    throw new EntryRefused({
      code: "not_on_issue",
      checklistName: checklist.name,
      issueName: checklist.issueName,
      stampIds: outside,
    });
  }
}

/**
 * A checklist of the collection as an entry would find it — its name, type, translated names and
 * stamps in their order — or null when there is none. What a file import keeps of a checklist its
 * row wrote (#3111), and what its revert compares against: `db` is the writing transaction at the
 * apply, so the state is the one the row's own writes left.
 */
export async function readChecklistState(
  db: Pick<DbTransaction, "checklist">,
  collectionId: string,
  checklistId: string
): Promise<ChecklistState | null> {
  const checklist = await db.checklist.findFirst({
    where: { id: checklistId, collectionId },
    select: {
      name: true,
      kind: true,
      translations: { select: { language: true, name: true } },
      stamps: { select: { stampId: true, sortOrder: true } },
    },
  });
  if (!checklist) return null;
  return {
    name: checklist.name,
    type: asChecklistKind(checklist.kind),
    names: translationsByLanguage(checklist.translations, (t) => t.name),
    stampIds: orderedChecklistStampIds(checklist.stamps),
  };
}

async function heldInOrder(tx: DbTransaction, checklistId: string): Promise<string[]> {
  return orderedChecklistStampIds(
    await tx.checklistStamp.findMany({ where: { checklistId }, select: { stampId: true, sortOrder: true } })
  );
}

/** Every checklist each stamp is on after the call. */
async function readMembership(
  tx: DbTransaction,
  collectionId: string,
  stampIds: readonly string[],
  createdBy: ReadonlyMap<string, number>,
  applied: boolean
): Promise<Map<string, ChecklistMembership[]>> {
  const out = new Map<string, ChecklistMembership[]>();
  if (stampIds.length === 0) return out;
  const rows = await tx.checklistStamp.findMany({
    where: { stampId: { in: [...new Set(stampIds)] }, checklist: { collectionId } },
    select: { stampId: true, checklist: { select: { id: true, name: true, kind: true, issueId: true, sortOrder: true } } },
    orderBy: [{ checklist: { sortOrder: "asc" } }, { checklist: { createdAt: "asc" } }],
  });
  for (const { stampId, checklist } of rows) {
    const entry = createdBy.get(checklist.id);
    const membership: ChecklistMembership = {
      // A preview's own checklist is named by its entry; its id is taken back with it.
      ...(!applied && entry !== undefined ? {} : { checklistId: checklist.id }),
      name: checklist.name,
      type: asChecklistKind(checklist.kind),
      issueId: checklist.issueId,
      ...(entry !== undefined ? { entry } : {}),
    };
    out.set(stampId, [...(out.get(stampId) ?? []), membership]);
  }
  return out;
}
