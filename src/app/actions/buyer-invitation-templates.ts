"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { setBuyerInvitationTemplate } from "@/lib/buyer-invitation-templates";

// Settings → Buyer messages (#2926).

export type BuyerInvitationTemplateState = { status: "success" } | { status: "error"; message: string };

/** Save the collector's invitation for one language; an empty text returns it to the built-in one. */
export async function setBuyerInvitationTemplateAction(
  collectionId: string,
  language: string,
  text: string
): Promise<BuyerInvitationTemplateState> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  try {
    await setBuyerInvitationTemplate(session.user.id, collectionId, language, text);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to save the message.",
    };
  }
}
