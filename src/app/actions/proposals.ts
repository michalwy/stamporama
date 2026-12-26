"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  addProposalLots,
  convertProposalToSale,
  createProposal,
  createProposalFromPost,
  deleteProposal,
  makeProposalLots,
  readProposalDeletion,
  moveProposal,
  removeProposalLot,
  type ProposalNewLotsResult,
  type ProposalSaleInput,
  type ProposalSaleResult,
} from "@/lib/proposals";
import { makePhonePostProposal } from "@/lib/phone-post-proposal";
import { createProposalShareToken, revokeProposalShareToken, setProposalLanguage } from "@/lib/proposal-handout";
import { swapProposalLotCopy } from "@/lib/listed-elsewhere";
import { parseProposalLotPacking, type ProposalDeletion, type ProposalMove } from "@/lib/proposal-rules";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// Proposals (#2287; ADR-0075). Every action reports a message rather than throwing: a refusal — a
// closed proposal, an offer not on Direct — is the collector's to read.

export type ProposalActionState = { status: "success" } | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function failure(err: unknown, fallback: string): { status: "error"; message: string } {
  return { status: "error", message: err instanceof Error ? err.message : fallback };
}

export async function createProposalAction(
  collectionId: string,
  contactId: string
): Promise<{ status: "success"; proposalId: string; proposalNo: number } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    const made = await createProposal(session.user.id, collectionId, contactId);
    countUse(collectionId, used("proposal_created"));
    return { status: "success", ...made };
  } catch (err) {
    return failure(err, "Failed to make the proposal.");
  }
}

/** *Make a proposal…* on a post not yet up (#2602): a proposal for one buyer sharing the post's lots. */
export async function createProposalFromPostAction(
  collectionId: string,
  postId: string,
  contactId: string
): Promise<{ status: "success"; proposalId: string; proposalNo: number } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    const made = await createProposalFromPost(session.user.id, collectionId, postId, contactId);
    countUse(collectionId, used("proposal_created"));
    return { status: "success", ...made };
  } catch (err) {
    return failure(err, "Failed to make the proposal.");
  }
}

/** *Make a proposal* on a post's phone screen (#2632): the desk's *Make a proposal…* for a contact picked
 *  or typed as the phone's contact fields take one. */
export async function makePhonePostProposalAction(
  collectionId: string,
  postId: string,
  contact: { contactId: string; contactName: string }
): Promise<{ status: "success"; proposalId: string; proposalNo: number } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    const made = await makePhonePostProposal(session.user.id, collectionId, postId, contact);
    countUse(collectionId, used("proposal_created"));
    return { status: "success", ...made };
  } catch (err) {
    return failure(err, "Failed to make the proposal.");
  }
}

export async function addProposalLotsAction(
  collectionId: string,
  proposalId: string,
  offerIds: string[]
): Promise<ProposalActionState> {
  const session = await getSession();
  try {
    await addProposalLots(session.user.id, collectionId, proposalId, offerIds);
    return { status: "success" };
  } catch (err) {
    return failure(err, "Failed to add the offers.");
  }
}

/** *New lots…* (#2299): the copies picked become new Direct offers that are the proposal's lots. */
export async function makeProposalLotsAction(
  collectionId: string,
  proposalId: string,
  itemIds: string[],
  packing: string
): Promise<({ status: "success" } & ProposalNewLotsResult) | { status: "error"; message: string }> {
  const session = await getSession();
  const parsed = parseProposalLotPacking(packing);
  if (!parsed) return { status: "error", message: "Choose an offer each or one offer for all." };
  try {
    return { status: "success", ...(await makeProposalLots(session.user.id, collectionId, proposalId, itemIds, parsed)) };
  } catch (err) {
    return failure(err, "Failed to make the lots.");
  }
}

export async function removeProposalLotAction(
  collectionId: string,
  proposalId: string,
  offerId: string
): Promise<ProposalActionState> {
  const session = await getSession();
  try {
    await removeProposalLot(session.user.id, collectionId, proposalId, offerId);
    return { status: "success" };
  } catch (err) {
    return failure(err, "Failed to take the lot out.");
  }
}

const MOVE_FAILED: Record<ProposalMove, string> = {
  send: "Failed to mark the proposal sent.",
  reopen: "Failed to reopen the proposal.",
  decline: "Failed to decline the proposal.",
};

export async function moveProposalAction(
  collectionId: string,
  proposalId: string,
  move: ProposalMove
): Promise<ProposalActionState> {
  const session = await getSession();
  try {
    await moveProposal(session.user.id, collectionId, proposalId, move);
    return { status: "success" };
  } catch (err) {
    return failure(err, MOVE_FAILED[move]);
  }
}

/** What *Delete proposal…* shows before it deletes (#2641). */
export async function readProposalDeletionAction(
  collectionId: string,
  proposalId: string
): Promise<{ status: "success"; deletion: ProposalDeletion } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    return { status: "success", deletion: await readProposalDeletion(session.user.id, collectionId, proposalId) };
  } catch (err) {
    return failure(err, "Could not read the proposal.");
  }
}

/** *Delete proposal…* (#2641): the proposal and its lots, except a sold lot or a post's. */
export async function deleteProposalAction(
  collectionId: string,
  proposalId: string
): Promise<{ status: "success"; proposalNo: number; deletedLots: number } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    return { status: "success", ...(await deleteProposal(session.user.id, collectionId, proposalId)) };
  } catch (err) {
    return failure(err, "Failed to delete the proposal.");
  }
}

/** *Convert to sale…* (#2289): the ticked lots sold, the rest withdrawn, the proposal Sold. */
export async function convertProposalToSaleAction(
  collectionId: string,
  proposalId: string,
  input: ProposalSaleInput
): Promise<({ status: "success" } & ProposalSaleResult) | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    const made = await convertProposalToSale(session.user.id, collectionId, proposalId, input);
    countUse(collectionId, used("sale_created"));
    return { status: "success", ...made };
  } catch (err) {
    return failure(err, "Failed to turn the proposal into a sale.");
  }
}

/** *Swap* on *Convert to sale…* (#2339): a lot's copy listed elsewhere gives its place to a twin listed
 *  nowhere, before the sale is made. Several pairs (*Swap all*) are made one after another. */
export async function swapProposalLotCopiesAction(
  collectionId: string,
  proposalId: string,
  swaps: readonly { offerId: string; from: string; to: string }[]
): Promise<ProposalActionState> {
  const session = await getSession();
  try {
    for (const swap of swaps) {
      await swapProposalLotCopy(session.user.id, collectionId, proposalId, swap.offerId, swap.from, swap.to);
    }
    return { status: "success" };
  } catch (err) {
    return failure(err, "Failed to swap the copy.");
  }
}

/** Generate the proposal's link for the buyer, replacing any it had — a proposal has one link, and
 *  asking for a new one is asking for the old one to stop working. Making it leaves the proposal as it
 *  is: only *Mark sent* marks it Sent (#2329). */
export async function createProposalShareLinkAction(
  collectionId: string,
  proposalId: string
): Promise<{ status: "success"; token: string } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    const { token } = await createProposalShareToken(session.user.id, collectionId, proposalId);
    countUse(collectionId, used("link_created", { kind: "proposal" }));
    return { status: "success", token };
  } catch (err) {
    return failure(err, "Failed to create the link. Please try again.");
  }
}

/** Withdraw the link: from then on its address shows nothing of the proposal. */
export async function revokeProposalShareLinkAction(
  collectionId: string,
  proposalId: string
): Promise<ProposalActionState> {
  const session = await getSession();
  try {
    await revokeProposalShareToken(session.user.id, collectionId, proposalId);
    return { status: "success" };
  } catch (err) {
    return failure(err, "Failed to withdraw the link. Please try again.");
  }
}

/** Put the proposal — message, document and live link — in another language (#2603). Saved on the
 *  contact, so their next proposal opens in it. */
export async function setProposalLanguageAction(
  collectionId: string,
  proposalId: string,
  language: string
): Promise<ProposalActionState> {
  const session = await getSession();
  try {
    await setProposalLanguage(session.user.id, collectionId, proposalId, language);
    return { status: "success" };
  } catch (err) {
    return failure(err, "Failed to change the language. Please try again.");
  }
}
