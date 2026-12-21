// Where the running program's source is offered (#3441). The licence, AGPL-3.0-only, asks whoever
// runs a modified version over a network to offer its source to the people using it (section 13), so
// the app links to it from the sign-in screen, the sidebar and every page shared by link.
//
// **A modified version points this at its own source.** One constant, so there is one place to change.
export const SOURCE_CODE_URL = "https://github.com/michalwy/stamporama";

/** Where the project takes reports, for an installation that takes none of its own (#3477). */
export const NEW_ISSUE_URL = `${SOURCE_CODE_URL}/issues/new`;

const LABELS: Record<string, string> = {
  en: "Source code",
  pl: "Kod źródłowy",
  de: "Quellcode",
};

/** The link's words in a shared page's `language`, or English where they are not written. */
export function sourceCodeLabel(language?: string | null): string {
  const code = (language ?? "").trim().toLowerCase().split("-")[0];
  return LABELS[code] ?? LABELS.en;
}
