import { createServer, type Server } from "node:http";
import { METRICS_CONTENT_TYPE } from "./metrics";
import { logError } from "./server-log";

// What a process that serves nothing else answers on a port of its own: the two health addresses (#3459;
// ADR-0094 decisions 3 and 5), as the app's own routes do (`src/app/api/health/`), and `/metrics`, what
// the queues hold (#3540; ADR-0097 decision 10). The app has no address for the latter: whoever can
// reach the app must not be able to read it. Its own figures are on another port (`metrics-server.ts`).
//
// Pure on purpose: whether the process is ready and what there is to count are parameters, so the unit
// suite can answer for them.

export function healthServer(isReady: () => Promise<boolean>, metrics: () => Promise<string>): Server {
  return createServer(async (request, response) => {
    const send = (status: number, type: string, body: string) => {
      response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    const answer = (status: number, body: { status: string }) => send(status, "application/json", JSON.stringify(body));
    if (request.method !== "GET" && request.method !== "HEAD") return answer(405, { status: "method not allowed" });
    switch (request.url?.split("?")[0]) {
      case "/api/health/live":
        return answer(200, { status: "ok" });
      case "/api/health/ready": {
        const ready = await isReady().catch(() => false);
        return answer(ready ? 200 : 503, { status: ready ? "ok" : "unavailable" });
      }
      case "/metrics":
        try {
          return send(200, METRICS_CONTENT_TYPE, await metrics());
        } catch (err) {
          // None rather than some: a queue that is missing would look like one with nothing to do.
          logError("[metrics] counting the queues failed", err);
          return answer(503, { status: "unavailable" });
        }
      default:
        return answer(404, { status: "not found" });
    }
  });
}
