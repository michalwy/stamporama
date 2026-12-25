import type { prisma } from "../owner-db";

// Failures whose message holds what somebody typed, for `server-log.test.ts`.

type Client = typeof prisma;

const NAME = "Anna Nowak";
const EMAIL = "anna.nowak@example.test";
export const TYPED_ANYWHERE = /nowak|example\.test/i;

export const FAILURES = {
  /** A field that is not there: Prisma prints the whole call. */
  validation: (db: Client, collectionId: string) =>
    db.contact.create({ data: { collectionId, name: NAME, email: EMAIL, nothingLikeIt: true } as never }),
  /** The same name twice. */
  async unique(db: Client, collectionId: string) {
    const data = { collectionId, name: NAME, email: EMAIL };
    await db.contact.createMany({ data, skipDuplicates: true });
    return db.contact.create({ data });
  },
  /** PostgreSQL quotes a value it cannot read. */
  raw: (db: Client) => db.$queryRaw`SELECT ${EMAIL}::text::int`,
  own: async (): Promise<never> => {
    throw new Error(`A contact named "${NAME}" already exists in this collection.`);
  },
} satisfies Record<string, (db: Client, collectionId: string) => Promise<unknown>>;

export type FailureName = keyof typeof FAILURES;
