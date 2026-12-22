import "dotenv/config";
import { runCommand } from "./stored-files/command";

// Moves an installation's stored files between any two of its storages: `filesystem`, `gcs`, `s3` (#3581;
// ADR-0011 §12). Copies each row's files under the *same* keys, compares each copy's MD5 with the
// original's, then flips the row's `storageBackend`. It moves every kind of file the app keeps
// (`stored-files/kinds.ts`). Nothing requires it: new files go to the active storage and old ones keep
// being read from where they are. Only rows still at the source are taken and only files that are not at
// the target yet are sent, so running it again resumes. Unsaved uploads are left to expire.
//
//   pnpm files:move --from gcs --to s3                      # copy, check, point the rows at the target; keep the originals
//   pnpm files:move --from gcs --to s3 --copy-only          # copy and check, and leave every row where it is
//   pnpm files:move --from gcs --to s3 --delete-source      # and delete each original once its row points at the target
//   pnpm files:move --from gcs --to s3 --dry-run            # say what would move, change nothing
//   pnpm files:move --from gcs --to s3 --verify --content   # compare the copies with the originals, change nothing
//   pnpm files:move --verify                                # compare every row with what is stored, change nothing
//
// Both storages have to be configured, whichever is the active one. The source is only read, unless
// `--delete-source` is given.

void runCommand("[files:move]");
