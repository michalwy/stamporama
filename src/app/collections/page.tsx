import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { cookies, headers } from "next/headers";
import { auth } from "@/lib/auth";
import { carriedGrant, checkGrantOf } from "@/lib/auth-grant";
import { NEW_COLLECTION_PATH } from "@/lib/auth-grant-rules";
import { externalProvider } from "@/lib/auth-source";
import { getCollectionsByOwner } from "@/lib/shell/collection-access";
import { isAdmin } from "@/lib/admin-access";
import Link from "next/link";
import { CardLink } from "../sign-in/external-sign-in-card";
import SignOutButton from "./sign-out-button";
import { CollectionsList } from "./collections-list";
import { CreateCollectionForm } from "./create-collection-form";
import { BrowserErrorMarker } from "../browser-error-marker";
import { ThemeToggle } from "@/components/theme-toggle";

export const metadata = { title: "Collections" };

export default async function CollectionsPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  const provider = externalProvider();
  if (!session) redirect(provider?.collectionsUrl ?? (await signInPath()));

  const collections = await getCollectionsByOwner(session.user.id);
  // Somebody with nothing here yet and a grant to create it came for that, wherever signing in put them.
  const grant = provider && collections.length === 0 ? carriedGrant(await cookies()) : null;
  if (provider && grant && (await checkGrantOf(provider, grant, session.user.id)).ok) redirect(NEW_COLLECTION_PATH);
  // Where the provider lists all of a person's collections, that is the list: what is here may be only
  // some of them (#3608). It asks who somebody is itself, so nobody is asked to sign in here first: this
  // installation would refuse a person whose collections are all elsewhere.
  if (provider?.collectionsUrl) redirect(provider.collectionsUrl);
  // The way into the administrator's panel (#2719), shown to administrators only.
  const admin = await isAdmin(session.user.id);

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "var(--color-bg-page)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <BrowserErrorMarker />
      {/* Top bar */}
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0.75rem 2rem",
          borderBottom: "1px solid var(--color-border)",
          background: "var(--color-bg-elevated)",
        }}
      >
        <span
          style={{
            fontWeight: 600,
            fontSize: "1rem",
            color: "var(--color-text-primary)",
          }}
        >
          Stamporama
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          {admin && (
            <Link href="/admin" style={{ fontSize: "0.875rem", color: "var(--color-accent)" }}>
              Admin
            </Link>
          )}
          <ThemeToggle />
          <SignOutButton accountUrl={provider?.accountUrl ?? null} />
        </div>
      </header>

      {/* Main content */}
      <main
        style={{
          flex: 1,
          padding: "3rem 2rem",
          maxWidth: "72rem",
          width: "100%",
          margin: "0 auto",
          display: "flex",
          gap: "3rem",
          alignItems: "flex-start",
        }}
      >
        {/* Left: list */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1
            style={{
              margin: "0 0 0.375rem",
              fontSize: "1.75rem",
              fontWeight: 700,
              color: "var(--color-text-primary)",
            }}
          >
            Your Collections
          </h1>
          <p
            style={{
              margin: "0 0 1.75rem",
              fontSize: "0.9375rem",
              color: "var(--color-text-muted)",
            }}
          >
            {provider ? "Choose a collection." : "Choose a collection or create a new one."}
          </p>

          <CollectionsList collections={collections} createdHere={!provider} />
        </div>

        {/* Right: create form. With an external provider a collection is started there (#3480). */}
        {!provider && (
          <div style={{ width: "22rem", flexShrink: 0 }}>
            <CreateCollectionForm />
          </div>
        )}
        {provider?.newCollectionUrl && <CardLink href={provider.newCollectionUrl}>New collection</CardLink>}
      </main>
    </div>
  );
}
