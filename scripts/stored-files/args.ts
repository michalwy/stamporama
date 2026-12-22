import type { StorageBackend } from "../../src/lib/storage";

const BACKENDS: Readonly<Record<StorageBackend, true>> = { filesystem: true, gcs: true, s3: true };

/** Where files are taken from and where they go. */
export interface Direction {
  from: StorageBackend;
  to: StorageBackend;
}

/** What the command was asked for. */
export interface Args {
  /** `null` only for a `--verify` that was given none: it asks each row where its files are. */
  direction: Direction | null;
  dryRun: boolean;
  copyOnly: boolean;
  deleteSource: boolean;
  verify: boolean;
  content: boolean;
}

/**
 * Read the command line, refusing what it does not know: a mistyped `--dry-run` must not move an
 * installation's files. `--` is what some package managers pass through before the arguments. A
 * command that is for one `direction` takes no `--from` and `--to`.
 */
export function parseArgs(argv: readonly string[], direction: Direction | null = null): Args {
  const known = ["--dry-run", "--copy-only", "--delete-source", "--verify", "--content"];
  const places = direction ? [] : ["--from", "--to"];
  const given = new Set<string>();
  const unknown: string[] = [];
  const at: Record<string, StorageBackend> = {};
  const left = argv.filter((arg) => arg !== "--");
  for (let arg = left.shift(); arg !== undefined; arg = left.shift()) {
    if (places.includes(arg)) at[arg] = backend(arg, left.shift());
    else if (known.includes(arg)) given.add(arg);
    else unknown.push(arg);
  }
  if (unknown.length > 0) {
    throw new Error(`unknown argument ${unknown.join(" ")}; the command takes ${[...places, ...known].join(", ")}`);
  }

  const { "--from": from, "--to": to } = at;
  if (from && from === to) throw new Error("--from and --to name the same storage");
  const args: Args = {
    direction: direction ?? (from && to ? { from, to } : null),
    dryRun: given.has("--dry-run"),
    copyOnly: given.has("--copy-only"),
    deleteSource: given.has("--delete-source"),
    verify: given.has("--verify"),
    content: given.has("--content"),
  };
  if (args.verify && (args.dryRun || args.deleteSource || args.copyOnly)) {
    throw new Error("--verify only looks; run it by itself");
  }
  if (args.copyOnly && args.deleteSource) {
    throw new Error("--copy-only leaves every row where it is, so its files cannot be deleted there");
  }
  if (args.content && !args.verify) throw new Error("--content goes with --verify");
  if (!args.direction && (from || to || args.content || !args.verify)) {
    throw new Error(`say both --from and --to, each one of ${Object.keys(BACKENDS).join(", ")}`);
  }
  return args;
}

function backend(option: string, value: string | undefined): StorageBackend {
  if (value !== undefined && Object.hasOwn(BACKENDS, value)) return value as StorageBackend;
  throw new Error(`${option} takes one of ${Object.keys(BACKENDS).join(", ")}`);
}
