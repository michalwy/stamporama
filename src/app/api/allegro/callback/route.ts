import { NextRequest, NextResponse } from "next/server";
import {
  abandonAllegroCodeFlow,
  completeAllegroCodeFlow,
  peekAllegroCodeFlow,
} from "@/lib/allegro-connection";
import { collectionDb } from "@/lib/db-handles";
import { auth } from "@/lib/auth";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// Where Allegro sends the collector back after the authorization code flow (#476; ADR-0023).
//
// Deliberately **not** collection-scoped in the URL: the redirect URI is registered once with the
// Allegro application and has to be one fixed string, while the collection is carried by the
// `state` this instance minted when it started the flow. This is a URL a third party can make a
// browser visit, so nothing else in the query is trusted, and a state that was not minted here (or
// was already spent) is refused. **Since #2745 the state is also bound to the sign-in session that
// started the flow**: the callback reads the session, and a state arriving in any other browser —
// or in none — is treated exactly as one that was never minted. The session cookie survives the
// round trip because Allegro sends the browser back with a top-level `GET`.
//
// The device flow needs none of this, which is why it is the default: an instance with no public
// address has no working redirect URI to register at all.

/** Back to the tab that started it, with an outcome the panel renders. One place, so the success
 *  and the failures cannot drift into different landing spots. A state we cannot place lands on the
 *  app's root — there is no Settings screen to name without a collection. */
async function back(
  request: NextRequest,
  collectionId: string | null,
  params: Record<string, string>
): Promise<NextResponse> {
  const collection = collectionId
    ? await collectionDb(collectionId).collection.findUnique({ where: { id: collectionId }, select: { slug: true } })
    : null;
  if (!collection) return NextResponse.redirect(new URL("/", request.nextUrl.origin));

  const target = new URL(
    `/c/${encodeURIComponent(collection.slug)}/settings`,
    request.nextUrl.origin
  );
  target.searchParams.set("tab", "allegro");
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
  return NextResponse.redirect(target);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const state = params.get("state");
  const code = params.get("code");
  const error = params.get("error");

  if (!state) return back(request, null, {});

  const session = await auth.api.getSession({ headers: request.headers });
  const sessionId = session?.session.id ?? null;

  // Read the collection before the state is spent, so both outcomes can land on the right tab. A
  // state from another session reads as unknown, and lands on the root with nothing said.
  const pending = await peekAllegroCodeFlow(state, sessionId);
  if (!pending) return back(request, null, {});
  const collectionId = pending.collectionId;

  // Allegro answers a refusal on this same URL.
  if (error) {
    await abandonAllegroCodeFlow(state, sessionId);
    return back(request, collectionId, {
      allegro: "error",
      message: params.get("error_description") ?? error,
    });
  }

  if (!code) {
    await abandonAllegroCodeFlow(state, sessionId);
    return back(request, collectionId, {
      allegro: "error",
      message: "Allegro sent no authorization code.",
    });
  }

  try {
    const completed = await completeAllegroCodeFlow(state, code, sessionId);
    countUse(completed.collectionId, used("marketplace_connected", { marketplace: "allegro" }));
    return back(request, completed.collectionId, { allegro: "connected" });
  } catch (err) {
    return back(request, collectionId, {
      allegro: "error",
      message: err instanceof Error ? err.message : "The Allegro sign-in could not be completed.",
    });
  }
}
