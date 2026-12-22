import type { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { carriedGrant, withCarriedGrant } from "@/lib/auth-grant";
import { toNextJsHandler } from "better-auth/next-js";

const library = toNextJsHandler(auth);

// A sign-in at an external provider ends here, and a grant its person carries is a ground to let them
// in (#3480).
export const GET = (request: NextRequest) =>
  withCarriedGrant(carriedGrant(request.cookies), () => library.GET(request));
export const { POST } = library;
