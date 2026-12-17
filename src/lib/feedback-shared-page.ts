import "server-only";
import { verifyFacebookPostPreviewToken } from "./facebook-post-preview";
import { verifyOfferSpecificationShareToken } from "./offer-specification-share";
import { verifyProposalShareToken } from "./proposal-handout";
import { verifySaleShareToken } from "./sale-share";
import { verifyTradeShareToken } from "./trade-share";
import type { SharedPageKind } from "./feedback-rules";

// Whether a signed-out report really comes from a shared page (#3342).
//
// `POST /api/feedback` takes a report without a session only from a visitor of a page shared with a
// customer. That page is named by its address, whose token is the credential the visitor holds, so
// the report is accepted only when the token is one this instance issued. Each kind is looked up
// with its own module's reader, as the page itself does, **without touching** the link: a report is
// not a visit.
//
// A link that exists but whose page now says it has ended — an expired or cancelled trade's, a sale's
// whose choice has locked — still counts: its holder may be reporting exactly that. Only a token
// that was never issued, or was withdrawn, is refused.

export async function isIssuedSharedPageToken(kind: SharedPageKind, token: string): Promise<boolean> {
  switch (kind) {
    case "sale":
      return (await verifySaleShareToken(token, { touch: false })).ok;
    case "trade": {
      const verified = await verifyTradeShareToken(token, { touch: false });
      return verified.ok || verified.reason !== "unknown";
    }
    case "proposal":
      return (await verifyProposalShareToken(token, { touch: false })) !== null;
    case "specification":
      return (await verifyOfferSpecificationShareToken(token, { touch: false })) !== null;
    case "facebook_post":
      return (await verifyFacebookPostPreviewToken(token, { touch: false })) !== null;
  }
}
