// Whether and where this installation reports its errors (#3674; ADR-0102), and whether it counts there how its
// features are used (#3685; ADR-0103).
//
// **Off unless whoever runs the installation turns it on, and it goes only to the address they enter.** There is
// no default address, and no address of any provider stands in this repository.
//
// It is the installation's configuration, read from the environment as the process starts. Pure, so the unit
// suite can hold it. A wrong setting leaves the app running with the reports off, and the log names it: an app
// that does not start over a report of its errors would be the larger fault.
// With one of the settings for counting wrong, neither goes: half of what was asked for would look like all of it.

export const TELEMETRY_SETTING = "STAMPORAMA_TELEMETRY";
const URL_SETTING = "STAMPORAMA_TELEMETRY_URL";
const TOKEN_SETTING = "STAMPORAMA_TELEMETRY_TOKEN";
const UNIT_SETTING = "STAMPORAMA_TELEMETRY_UNIT";
const KEY_SETTING = "STAMPORAMA_TELEMETRY_KEY";
const KEY_AT_LEAST = 32;

export interface TelemetryConfig {
  readonly url: string;
  readonly token: string;
  /** Which installation it is, where one address takes the reports of several. */
  readonly unit: string;
  /** Set when the use of features is counted too: the secret a collection's pseudonym is made with. */
  readonly useKey?: string;
}

export interface TelemetrySetting {
  /** Null when nothing is reported. */
  readonly config: TelemetryConfig | null;
  /** What is wrong with the settings, without a value of them. */
  readonly problem: string | null;
}

const off = (problem: string | null = null): TelemetrySetting => ({ config: null, problem });

export function telemetrySetting(env: Readonly<Record<string, string | undefined>> = process.env): TelemetrySetting {
  const value = (name: string) => env[name]?.trim() ?? "";
  const mode = value(TELEMETRY_SETTING).toLowerCase();
  if (mode === "" || mode === "off") return off();
  if (mode !== "errors" && mode !== "all") return off(`${TELEMETRY_SETTING} must be off, errors or all`);
  const needed = [URL_SETTING, TOKEN_SETTING, UNIT_SETTING, ...(mode === "all" ? [KEY_SETTING] : [])];
  const missing = needed.filter((name) => value(name) === "");
  if (missing.length > 0) return off(`${TELEMETRY_SETTING} is ${mode}, but ${missing.join(", ")} is not set`);
  const url = URL.parse(value(URL_SETTING));
  // The token goes there. This machine itself is for a test.
  if (!url || !(url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1"))) {
    return off(`${URL_SETTING} must be an address that starts with https://`);
  }
  if (!/^[a-z0-9-]{1,40}$/.test(value(UNIT_SETTING))) {
    return off(`${UNIT_SETTING} must be 1 to 40 small letters, digits or -`);
  }
  // With a short one, whoever holds the events could try identifiers until a pseudonym fits.
  if (mode === "all" && value(KEY_SETTING).length < KEY_AT_LEAST) {
    return off(`${KEY_SETTING} must have at least ${KEY_AT_LEAST} characters`);
  }
  return {
    config: {
      url: value(URL_SETTING).replace(/\/+$/, ""),
      token: value(TOKEN_SETTING),
      unit: value(UNIT_SETTING),
      ...(mode === "all" ? { useKey: value(KEY_SETTING) } : {}),
    },
    problem: null,
  };
}
