import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/lib/auth";
import { externalProvider } from "@/lib/auth-source";
import { PROVIDER_SESSION_KEPT, SIGN_IN_LANDING, SIGN_IN_PATH, signInStartPath } from "@/lib/sign-in-return";
import { CardLink, ExternalSignInCard } from "../sign-in/external-sign-in-card";

export const metadata: Metadata = { title: "Signed out" };

// Where signing out ends with an external provider (#3479, ADR-0096 decision 5). It offers a way back
// in and takes nobody there: whoever pressed *Sign out* on a shared computer must not be signed in
// again by the page that says they are out.
export default async function SignedOutPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Before the question, or the build would answer it: the source is this process's, not the image's.
  await connection();
  if (!externalProvider()) redirect(SIGN_IN_PATH);
  if (await auth.api.getSession({ headers: await headers() })) redirect(SIGN_IN_LANDING);

  const providerSessionKept = (await searchParams)[PROVIDER_SESSION_KEPT] !== undefined;

  return (
    <ExternalSignInCard
      title="Signed out"
      links={
        <CardLink href={signInStartPath(null)} primary>
          Sign in
        </CardLink>
      }
    >
      <p style={{ margin: 0 }}>You are signed out of Stamporama.</p>
      {providerSessionKept && (
        <p style={{ margin: 0 }}>
          You may still be signed in to your account elsewhere. On a shared computer, sign out there too.
        </p>
      )}
    </ExternalSignInCard>
  );
}
