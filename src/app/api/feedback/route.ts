import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { FeedbackAttachmentError, countSignedInFeedback, sendFeedbackReport } from "@/lib/feedback";
import {
  FEEDBACK_FILES_MESSAGES,
  MAX_FEEDBACK_REQUEST_BYTES,
  checkFeedbackFiles,
  type FeedbackPictureProblem,
} from "@/lib/feedback-attachment-rules";
import { feedbackNumber } from "@/lib/feedback-number";
import { feedbackEnabled } from "@/lib/feedback-setting";
import { isIssuedSharedPageToken } from "@/lib/feedback-shared-page";
import {
  ANONYMOUS_PER_ADDRESS,
  ANONYMOUS_TOTAL,
  FEEDBACK_SHARED_PAGE_HEADER,
  FEEDBACK_WINDOW_MS,
  parseFeedbackSubmission,
} from "@/lib/feedback-rules";
import { readBoundedBody } from "@/lib/bounded-body";
import { clientAddress } from "@/lib/rate-limit";
import { rateLimit } from "@/lib/rate-limit-store";
import { logError } from "@/lib/platform/server-log";

// `POST /api/feedback` (#2720) — where the feedback dialog sends, from inside the app and from the
// pages shared with customers.
//
// **Only where the installation takes feedback** (#3477): with `STAMPORAMA_FEEDBACK` off, which is the
// default, every request is refused before anything of it is read.
//
// **It takes a request with no session, on purpose**: a customer looking at a shared page has no
// account. What an anonymous request may do is add one row of bounded text, and how often is
// bounded twice — per address and for all anonymous senders together — so the worst a script can
// do is fill a window's allowance. A signed-in collector is limited by their account being theirs.
//
// A report from a shared page is only *counted* as one when the address it names is a shared page
// **whose link this instance issued** (#3342); an anonymous request naming any other page, or a link
// that does not exist, is refused, since nothing else is reachable signed out.
//
// **Pictures ride along as multipart** (#2727): the report as JSON in the `report` field, and up to
// five images in `file`, 10 MB each and 20 MB together — from a visitor as from a collector (the owner,
// 2026-11-28). A report without pictures may still be sent as plain JSON. The proxy does not run on this path
// (`src/proxy.ts`), because Next buffers a body for the proxy only up to 10 MB and cuts the rest.
//
// **Everything that can refuse a request without its body does so before the body is read** (#2746):
// a missing or oversized `Content-Length`, an anonymous caller that is not a shared page's dialog
// (it says so in `FEEDBACK_SHARED_PAGE_HEADER`), and the rate limits. The body is then read from the
// stream with a hard cap — never more than the declared length, which is never more than
// `MAX_FEEDBACK_REQUEST_BYTES` — so a request that sends more than it said is cut off, not buffered.

function refuse(status: number, message: string, headers?: Record<string, string>): NextResponse {
  return NextResponse.json({ ok: false, message }, { status, headers });
}

/** Refuse the pictures, naming the limit that was passed, so the dialog can say it in its own language. */
function refusePictures(status: number, problem: FeedbackPictureProblem): NextResponse {
  return NextResponse.json({ ok: false, message: FEEDBACK_FILES_MESSAGES[problem], problem }, { status });
}

/** The declared body length, or `null` when there is none or it is not a whole number of bytes. */
function declaredLength(request: NextRequest): number | null {
  const raw = request.headers.get("content-length")?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  return Number(raw);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!feedbackEnabled()) return refuse(403, "This installation does not take reports.");

  const declared = declaredLength(request);
  if (declared === null) return refuse(411, "Send the report with its length (Content-Length).");
  if (declared > MAX_FEEDBACK_REQUEST_BYTES) return refusePictures(413, "together_too_large");

  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.user.id ?? null;

  if (!userId && !request.headers.has(FEEDBACK_SHARED_PAGE_HEADER)) {
    return refuse(401, "Sign in to send a report from here.");
  }

  const limited = await (userId
    ? countSignedInFeedback(userId)
    : rateLimit(`feedback:address:${clientAddress(request.headers)}`, ANONYMOUS_PER_ADDRESS, FEEDBACK_WINDOW_MS));
  const flooded =
    !userId && limited.ok && !(await rateLimit("feedback:anonymous", ANONYMOUS_TOTAL, FEEDBACK_WINDOW_MS)).ok;
  if (!limited.ok || flooded) {
    return refuse(429, "Too many reports. Try again later.", {
      "Retry-After": String(limited.retryAfter || 60),
    });
  }

  const read = await readBoundedBody(request.body, declared);
  if (!read.ok) return refusePictures(413, "together_too_large");

  let body: unknown;
  let files: File[] = [];
  const contentType = request.headers.get("content-type") ?? "";
  const multipart = contentType.toLowerCase().startsWith("multipart/form-data");
  try {
    if (multipart) {
      // The bytes already read, handed to the platform's own multipart parser.
      const form = await new Response(read.bytes, { headers: { "content-type": contentType } }).formData();
      const report = form.get("report");
      body = typeof report === "string" ? JSON.parse(report) : null;
      files = form.getAll("file").filter((value): value is File => value instanceof File);
    } else {
      body = JSON.parse(new TextDecoder().decode(read.bytes));
    }
  } catch {
    return refuse(400, "Send the report as JSON, or as a form with the report in `report`.");
  }
  const parsed = parseFeedbackSubmission(body);
  if (!parsed.ok) return refuse(400, parsed.message);
  const counted = checkFeedbackFiles(files);
  if (!counted.ok) {
    const tooLarge = counted.problem === "too_large" || counted.problem === "together_too_large";
    return refusePictures(tooLarge ? 413 : 400, counted.problem);
  }

  if (!userId && !parsed.submission.sharedPage) {
    return refuse(401, "Sign in to send a report from here.");
  }

  // The hidden field a person never sees was filled in: answer as if it had worked, store nothing.
  if (parsed.honeypot) return NextResponse.json({ ok: true });

  // A signed-out report counts only from a link this instance issued (#3342): the token in the page's
  // address is looked up before anything is stored. Only the lookup reads it; the stored route keeps
  // `[token]` in its place.
  if (!userId) {
    const sharedPage = parsed.submission.sharedPage;
    const token = parsed.shareToken;
    if (!sharedPage || !token || !(await isIssuedSharedPageToken(sharedPage, token))) {
      return refuse(401, "Sign in to send a report from here.");
    }
  }

  try {
    const inputs = await Promise.all(
      files.map(async (file) => ({ name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }))
    );
    const { id } = await sendFeedbackReport({ userId }, parsed.submission, inputs);
    // Somebody signed in can follow it, so they are told which it is (#3640). A visitor cannot, and gets the
    // number to name it by, which opens nothing (#3687).
    const number = feedbackNumber(id);
    return NextResponse.json(userId ? { ok: true, id, number } : { ok: true, number });
  } catch (error) {
    if (error instanceof FeedbackAttachmentError) return refuse(422, error.message);
    logError("[feedback] could not store a report", error);
    return refuse(500, "The report could not be stored. Try again in a moment.");
  }
}
