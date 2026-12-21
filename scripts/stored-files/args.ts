/** What the command was asked for. */
export interface Args {
  dryRun: boolean;
  deleteSource: boolean;
  verify: boolean;
}

/**
 * Read the command line, refusing what it does not know: a mistyped `--dry-run` must not move an
 * installation's files. `--` is what some package managers pass through before the arguments.
 */
export function parseArgs(argv: readonly string[]): Args {
  const known = ["--dry-run", "--delete-source", "--verify"];
  const given = new Set(argv.filter((arg) => arg !== "--"));
  const unknown = [...given].filter((arg) => !known.includes(arg));
  if (unknown.length > 0) {
    throw new Error(`unknown argument ${unknown.join(" ")}; the command takes ${known.join(", ")}`);
  }
  const args = {
    dryRun: given.has("--dry-run"),
    deleteSource: given.has("--delete-source"),
    verify: given.has("--verify"),
  };
  if (args.verify && (args.dryRun || args.deleteSource)) {
    throw new Error("--verify only looks; run it by itself");
  }
  return args;
}
