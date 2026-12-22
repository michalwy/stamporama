"use client";

import { useRouter } from "next/navigation";
import { signOut } from "@/app/sign-out";

/**
 * *Sign out* in a page's top bar, and *Account* beside it when accounts come from an external provider
 * (#3479, ADR-0096 decision 8): the name, the address and the password are looked after there.
 */
export default function SignOutButton({ accountUrl }: { accountUrl: string | null }) {
  const router = useRouter();

  return (
    <>
      {accountUrl && (
        <a href={accountUrl} rel="noreferrer" style={{ fontSize: "0.875rem", color: "var(--color-accent)" }}>
          Account
        </a>
      )}
      <button
        onClick={() => void signOut(accountUrl !== null, router.push)}
        style={{
          padding: "0.5rem 1rem",
          background: "transparent",
          border: "1px solid var(--color-border-strong)",
          borderRadius: "0.375rem",
          fontSize: "0.875rem",
          color: "var(--color-text-secondary)",
          cursor: "pointer",
        }}
      >
        Sign out
      </button>
    </>
  );
}
