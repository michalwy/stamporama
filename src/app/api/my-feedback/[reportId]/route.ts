import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { agentOwnReportDetail } from "@/lib/agent-api/my-feedback-reads";
import { getOwnFeedbackReport, type OwnFeedbackReportDetail } from "@/lib/feedback";
import { feedbackEnabled } from "@/lib/feedback-setting";

// One of the signed-in person's own reports, with its conversation, for its page in *My feedback*
// (#3640). Another person's is answered as one that is not there.

const detail = (report: OwnFeedbackReportDetail) => ({
  ...agentOwnReportDetail(report, new Date()),
  byAssistant: report.source === "mcp",
});

export type MyFeedbackReport = ReturnType<typeof detail>;

export async function GET(_request: NextRequest, { params }: { params: Promise<{ reportId: string }> }) {
  if (!feedbackEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { reportId } = await params;
  const report = await getOwnFeedbackReport(session.user.id, reportId);
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(detail(report));
}
