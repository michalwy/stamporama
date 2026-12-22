import { auth } from "@/lib/auth";
import { providerSignOutAddress } from "@/lib/auth-external";
import { externalProvider } from "@/lib/auth-source";
import { PROVIDER_SESSION_KEPT, SIGNED_OUT_PATH } from "@/lib/sign-in-return";

// *Use another account* (#3479, ADR-0096 decision 4): signs the browser out at the provider and comes
// back to `/signed-out`. It is also where signing out here goes on to when the provider could not be
// named along with it. A provider that offers no such address stays signed in, and the page says so.

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const provider = externalProvider();
  if (!provider) return new Response("Not Found", { status: 404 });

  const location =
    (await providerSignOutAddress(provider, await auth.$context)) ??
    `${provider.publicUrl}${SIGNED_OUT_PATH}?${PROVIDER_SESSION_KEPT}`;
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
}
