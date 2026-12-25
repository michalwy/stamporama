// What rides along with a feedback report, with its values, as the dialog shows it on request (#3642).
// Pure: the dialog draws it and `pnpm test:unit` holds it.
//
// **It shows what will be stored**: the browser's fields go through `readFeedbackContext`, the reading the
// server stores by, so a value is trimmed as the server trims it and a shared page's address has no token.
// A field added to `FeedbackContext` or to what `createFeedbackReport` adds does not compile here until it
// has a row, and `tests/integration/feedback.test.ts` compares the rows with a stored report.

import { readFeedbackContext, type FeedbackContext } from "./feedback-rules";

/** Where the dialog is open: inside a collection, or on a page shared with a customer. */
export type FeedbackPlace = "app" | "shared";

/** What the server adds to a report by itself, handed to the dialog so it can be shown. */
export interface FeedbackServerAdds {
  /** The account signed in in this browser, on a shared page too, or null for a visitor. */
  account: { name: string; email: string } | null;
  /** The collection the dialog is open in; null on a shared page, whose report names none. */
  collection: { name: string; slug: string } | null;
  appVersion: string;
}

export type SentAlongField = keyof FeedbackContext | "account" | "collection" | "source" | "appVersion" | "pictures";

export interface SentAlongRow {
  field: SentAlongField;
  /** Null when there is nothing of this kind to send. */
  value: string | null;
}

/** Every field that goes with a report beside the words typed. An account or a collection that does not
 *  go with it has no row, so a visitor is told of neither. */
export function sentAlong(
  place: FeedbackPlace,
  adds: FeedbackServerAdds,
  context: FeedbackContext,
  pictures: readonly string[]
): SentAlongRow[] {
  const { sharedPage, ...browser } = readFeedbackContext(context);
  const values: Record<SentAlongField, string | null | undefined> = {
    account: adds.account ? `${adds.account.name} <${adds.account.email}>` : undefined,
    collection: adds.collection?.name,
    source: sharedPage ? `${place} (${sharedPage})` : place,
    route: browser.route,
    appVersion: adds.appVersion,
    userAgent: browser.userAgent,
    viewport: browser.viewport,
    language: browser.language,
    timeZone: browser.timeZone,
    theme: browser.theme,
    recentErrors: browser.recentErrors,
    pictures: pictures.length > 0 ? pictures.join("\n") : null,
  };
  return (Object.keys(values) as SentAlongField[]).flatMap((field) => {
    const value = values[field];
    return value === undefined ? [] : [{ field, value }];
  });
}
