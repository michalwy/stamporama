import { NextRequest, NextResponse } from "next/server";
import { VISITOR_FALLBACK_MESSAGE, visitorMessage } from "@/lib/visitor-error";
import { SaleActionBlockedError } from "@/lib/sales/sale-core";
import { clientAddress } from "@/lib/rate-limit";
import { rateLimit } from "@/lib/rate-limit-store";
import { verifySaleShareToken } from "@/lib/sale-share";
import { confirmBuyerChoice } from "@/lib/sale-share-choice";
import { logError } from "@/lib/platform/server-log";

// The buyer marks their copy choice as final (#2910), beside the pick's own route.
//
// Same shape and same fence as `choice/route.ts`: the token names the one sale, nothing in the request
// names anything, and the domain refuses a confirmation on a question that is already closed — so
// the deadline and the seller's lock are the server's to enforce, whatever the page shows.

/** Per address per minute. A buyer confirms once; this only stops a script hammering it. */
const CONFIRM_LIMIT = 20;
const CONFIRM_WINDOW_MS = 60_000;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  const limited = await rateLimit(
    `sale-share-confirm:${clientAddress(request.headers)}`,
    CONFIRM_LIMIT,
    CONFIRM_WINDOW_MS
  );
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many requests. Wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } }
    );
  }

  // Not touched: a confirmation is not a visit; the page it was pressed on already wrote one.
  const verified = await verifySaleShareToken(token, { touch: false });
  if (!verified.ok) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    return NextResponse.json(await confirmBuyerChoice(verified.access));
  } catch (error) {
    // Only a sentence written for the visitor is shown as it is (#3343); anything else could carry a
    // database's or the runtime's own wording, so it is logged and answered with a fixed sentence.
    const message = visitorMessage(error, [SaleActionBlockedError]);
    if (message === null) logError("[sale-share confirm] could not save", error);
    return NextResponse.json({ error: message ?? VISITOR_FALLBACK_MESSAGE }, { status: message === null ? 500 : 400 });
  }
}
