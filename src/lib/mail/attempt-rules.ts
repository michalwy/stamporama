/**
 * What one line about an attempt to send a mail may say (#3628; ADR-0060). Pure, for the unit suite.
 *
 * **A line does not name the recipient**: no address, name, account, language, subject, text or link, no
 * identifier of the message or of the provider's, not the provider's own words, and no hash of any of them.
 */

/** Every type of mail the app sends. A new one is a word here: small letters, digits and hyphens, which is all
 * the table takes. */
export const MAIL_TYPES = ["auction-reminder", "test-message", "feedback-news"] as const;
export type MailType = (typeof MAIL_TYPES)[number];

/** The type of a queued message that does not say its own: one queued before messages had a type, or by a
 * release from before that. The reminder was the only mail that was ever queued then. */
export const TYPE_OF_A_MESSAGE_WITHOUT_ONE: MailType = "auction-reminder";

/** The mail that lets every other go first (#3643). */
export const LAST_IN_LINE: MailType = "feedback-news";

/**
 * Why the provider did not take a mail. `limit-day` and `limit-month`: the account's allowance is used up.
 * `refused`: everything else it answers, too many calls at once included. `no-answer`: none came, so the mail
 * may have gone out all the same.
 */
export const MAIL_FAILURES = ["limit-day", "limit-month", "refused", "no-answer"] as const;
export type MailFailure = (typeof MAIL_FAILURES)[number];

/** Lines are kept this long and then deleted (the owner, 2026-12-24). */
export const MAIL_ATTEMPT_RETENTION_DAYS = 30;
export const MAIL_ATTEMPT_RETENTION_MS = MAIL_ATTEMPT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

const MINUTE_MS = 60_000;

/** `at` without its seconds: a line says the minute and no more. */
export function toTheMinute(at: Date): Date {
  return new Date(Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS);
}
