import type { MailFailure } from "./attempt-rules";

/**
 * The seam every mail provider sits behind (#1372; ADR-0060). Callers hand over a message and learn
 * whether it went; which service carried it, and how, stays on this side.
 */

export interface OutgoingMail {
  to: string;
  subject: string;
  /** Plain text. */
  text: string;
  /**
   * Names this attempt to the provider, so the same attempt repeated after a restart is not sent
   * twice. A provider without such a feature ignores it.
   */
  idempotencyKey?: string;
}

export interface AcceptedMail {
  /** The provider's id for the message. */
  id: string | null;
  /** How much of the day's allowance the provider says is used, where it says so. */
  usedToday?: number | null;
}

export interface MailProvider {
  /** Shown in Settings and in the boot log: "Resend". */
  readonly label: string;
  /** The sender address as configured. */
  readonly from: string;
  /** Resolves once the provider has accepted the message, or throws {@link MailSendError}. */
  send(mail: OutgoingMail): Promise<AcceptedMail>;
}

/**
 * A send the provider refused or could not be reached for. `message` is written for the collector —
 * it is what Settings and the notification show — and carries the provider's own words where it gave
 * any.
 */
export class MailSendError extends Error {
  constructor(
    message: string,
    /** The HTTP status, or null when the provider was never reached. */
    readonly status: number | null,
    /** The reason as a word, and what the provider's answer says of the day's allowance (#3628). */
    { reason, usedToday = null }: { reason?: MailFailure; usedToday?: number | null } = {}
  ) {
    super(message);
    this.name = "MailSendError";
    this.reason = reason ?? (status === null ? "no-answer" : "refused");
    this.usedToday = usedToday;
  }

  readonly reason: MailFailure;
  readonly usedToday: number | null;
}

/** The account the mail is for has no address, so the provider was never asked. */
export class NoAddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoAddressError";
  }
}

/** What a failure says about the attempt, or null when the provider was never asked. An error nobody foresaw
 * came while it was being asked, and then whether the mail went out is not known. */
export function failureOf(err: unknown): { reason: MailFailure; usedToday: number | null } | null {
  if (err instanceof NoAddressError) return null;
  if (err instanceof MailSendError) return { reason: err.reason, usedToday: err.usedToday };
  return { reason: "no-answer", usedToday: null };
}

/** A failure of any kind as the sentence stored on the row and shown to the collector. */
export function mailErrorMessage(err: unknown): string {
  if (err instanceof MailSendError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return "The message could not be sent.";
}
