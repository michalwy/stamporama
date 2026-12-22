import { createServer, type Server } from "node:http";

// The two health addresses in a process that serves nothing else (#3459; ADR-0094 decisions 3 and 5).
// They answer as the app's own routes do (`src/app/api/health/`).
//
// Pure on purpose: whether the process is ready is a parameter, so the unit suite can answer for it.

export function healthServer(isReady: () => Promise<boolean>): Server {
  return createServer(async (request, response) => {
    const answer = (status: number, body: { status: string }) => {
      response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(request.method === "HEAD" ? undefined : JSON.stringify(body));
    };
    if (request.method !== "GET" && request.method !== "HEAD") return answer(405, { status: "method not allowed" });
    switch (request.url?.split("?")[0]) {
      case "/api/health/live":
        return answer(200, { status: "ok" });
      case "/api/health/ready": {
        const ready = await isReady().catch(() => false);
        return answer(ready ? 200 : 503, { status: ready ? "ok" : "unavailable" });
      }
      default:
        return answer(404, { status: "not found" });
    }
  });
}
