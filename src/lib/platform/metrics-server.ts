import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { METRICS_CONTENT_TYPE } from "./metrics";
import { logError, logInfo } from "./server-log";

/**
 * `/metrics` of the process that serves the app, on a port of its own (#3695; ADR-0104): whoever can reach the app
 * must not be able to read it. The worker's is in `health-server.ts`.
 *
 * `null` when the port cannot be had. The app runs on without the page: figures are no reason not to start.
 */
export async function metricsServer(port: number, metrics: () => string): Promise<Server | null> {
  const server = createServer((request, response) => {
    const send = (status: number, body: string) => {
      response.writeHead(status, { "Content-Type": METRICS_CONTENT_TYPE, "Cache-Control": "no-store" });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    if (request.method !== "GET" && request.method !== "HEAD") return send(405, "method not allowed\n");
    if (request.url?.split("?")[0] !== "/metrics") return send(404, "not found\n");
    send(200, metrics());
  });
  try {
    server.listen(port);
    await once(server, "listening");
  } catch (error) {
    logError(`[metrics] port ${port} cannot be used, so the figures cannot be read`, error);
    return null;
  }
  server.on("error", (error) => logError("[metrics] the page failed", error));
  // It never keeps a process that has finished its requests from stopping.
  server.unref();
  logInfo(`[metrics] /metrics on port ${(server.address() as AddressInfo).port}`);
  return server;
}
