import { AsyncLocalStorage } from "node:async_hooks";
import { getAppVersion } from "@/lib/version";
import { setReporter, type ErrorPlace, type Reporter } from "./error-reporter";
import { errorFacts, isError, type ErrorFacts } from "./error-text";
import { logInfo, logWarning } from "./server-log";
import { telemetrySetting, type TelemetryConfig } from "./telemetry-setting";

// Reports of this installation's errors to the address its administrator entered (#3674; ADR-0102), in the
// form PostHog takes. What of an error may be in one is decided by `errorFacts`: never what somebody typed.
//
// Sending never delays or breaks the work. What cannot be sent is lost, and the log says so once.

const SAME_ERROR_EVERY_MS = 60_000;
const HOUR_MS = 60 * 60_000;
/** An error that comes back with every request must not flood whoever takes the reports. */
const REPORTS_AN_HOUR = 60;
/** Apart from the server's, so that no browser can use up the server's own. */
const BROWSER_REPORTS_AN_HOUR = 30;
const SEND_WITHIN_MS = 5_000;

/** Says which reports go: the same at most once a minute, and no more than `anHour`. */
function allowance(anHour: number, now: () => number): (report: string) => boolean {
  let hour = { began: now(), reports: 0 };
  const lastSent = new Map<string, number>();
  return (report) => {
    const at = now();
    if (at - hour.began >= HOUR_MS) {
      hour = { began: at, reports: 0 };
      lastSent.clear();
    }
    if (hour.reports >= anHour || at - (lastSent.get(report) ?? -Infinity) < SAME_ERROR_EVERY_MS) return false;
    hour.reports += 1;
    lastSent.set(report, at);
    return true;
  };
}

/** One error in the provider's form, which reads a stack from the outermost call to the place of the error. */
function exceptionOf({ type, code, message, places }: ErrorFacts, index: number): object {
  const frames = places.flatMap(({ at, ours }) => {
    const [, filename, line, column] = /^(.+):(\d+):(\d+)$/.exec(at) ?? [];
    if (filename === undefined) return [];
    return [{ platform: "node:javascript", filename, function: "?", lineno: Number(line), colno: Number(column), in_app: ours }];
  });
  return {
    type,
    // The provider asks for a text. Without a known message it is the code.
    value: message ?? code ?? "message not sent",
    mechanism: { type: index === 0 ? "generic" : "chained", handled: true, synthetic: false },
    ...(frames.length > 0 ? { stacktrace: { type: "raw", frames: frames.reverse() } } : {}),
  };
}

export function createReporter(
  config: TelemetryConfig,
  about: {
    /** What this process is: `app` or `worker`. */
    readonly service: string;
    readonly release: string;
    readonly fetch?: typeof fetch;
    readonly now?: () => number;
  },
): Reporter {
  const now = about.now ?? Date.now;
  // An error is met inside a request, where Next.js has a `fetch` with a memory of its own and rules about when it may be used.
  const outsideOfRequests = AsyncLocalStorage.snapshot();
  const onTheWay = new Set<Promise<void>>();
  const reported = new WeakSet<Error>();
  const fromServer = allowance(REPORTS_AN_HOUR, now);
  const fromBrowsers = allowance(BROWSER_REPORTS_AN_HOUR, now);
  let saidLost = false;

  const post = async (body: string): Promise<void> => {
    let answered = "no answer";
    try {
      const answer = await (about.fetch ?? fetch)(`${config.url}/batch/`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(SEND_WITHIN_MS),
      });
      if (answer.ok) {
        await answer.body?.cancel();
        return;
      }
      answered = `status ${answer.status}`;
      await answer.body?.cancel();
    } catch {
      // Said below.
    }
    if (saidLost) return;
    saidLost = true;
    logWarning(`[telemetry] a report of an error could not be sent (${answered}); this is said once`);
  };

  const send = (facts: readonly ErrorFacts[], place: ErrorPlace, service: string, allowed: (report: string) => boolean) => {
    const exceptions = facts.map(exceptionOf);
    if (!allowed(JSON.stringify([place.during, exceptions]))) return;
    const body = JSON.stringify({
      api_key: config.token,
      batch: [
        {
          event: "$exception",
          distinct_id: `${config.unit}-${service}`,
          timestamp: new Date(now()).toISOString(),
          properties: {
            $exception_list: exceptions,
            $exception_level: "error",
            during: place.during,
            route: place.route ?? null,
            code: facts[0]?.code ?? null,
            unit: config.unit,
            service,
            release: about.release,
            // No profile, no place, no sender's address.
            $process_person_profile: false,
            $geoip_disable: true,
            $ip: null,
          },
        },
      ],
    });
    const sending: Promise<void> = outsideOfRequests(post, body).finally(() => onTheWay.delete(sending));
    onTheWay.add(sending);
  };

  return {
    error(error, place) {
      if (isError(error)) {
        // One that is logged and thrown on is met again above.
        if (reported.has(error)) return;
        reported.add(error);
      }
      send(errorFacts(error), place, about.service, fromServer);
    },
    browserError: (facts, place) => send([facts], place, "browser", fromBrowsers),
    async sent(withinMs) {
      if (onTheWay.size === 0) return;
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([Promise.all(onTheWay), new Promise((resolve) => (timer = setTimeout(resolve, withinMs)))]);
      clearTimeout(timer);
    },
  };
}

/** Reads the settings and, where they ask for it, reports this process's errors from now on. */
export function startTelemetry(service: "app" | "worker"): void {
  const { config, problem } = telemetrySetting();
  if (problem) logWarning(`[telemetry] errors are not reported: ${problem}`);
  if (config) logInfo("[telemetry] errors are reported to the address in STAMPORAMA_TELEMETRY_URL");
  setReporter(config && createReporter(config, { service, release: getAppVersion() }));
}
