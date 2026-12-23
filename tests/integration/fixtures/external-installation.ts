// An installation whose accounts come from an external provider, with a browser in front of it (#3479,
// ADR-0096). The settings are put in the environment before any of the app is loaded, as they are when
// a process starts, so a file that opens one is in external mode as a whole; every other file goes on
// in local mode in its own process.
//
// The browser follows redirects between the app and the provider and keeps cookies, as a person's
// would. The app's routes and pages are its own, called as Next calls them.
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import React from "react";
import nextCache from "next/cache";
import nextHeaders from "next/headers";
import nextServer, { NextRequest } from "next/server";
import { wordsOf } from "../isolation/words";
import type { OidcProvider } from "./oidc-provider";

export const PUBLIC_URL = "http://localhost:3000";
export const ACCOUNT_URL = "https://account.example.test/me";

export function configureExternalInstallation(provider: OidcProvider, settings: Record<string, string> = {}): void {
  configureInstallation({
    STAMPORAMA_IDENTITY_SOURCE: "external",
    STAMPORAMA_OIDC_ISSUER: provider.issuer,
    STAMPORAMA_OIDC_CLIENT_ID: provider.clientId,
    STAMPORAMA_OIDC_CLIENT_SECRET: provider.clientSecret,
    STAMPORAMA_OIDC_ACCOUNT_URL: ACCOUNT_URL,
    ...settings,
  });
}

/** An installation the browser below can walk through, with these settings and no others about accounts. */
export function configureInstallation(settings: Record<string, string>): void {
  Object.assign(process.env, {
    BETTER_AUTH_URL: PUBLIC_URL,
    BETTER_AUTH_SECRET: "external-installation-secret-external-installation",
    ...settings,
  });
  // The runner compiles the app's markup to calls on a `React` in scope; Next's compiler needs none.
  Object.assign(globalThis, { React });
  Object.assign(nextCache, { revalidatePath: () => {}, revalidateTag: () => {} });
  Object.assign(nextServer, { connection: async () => {} });
  Object.assign(nextHeaders, {
    headers: async () => served().headers,
    cookies: async () => cookieStore(served().jar),
  });
}

/** The request being served, as `headers()` and `cookies()` see it: each its own, also when several
 *  browsers ask at once. */
const asking = new AsyncLocalStorage<{ headers: Headers; jar: Map<string, string> }>();

function served() {
  const request = asking.getStore();
  if (!request) throw new Error("no request is being served: go through a Browser");
  return request;
}

function cookieStore(jar: Map<string, string>) {
  return {
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string | { name: string; value: string }, value?: string) =>
      typeof name === "string" ? jar.set(name, value ?? "") : jar.set(name.name, name.value),
    delete: (name: string) => jar.delete(name),
  };
}

type Route = (request: NextRequest, context: { params: Promise<Record<string, unknown>> }) => Promise<Response>;

/** The routes and pages a walk can reach, by the pattern of their address. */
const ROUTES: readonly [RegExp, string][] = [
  [/^\/api\/auth\/.+$/, "api/auth/[...all]/route"],
  [/^\/sign-in\/start$/, "sign-in/start/route"],
  [/^\/sign-in\/switch$/, "sign-in/switch/route"],
];
const PAGES: readonly [RegExp, string][] = [
  [/^\/$/, "page"],
  [/^\/sign-in$/, "sign-in/page"],
  [/^\/sign-up$/, "sign-up/page"],
  [/^\/sign-in\/refused$/, "sign-in/refused/page"],
  [/^\/signed-out$/, "signed-out/page"],
  [/^\/collections$/, "collections/page"],
  [/^\/collections\/new$/, "collections/new/page"],
  [/^\/admin$/, "admin/page"],
  [/^\/phone$/, "phone/page"],
  [/^\/phone\/collections$/, "phone/collections/page"],
  [/^\/oauth\/authorize$/, "oauth/authorize/page"],
  [/^\/c\/(?<collectionSlug>[^/]+)\/settings$/, "c/[collectionSlug]/settings/page"],
  [/^\/c\/(?<collectionSlug>[^/]+)\/phone$/, "c/[collectionSlug]/phone/page"],
  // A collection's own frame: it checks who is asking and draws the sidebar.
  [/^\/c\/(?<collectionSlug>[^/]+)/, "c/[collectionSlug]/layout"],
];

const load = (file: string) => import(path.join(process.cwd(), "src", "app", file)) as Promise<Record<string, unknown>>;

/** Where a walk ended: the address in the bar, and everything the page there says. */
export interface Place {
  readonly path: string;
  readonly words: string;
  /** Every address on the way, the last one included. */
  readonly trail: readonly string[];
}

export class Browser {
  readonly jar = new Map<string, string>();

  /** Open an address and go where it leads. */
  async open(address: string): Promise<Place> {
    let url = new URL(address, PUBLIC_URL);
    const trail: string[] = [];
    for (let hop = 0; hop < 15; hop += 1) {
      trail.push(url.origin === PUBLIC_URL ? `${url.pathname}${url.search}` : url.toString());
      const answer = await this.ask(url);
      if (typeof answer === "string") return { path: `${url.pathname}${url.search}`, words: answer, trail };
      url = new URL(answer.to, url);
    }
    throw new Error(`goes round in a circle: ${trail.join(" -> ")}`);
  }

  /** Send a request to one of the app's routes, as a script on a page of it would. */
  async send(method: string, address: string, body?: unknown): Promise<Response> {
    const url = new URL(address, PUBLIC_URL);
    const file = ROUTES.find(([pattern]) => pattern.test(url.pathname))![1];
    const request = new NextRequest(url, {
      method,
      headers: this.headers({ origin: PUBLIC_URL, "content-type": "application/json", "sec-fetch-dest": "empty" }),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const response = await ((await load(file))[method] as Route)(request, { params: Promise.resolve({}) });
    this.keep(response);
    return response;
  }

  /** What *Sign out* does on a page (`src/app/sign-out.ts`). */
  async signOut(): Promise<Place> {
    const { SIGNED_OUT_PATH, SIGN_IN_SWITCH_PATH } = await import("../../../src/lib/sign-in-return");
    const response = await this.send("POST", "/api/auth/sign-out", { callbackURL: SIGNED_OUT_PATH, disableRedirect: true });
    const { url } = (await response.json()) as { url?: string };
    return this.open(url ?? SIGN_IN_SWITCH_PATH);
  }

  /** Whose session this browser has, as every page of the app asks. */
  async userId(): Promise<string | null> {
    const { auth } = await import("../../../src/lib/auth");
    const session = await auth.api.getSession({ headers: this.headers() });
    return session?.user.id ?? null;
  }

  /** Run a server action as this person, on the screen at `address`. */
  async act<T>(address: string, action: () => Promise<T>): Promise<T> {
    return asking.run({ headers: this.headers({ "x-stamporama-screen": address }), jar: this.jar }, action);
  }

  private headers(more: Record<string, string> = {}): Headers {
    const cookie = [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
    return new Headers({ ...(cookie ? { cookie } : {}), ...more });
  }

  private keep(response: Response): void {
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair.indexOf("=");
      if (/;\s*max-age=0/i.test(cookie)) this.jar.delete(pair.slice(0, at));
      else this.jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
  }

  private async ask(url: URL): Promise<string | { to: string }> {
    if (url.origin !== PUBLIC_URL) {
      const response = await fetch(url, { redirect: "manual" });
      const to = response.headers.get("location");
      return to ? { to } : `${response.status} ${await response.text()}`;
    }
    const headers = this.headers({
      "sec-fetch-dest": "document",
      "x-stamporama-screen": `${url.pathname}${url.search}`,
    });
    return asking.run({ headers, jar: this.jar }, () => this.serve(url, headers));
  }

  /** The app's own answer: the proxy's, a route's or a page's. */
  private async serve(url: URL, headers: Headers): Promise<string | { to: string }> {
    // What the proxy answers itself, no route or page sees (`src/proxy.ts`).
    const { proxy } = await import("../../../src/proxy");
    const passed = proxy(new NextRequest(url, { headers }));
    const elsewhere = passed.headers.get("location");
    if (elsewhere) {
      this.keep(passed);
      return { to: elsewhere };
    }

    const route = ROUTES.find(([pattern]) => pattern.test(url.pathname));
    if (route) {
      const response = await ((await load(route[1])).GET as Route)(new NextRequest(url, { headers }), {
        params: Promise.resolve({}),
      });
      this.keep(response);
      const to = response.headers.get("location");
      return to ? { to } : `${response.status} ${await response.text()}`;
    }

    const page = PAGES.find(([pattern]) => pattern.test(url.pathname));
    if (!page) throw new Error(`no page for ${url.pathname}`);
    const params = url.pathname.match(page[0])?.groups ?? {};
    // A component that needs a browser says so on the console and is left out (`words.ts`).
    const { error: complain } = console;
    console.error = () => {};
    try {
      const drawn = await ((await load(page[1])).default as (props: object) => unknown)({
        params: Promise.resolve(params),
        searchParams: Promise.resolve(Object.fromEntries(url.searchParams)),
        children: null,
      });
      return await wordsOf(drawn);
    } catch (error) {
      const digest = (error as { digest?: unknown } | null)?.digest;
      if (typeof digest !== "string") throw error;
      if (digest.startsWith("NEXT_REDIRECT;")) return { to: digest.split(";").slice(2, -2).join(";") };
      return digest;
    } finally {
      console.error = complain;
    }
  }
}
