import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { readBoundedBody } from "@/lib/bounded-body";
import {
  BROWSER_ERRORS_PER_ACCOUNT,
  BROWSER_ERRORS_WINDOW_MS,
  MAX_BROWSER_ERROR_BYTES,
  parseBrowserError,
} from "@/lib/platform/browser-error-rules";
import { errorReporter } from "@/lib/platform/error-reporter";
import { rateLimit } from "@/lib/rate-limit-store";

// Where the browser of somebody signed in says what went wrong in it (#3674; ADR-0102), for the reports this
// installation sends to the address its administrator entered. Where it sends none there is nothing here.
//
// Only for somebody signed in, a few an hour for each account, small, and known fields only
// (`browser-error-rules.ts`). Whatever can refuse a report does so before its body is read. The answer says
// nothing: the page has no use for it.

const answer = (status: number) => new Response(null, { status });

export async function POST(request: NextRequest): Promise<Response> {
  const reporter = errorReporter();
  if (!reporter) return answer(404);

  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return answer(401);
  const limit = await rateLimit(`browser-errors:user:${session.user.id}`, BROWSER_ERRORS_PER_ACCOUNT, BROWSER_ERRORS_WINDOW_MS);
  if (!limit.ok) return answer(429);

  const read = await readBoundedBody(request.body, MAX_BROWSER_ERROR_BYTES);
  if (!read.ok) return answer(413);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(read.bytes));
  } catch {
    return answer(400);
  }
  const met = parseBrowserError(body);
  if (!met) return answer(400);

  reporter.browserError(met.facts, { during: "browser", route: met.route });
  return answer(204);
}
