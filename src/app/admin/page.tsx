import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { externalProvider } from "@/lib/auth-source";
import { allCollectionsHref } from "@/lib/desk-collection";
import { signInPath } from "@/lib/sign-in-redirect";
import { getAdminOverview, getAdminStorage, isAdmin } from "@/lib/admin";
import { ThemeToggle } from "@/components/theme-toggle";
import SignOutButton from "../collections/sign-out-button";
import { listFeedbackReports } from "@/lib/feedback";
import { feedbackNumber, parseFeedbackNumber } from "@/lib/feedback-number";
import { feedbackEnabled } from "@/lib/feedback-setting";
import { accountClosing, type Closing } from "@/lib/shell/closing-rules";
import { AdminPanel, type PanelClosing } from "./admin-panel";
import { BrowserErrorMarker } from "../browser-error-marker";
import { FeedbackSection } from "./feedback-section";
import { JobTimingSection } from "./job-timing-section";
import { getJobsNow, getJobTimingSummary } from "@/lib/admin-job-timing";

export const metadata = { title: "Admin" };

/** How many reports the panel shows, newest first. */
const FEEDBACK_SHOWN = 200;

/** The same, as it travels to the browser. */
function panelClosing(closing: Closing | null): PanelClosing | null {
  return closing && { ...closing, deletedFrom: closing.deletedFrom.toISOString() };
}

// The administrator's panel (#2719): instance-level, outside any collection. Anyone who is not an
// administrator gets a 404 rather than a refusal — the panel's existence is nobody else's business.
export default async function AdminPage({ searchParams }: { searchParams: Promise<{ number?: string | string[] }> }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  if (!(await isAdmin(session.user.id))) notFound();

  const overview = await getAdminOverview(session.user.id);
  // Not awaited (#2731): measuring walks every stored file and takes seconds, so the panel is drawn
  // from the database first and the figures stream in when the measurement ends.
  const storage = getAdminStorage(session.user.id);
  // The newest reports, every status (#2720). The panel narrows them itself; an agent that wants
  // the rest pages through `list_feedback`. None where the installation takes no feedback (#3477);
  // what is stored stays, and is listed again when it does. A number (#3687) is looked for among all of them.
  const { number: typed } = await searchParams;
  const searched = (typeof typed === "string" && typed.trim()) || null;
  const number = searched === null ? undefined : parseFeedbackNumber(searched);
  const feedback = !feedbackEnabled()
    ? null
    : number === null
      ? { reports: [], total: 0 }
      : await listFeedbackReports(session.user.id, { number, limit: FEEDBACK_SHOWN, offset: 0 });
  // Background job timing (#3315): the database's figures, read when the page is opened.
  const [jobTiming, jobsNow] = await Promise.all([getJobTimingSummary(session.user.id), getJobsNow(session.user.id)]);

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "var(--color-bg-page)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <BrowserErrorMarker />
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0.75rem 2rem",
          borderBottom: "1px solid var(--color-border)",
          background: "var(--color-bg-elevated)",
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", gap: "1rem" }}>
          <span style={{ fontWeight: 600, fontSize: "1rem", color: "var(--color-text-primary)" }}>
            Stamporama · Admin
          </span>
          <Link href={allCollectionsHref(externalProvider())} style={{ fontSize: "0.875rem", color: "var(--color-accent)" }}>
            Your collections
          </Link>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          <ThemeToggle />
          <SignOutButton accountUrl={externalProvider()?.accountUrl ?? null} />
        </div>
      </header>
      <main style={{ flex: 1, padding: "2rem", width: "100%", boxSizing: "border-box" }}>
        <AdminPanel
          currentUserId={session.user.id}
          registration={overview.registration}
          storage={storage}
          accounts={overview.accounts.map((account) => ({
            ...account,
            createdAt: account.createdAt.toISOString(),
            closing: panelClosing(account.closing),
            collections: account.collections.map((collection) => ({
              ...collection,
              createdAt: collection.createdAt.toISOString(),
              closing: panelClosing(collection.closing),
            })),
          }))}
        >
          {feedback && (
            <FeedbackSection
              key={searched}
              searched={searched}
              total={feedback.total}
              reports={feedback.reports.map((report) => ({
                ...report,
                number: feedbackNumber(report.id),
                createdAt: report.createdAt.toISOString(),
                updatedAt: report.updatedAt.toISOString(),
                closedAt: report.closedAt?.toISOString() ?? null,
                fixCommittedAt: report.fixCommittedAt?.toISOString() ?? null,
                doneAt: report.doneAt?.toISOString() ?? null,
                user: report.user && {
                  name: report.user.name,
                  email: report.user.email,
                  closing: panelClosing(accountClosing(report.user)),
                },
                comments: report.comments.map((comment) => ({ ...comment, createdAt: comment.createdAt.toISOString() })),
              }))}
            />
          )}
          <JobTimingSection summary={jobTiming} now={jobsNow} />
        </AdminPanel>
      </main>
    </div>
  );
}
