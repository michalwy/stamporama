import { authClient } from "@/lib/auth-client";
import { SIGNED_OUT_PATH, SIGN_IN_SWITCH_PATH, signInPathFrom } from "@/lib/sign-in-return";

/**
 * Sign out of this browser, for every *Sign out* in the app. `go` opens a screen of the app.
 *
 * Signing out carries the screen so that signing back in returns to it (#1176). It is read off the
 * address bar here rather than from `useSearchParams`, which would put a Suspense requirement on every
 * screen the sidebar renders beside.
 *
 * With an external provider (#3479, ADR-0096) the person is signed out there too, and ends on the page
 * that says so. The address for it comes with the answer; when it does not, the route that can still
 * ask for one is next. Both leave the app or may, so the browser opens them, not the router.
 */
export async function signOut(external: boolean, go: (path: string) => void): Promise<void> {
  if (!external) {
    await authClient.signOut();
    go(signInPathFrom(window.location.pathname + window.location.search));
    return;
  }
  const { data } = await authClient.signOut({ callbackURL: SIGNED_OUT_PATH, disableRedirect: true });
  window.location.assign(data?.url ?? SIGN_IN_SWITCH_PATH);
}
