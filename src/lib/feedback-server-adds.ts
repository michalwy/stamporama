import "server-only";
import { headers } from "next/headers";
import { auth } from "./auth";
import type { FeedbackServerAdds } from "./feedback-sent-along";
import { getAppVersion } from "./version";

/** What the server adds to a report sent from inside a collection, by the person who is in it. */
export function collectionFeedbackAdds(
  person: { name: string; email: string },
  collection: { name: string; slug: string }
): FeedbackServerAdds {
  return {
    account: { name: person.name, email: person.email },
    collection: { name: collection.name, slug: collection.slug },
    appVersion: getAppVersion(),
  };
}

/**
 * What the server would add to a report sent from the shared page being drawn (#3642). `POST
 * /api/feedback` records the account of whoever is signed in in that browser there too, so the page asks
 * the same question for the dialog to say so.
 */
export async function sharedPageFeedbackAdds(): Promise<FeedbackServerAdds> {
  // A buyer's page is not lost because a session could not be read.
  const session = await auth.api.getSession({ headers: await headers() }).catch(() => null);
  return {
    account: session ? { name: session.user.name, email: session.user.email } : null,
    collection: null,
    appVersion: getAppVersion(),
  };
}
