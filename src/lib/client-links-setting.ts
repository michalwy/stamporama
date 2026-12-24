// The address of the links sent to clients (#3632): a sale's copy choice, a proposal, an exchange, an
// offer's specification, a Facebook post's preview.
//
// Without the setting a link is made from the address the collector has open, which is right for most
// installations. It is for one that clients reach at another address than the collector does. What
// stands in front of the app passes that address on to it; the pages are the same ones, and a link
// sent earlier with the other address keeps working.
//
// It is the installation's configuration, read from the environment. Pure, so the unit suite can hold
// it; read per call, on the server only — a component in the browser is handed the answer.

export const CLIENT_LINKS_SETTING = "STAMPORAMA_CLIENT_LINKS_URL";

type Env = Record<string, string | undefined>;

/** The origin of an address that names a host and nothing more, `https://links.example.com`; else null. */
function originOf(value: string): string | null {
  const url = URL.parse(value);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
  return url.origin;
}

/** What a client link starts with, or null for the address the collector has open. A wrong value counts as unset. */
export function clientLinksOrigin(env: Env = process.env): string | null {
  const value = env[CLIENT_LINKS_SETTING]?.trim();
  return value ? originOf(value) : null;
}

/** What to say in the log about a value that is not used, or null. The value is not repeated: it may carry a password. */
export function clientLinksProblem(env: Env = process.env): string | null {
  if (!env[CLIENT_LINKS_SETTING]?.trim() || clientLinksOrigin(env)) return null;
  return `${CLIENT_LINKS_SETTING} is not used: it must be an address like https://links.example.com, with no path. Client links are made from the address you open the app at.`;
}
