import "server-only";
import { clientAddress, type RateLimitResult } from "./rate-limit";
import { rateLimit, rateLimitLeft } from "./rate-limit-store";

// How a surface that takes a credential is limited (#3524, #3528): `/api/mcp` and `/api/v1`. The calls
// of a valid credential are its person's, whatever address or token they come with, because many
// people's calls can arrive from one address. Only calls without one are the address's.
//
// The surface asks in this order: `addressLeft` before it looks at the credential, then `countPerson`
// or `countAddress` once it has. A call whose credential could not be checked is counted by neither.
// The figures are `endpoint-rate-limits.ts`.

/** How many calls a window allows. */
export interface CallAllowance {
  readonly limit: number;
  readonly windowMs: number;
}

export interface CredentialCalls {
  /** Whether the address may still send a call without a valid credential. Counts nothing. */
  addressLeft(): Promise<RateLimitResult>;
  /** Count a call without a valid credential. */
  countAddress(): Promise<RateLimitResult>;
  /** Count a call of this person's. */
  countPerson(ownerId: string): Promise<RateLimitResult>;
}

/** The counts one request to `surface` belongs to. Each surface has its own. */
export function credentialCalls(
  surface: "mcp" | "api",
  headers: Headers,
  allowed: { readonly person: CallAllowance; readonly address: CallAllowance }
): CredentialCalls {
  const addressKey = `${surface}:address:${clientAddress(headers)}`;
  const { person, address } = allowed;
  return {
    addressLeft: () => rateLimitLeft(addressKey, address.limit),
    countAddress: () => rateLimit(addressKey, address.limit, address.windowMs),
    countPerson: (ownerId) => rateLimit(`${surface}:person:${ownerId}`, person.limit, person.windowMs),
  };
}
