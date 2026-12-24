"use client";

import { createContext, useContext } from "react";

// What a link for somebody without an account starts with (#3632): the installation's own address for
// client links where it has one (`client-links-setting.ts`), else the address the collector has open.
//
// Only the link that is **sent** starts with it. Looking at the page "as the buyer" opens its path on
// the address the collector has open: they are signed in there, which is how their own look is told
// from the buyer's (#2557).

const ClientLinksContext = createContext<string | null>(null);

export function ClientLinksProvider({ origin, children }: { origin: string | null; children: React.ReactNode }) {
  return <ClientLinksContext.Provider value={origin}>{children}</ClientLinksContext.Provider>;
}

/** Turns the path of a client's page into the address to send. */
export function useClientLink(): (path: string) => string {
  const origin = useContext(ClientLinksContext);
  return (path) => `${origin ?? (typeof window === "undefined" ? "" : window.location.origin)}${path}`;
}
