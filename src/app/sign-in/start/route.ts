import { auth } from "@/lib/auth";
import { EXTERNAL_PROVIDER_ID, externalProvider } from "@/lib/auth-source";
import { RETURN_TO_PARAM, landingAfterSignIn, signInRefusedPath } from "@/lib/sign-in-return";

// Begins a sign-in at the external provider (#3479, ADR-0096 decision 5). `/sign-in` sends everybody
// here, because only a route can set the cookie the provider's answer is checked against.
//
// Where the sign-in ends is decided here and by the rule every other sign-in has: a screen of this
// app, or the start. An installation that keeps its own accounts has nothing at this address.

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const provider = externalProvider();
  if (!provider) return new Response("Not Found", { status: 404 });

  // Next's client fetches a screen it navigates to, or may navigate to. A sign-in begun by such a
  // request could not leave for another site and would only replace the cookie of one that can. An
  // answer that is no screen makes the client open the address in the browser instead.
  if (!isBrowserNavigation(request.headers)) {
    return new Response("Open this address in the browser.", { headers: { "cache-control": "no-store" } });
  }

  const returnTo = new URL(request.url).searchParams.get(RETURN_TO_PARAM);
  const landing = `${provider.publicUrl}${landingAfterSignIn(returnTo)}`;
  if (await auth.api.getSession({ headers: request.headers })) return redirectTo(landing);

  const refused = `${provider.publicUrl}${signInRefusedPath(returnTo)}`;
  const started = await auth.api.signInSocial({
    headers: request.headers,
    body: { provider: EXTERNAL_PROVIDER_ID, callbackURL: landing, errorCallbackURL: refused, disableRedirect: true },
    asResponse: true,
  });
  const answer = started.ok ? ((await started.json()) as { url?: string }) : null;
  if (!answer?.url) return redirectTo(refused);

  const response = redirectTo(answer.url);
  for (const cookie of started.headers.getSetCookie()) response.headers.append("set-cookie", cookie);
  return response;
}

function redirectTo(location: string): Response {
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
}

/** Browsers say what a request is for on a safe address; Next's client marks its own on any. */
function isBrowserNavigation(headers: Headers): boolean {
  return (headers.get("sec-fetch-dest") ?? "document") === "document" && !headers.has("rsc");
}
