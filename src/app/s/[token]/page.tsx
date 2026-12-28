import type { Metadata } from "next";
import { headers } from "next/headers";
import { Lock } from "lucide-react";
import { clientAddress } from "@/lib/rate-limit";
import { rateLimit } from "@/lib/rate-limit-store";
import { recordShareLinkPageVisit } from "@/lib/share-link-page-visit";
import { verifySaleShareToken } from "@/lib/sale-share";
import {
  readSaleShareView,
  type SaleShareLineView,
  type SaleShareView,
} from "@/lib/sale-share-choice";
import type { CatalogNumberParts } from "@/lib/offer-labels";
import { collapseLineNumbers } from "@/lib/sale-share-numbers";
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
import { ChoiceConfirm } from "./confirm-choice";
import { OtherLinePieces } from "./copy-pieces";
import { viewerTitle } from "@/lib/sale-share-viewer";
import { Icon } from "@/app/icons";
import { SharedPageFeedback } from "@/app/feedback/report-problem";
import { sharedPageFeedbackAdds } from "@/lib/feedback-server-adds";
import { feedbackEnabled } from "@/lib/feedback-setting";
import { policyLinks } from "@/lib/policy-links";
import { PolicyFooter } from "@/app/policy-links";
import { getAppReleaseDate, getAppVersionLabel } from "@/lib/version";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { ROW_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { tagColorTokens } from "@/lib/tag-colors";

/** A condition's chip, in the colours `ConditionChip` gives it in the app (#2915). */
function conditionChipStyle(color: string | null): React.CSSProperties {
  const tokens = tagColorTokens(color);
  return { ...ROW_CHIP, color: tokens.color, borderColor: tokens.border, background: tokens.background };
}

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
// paid and the seller's costs are nobody else's business — not the other lines of the order, not
// where the copies are filed, and not one other thing in the collection. The page is
// the pictures of the copies it is asking about, and a radio under each. The order's other lines are
// there only behind the buyer's own switch, off by default (#3120; the owner, 2026-12-13): the copies
// they hold and what they are, still without a price.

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

  const limited = await rateLimit(
    `sale-share:${clientAddress(await headers())}`,
    SHARE_PAGE_LIMIT,
    SHARE_WINDOW_MS
  );
  if (!limited.ok) {
    const language = pageLanguage(lang, null);
    return <Refusal language={language} message={saleShareLabels(language).tooManyRequests} />;
  }

  // Every opening is a visit (#2557), recorded before the link is checked so a replaced or withdrawn
  // link's is too.
  await recordShareLinkPageVisit("sale", token);
  const verified = await verifySaleShareToken(token);
  if (!verified.ok) {
    const refused = pageLanguage(lang, null);
    return <Refusal language={refused} message={saleShareRefusalMessage(verified.reason, refused)} />;
  }

  const language = pageLanguage(lang, verified.access.language);
  const labels = saleShareLabels(language);
  const view = await readSaleShareView(verified.access, language);
  // The token verified against a sale that has gone since. Told the same way a withdrawn link is:
  // the buyer has no way to tell the two apart and nothing they could do differently either.
  if (!view) return <Refusal language={language} message={labels.refusalUnknown} />;

  const lineSections = view.lines.map((line) => (
    <section key={line.lineId} className="ss-line">
      <LineHead line={line} labels={labels} />
      <LineSetChoice
        token={token}
        line={line}
        open={view.open}
        language={language}
        labels={labels}
        scanning={view.scanning}
      />
    </section>
  ));

  const rest = (
    <RestOfOrder token={token} view={view} language={language} labels={labels} />
  );

  return (
    <>
      <style>{SALE_SHARE_STYLESHEET}</style>
      <main className="ts-page">
        <h1 className="ts-title">{labels.title}</h1>
        <p className="ts-parties">
          {view.platformName}
          {view.orderRef ? ` · ${labels.order} ${view.orderRef}` : ""}
        </p>

        {/* Copies not found at the packing table (#3162), and those found damaged (#3718), first thing on the page whatever else it
            says: the buyer learns it here without opening anything, and each copy is marked again
            where the page draws it. */}
        <LeftOutCopies
          token={token}
          title={labels.missingTitle}
          note={labels.missingNote}
          pieces={view.missing}
          scanning={view.scanning}
          language={language}
          labels={labels}
        />
        <LeftOutCopies
          token={token}
          title={labels.damagedTitle}
          note={labels.damagedNote}
          pieces={view.damaged}
          scanning={view.scanning}
          language={language}
          labels={labels}
        />

        {view.lines.length === 0 ? (
          // Nothing outstanding: either the seller settled every line themselves, or they never had
          // a choice to make. Said plainly, because a blank page reads as a broken link.
          <>
            <p className="ts-note">{labels.nothingLeft}</p>
            {rest}
          </>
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
              <div
                className="ss-closed"
                role="status"
                data-confirmed={view.confirmed ? "true" : undefined}
              >
                {view.confirmed ? (
                  // The buyer's own confirmation (#2910): a tick, not a lock — nothing was taken away.
                  <span className="ss-closed-icon">
                    <Icon name="check" size="lg" />
                  </span>
                ) : (
                  <Lock className="ss-closed-icon" size={22} strokeWidth={2} aria-hidden="true" />
                )}
                <div>
                  <p className="ss-closed-title">{view.closedTitle}</p>
                  <p className="ss-closed-text">{view.closedMessage}</p>
                </div>
              </div>
            )}
            <hr className="ts-rule" />
            {view.open ? (
              // *Done choosing?* under the lines (#2910): the buyer can close the choice early so the
              // parcel can be packed sooner.
              <ChoiceConfirm
                token={token}
                unansweredLineIds={view.lines.filter((line) => !line.answered).map((line) => line.lineId)}
                labels={labels}
              >
                {lineSections}
                {rest}
              </ChoiceConfirm>
            ) : (
              <>
                {lineSections}
                {rest}
              </>
            )}
          </>
        )}
        <LanguageSwitch current={language} label={labels.language} />
        <SharedPageFeedback
          language={language}
          adds={feedbackEnabled() ? await sharedPageFeedbackAdds() : null}
          policies={policyLinks(language)}
        />
        <AppVersion />
      </main>
    </>
  );
}

/** What the line is about, in the buyer's own terms: the catalogue numbers, the stamp's name and the
 *  copies' condition. A line can be a set of several stamps — a series listed as one lot — and it is
 *  named **once**, every catalogue's numbers collapsed into ranges (#3147): one row per stamp ran a
 *  series to a page of consecutive numbers before its first picture.
 *
 *  The **main number leads**, larger and highlighted, as one chip whose catalogue and number are two
 *  visibly separate parts; the others follow on a quieter line of their own (#2897). Run together
 *  in one string they read as a single code nobody could split. The condition is said **once, in the
 *  header**: every copy of one listing is in the same condition (the owner, 2026-12-08), so repeating
 *  it under each copy would say nothing the header has not. */
function LineHead({
  line,
  labels,
  rest = false,
  freeExtra = false,
}: {
  line: Pick<SaleShareLineView, "stamps" | "conditions" | "copyCount">;
  labels: SaleShareLabels;
  /** A line of the rest of the order (#3120): no word about choosing between sets, since there is
   *  nothing to choose on it. */
  rest?: boolean;
  /** Marks a free extra (#2408) among the rest of the order. */
  freeExtra?: boolean;
}) {
  // A set is named once, its numbers collapsed into ranges per catalogue (#3147); each copy still
  // says its own number under its picture.
  const { main, others, names } = collapseLineNumbers(line.stamps);
  return (
    <>
      <div className="ss-stamp">
        <div className="ss-line-head">
          {main.map((parts) => (
            <CatalogNumber key={parts.catalog} parts={parts} />
          ))}
          {names.length > 0 && <span className="ss-name">{names.join(" · ")}</span>}
          {line.conditions.map((condition) => (
            // As the app draws a condition (#2915, `ConditionChip`): the short code in the
            // condition's own colour, the full name on hover.
            <Tooltip key={condition.label} content={condition.name}>
              <span style={conditionChipStyle(condition.color)}>{condition.label}</span>
            </Tooltip>
          ))}
          {freeExtra && <span className="ss-free">{labels.freeExtra}</span>}
        </div>
        {others.length > 0 && (
          <div className="ss-cn-others">
            <span className="ss-cn-also">{labels.alsoNumbers}</span>
            {others.map((number) => (
              <CatalogNumber key={number.catalog} parts={number} />
            ))}
          </div>
        )}
      </div>
      {!rest && line.copyCount > 1 && (
        <p className="ss-meta">{fillCount(labels.setNote, line.copyCount)}</p>
      )}
    </>
  );
}

/** **The rest of the order** (#3120; the owner, 2026-12-13): the lines with nothing to choose — a
 *  single copy, a set the seller settled, a free extra — behind a switch that is off on every visit.
 *  A plain disclosure, so it opens with no script, and the page's address stays its only state. */
function RestOfOrder({
  token,
  view,
  language,
  labels,
}: {
  token: string;
  view: SaleShareView;
  language: string;
  labels: SaleShareLabels;
}) {
  if (view.otherLines.length === 0) return null;
  // A copy not found at the packing table (#3162), or damaged there (#3718), behind the switch is
  // counted on it; the banner at the top already names it, so the switch stays off as it always is.
  const behind = view.otherLines.flatMap((line) => line.pieces);
  const missing = behind.filter((piece) => piece.missing).length;
  const damaged = behind.filter((piece) => piece.damaged).length;
  return (
    <details className="ss-rest">
      <summary>
        <span className="ss-rest-toggle" aria-hidden="true" />
        {fillCount(labels.restShow, view.otherLines.length)}
        {missing > 0 && (
          <span className="ss-rest-missing">· {fillCount(labels.restMissing, missing)}</span>
        )}
        {damaged > 0 && (
          <span className="ss-rest-missing">· {fillCount(labels.restDamaged, damaged)}</span>
        )}
      </summary>
      <p className="ss-rest-note">{labels.restNote}</p>
      {view.otherLines.map((line) => (
        <section key={line.lineId} className="ss-line" data-rest="true">
          <LineHead line={line} labels={labels} rest freeExtra={line.freeExtra} />
          <div className="ss-rest-pics">
            <OtherLinePieces
              token={token}
              title={viewerTitle(line.stamps)}
              pieces={line.pieces}
              scanning={view.scanning}
              labels={labels}
              language={language}
            />
          </div>
        </section>
      ))}
    </details>
  );
}

/** Copies of the order that are not put in the parcel, in a banner in the error colours at the top of
 *  the page: **not found while packing** (#3162), and in a banner of its own **damaged** (#3718) —
 *  their pictures, which stamp each is and its number, opening in the same look-only viewer as the
 *  rest of the page. Nearly every order has none, and then there is nothing here at all. */
function LeftOutCopies({
  token,
  title,
  note,
  pieces,
  scanning,
  language,
  labels,
}: {
  token: string;
  title: string;
  note: string;
  pieces: SaleShareView["missing"];
  scanning: SaleShareView["scanning"];
  language: string;
  labels: SaleShareLabels;
}) {
  if (pieces.length === 0) return null;
  return (
    <section className="ss-missing" role="status">
      <div className="ss-missing-head">
        <span className="ss-missing-icon" aria-hidden="true">
          !
        </span>
        <div>
          <p className="ss-missing-title">{title}</p>
          <p className="ss-missing-text">{note}</p>
        </div>
      </div>
      <div className="ss-missing-pics">
        <OtherLinePieces
          token={token}
          title={title}
          pieces={pieces}
          scanning={scanning}
          labels={labels}
          language={language}
        />
      </div>
    </section>
  );
}

/** One catalogue number as two parts — the catalogue, then the number — so where one ends and the
 *  next begins is never a guess (#2897). A number whose catalogue the area does not know is the
 *  number alone. */
function CatalogNumber({ parts }: { parts: CatalogNumberParts }) {
  return (
    <span className="ss-cn" data-main={parts.main ? "true" : undefined}>
      {parts.catalog && <span className="ss-cn-cat">{parts.catalog}</span>}
      <span className="ss-cn-no">{parts.number}</span>
    </span>
  );
}

/** The running build, quietly at the foot of the page (#3147), as the app's sidebar states it (#90,
 *  #507): the version, and the UTC day it was released where the image was stamped. No words, so
 *  nothing to translate — and no hover, whose text would be the one English phrase on the page. */
function AppVersion() {
  const releaseDate = getAppReleaseDate();
  return (
    <p className="ss-version">
      {getAppVersionLabel()}
      {releaseDate && ` · ${releaseDate.slice(0, 10)}`}
    </p>
  );
}

/** Every dead end reads the same way: one sentence, no app around it, and nothing to sign in to. */
function Refusal({ message, language }: { message: string; language: string }) {
  return (
    <>
      <style>{SALE_SHARE_STYLESHEET}</style>
      <main className="ts-page">
        <div className="ts-refusal">
          <h1 className="ts-title">{saleShareLabels(language).title}</h1>
          <p className="ts-note">{message}</p>
        </div>
        <PolicyFooter links={policyLinks(language)} />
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
