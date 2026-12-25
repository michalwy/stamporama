import type { Metadata } from "next";
import { headers } from "next/headers";
import { clientAddress } from "@/lib/rate-limit";
import { rateLimit } from "@/lib/rate-limit-store";
import { recordShareLinkPageVisit } from "@/lib/share-link-page-visit";
import { readSharedProposalDocument, verifyProposalShareToken } from "@/lib/proposal-handout";
import {
  PROPOSAL_SHARE_REFUSAL,
  proposalDocumentLabelLanguage,
  proposalDocumentLabels,
  proposalDocumentPhotoSrcs,
  proposalSharePhotoPath,
} from "@/lib/proposal-document-rules";
import { ProposalPicksDocument } from "./proposal-picks";
import { SharedPageFeedback } from "@/app/feedback/report-problem";
import { sharedPageFeedbackAdds } from "@/lib/feedback-server-adds";
import { feedbackEnabled } from "@/lib/feedback-setting";
import { policyLinks } from "@/lib/policy-links";
import { PolicyFooter } from "@/app/policy-links";

// **A proposal's document, for its buyer with a link** (#2288): the collector's printable page's
// contents, addressed by a secret link, for somebody with no account and no session.
//
// Outside `/c/[collectionSlug]` for the reason a post's preview is (#2212) — the reader has no
// collection — so it inherits no collection layout: no sidebar, nothing to navigate into.
//
// **What is on it is the printable page's, and only that**: `readProposalDocument`'s read, drawn by the
// same document. **It stays live** while the proposal is open — it follows the prices, and a lot
// withdrawn is marked no longer available. Once the proposal is sold or declined, the page says only
// that the offer is closed, in the proposal's language — and once it is deleted (#2641), that the offer
// is no longer available.
//
// **The buyer ticks the lots they want on it** (#2601), each tick saved at once — the one thing the
// page writes, through its own route (`/api/p/[token]/picks`).

// A secret link is only secret while nothing publishes it.
const ROBOTS: Metadata["robots"] = { index: false, follow: false, nocache: true };

/** The tab title is the page's word and the proposal's number, in its language. The read here does not
 *  count as the visit — the page's own does. */
export async function generateMetadata({ params }: SharePageProps): Promise<Metadata> {
  const { token } = await params;
  const access = await verifyProposalShareToken(token, { touch: false });
  if (!access) return { title: "Offer", robots: ROBOTS };
  const shared = await readSharedProposalDocument(access);
  const language = shared.standing === "shown" ? shared.document.language : shared.language;
  const proposalNo =
    shared.standing === "shown" ? shared.document.proposalNo : shared.standing === "closed" ? shared.proposalNo : null;
  const word = proposalDocumentLabels(language).offer;
  return { title: proposalNo !== null ? `${word} #${proposalNo}` : word, robots: ROBOTS };
}

/** Requests per address per minute — generous for a buyer reading and reloading one page, and far
 *  below what walking the token space would need. */
const SHARE_PAGE_LIMIT = 60;
const SHARE_WINDOW_MS = 60_000;

interface SharePageProps {
  params: Promise<{ token: string }>;
}

export default async function ProposalSharePage({ params }: SharePageProps) {
  const { token } = await params;

  const limited = await rateLimit(`proposal-share:${clientAddress(await headers())}`, SHARE_PAGE_LIMIT, SHARE_WINDOW_MS);
  if (!limited.ok) {
    return <Notice message="Too many requests. Please wait a moment and reload the page." />;
  }

  // Every opening is a visit (#2557), recorded before the link is checked so a replaced or withdrawn
  // link's is too.
  await recordShareLinkPageVisit("proposal", token);
  const access = await verifyProposalShareToken(token);
  if (!access) return <Notice message={PROPOSAL_SHARE_REFUSAL} />;

  const shared = await readSharedProposalDocument(access);
  if (shared.standing !== "shown") {
    const labels = proposalDocumentLabels(shared.language);
    return (
      <Notice
        lang={proposalDocumentLabelLanguage(shared.language)}
        heading={shared.standing === "closed" ? `${labels.offer} #${shared.proposalNo}` : labels.offer}
        message={shared.standing === "closed" ? labels.closed : labels.gone}
      />
    );
  }

  const { document } = shared;
  return (
    <main style={PAGE}>
      <ProposalPicksDocument
        token={token}
        document={document}
        photoSrc={proposalDocumentPhotoSrcs(document, (photoId) => proposalSharePhotoPath(token, photoId, "full"))}
      />
      <SharedPageFeedback
        language={document.language}
        adds={feedbackEnabled() ? await sharedPageFeedbackAdds() : null}
        policies={policyLinks(document.language)}
      />
    </main>
  );
}

const PAGE: React.CSSProperties = {
  padding: "2rem",
  maxWidth: "60rem",
  margin: "0 auto",
  minHeight: "100vh",
  background: "var(--color-bg-page)",
};

/** A dead link, or a proposal now closed, reads as one sentence with no app around it and nothing of
 *  the proposal. Before a proposal is known there is no language, so those refusals are English. */
function Notice({ message, heading = "Offer", lang = "en" }: { message: string; heading?: string; lang?: string }) {
  return (
    <main style={PAGE} lang={lang}>
      <h1 style={{ margin: 0, fontSize: "1.375rem", fontWeight: 700, color: "var(--color-text-primary)" }}>{heading}</h1>
      <p style={{ marginTop: "0.75rem", fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>{message}</p>
      <PolicyFooter links={policyLinks(lang)} />
    </main>
  );
}
