import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Contacts, moved to the handles in #3469: their list and page, joining two of them, what was said with one
// and the files kept with it, and the words a buyer is invited with.
runsAsTheRestrictedRole("contacts", [
  "agent-api-contact-merge.test.ts",
  "agent-api-contact-writes.test.ts",
  "agent-api-contacts.test.ts",
  "buyer-invitation-templates.test.ts",
  "contact-merge.test.ts",
  "contact-page.test.ts",
  "contact-page-trades.test.ts",
  "contacts-domain.test.ts",
  "conversation-attachments.test.ts",
  "conversation-log.test.ts",
]);
