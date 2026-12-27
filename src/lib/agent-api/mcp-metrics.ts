import "server-only";
import type { Server } from "node:http";
import { metricsServer } from "../platform/metrics-server";
import { metricsPort } from "../platform/process-settings";
import { MCP_TOOL_NAMES } from "./admin-registry";
import { callFiguresText, startCallFigures } from "./call-figures";

/**
 * Counts the calls of the MCP endpoint and answers them at `/metrics` on a port of their own, where the installation
 * asks for it (#3695; ADR-0104). Without the setting nothing listens and nothing is counted, and
 * `instrumentation.ts` does not even load this file, which brings the whole registry with it.
 */
export async function startMcpMetrics(env: Readonly<Record<string, string | undefined>> = process.env): Promise<Server | null> {
  const port = metricsPort(env);
  if (port === null) return null;
  startCallFigures(MCP_TOOL_NAMES);
  return metricsServer(port, callFiguresText);
}
