// Who an installation with an external provider lets in (#3479; ADR-0096 decision 4), as rules that
// need no database. `auth-admission.ts` finds out what they ask.
//
// The provider says who somebody is, never what they may do. So being signed in there is not enough:
// a person needs a **ground** here, and there are two. They own a collection, or they bring a valid
// grant to create one (#3480). An address the provider does not report as verified is refused before
// either is looked at, and before that somebody whose account here is deleted (#3485): they are known, so
// they are not a new person, and nothing they bring opens it again.

import { GRANT_REFUSAL_REASONS, type GrantRefusal } from "./auth-grant-rules";

/** What the provider reports about the person arriving, from a token that has been verified. */
export interface Arrival {
  readonly issuer: string;
  readonly subject: string;
  /** Lower-case; `null` when the provider named none. */
  readonly email: string | null;
  readonly emailVerified: boolean;
}

/** `grant-…` is somebody without a collection whose grant to create one is no good, and why. */
export type AdmissionRefusal = "account-deleted" | "address-not-verified" | "no-collection" | `grant-${GrantRefusal}`;

export type Admission =
  | { readonly admitted: true; readonly ground: "collection" | "grant" }
  | { readonly admitted: false; readonly reason: AdmissionRefusal };

/** The rule itself. */
export function decideAdmission(facts: {
  readonly arrival: Pick<Arrival, "email" | "emailVerified">;
  readonly accountDeleted: boolean;
  readonly ownsCollection: boolean;
  /** The grant they bring: good, no good for this reason, or `null` for none. */
  readonly grant: "good" | GrantRefusal | null;
}): Admission {
  if (facts.accountDeleted) return { admitted: false, reason: "account-deleted" };
  if (!facts.arrival.emailVerified || !facts.arrival.email) {
    return { admitted: false, reason: "address-not-verified" };
  }
  if (facts.ownsCollection) return { admitted: true, ground: "collection" };
  if (facts.grant === "good") return { admitted: true, ground: "grant" };
  return { admitted: false, reason: facts.grant ? `grant-${facts.grant}` : "no-collection" };
}

const REFUSALS: readonly AdmissionRefusal[] = [
  "account-deleted",
  "address-not-verified",
  "no-collection",
  ...GRANT_REFUSAL_REASONS.map((reason) => `grant-${reason}` as const),
];

/** What a refusal is called in the address of the page that explains it. */
export function refusalCode(refusal: AdmissionRefusal): string {
  return refusal.replaceAll("-", "_");
}

/**
 * Which of its texts the refusal page shows. Whatever else the sign-in library reports, or a stranger
 * types into the address, is a sign-in that did not complete.
 */
export function refusalFor(code: string | null | undefined): AdmissionRefusal | "not-completed" {
  return REFUSALS.find((refusal) => refusalCode(refusal) === code) ?? "not-completed";
}
