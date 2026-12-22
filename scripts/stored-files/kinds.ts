import { sheetVariantKey, variantKey } from "../../src/lib/storage/keys";

// Every kind of row that names a storage backend, and which files it stands for (#3457). The mover
// and its check (`mover.ts`) know nothing about any one model: a new kind is an entry here, and
// `tests/unit/stored-file-kinds.test.ts` fails when the schema has one this list does not.
//
// Pure: no Prisma and no backend.

/** One stored file of a row. */
export interface StoredFile {
  key: string;
  mime: string;
  /** What the row says it weighs, or `null` where no column says. */
  expectedBytes: number | null;
}

/** The columns of a row a kind reads, `id` and `storageBackend` among them. */
export type StoredRow = Record<string, unknown> & { id: string; storageBackend: string };

export interface StoredKind {
  /** The Prisma model. */
  model: string;
  /** What a person calls them, in the plural. */
  label: string;
  /** The columns `files` reads. The mover changes a row only while all of them are as it read them. */
  columns: readonly string[];
  /** Rows that have no files any more. */
  where?: Readonly<Record<string, unknown>>;
  files(row: StoredRow): StoredFile[];
}

const text = (value: unknown): string => String(value);
const bytes = (value: unknown): number => Number(value);

/** A sale's, a conversation's and a feedback report's files have one shape: the file as it came, and
 * a WebP thumbnail when it is a picture. */
function attachment(model: string, label: string): StoredKind {
  return {
    model,
    label,
    columns: ["storageKey", "thumbKey", "contentType", "sizeBytes"],
    files: (row) => [
      { key: text(row.storageKey), mime: text(row.contentType), expectedBytes: bytes(row.sizeBytes) },
      ...(row.thumbKey === null
        ? []
        : [{ key: text(row.thumbKey), mime: "image/webp", expectedBytes: null }]),
    ],
  };
}

export const STORED_KINDS: readonly StoredKind[] = [
  {
    model: "Photo",
    label: "photos",
    columns: ["storageKey", "mime", "sizeBytes"],
    files: (row) => {
      const prefix = text(row.storageKey);
      const mime = text(row.mime);
      return [
        { key: variantKey(prefix, "full", mime), mime, expectedBytes: bytes(row.sizeBytes) },
        { key: variantKey(prefix, "thumb", mime), mime, expectedBytes: null },
      ];
    },
  },
  {
    model: "ScanSheet",
    label: "card scans",
    columns: ["storageKey", "mime", "sizeBytes", "purgedAt"],
    // The retention sweep deleted their files and kept the row (#578).
    where: { purgedAt: null },
    files: (row) => {
      const prefix = text(row.storageKey);
      const mime = text(row.mime);
      return [
        { key: sheetVariantKey(prefix, "original", mime), mime, expectedBytes: bytes(row.sizeBytes) },
        { key: sheetVariantKey(prefix, "view", mime), mime, expectedBytes: null },
      ];
    },
  },
  {
    model: "AlbumOrnament",
    label: "album ornaments",
    columns: ["storageKey", "sizeBytes"],
    files: (row) => [
      { key: text(row.storageKey), mime: "image/svg+xml", expectedBytes: bytes(row.sizeBytes) },
    ],
  },
  {
    model: "AlbumPicture",
    label: "album pictures",
    columns: ["storageKey", "rasterKey", "contentType", "sizeBytes"],
    files: (row) => [
      { key: text(row.storageKey), mime: text(row.contentType), expectedBytes: bytes(row.sizeBytes) },
      ...(row.rasterKey === null
        ? []
        : [{ key: text(row.rasterKey), mime: "image/png", expectedBytes: null }]),
    ],
  },
  attachment("ConversationAttachment", "conversation files"),
  attachment("SaleAttachment", "sale files"),
  attachment("FeedbackAttachment", "feedback pictures"),
];

/** Models that name a backend and are left where they are, with the reason. */
export const NOT_MOVED: Readonly<Record<string, string>> = {
  PhotoUpload: "unsaved uploads, which expire by themselves within hours",
  ScanUpload: "the parts of card scans on their way in, which go when the scan is prepared",
};
