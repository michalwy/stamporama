// Whether this installation takes in-app feedback (#3477).
//
// A report is stored in the installation's own database, so it is worth sending only where whoever
// runs the installation reads the reports. **Off by default**: the app then points at the project's
// issue page instead, `/api/feedback` refuses, and the administrator's feedback section and tools are
// not offered. Reports already stored are kept, and are there again when it is turned on.
//
// It is the installation's configuration, read from the environment, and not a switch on the
// administrator's panel. Pure, so the unit suite can hold it; read per call, on the server only — a
// component in the browser is handed the answer.

export const FEEDBACK_ENV = "STAMPORAMA_FEEDBACK";

/** True when the setting says `on`, `true`, `1` or `yes` (any case); anything else, unset included, is off. */
export function feedbackEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return ["on", "true", "1", "yes"].includes(env[FEEDBACK_ENV]?.trim().toLowerCase() ?? "");
}
