// Who an installation with an external provider lets in (#3479; ADR-0096 decision 4), as rules that
// need no database. `auth-admission.ts` finds out what they ask.
//
// The provider says who somebody is, never what they may do. So being signed in there is not enough:
// a person needs a **ground** here, and there are two. They own a collection, or they bring a valid
// grant to create one (#3480). An address the provider does not report as verified is refused before
// either is looked at.

/** What the provider reports about the person arriving, from a token that has been verified. */
export interface Arrival {
  readonly issuer: string;
  readonly subject: string;
  /** Lower-case; `null` when the provider named none. */
  readonly email: string | null;
  readonly emailVerified: boolean;
}

export type AdmissionRefusal = "address-not-verified" | "no-collection";

export type Admission =
  | { readonly admitted: true; readonly ground: "collection" | "grant" }
  | { readonly admitted: false; readonly reason: AdmissionRefusal };

/** The rule itself. */
export function decideAdmission(facts: {
  readonly arrival: Pick<Arrival, "email" | "emailVerified">;
  readonly ownsCollection: boolean;
  readonly bringsGrant: boolean;
}): Admission {
  if (!facts.arrival.emailVerified || !facts.arrival.email) {
    return { admitted: false, reason: "address-not-verified" };
  }
  if (facts.ownsCollection) return { admitted: true, ground: "collection" };
  if (facts.bringsGrant) return { admitted: true, ground: "grant" };
  return { admitted: false, reason: "no-collection" };
}

/** What a refusal is called in the address of the page that explains it. */
export const REFUSAL_CODES: Readonly<Record<AdmissionRefusal, string>> = {
  "address-not-verified": "address_not_verified",
  "no-collection": "no_collection",
};

/**
 * Which of its three texts the refusal page shows. Whatever else the sign-in library reports, or a
 * stranger types into the address, is a sign-in that did not complete.
 */
export function refusalFor(code: string | null | undefined): AdmissionRefusal | "not-completed" {
  if (code === REFUSAL_CODES["address-not-verified"]) return "address-not-verified";
  if (code === REFUSAL_CODES["no-collection"]) return "no-collection";
  return "not-completed";
}
