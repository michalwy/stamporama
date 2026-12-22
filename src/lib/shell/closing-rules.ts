// What is said about a closed collection or a deleted account, without a database (#3485; ADR-0098). The
// database decides what is due, by its own clock; this is what a page says about it.

/** How long an archived collection, or a deleted account, may be restored. */
export const RESTORABLE_DAYS = 30;

/** The same as the database counts it: hours, so that a change of the clocks changes nothing. */
export const RESTORABLE_HOURS = RESTORABLE_DAYS * 24;

/** The dates on a collection's row. */
export interface CollectionMarks {
  readonly archivedAt: Date | null;
  readonly deletionRequestedAt: Date | null;
  readonly deletionStartedAt: Date | null;
}

/** The dates on an account's row. */
export interface AccountMarks {
  readonly deletedAt: Date | null;
  readonly deletionStartedAt: Date | null;
}

/** What is to become of something closed. */
export interface Closing {
  /** `deleting`: with the next run, or it has begun. */
  readonly state: "archived" | "deleted" | "deleting";
  /** From when on it is deleted for good. */
  readonly deletedFrom: Date;
  /** Whether it may still be restored. Asked of the database again when somebody does. */
  readonly restorable: boolean;
}

const afterTheWait = (marked: Date) => new Date(marked.getTime() + RESTORABLE_HOURS * 60 * 60 * 1000);

/** What a collection's own dates say, or null when it carries none. */
export function collectionClosing({ archivedAt, deletionRequestedAt, deletionStartedAt }: CollectionMarks): Closing | null {
  const deleting = deletionStartedAt ?? deletionRequestedAt;
  if (deleting) return { state: "deleting", deletedFrom: deleting, restorable: false };
  if (archivedAt) return { state: "archived", deletedFrom: afterTheWait(archivedAt), restorable: true };
  return null;
}

/** What an account's dates say, or null when it is not deleted. */
export function accountClosing({ deletedAt, deletionStartedAt }: AccountMarks): Closing | null {
  if (deletionStartedAt) return { state: "deleting", deletedFrom: deletionStartedAt, restorable: false };
  if (deletedAt) return { state: "deleted", deletedFrom: afterTheWait(deletedAt), restorable: true };
  return null;
}

/**
 * Whether this is a whole identifier, as the app and the database make them: at least twenty letters,
 * digits, hyphens and underscores. Files are deleted by the beginning of their address, so what is empty,
 * cut short or a path deletes nothing.
 */
export function isWholeIdentifier(id: string): boolean {
  return /^[0-9A-Za-z][0-9A-Za-z_-]{19,}$/.test(id);
}
