import type { Metadata } from "next";
import { headers } from "next/headers";
import { Lock } from "lucide-react";
import { clientAddress, rateLimit } from "@/lib/rate-limit";
import { recordShareLinkPageVisit } from "@/lib/share-link-page-visit";
import { verifySaleShareToken } from "@/lib/sale-share";
import { readSaleShareView, type SaleShareLineView } from "@/lib/sale-share-choice";
import { saleShareRefusalMessage } from "@/lib/sale-share-rules";
import {
  fillCount,
  pickSaleShareLanguage,
  SALE_SHARE_LANGUAGES,
  saleShareLabels,
  saleShareLanguageName,
  type SaleShareLabels,
} from "@/lib/sale-share-labels";
import { SALE_SHARE_STYLESHEET } from "./share-styles";
import { LineSetChoice } from "./sale-choice";
import { ChoiceCountdown } from "./choice-countdown";
import { SharedPageFeedback } from "@/app/feedback/report-problem";

// **The buyer's copy choice** (#699; ADR-0013 §7): one question, addressed by a secret link, for
// somebody with no account and no session.
//
// It sits outside `/c/[collectionSlug]` for the reason the partner's page does (#640) — the reader
// has no collection, and the slug would be a second name for something the token already resolves.
// It inherits no collection layout, so there is no sidebar and nothing to navigate into: the only
// thing on this page is the question.
//
// Everything it prints comes from `readSaleShareView`, scoped to the one sale the token names. This
// file resolves a token and lays out what comes back; it asks no questions of its own, so there is
// no query here that could be widened by accident.
//
// **What is not on it** is the point as much as what is. Not the prices — the buyer knows what they
// paid and the seller's costs are nobody else's business — not the other lines of the order, not the
// copies' numbers or where they are filed, and not one other thing in the collection. The page is
// the pictures of the copies it is asking about, and a radio under each.

/** The page's language (#2759): the buyer's own switch (`?lang=`) first, then the one the seller set
 *  on the link, else English. Only a language the page has words in is taken. */
function pageLanguage(asked: string | string[] | undefined, stored: string | null): string {
  return pickSaleShareLanguage(Array.isArray(asked) ? asked[0] : asked, stored);
}

export async function generateMetadata({ params, searchParams }: SharePageProps): Promise<Metadata> {
  const { token } = await params;
  const { lang } = await searchParams;
  // Not touched: the tab title is not a visit. A refused link has no stored language.
  const verified = await verifySaleShareToken(token, { touch: false });
  const language = pageLanguage(lang, verified.ok ? verified.access.language : null);
  return {
    title: saleShareLabels(language).title,
    // A secret link is only secret while nothing publishes it. Crawlers reach pages through referrers
    // and toolbars as well as through links, so the refusal is stated rather than assumed.
    robots: { index: false, follow: false, nocache: true },
  };
}

/** Requests per address per minute. Generous for a buyer reading and reloading one short page, and
 *  far below what walking the token space would need. */
const SHARE_PAGE_LIMIT = 60;
const SHARE_WINDOW_MS = 60_000;

interface SharePageProps {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
}

export default async function SaleSharePage({ params, searchParams }: SharePageProps) {
  const { token } = await params;
  const { lang } = await searchParams;

  const limited = rateLimit(
    `sale-share:${clientAddress(await headers())}`,
    SHARE_PAGE_LIMIT,
    SHARE_WINDOW_MS
  );
  if (!limited.ok) {
    const language = pageLanguage(lang, null);
    return <Refusal labels={saleShareLabels(language)} message={saleShareLabels(language).tooManyRequests} />;
  }

  // Every opening is a visit (#2557), recorded before the link is checked so a replaced or withdrawn
  // link's is too.
  await recordShareLinkPageVisit("sale", token);
  const verified = await verifySaleShareToken(token);
  if (!verified.ok) {
    const refused = pageLanguage(lang, null);
    return (
      <Refusal
        labels={saleShareLabels(refused)}
        message={saleShareRefusalMessage(verified.reason, refused)}
      />
    );
  }

  const language = pageLanguage(lang, verified.access.language);
  const labels = saleShareLabels(language);
  const view = await readSaleShareView(verified.access, language);
  // The token verified against a sale that has gone since. Told the same way a withdrawn link is:
  // the buyer has no way to tell the two apart and nothing they could do differently either.
  if (!view) return <Refusal labels={labels} message={labels.refusalUnknown} />;

  return (
    <>
      <style>{SALE_SHARE_STYLESHEET}</style>
      <main className="ts-page">
        <h1 className="ts-title">{labels.title}</h1>
        <p className="ts-parties">
          {view.platformName}
          {view.orderRef ? ` · ${labels.order} ${view.orderRef}` : ""}
        </p>

        {view.lines.length === 0 ? (
          // Nothing outstanding: either the seller settled every line themselves, or they never had
          // a choice to make. Said plainly, because a blank page reads as a broken link.
          <p className="ts-note">{labels.nothingLeft}</p>
        ) : (
          <>
            {/* The question and the hint, said once for every line (#2770). Once the question is
                closed neither is true any more, so both give way to a banner a buyer cannot miss
                (#2828): a lock, a title and why. */}
            {view.open ? (
              <>
                <p className="ts-note">{labels.intro}</p>
                <p className="ts-note">{labels.hint}</p>
                {/* The link's expiry, counted down (#2886). When it runs out the page refreshes
                    and is drawn closed, with the locked banner below in its place. */}
                {view.closesAt && (
                  <ChoiceCountdown
                    closesAt={view.closesAt}
                    serverNow={Date.parse(view.readAt)}
                    language={language}
                    labels={labels}
                  />
                )}
              </>
            ) : (
              <div className="ss-closed" role="status">
                <Lock className="ss-closed-icon" size={22} strokeWidth={2} aria-hidden="true" />
                <div>
                  <p className="ss-closed-title">{view.closedTitle}</p>
                  <p className="ss-closed-text">{view.closedMessage}</p>
                </div>
              </div>
            )}
            <hr className="ts-rule" />
            {view.lines.map((line) => (
              <section key={line.lineId} className="ss-line">
                <LineHead line={line} labels={labels} />
                <LineSetChoice
                  token={token}
                  line={line}
                  open={view.open}
                  language={language}
                  labels={labels}
                />
              </section>
            ))}
          </>
        )}
        <LanguageSwitch current={language} label={labels.language} />
        <SharedPageFeedback language={language} />
      </main>
    </>
  );
}

/** What the line is about, in the buyer's own terms: the catalogue numbers and the stamp's name.
 *  A line can be a set of several stamps — a series listed as one lot — so every one of them is
 *  named rather than only the first. */
function LineHead({ line, labels }: { line: SaleShareLineView; labels: SaleShareLabels }) {
  return (
    <>
      {line.stamps.map((stamp, index) => (
        <div key={index} className="ss-line-head">
          {stamp.numbers.map((number) => (
            <span key={number} className="ss-cn">
              {number}
            </span>
          ))}
          {stamp.name && <span className="ss-name">{stamp.name}</span>}
        </div>
      ))}
      {line.copyCount > 1 && (
        <p className="ss-meta">{fillCount(labels.setNote, line.copyCount)}</p>
      )}
    </>
  );
}

/** Every dead end reads the same way: one sentence, no app around it, and nothing to sign in to. */
function Refusal({ message, labels }: { message: string; labels: SaleShareLabels }) {
  return (
    <>
      <style>{SALE_SHARE_STYLESHEET}</style>
      <main className="ts-page">
        <div className="ts-refusal">
          <h1 className="ts-title">{labels.title}</h1>
          <p className="ts-note">{message}</p>
        </div>
      </main>
    </>
  );
}

/**
 * The buyer's language switch (#2759): one link per language the page has words in, each the same page
 * with `?lang=`. Plain links, so it works with no script and keeps the page's address the only state.
 * Each is named in its own language, because a buyer who cannot read the current one is looking for
 * theirs by name. The switch is the buyer's for this visit; the seller's default stays on the link.
 */
function LanguageSwitch({ current, label }: { current: string; label: string }) {
  return (
    <nav className="ss-lang" aria-label={label}>
      <span>{label}:</span>
      {SALE_SHARE_LANGUAGES.map((code) =>
        code === current ? (
          <span key={code} aria-current="true">
            {saleShareLanguageName(code)}
          </span>
        ) : (
          <a key={code} href={`?lang=${code}`} lang={code} hrefLang={code}>
            {saleShareLanguageName(code)}
          </a>
        )
      )}
    </nav>
  );
}
