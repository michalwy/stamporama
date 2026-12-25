import { redirect } from "next/navigation";
import { externalProvider } from "@/lib/auth-source";
import { policyLinks } from "@/lib/policy-links";
import { isRegistrationOpen } from "@/lib/registration-server";
import { endedSessionNotice } from "@/lib/session-end";
import { RETURN_TO_PARAM, landingAfterSignIn, signInStartPath } from "@/lib/sign-in-return";
import SignInForm from "./sign-in-form";

// A server component wrapping the form so the screen can say **why** the collector is looking at
// it (#1175). A session that ended without them asking used to land them on a blank form, with no
// way to tell a fault from the consequence of a configuration change they made on purpose.
//
// It also settles **where signing in goes** (#1176), before the form is rendered rather than after
// it is submitted: the return address arrives on the URL, where anyone can put anything, and the
// one place it is checked is here. What the form is handed is already a screen of this app.
//
// **With an external provider there is no form** (#3479, ADR-0096): the browser is passed on to it,
// with the same return address. So every place that sends somebody here stays as it is.

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const given = (await searchParams)[RETURN_TO_PARAM];
  const returnTo = typeof given === "string" ? given : null;
  if (externalProvider()) redirect(signInStartPath(returnTo));

  return (
    <SignInForm
      signedOutNotice={await endedSessionNotice()}
      landing={landingAfterSignIn(returnTo)}
      registrationOpen={await isRegistrationOpen()}
      policies={policyLinks()}
    />
  );
}
