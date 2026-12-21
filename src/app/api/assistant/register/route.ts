import { NextRequest, NextResponse } from "next/server";
import { redeemAssistantRegistrationCode } from "@/lib/assistant-registration";
import { clientAddress } from "@/lib/rate-limit";
import { rateLimit } from "@/lib/rate-limit-store";
import { ASSISTANT_REGISTER_LIMIT } from "@/lib/endpoint-rate-limits";

// Registration code → Assistant token exchange (#252, part of #155). Called by the extension's
// background worker after it reads the payload off an instance's Settings page. Deliberately *not*
// collection-scoped in the URL: the code identifies the collection, and the caller has no session —
// possession of an unspent, unexpired code is the entire authorization, which is why the code lives
// for minutes and can be spent once.
//
// Every rejection returns the same generic 400: a caller guessing codes learns nothing from the
// difference between "unknown", "expired", and "already used".

export async function POST(request: NextRequest) {
  // Before the body is read (#2745): `endpoint-rate-limits.ts` has the figure and the reasoning.
  const limited = await rateLimit(
    `assistant-register:${clientAddress(request.headers)}`,
    ASSISTANT_REGISTER_LIMIT.limit,
    ASSISTANT_REGISTER_LIMIT.windowMs
  );
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many attempts. Wait a few minutes and try again." },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const regCode = (body as { regCode?: unknown } | null)?.regCode;
  if (typeof regCode !== "string" || !regCode.trim()) {
    return NextResponse.json({ error: "Invalid registration code." }, { status: 400 });
  }

  const redeemed = await redeemAssistantRegistrationCode(regCode);
  if (!redeemed) {
    return NextResponse.json(
      { error: "This registration code is no longer valid. Start again from Settings." },
      { status: 400 }
    );
  }

  return NextResponse.json(redeemed);
}
