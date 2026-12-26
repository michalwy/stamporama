import type { ErrorFacts } from "./error-text";
import type { UsedFeature, UseSurface } from "./use-events";

// Who reports the errors of this process (#3674; ADR-0102) and the use of its features (#3685; ADR-0103). `telemetry.ts` sets it where the installation asks for
// reports; without that every function here does nothing. Apart from it, so that the log, which every module
// may use, and a page's bundle do not bring along how a report is sent.

/** Where an error was met. Fixed words of our own code, never a value. */
export interface ErrorPlace {
  readonly during: string;
  /** The route as a pattern (`/c/[collectionSlug]/offers`), never the address somebody opened. */
  readonly route?: string;
}

export interface Reporter {
  readonly error: (error: unknown, place: ErrorPlace) => void;
  /** An error of somebody's browser, as `browser-error-rules.ts` reads it. */
  readonly browserError: (facts: ErrorFacts, place: ErrorPlace) => void;
  /** One use of a feature in a collection, which is told under a pseudonym. Absent where the installation does
   *  not count use. Whether this collection is counted is for the caller to know (`use-count.ts`). */
  readonly use?: (collectionId: string, used: UsedFeature, surface: UseSurface) => void;
  /** Resolves when nothing is on its way, or after `withinMs`. Never rejects. */
  readonly sent: (withinMs: number) => Promise<void>;
}

/** On `globalThis`, because Next.js bundles this module more than once. */
const globalForReports = globalThis as { stamporamaReporter?: Reporter | null };

export function setReporter(reporter: Reporter | null): void {
  globalForReports.stamporamaReporter = reporter;
}

export const errorReporter = (): Reporter | null => globalForReports.stamporamaReporter ?? null;

/** Never throws: what goes wrong with a report is no error of the work it is about. */
export function reportError(error: unknown, place: ErrorPlace): void {
  try {
    errorReporter()?.error(error, place);
  } catch {
    // Lost.
  }
}

/** Next.js names a route by its file (`/c/[collectionSlug]/offers/page`), which is a fact of the build. Anything
 *  that does not look like one is left out. */
export function routePattern(file: string): string | undefined {
  const route = file.replace(/\/(page|route)$/, "") || "/";
  return /^(\/|(\/([\w.-]+|\[[\w.-]+\]))+)$/.test(route) && route.length <= 200 ? route : undefined;
}

/** Before a process ends itself: gives the reports on their way a moment. */
export async function reportsSent(withinMs = 2000): Promise<void> {
  await errorReporter()?.sent(withinMs);
}
