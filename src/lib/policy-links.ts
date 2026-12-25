import { isLoopback } from "./auth-source";
import { normalizeLanguage } from "./languages";

// The privacy policy and the terms of use of an installation (#3654).
//
// Whoever runs the app for more people than themselves tells them how personal data is handled, those
// who only open a shared link included. The app holds no such text and writes none: these are two
// addresses, each of which works without the other, and with neither set no page changes.
//
// It is the installation's configuration, read from the environment. Pure, so the unit suite can hold
// it; read per call, on the server only: a component in the browser is handed the links.
//
// **A wrong address stops the process** (`src/instrumentation.ts`). A page that quietly left out the
// policy it was told to show would be found out by nobody.

export const PRIVACY_POLICY_SETTING = "STAMPORAMA_PRIVACY_POLICY_URL";
export const TERMS_SETTING = "STAMPORAMA_TERMS_URL";

/** Where it stands in an address, the language of the page takes its place. */
const LANGUAGE_PLACE = "{language}";

/** One link as a page draws it: its words in the page's language, and where it leads. */
export interface PolicyLink {
  readonly label: string;
  readonly href: string;
}

type Env = Readonly<Record<string, string | undefined>>;

/** The links' words, in every language a page shared by link has words in. */
const LABELS: Record<string, { readonly privacy: string; readonly terms: string }> = {
  cs: { privacy: "Zásady ochrany osobních údajů", terms: "Podmínky použití" },
  da: { privacy: "Privatlivspolitik", terms: "Brugsvilkår" },
  de: { privacy: "Datenschutzerklärung", terms: "Nutzungsbedingungen" },
  en: { privacy: "Privacy policy", terms: "Terms of use" },
  es: { privacy: "Política de privacidad", terms: "Condiciones de uso" },
  fi: { privacy: "Tietosuojaseloste", terms: "Käyttöehdot" },
  fr: { privacy: "Politique de confidentialité", terms: "Conditions d’utilisation" },
  hu: { privacy: "Adatvédelmi tájékoztató", terms: "Felhasználási feltételek" },
  it: { privacy: "Informativa sulla privacy", terms: "Condizioni d’uso" },
  nl: { privacy: "Privacyverklaring", terms: "Gebruiksvoorwaarden" },
  no: { privacy: "Personvernerklæring", terms: "Vilkår for bruk" },
  pl: { privacy: "Polityka prywatności", terms: "Regulamin" },
  pt: { privacy: "Política de privacidade", terms: "Termos de utilização" },
  ro: { privacy: "Politica de confidențialitate", terms: "Termeni de utilizare" },
  ru: { privacy: "Политика конфиденциальности", terms: "Условия использования" },
  sk: { privacy: "Zásady ochrany osobných údajov", terms: "Podmienky používania" },
  sv: { privacy: "Integritetspolicy", terms: "Användarvillkor" },
  uk: { privacy: "Політика конфіденційності", terms: "Умови використання" },
};

/** The codes that can take the place of `{language}`; the documentation of the settings names them. */
export const POLICY_LINK_LANGUAGES: readonly string[] = Object.keys(LABELS);

/** The address for a page in `language`, or null for one no page may link to. */
function addressFor(value: string, language: string): string | null {
  const url = URL.parse(value.replaceAll(LANGUAGE_PLACE, language));
  if (!url) return null;
  const accepted = url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname));
  return accepted ? url.href : null;
}

/**
 * The links for the foot of a page in `language`, the policy first; empty where the installation sets
 * neither. A page in a language that is not one of {@link POLICY_LINK_LANGUAGES} is written in English,
 * and so are its links. The app's own screens are in English and pass nothing.
 */
export function policyLinks(language?: string | null, env: Env = process.env): PolicyLink[] {
  const asked = normalizeLanguage(language);
  const code = asked && Object.hasOwn(LABELS, asked) ? asked : "en";
  const links: PolicyLink[] = [];
  for (const [setting, label] of [
    [PRIVACY_POLICY_SETTING, LABELS[code].privacy],
    [TERMS_SETTING, LABELS[code].terms],
  ]) {
    const value = env[setting]?.trim();
    const href = value ? addressFor(value, code) : null;
    if (href) links.push({ label, href });
  }
  return links;
}

/** Why the app must not start with these settings, or null. The value is not repeated: it may carry a password. */
export function policyLinksProblem(env: Env = process.env): string | null {
  for (const setting of [PRIVACY_POLICY_SETTING, TERMS_SETTING]) {
    const value = env[setting]?.trim();
    if (value && !addressFor(value, "en")) {
      return `${setting} must be an address that starts with https:// (http:// is accepted on a loopback address only), or be left out.`;
    }
  }
  return null;
}
