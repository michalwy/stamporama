import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { listResponse, type ListResponse } from "@/lib/agent-api/list";
import { agentOwnReportRow } from "@/lib/agent-api/my-feedback-reads";
import { listOwnFeedbackReports, type OwnFeedbackReport } from "@/lib/feedback";
import { feedbackEnabled } from "@/lib/feedback-setting";

// The signed-in person's own reports, for *My feedback* (#3640). They are the person's and not a
// collection's, so the address names none. Each reads as `list_my_feedback` tells it, and says besides
// whether an assistant sent it.

const PAGE_SIZE = 50;

const row = (report: OwnFeedbackReport) => ({ ...agentOwnReportRow(report), byAssistant: report.source === "mcp" });

export type MyFeedbackRow = ReturnType<typeof row>;
export type MyFeedbackPage = ListResponse<MyFeedbackRow>;

export async function GET(request: NextRequest) {
  if (!feedbackEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const cursor = request.nextUrl.searchParams.get("cursor") ?? "0";
  if (!/^\d{1,9}$/.test(cursor)) return NextResponse.json({ error: "Bad cursor" }, { status: 400 });
  const window = { limit: PAGE_SIZE, offset: Number(cursor) };
  const { reports, total } = await listOwnFeedbackReports(session.user.id, window);
  return NextResponse.json(listResponse(reports.map(row), total, window) satisfies MyFeedbackPage);
}
