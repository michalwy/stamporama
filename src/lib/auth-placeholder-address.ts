// The address of an account that has none (#3479; ADR-0096 decision 3).
//
// With an external provider an address can pass from one person to another. When its new holder signs
// in, the row that still has it is out of date, and `user.email` is unique, so that row gets a
// placeholder until its own person signs in again. `.invalid` can never be an address (RFC 2606), and
// nothing is sent to one: mail for such an account fails, and says why.
//
// Pure: no database.

const PLACEHOLDER_HOST = "no-address.invalid";

/** The placeholder of one account, different for each because the column is unique. */
export function placeholderAddress(userId: string): string {
  return `${userId.toLowerCase()}@${PLACEHOLDER_HOST}`;
}

export function isPlaceholderAddress(address: string): boolean {
  return address.toLowerCase().endsWith(`@${PLACEHOLDER_HOST}`);
}

/** What mail for such an account says instead of going out. */
export const NO_ADDRESS_MESSAGE =
  "Your account has no email address here at the moment: the one it had now belongs to another account. Sign out and in again to bring your current one.";
