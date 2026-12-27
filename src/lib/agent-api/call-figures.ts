import type { ApiErrorCode } from "./errors";

// What this process counts of its MCP endpoint for a monitoring system (#3695; ADR-0104): how often each tool is
// called, how a call ends, how long it takes, and the calls refused before any tool.
//
// **Every label comes from a list in the code.** What a caller sent never becomes one: it is somebody's text, and
// each new one would be a new series. Nothing here says who called, for which collection or with what.
//
// Off until `startCallFigures`, which only a set `STAMPORAMA_METRICS_PORT` leads to (`mcp-metrics.ts`); without it
// every function here does nothing. Pure, so the unit suite can hold it.

/** What a refusal of a tool is called, by the code the tool answers with. `null` is no refusal but a failure. */
const REASON_OF = {
  // The word for it wherever it is noticed: by a tool, by the wrapper or by the MCP SDK.
  invalid_request: "invalid-input",
  forbidden: "forbidden",
  not_found: "not_found",
  rate_limited: "rate_limited",
  unauthorized: "unauthorized",
  unknown_operation: "unknown_operation",
  method_not_allowed: "method_not_allowed",
  unavailable: null,
  internal_error: null,
} as const satisfies Record<ApiErrorCode, string | null>;

export type RefusalReason = NonNullable<(typeof REASON_OF)[ApiErrorCode]> | "unknown-tool";

/** How a call of a tool ended: `refused` is our own code saying no, `failed` is what nobody meant. */
export type CallEnd =
  | { readonly outcome: "ok" | "failed" }
  | { readonly outcome: "refused"; readonly reason: RefusalReason };

/** One call of a tool that has ended. */
export interface EndedCall {
  /** The tool's name as the registry has it, or `null` for one that this caller is not offered. Never what was sent. */
  readonly tool: string | null;
  readonly end: CallEnd;
  readonly seconds: number;
}

export const INVALID_INPUT: CallEnd = { outcome: "refused", reason: REASON_OF.invalid_request };

/** How a call ended whose tool answered with this error. */
export function endOfError(code: ApiErrorCode): CallEnd {
  const reason = REASON_OF[code];
  return reason === null ? { outcome: "failed" } : { outcome: "refused", reason };
}

/** Why a call was refused before any tool. `unavailable`: whether the credential is good could not be told. */
export const REQUEST_REFUSALS = [
  "no-token",
  "wrong-token",
  "too-many-calls",
  "too-large",
  "not-post",
  "unavailable",
  "other",
] as const;
export type RequestRefusal = (typeof REQUEST_REFUSALS)[number];

/** The upper bounds of the time's buckets, in seconds. */
export const DURATION_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30] as const;

interface Duration {
  /** By `DURATION_BUCKETS`, each with everything below its bound. */
  readonly within: number[];
  sum: number;
  count: number;
}

interface Figures {
  /** By the labels as they are published. */
  readonly calls: Map<string, number>;
  readonly durations: Map<string, Duration>;
  readonly refused: Map<RequestRefusal, number>;
}

/** On `globalThis`, because Next.js bundles the route that counts and the start that publishes apart. */
const globalForFigures = globalThis as { stamporamaCallFigures?: Figures | null };

function callLabels(tool: string, end: CallEnd): string {
  return `tool="${tool}",outcome="${end.outcome}",reason="${end.outcome === "refused" ? end.reason : ""}"`;
}

/** Begins to count. What can be named before it happens starts at 0: Prometheus sees growth only from the second
 *  reading on, so the first failure of a tool would otherwise go unseen. */
export function startCallFigures(tools: readonly string[]): void {
  globalForFigures.stamporamaCallFigures = {
    calls: new Map(
      tools.flatMap((tool) => (["ok", "failed"] as const).map((outcome) => [callLabels(tool, { outcome }), 0] as const))
    ),
    durations: new Map(),
    refused: new Map(REQUEST_REFUSALS.map((reason) => [reason, 0])),
  };
}

export function stopCallFigures(): void {
  globalForFigures.stamporamaCallFigures = null;
}

export function countToolCall({ tool, end, seconds }: EndedCall): void {
  const figures = globalForFigures.stamporamaCallFigures;
  if (!figures) return;
  const name = tool ?? "other";
  const labels = callLabels(name, end);
  figures.calls.set(labels, (figures.calls.get(labels) ?? 0) + 1);
  let duration = figures.durations.get(name);
  if (!duration) figures.durations.set(name, (duration = { within: DURATION_BUCKETS.map(() => 0), sum: 0, count: 0 }));
  for (const [index, bound] of DURATION_BUCKETS.entries()) if (seconds <= bound) duration.within[index] += 1;
  duration.sum += seconds;
  duration.count += 1;
}

export function countRefusedRequest(reason: RequestRefusal): void {
  const refused = globalForFigures.stamporamaCallFigures?.refused;
  refused?.set(reason, (refused.get(reason) ?? 0) + 1);
}

/** The figures as Prometheus reads them: **this process's own since it started**, so several of them are added up. */
export function callFiguresText(): string {
  const figures = globalForFigures.stamporamaCallFigures;
  if (!figures) return "";
  const lines = [
    "# HELP mcp_tool_calls_total Calls of MCP tools that have ended, by how they ended.",
    "# TYPE mcp_tool_calls_total counter",
    ...[...figures.calls].map(([labels, count]) => `mcp_tool_calls_total{${labels}} ${count}`),
    "# HELP mcp_tool_call_duration_seconds How long the calls of MCP tools took.",
    "# TYPE mcp_tool_call_duration_seconds histogram",
    ...[...figures.durations].flatMap(([tool, { within, sum, count }]) => [
      ...DURATION_BUCKETS.map((bound, index) => `mcp_tool_call_duration_seconds_bucket{tool="${tool}",le="${bound}"} ${within[index]}`),
      `mcp_tool_call_duration_seconds_bucket{tool="${tool}",le="+Inf"} ${count}`,
      `mcp_tool_call_duration_seconds_sum{tool="${tool}"} ${sum}`,
      `mcp_tool_call_duration_seconds_count{tool="${tool}"} ${count}`,
    ]),
    "# HELP mcp_requests_refused_total Calls of the MCP endpoint refused before any tool.",
    "# TYPE mcp_requests_refused_total counter",
    ...[...figures.refused].map(([reason, count]) => `mcp_requests_refused_total{reason="${reason}"} ${count}`),
  ];
  return `${lines.join("\n")}\n`;
}
