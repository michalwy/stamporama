// Asking a list of pages (#3461). A page is asked as Next asks one: its component and its metadata
// are called with the address, and what its server components draw is read (`words.ts`).
import path from "node:path";
import React from "react";
import type { Call } from "./harness";
import type { PageList } from "./lists/types";

// The runner compiles the app's markup to calls on a `React` in scope; Next's compiler needs none.
Object.assign(globalThis, { React });

interface PageModule {
  readonly default: (props: object) => unknown;
  readonly generateMetadata?: (props: object) => unknown;
}

/** Where a page sent the visitor on to, when it did that instead of answering. */
function sentTo(error: unknown): string | null {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT;") ? digest.split(";").slice(2, -2).join(";") : null;
}

export async function pageCalls(list: PageList): Promise<Call[]> {
  const calls: Call[] = [];
  for (const [file, call] of Object.entries(list)) {
    const page = (await import(path.join(process.cwd(), "src", "app", file))) as PageModule;
    const { params, search, ...notes } = call;
    calls.push({
      name: file,
      ...notes,
      succeeded: (value) => !(value as { refused?: unknown }).refused,
      make: async (ask) => {
        const props = { params: Promise.resolve(params?.(ask) ?? {}), searchParams: Promise.resolve(search?.(ask) ?? {}), children: null };
        // The two are asked apart: a page that refuses may still have told its title.
        const metadata = await Promise.resolve(page.generateMetadata?.(props)).catch((error: unknown) => error);
        try {
          return { metadata, page: await page.default(props) };
        } catch (error) {
          const to = sentTo(error);
          return { metadata, ...(to === null || to.startsWith("/sign-in") ? { refused: error } : { to }) };
        }
      },
    });
  }
  return calls;
}
