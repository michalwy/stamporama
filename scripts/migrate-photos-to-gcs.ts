import "dotenv/config";
import { runCommand } from "./stored-files/command";

// Optional move of an installation's stored files from disk to the GCS bucket (#138, #3457;
// ADR-0011 §7). It is `move-stored-files.ts` for that one direction, under the name it had first; what
// it does and the other options are described there. The name says photos because that is what it moved
// at first; it moves every kind of file the app keeps.
//
//   pnpm photos:migrate:gcs                   # copy, check, point the rows at the bucket; keep the files on disk
//   pnpm photos:migrate:gcs --delete-source   # and delete each file from disk once its row points at the bucket
//   pnpm photos:migrate:gcs --dry-run         # say what would move, change nothing
//   pnpm photos:migrate:gcs --verify          # compare every row with what is stored, change nothing
//
// Requires the GCS env (STAMPORAMA_GCS_BUCKET, GOOGLE_APPLICATION_CREDENTIALS, …) to be set.

void runCommand("[photos:migrate:gcs]", { from: "filesystem", to: "gcs" });
