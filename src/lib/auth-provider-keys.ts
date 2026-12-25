import "server-only";
import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { discoveryAddress, type ExternalProvider } from "./auth-source";
import { LoggableError } from "./platform/error-text";

// What the external provider signed, checked with its public keys: grants (#3480) and access tokens
// (#3481). ID tokens are the sign-in library's, which does the same with the same figures.
//
// **How long the keys are kept is a rule of ADR-0096 (decision 2)**: ten minutes at most, never longer even
// when the provider does not answer, so that a key it withdraws is refused within that time; and a key
// id that is not among them has them read once more, but not again within half a minute, so that
// strangers' tokens cannot make the app ask at every request.

const KEPT_MS = 10 * 60_000;
const NOT_AGAIN_WITHIN_MS = 30_000;
const ANSWER_WITHIN_MS = 5_000;

/** What the provider may sign with. Never a shared secret, and never nothing. */
const ALGORITHMS = ["RS256", "PS256", "ES256", "EdDSA"];

/** How far the provider's clock and this one may differ. */
export const CLOCK_DIFFERENCE_SECONDS = 60;

/** What was wrong with a token is that it has ended, or anything else. */
export type Verified = { readonly ok: true; readonly claims: JWTPayload } | { readonly ok: false; readonly ended: boolean };

/**
 * Check a token's signature, header `typ`, issuer, audience and times. What its other claims have to
 * be is the caller's. Throws {@link ProviderKeysError} when the keys cannot be had.
 */
export async function verifySigned(
  provider: ExternalProvider,
  token: string,
  { type, audience }: { readonly type: string; readonly audience: string | string[] }
): Promise<Verified> {
  try {
    const { payload } = await jwtVerify(token, await providerKeys(provider), {
      typ: type,
      issuer: provider.issuer,
      audience,
      algorithms: ALGORITHMS,
      clockTolerance: CLOCK_DIFFERENCE_SECONDS,
      requiredClaims: ["sub", "iat", "exp"],
      // Beside a limit nothing reaches, this refuses one that is issued in the future.
      maxTokenAge: "1 day",
    });
    return { ok: true, claims: payload };
  } catch (error) {
    if (error instanceof errors.JWTExpired) return { ok: false, ended: error.claim === "exp" };
    if (ABOUT_THE_TOKEN.some((kind) => error instanceof kind)) return { ok: false, ended: false };
    throw error instanceof ProviderKeysError ? error : new ProviderKeysError("they could not be fetched", { cause: error });
  }
}

/** Of the library's errors, those that say something about the token. The others are about the keys. */
const ABOUT_THE_TOKEN = [
  errors.JWTClaimValidationFailed,
  errors.JWTInvalid,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
  errors.JWKSNoMatchingKey,
  // It names no key, and more than one would fit.
  errors.JWKSMultipleMatchingKeys,
];

/** The provider's keys cannot be had, so nothing can be said about what it signed. */
export class ProviderKeysError extends LoggableError {
  constructor(reason: string, options?: ErrorOptions) {
    super(`the external provider's keys cannot be read: ${reason}`, options);
    this.name = "ProviderKeysError";
  }
}

let known: { readonly issuer: string; readonly keys: JWTVerifyGetKey } | null = null;

/** The keys, by the address the provider's description names. That is read once and stays. */
async function providerKeys(provider: ExternalProvider): Promise<JWTVerifyGetKey> {
  if (known?.issuer !== provider.issuer) {
    const keys = createRemoteJWKSet(await keysAddress(provider), {
      cacheMaxAge: KEPT_MS,
      cooldownDuration: NOT_AGAIN_WITHIN_MS,
      timeoutDuration: ANSWER_WITHIN_MS,
    });
    known = { issuer: provider.issuer, keys };
  }
  return known.keys;
}

async function keysAddress(provider: ExternalProvider): Promise<URL> {
  let described: { issuer?: unknown; jwks_uri?: unknown } | null;
  try {
    const response = await fetch(discoveryAddress(provider.issuer), { signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
    described = response.ok ? await response.json() : null;
  } catch {
    described = null;
  }
  if (!described) throw new ProviderKeysError("it does not describe itself");
  if (described.issuer !== provider.issuer) throw new ProviderKeysError("it calls itself something else");
  const address = typeof described.jwks_uri === "string" ? URL.parse(described.jwks_uri) : null;
  if (!address) throw new ProviderKeysError("it names no address for them");
  return address;
}
