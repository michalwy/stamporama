import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { Screen } from "@/app/screen";
import { auth } from "@/lib/auth";
import { getOwnFeedbackReport } from "@/lib/feedback";
import { collectionFeedbackAdds } from "@/lib/feedback-server-adds";
import { feedbackEnabled } from "@/lib/feedback-setting";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { signInPath } from "@/lib/sign-in-redirect";
import { MyFeedbackReport } from "../my-feedback-report";

export const metadata = { title: "My feedback" };

/** One of the person's own reports (#3640). The panel reads it itself, since its times are told in the
 *  browser's zone; here it is only checked that there is one, and another person's is not. */
export default async function MyFeedbackReportPage({
  params,
}: {
  params: Promise<{ collectionSlug: string; reportId: string }>;
}) {
  if (!feedbackEnabled()) notFound();
  const { collectionSlug, reportId } = await params;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();
  if (!(await getOwnFeedbackReport(session.user.id, reportId))) notFound();

  return (
    <Screen>
      <MyFeedbackReport
        reportId={reportId}
        adds={collectionFeedbackAdds(session.user, { name: collection.name, slug: collectionSlug })}
      />
    </Screen>
  );
}
