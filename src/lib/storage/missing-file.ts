import { NotFoundError } from "../platform/not-found";

/**
 * What a storage said, for the route that serves the file (#3686): a file that is not there becomes a
 * {@link NotFoundError}, so that it stays a 404. Anything else is handed back as it is, because a storage that
 * does not answer, refuses the key or has no such bucket is a fault, and looks like a missing picture otherwise.
 */
export function missingFileAsNotFound(error: unknown): unknown {
  return isMissingFile(error) ? new NotFoundError("File not found.") : error;
}

function isMissingFile(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, name, message } = error as { code?: unknown; name?: unknown; message?: unknown };
  // The disk, then S3, then Google Cloud Storage, which answers 404 for a missing bucket as well.
  return code === "ENOENT" || name === "NoSuchKey" || (code === 404 && !/\bbucket does not exist\b/i.test(String(message)));
}
