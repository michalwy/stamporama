import { isReady } from "@/lib/platform/health";

// `GET /api/health/ready` (#3447; ADR-0094 decision 3): 200 once the database answers and has every
// migration this build ships, 503 until then. No sign-in, and nothing but the status: why it is not
// ready is in the server's log.

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const ready = await isReady();
  return Response.json(
    { status: ready ? "ok" : "unavailable" },
    { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
