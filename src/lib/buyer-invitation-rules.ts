// The message that invites a buyer to the copy-choice page (#2919, #2926) — pure, no Prisma and no
// `server-only`, because Settings' editor and *Ask the buyer* are client components and both need it.
//
// **Whose words.** The collector's own text for the language, set in Settings → Buyer messages (the
// owner, 2026-12-09, #2926), else the built-in one of #2919 (`SaleShareLabels.invitationMessage`). A
// language the copy-choice page has no words in is written in English — the page itself opens in
// English for it — so it takes the English text, the collector's if there is one.
//
// **Placeholders.** `{link}`, `{expires}` and `{buyer}`; a token that is not one stays as typed, the
// rule of every template here. A placeholder with nothing to say — a link with no expiry, a sale with
// no buyer contact — is empty, as in the post-sale message (#1692).

import {
  isKnownTemplateToken,
  resolveTemplateToken,
  TEMPLATE_TOKEN,
  templateTokens,
} from "./template-amount";
import { normalizeLanguage } from "./languages";
import { SALE_SHARE_LANGUAGES, saleShareLabelLanguage, saleShareLabels } from "./sale-share-labels";

/** One placeholder an invitation may carry, with the label and example Settings shows. */
export interface BuyerInvitationPlaceholder {
  token: string;
  label: string;
  example: string;
}

export const BUYER_INVITATION_PLACEHOLDERS: readonly BuyerInvitationPlaceholder[] = [
  { token: "{link}", label: "The copy-choice page's address", example: "https://…/s/stmps_…" },
  { token: "{expires}", label: "When the link expires, in the buyer's language; empty without one", example: "10 December 2026, 15:00" },
  { token: "{buyer}", label: "Buyer's name; empty without one", example: "Jan Kowalski" },
];

/** The longest invitation the collector may save: a private message, not a letter. Colnect's own
 *  message limit is far above it. */
export const BUYER_INVITATION_MAX_LENGTH = 4000;

/** The collector's own texts, by language code. A language missing here reads the built-in text. */
export type BuyerInvitationTemplates = Readonly<Record<string, string>>;

/** The built-in invitation in a language — English where the page has no words in it. */
export function builtInBuyerInvitation(language: string | null | undefined): string {
  return saleShareLabels(language).invitationMessage;
}

/** Whether `language` is one an invitation can be saved for: a language the copy-choice page has
 *  words in. */
export function isBuyerInvitationLanguage(language: string | null | undefined): boolean {
  const code = normalizeLanguage(language);
  return code !== null && SALE_SHARE_LANGUAGES.includes(code);
}

/** The template an invitation in `language` is written from: the collector's for the language the
 *  page is written in, else the built-in one. */
export function buyerInvitationTemplate(
  templates: BuyerInvitationTemplates,
  language: string | null | undefined
): string {
  const code = saleShareLabelLanguage(language);
  const own = Object.hasOwn(templates, code) ? templates[code].trim() : "";
  return own !== "" ? own : builtInBuyerInvitation(code);
}

/**
 * The link's expiry as the buyer reads it: the day and the time apart, joined by a comma, the way the
 * page's own countdown writes it (#2910) — in `language`, in `timeZone` (the collector's browser's
 * when left out). Empty for a link without one.
 */
export function formatBuyerInvitationExpiry(
  expiresAt: Date | null,
  language: string | null | undefined,
  timeZone?: string
): string {
  if (!expiresAt) return "";
  const locale = saleShareLabelLanguage(language);
  const zone = timeZone ? { timeZone } : {};
  return `${new Intl.DateTimeFormat(locale, { dateStyle: "long", ...zone }).format(expiresAt)}, ${new Intl.DateTimeFormat(
    locale,
    { timeStyle: "short", ...zone }
  ).format(expiresAt)}`;
}

/** What one invitation is written about. */
export interface BuyerInvitationInput {
  /** The language the dialog has chosen for the page. */
  language: string | null | undefined;
  link: string;
  expiresAt: Date | null;
  buyerName: string | null;
  /** For tests; the collector's browser's zone otherwise. */
  timeZone?: string;
}

/** The invitation, ready to be written into the buyer's message form. */
export function renderBuyerInvitation(templates: BuyerInvitationTemplates, input: BuyerInvitationInput): string {
  const template = buyerInvitationTemplate(templates, input.language);
  const values: Record<string, string> = {
    "{link}": input.link,
    "{expires}": formatBuyerInvitationExpiry(input.expiresAt, input.language, input.timeZone),
    "{buyer}": input.buyerName?.trim() ?? "",
  };
  return template.replace(TEMPLATE_TOKEN, (token) => resolveTemplateToken(token, values) ?? token);
}

/** The tokens a template carries that are not placeholders — named beside the field while it is
 *  typed, so a misspelt `{lnk}` is seen there rather than in the buyer's inbox. */
export function unknownBuyerInvitationPlaceholders(template: string): string[] {
  return templateTokens(template).filter((token) => !isKnownTemplateToken(token, BUYER_INVITATION_PLACEHOLDERS));
}
