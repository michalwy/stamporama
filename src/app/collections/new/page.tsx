import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/lib/auth";
import { carriedGrant, checkGrantOf } from "@/lib/auth-grant";
import { GRANT_REFUSALS } from "@/lib/auth-grant-rules";
import { externalProvider } from "@/lib/auth-source";
import { allCollectionsHref } from "@/lib/desk-collection";
import { signInPath } from "@/lib/sign-in-redirect";
import { CardLink, ExternalSignInCard } from "../../sign-in/external-sign-in-card";
import { CreateCollectionForm } from "../create-collection-form";

export const metadata: Metadata = { title: "New collection" };

// Where a collection is created with the external provider's grant (#3480, ADR-0096 decision 6). The
// grant came with the address and is in a cookie by now (`src/proxy.ts`), so what is left in the
// address can be shared and reloaded. It is checked here to say early what is wrong with it, and again
// when the form is sent.
//
// An installation that keeps its own accounts has nothing at this address: there the form is beside the
// list of collections.
export default async function NewCollectionPage() {
  // Before the question, or the build would answer it: the source is this process's, not the image's.
  await connection();
  const provider = externalProvider();
  if (!provider) notFound();

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());

  const token = carriedGrant(await cookies());
  const checked = token ? await checkGrantOf(provider, token, session.user.id) : null;

  if (!checked?.ok) {
    return (
      <ExternalSignInCard
        title="New collection"
        links={
          <>
            <CardLink href={provider.newCollectionUrl ?? provider.accountUrl} primary>
              {provider.newCollectionUrl ? "Start again" : "Your account"}
            </CardLink>
            <CardLink href={allCollectionsHref(provider)}>All collections</CardLink>
          </>
        }
      >
        <p style={{ margin: 0 }}>
          {checked ? GRANT_REFUSALS[checked.reason] : "A new collection is started from your account."}
        </p>
      </ExternalSignInCard>
    );
  }

  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1rem",
        boxSizing: "border-box",
        background: "var(--color-bg-page)",
      }}
    >
      <div style={{ width: "100%", maxWidth: "24rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
        <CreateCollectionForm granted={{ slug: checked.grant.slug, name: checked.grant.name }} />
        <Link href={allCollectionsHref(provider)} style={{ fontSize: "0.875rem", color: "var(--color-accent)", textAlign: "center" }}>
          All collections
        </Link>
      </div>
    </main>
  );
}
