// Where a collector gives an agent access and takes it back, as the sentences an agent reads name it.
//
// Every refusal here says what to do next, and "mint one in Settings" is wrong advice in an
// installation whose tokens come from an external provider (#3481; ADR-0096 decision 8). There it is
// the person's account at the provider.
//
// Pure: no Prisma, no `next/server`, no `server-only`.

export const LOCAL_ACCESS_PLACE = "Settings → Assistant & API";

/** `provider` is `null` in an installation that keeps its own accounts. */
export function accessPlace(provider: { readonly accountUrl: string } | null): string {
  return provider ? `the collector's account at ${provider.accountUrl}` : LOCAL_ACCESS_PLACE;
}

/** What a call to `/api/v1` without a good token is told. */
export function apiCredentialSentence(provider: { readonly accountUrl: string } | null): string {
  return provider
    ? `Send an access token for this API as \`Authorization: Bearer …\`. Get one in ${accessPlace(provider)}.`
    : `Send an Assistant token as \`Authorization: Bearer stmpa_…\`. Mint one in ${LOCAL_ACCESS_PLACE}.`;
}

/** What a call to `/api/mcp` without a good token is told. */
export function mcpCredentialSentence(provider: { readonly accountUrl: string } | null): string {
  return provider
    ? `Connect through the sign-in this server's metadata names. What is connected is listed in ${accessPlace(provider)}.`
    : `Connect through this server's OAuth sign-in, or send an Assistant token as \`Authorization: Bearer stmpa_…\`. Mint one in ${LOCAL_ACCESS_PLACE}.`;
}
