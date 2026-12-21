// `GET /api/health/live` (#3447; ADR-0094 decision 3): the process answers. It reads nothing, so a
// database that is away does not get a working process restarted. Whether it can serve is `../ready`.

export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
