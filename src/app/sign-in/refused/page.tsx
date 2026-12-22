import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { refusalFor, type AdmissionRefusal } from "@/lib/auth-admission-rules";
import { externalProvider } from "@/lib/auth-source";
import { RETURN_TO_PARAM, SIGN_IN_PATH, SIGN_IN_SWITCH_PATH, signInStartPath } from "@/lib/sign-in-return";
import { CardLink, ExternalSignInCard } from "../external-sign-in-card";

export const metadata: Metadata = { title: "Not signed in" };

const TEXTS: Readonly<Record<AdmissionRefusal | "not-completed", { title: string; text: string }>> = {
  "no-collection": {
    title: "No collection here",
    text: "You are signed in to your account, but it has no collection in this Stamporama. If you expected one, you may be signed in with another account.",
  },
  "address-not-verified": {
    title: "Address not verified",
    text: "The email address of your account has not been verified yet. Verify it in your account, then sign in again.",
  },
  "not-completed": {
    title: "Sign-in did not complete",
    text: "Something went wrong on the way, and you are not signed in. Try again in a moment.",
  },
};

// What somebody the external provider signed in, and this installation did not, is told (#3479,
// ADR-0096 decision 4). It never goes back to the provider by itself: the provider would sign the same
// person in again without asking, and the refusal would go round in a circle.
export default async function SignInRefusedPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Before the question, or the build would answer it: the source is this process's, not the image's.
  await connection();
  const provider = externalProvider();
  if (!provider) redirect(SIGN_IN_PATH);

  const { error, [RETURN_TO_PARAM]: returnTo } = await searchParams;
  const refusal = refusalFor(typeof error === "string" ? error : null);
  const { title, text } = TEXTS[refusal];

  return (
    <ExternalSignInCard
      title={title}
      links={
        <>
          {refusal !== "no-collection" && (
            <CardLink href={signInStartPath(typeof returnTo === "string" ? returnTo : null)} primary>
              Sign in again
            </CardLink>
          )}
          <CardLink href={provider.accountUrl}>Your account</CardLink>
          <CardLink href={SIGN_IN_SWITCH_PATH}>Use another account</CardLink>
        </>
      }
    >
      <p style={{ margin: 0 }}>{text}</p>
    </ExternalSignInCard>
  );
}
