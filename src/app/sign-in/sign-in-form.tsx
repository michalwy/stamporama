"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { formControl } from "@/app/control-style";
import type { PolicyLink } from "@/lib/policy-links";
import { PolicyLinks } from "@/app/policy-links";
import { SourceCodeLink } from "@/app/source-code-link";

interface SignInFormProps {
  /** The instance refused a session this browser still holds, said in one sentence (#1175). */
  readonly signedOutNotice: string | null;
  /**
   * Where a successful sign-in goes (#1176) — the screen the collector came from, or the
   * collections list. Already checked by the page above; this component never decides it.
   */
  readonly landing: string;
  /** Whether the instance takes new accounts (#2713); when it does not, no sign-up link is shown. */
  readonly registrationOpen: boolean;
  /** The installation's privacy policy and terms, where it has them (#3654). */
  readonly policies: readonly PolicyLink[];
}

export default function SignInForm({ signedOutNotice, landing, registrationOpen, policies }: SignInFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);

    const { error: signInError } = await authClient.signIn.email({
      email,
      password,
      callbackURL: landing,
    });

    if (signInError) {
      setError(signInError.message ?? "Sign-in failed. Please try again.");
      setPending(false);
    } else {
      router.push(landing);
    }
  }

  return (
    // Usable at a phone's width too (#2002, ADR-0072): the home-screen icon lands here when the
    // phone is signed out, so the card keeps a margin from the screen's edges and gives up some of its
    // own padding on a narrow screen. The one sizing in it that reads the window, and it is not a
    // breakpoint — the desk sees the card as it did.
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
      <div
        style={{
          background: "var(--color-bg-elevated)",
          border: "1px solid var(--color-border)",
          borderRadius: "0.75rem",
          padding: "clamp(1.5rem, 7vw, 2.5rem)",
          // Border-box, so the card can never be wider than the screen it is on; 29rem is the 24rem
          // of content it always had plus its padding on the desk.
          boxSizing: "border-box",
          width: "100%",
          maxWidth: "29rem",
          boxShadow: "0 1px 4px 0 rgb(0 0 0 / 0.06)",
        }}
      >
        <h1
          style={{
            margin: "0 0 1.5rem",
            fontSize: "1.5rem",
            fontWeight: 600,
            color: "var(--color-text-primary)",
          }}
        >
          Sign in
        </h1>

        {/* Why the session ended, above the form and above any sign-in error: it explains the screen
            the collector is looking at, where the error below explains the attempt they just made.
            Informational rather than an error — nothing here is a fault to correct. */}
        {signedOutNotice && (
          <p
            role="status"
            style={{
              margin: "0 0 1rem",
              padding: "0.75rem 1rem",
              background: "var(--color-info-soft)",
              border: "1px solid var(--color-info-border)",
              borderRadius: "0.5rem",
              color: "var(--color-info)",
              fontSize: "0.875rem",
              lineHeight: 1.5,
            }}
          >
            {signedOutNotice}
          </p>
        )}

        {error && (
          <p
            role="alert"
            style={{
              margin: "0 0 1rem",
              padding: "0.75rem 1rem",
              background: "var(--color-error-soft)",
              border: "1px solid var(--color-error-border)",
              borderRadius: "0.5rem",
              color: "var(--color-error)",
              fontSize: "0.875rem",
            }}
          >
            {error}
          </p>
        )}

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
            <span style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--color-text-primary)" }}>
              Email
            </span>
            <TextInput
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              style={{
                ...formControl,
                padding: "0.5rem 0.75rem",
                border: "1px solid var(--color-border)",
                borderRadius: "0.375rem",
                fontSize: "1rem",
                color: "var(--color-text-primary)",
                background: "var(--color-bg-elevated)",
                outline: "none",
              }}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
            <span style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--color-text-primary)" }}>
              Password
            </span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              style={{
                ...formControl,
                padding: "0.5rem 0.75rem",
                border: "1px solid var(--color-border)",
                borderRadius: "0.375rem",
                fontSize: "1rem",
                color: "var(--color-text-primary)",
                background: "var(--color-bg-elevated)",
                outline: "none",
              }}
            />
          </label>

          <button
            type="submit"
            disabled={pending}
            style={{
              marginTop: "0.5rem",
              padding: "0.625rem 1rem",
              background: pending ? "var(--color-border-strong)" : "var(--color-action-primary)",
              color: "#fff",
              border: "none",
              borderRadius: "0.375rem",
              fontSize: "1rem",
              fontWeight: 500,
              cursor: pending ? "not-allowed" : "pointer",
            }}
          >
            {pending ? "Signing in…" : "Sign in"}
          </button>
        </form>

        {registrationOpen && (
          <p
            style={{
              marginTop: "1.5rem",
              textAlign: "center",
              fontSize: "0.875rem",
              color: "var(--color-text-muted)",
            }}
          >
            {"Don't have an account? "}
            <Link
              href="/sign-up"
              style={{ color: "var(--color-accent)", textDecoration: "none", fontWeight: 500 }}
            >
              Sign up
            </Link>
          </p>
        )}

        <p
          style={{
            margin: "1.5rem 0 0",
            textAlign: "center",
            fontSize: "0.75rem",
            color: "var(--color-text-muted)",
          }}
        >
          <SourceCodeLink />
          <PolicyLinks links={policies} />
        </p>
      </div>
    </main>
  );
}
