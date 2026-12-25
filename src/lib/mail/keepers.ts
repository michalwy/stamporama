import "server-only";
import type { MailType } from "./attempt-rules";
import type { QueuedMail } from "./messages";

/**
 * Who answers for the mails of a type between queuing and sending (#3643). A mail can wait for an hour of retries,
 * and what it says may no longer be so; and the feature that queued it may keep what became of it. The feature
 * is above this module, so it is not called by name: whatever starts the background work says who it is
 * (`instrumentation-node.ts`). The auction reminder has none: it goes as it was queued.
 */
export interface MailKeeper {
  /**
   * Whether the message goes to the provider now. False: **the keeper has taken it out of the queue**, in the
   * transaction that settled it.
   */
  mayGo(mail: QueuedMail, now: Date): Promise<boolean>;
  /** It was sent, or given up on, and its row says so. Never throws: the mail has gone out by now. */
  ended(mail: QueuedMail, now: Date): Promise<void>;
}

const globalForKeepers = globalThis as unknown as { mailKeepers?: Partial<Record<string, MailKeeper>> };

export function setMailKeeper(type: MailType, keeper: MailKeeper): void {
  (globalForKeepers.mailKeepers ??= {})[type] = keeper;
}

export function keeperOf(type: string | null): MailKeeper | undefined {
  return type === null ? undefined : globalForKeepers.mailKeepers?.[type];
}
