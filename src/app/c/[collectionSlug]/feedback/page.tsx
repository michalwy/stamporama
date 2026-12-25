import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { Screen } from "@/app/screen";
import { auth } from "@/lib/auth";
import { externalProvider } from "@/lib/auth-source";
import { getFeedbackMailSetting } from "@/lib/feedback-news";
import { collectionFeedbackAdds } from "@/lib/feedback-server-adds";
import { feedbackEnabled } from "@/lib/feedback-setting";
import { getCollectionBySlug } from "@/lib/shell/collection-access";
import { signInPath } from "@/lib/sign-in-redirect";
import { MyFeedbackList } from "./my-feedback-list";

export const metadata = { title: "My feedback" };

/** The person's own reports about the app (#3640). They belong to the person and not to the collection, so
 *  it is the same list in each of their collections. */
export default async function MyFeedbackPage({ params }: { params: Promise<{ collectionSlug: string }> }) {
  if (!feedbackEnabled()) notFound();
  const { collectionSlug } = await params;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  const collection = await getCollectionBySlug(session.user.id, collectionSlug);
  if (!collection) notFound();

  return (
    <Screen>
      <MyFeedbackList
        adds={collectionFeedbackAdds(session.user, { name: collection.name, slug: collectionSlug })}
        // A provider's accounts may be used in several installations, each with its own reports.
        sentFromHere={externalProvider() !== null}
        mail={await getFeedbackMailSetting(session.user.id)}
      />
    </Screen>
  );
}
