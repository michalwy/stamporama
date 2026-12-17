import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getCollectionsByOwner } from "@/lib/shell/collection-access";
import { getDeskCollectionId } from "@/lib/desk-collection-server";
import { deskStartPath } from "@/lib/desk-collection";

// The desk's start, and where signing in lands with nowhere to return to (`SIGN_IN_LANDING`): the
// collection last used at the desk when one is remembered and still the collector's, otherwise the
// collections list (#2765). It draws nothing of its own.
//
// The one sign-in redirect in this app that carries no return address (#1176), and the only place
// it would be pointless: this screen *is* where signing in lands, so coming back to it would land
// exactly where signing in lands anyway.

export default async function Home() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");

  const [collections, rememberedId] = await Promise.all([
    getCollectionsByOwner(session.user.id),
    getDeskCollectionId(session.user.id),
  ]);
  redirect(deskStartPath(collections, rememberedId));
}
