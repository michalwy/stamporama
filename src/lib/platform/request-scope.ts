import "server-only";
import { headers } from "next/headers";
import { isOutsideRequest } from "./outside-request";

/**
 * The object that stands for the request being served, or null where none is: background work, a
 * script, a test. What is kept in a `WeakMap` by it is that request's alone and goes when it does (#3564).
 *
 * It is the headers Next.js hands out, one object for one request in a page, a server action and a route
 * alike. React's `cache()` remembers only while a page is drawn: in the other two it asks every time.
 */
export async function currentRequest(): Promise<object | null> {
  if (isOutsideRequest()) return null;
  try {
    return await headers();
  } catch {
    return null;
  }
}
