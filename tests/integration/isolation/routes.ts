// Asking a list of routes (#3461).
import path from "node:path";
import { NextRequest } from "next/server";
import type { Call } from "./harness";
import type { Ask, RouteCall, RouteList } from "./lists/types";

type Handler = (request: NextRequest, context: { params: Promise<Record<string, string | readonly string[]>> }) => Promise<Response>;

/** The address a route answers at, its parameters filled in. */
function addressOf(route: string, call: RouteCall, ask: Ask): { url: URL; params: Record<string, string | readonly string[]> } {
  const params = { ...call.params?.(ask) };
  const pathname = route
    .split("/")
    .flatMap((part) => {
      const name = /^\[+(?:\.\.\.)?(\w+)\]+$/.exec(part)?.[1];
      if (!name) return [part];
      const value = params[name] ?? [];
      return (typeof value === "string" ? [value] : value).map(encodeURIComponent);
    })
    .join("/");
  const url = new URL(`http://localhost:3000/${pathname}`);
  for (const [name, value] of Object.entries(call.query?.(ask) ?? {})) {
    for (const one of typeof value === "string" ? [value] : value) url.searchParams.append(name, one);
  }
  return { url, params };
}

export async function routeCalls(list: RouteList): Promise<Call[]> {
  const calls: Call[] = [];
  for (const [name, call] of Object.entries(list)) {
    const [method, route] = name.split(" ");
    const handlers = (await import(path.join(process.cwd(), "src", "app", route, "route"))) as Record<string, Handler | undefined>;
    const handler = handlers[method];
    if (!handler) throw new Error(`No route answers ${name}`);
    calls.push({
      name,
      refusesOwn: call.refusesOwn,
      saysNothing: call.saysNothing,
      reachesClosed: call.reachesClosed,
      succeeded: (value) => value instanceof Response && value.status < 400,
      make: async (ask, account, address) => {
        const { url, params } = addressOf(route, call, ask);
        const body = call.body?.(ask);
        const raw = body === undefined || body instanceof FormData || body instanceof Uint8Array || body instanceof Blob || body instanceof URLSearchParams;
        const request = new NextRequest(url, {
          method,
          headers: { cookie: account.cookie, "x-forwarded-for": address, ...call.headers?.(ask) },
          body: raw ? (body as BodyInit | undefined) : JSON.stringify(body),
        });
        return handler(request, { params: Promise.resolve(params) });
      },
    });
  }
  return calls;
}
