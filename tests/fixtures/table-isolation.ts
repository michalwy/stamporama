// Which tables keep one collection's rows from another by themselves, and which have none to keep (#3462,
// #3473; ADR-0095).
//
// **A table has a policy, or a place in `INSTALLATION_TABLES`.** The database is asked for every
// table there is (`tests/integration/table-isolation.test.ts`); these lists say what it may answer,
// and `tests/unit/table-isolation-lists.test.ts` holds them against the source. A new table gets its policy,
// or its place and reason here, in the migration that adds it: `docs/agents/platform-prisma.md`, *Acting for
// one collection*.
//
// Pure on purpose: no imports.

/** The installation's own tables, each with the reason why it has no policy. */
export const INSTALLATION_TABLES: Readonly<Record<string, string>> = {
  _prisma_migrations: "which migrations have run; Prisma's own table, which the app only reads",
  account: "how a person signs in; read before anyone is known",
  background_job_run: "how long the installation's background jobs took",
  background_jobs_now: "which background jobs run and come next, and not whose or what about",
  delcampe_category: "Delcampe's own category tree, the same for everybody",
  deleted_collection_files: "whose files are still to be deleted; a row is there only once the collection is not",
  deleted_feedback_files: "whose pictures are still to be deleted; a row is there only once the report is not",
  event_loop_sample: "how busy the process was",
  instance_settings: "the installation's settings",
  lease: "which processes do the background work",
  oauth_client: "the applications that have registered with the installation; no person or collection yet",
  queue_depth_sample: "how much waited in each background queue, and not whose",
  rate_limit: "the sign-in library's request counts",
  rate_limit_window: "the app's request counts, by limit and caller",
  session: "who is signed in; found by its cookie before anyone is known",
  spent_grant: "one-time sign-in grants that have been used",
  storage_cache_entry: "what a cache of files once held; nothing uses it (#3456)",
  user: "the people; a person is there before any collection of theirs",
  verification: "the sign-in library's one-time values",
};

/** A kind of statement a policy may be for. */
export type Command = "SELECT" | "INSERT" | "UPDATE" | "DELETE";

/**
 * Tables with a policy where one kind of statement has none on purpose, and why. Without a policy a
 * restricted role cannot do it at all, which is safe and may be meant; it has to be said, because it
 * is also what a forgotten policy looks like.
 */
export const COMMANDS_WITHOUT_A_POLICY: Readonly<Record<string, Partial<Record<Command, string>>>> = {};

/**
 * Tables with a policy that belong to no collection and no person but to whoever runs the installation, and
 * why. The administration reads and changes them, and anybody may send a report.
 */
export const TABLES_OF_THE_ADMINISTRATION: Readonly<Record<string, string>> = {
  feedback_attachment: "the pictures sent with a report",
  feedback_comment: "what is written about a report, by its sender or by the administration",
  feedback_report: "what people say about the app; most are signed in, and one from a visitor has no sender to belong to",
};

/**
 * Files where `prisma` is used for more than a call on a table a reader can see: handed on whole, or used
 * for a statement written by hand, which its type cannot hold to the installation's own tables. What each
 * reaches with it is the installation's own, and this says what.
 */
export const WHOLE_CLIENT: Readonly<Record<string, string>> = {
  "src/lib/allegro-passes.ts": "clears away the leases that finished passes left",
  "src/lib/auth.ts": "the sign-in library, which reads and writes the accounts and sessions",
  "src/lib/db-handles.ts": "the handles themselves, which say whom they act for first",
  "src/lib/delcampe-category-catalog.ts": "keeps Delcampe's own category tree, the same for everybody",
  "src/lib/delcampe-category-pass.ts": "fetches that tree, a step at a time, under a lease of its own",
  "src/lib/platform/health.ts": "reads which migrations have run",
  "src/lib/platform/job-runs.ts": "sums up the background jobs' durations",
  "src/lib/platform/jobs-now.ts": "says which background jobs run and come next, by the database's clock",
  "src/lib/platform/leases.ts": "takes and keeps the lease",
  "src/lib/platform/shared-queue.ts": "takes and keeps the claims on jobs",
  "src/lib/platform/wakeups.ts": "sends a notification, which touches no table",
  "src/lib/rate-limit-store.ts": "keeps the counts of requests",
};
