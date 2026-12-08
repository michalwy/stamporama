import { NextRequest, NextResponse } from "next/server";
import { clientAddress, rateLimit } from "@/lib/rate-limit";
import { verifySaleShareToken } from "@/lib/sale-share";
import { confirmBuyerChoice } from "@/lib/sale-share-choice";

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

  const limited = rateLimit(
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
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "That could not be saved." },
      { status: 400 }
    );
  }
}
