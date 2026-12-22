// Which collection a call to `/api/v1` acts on, when its token reaches several (#3481; ADR-0096
// decision 7). On `/api/mcp` a tool's `collection` argument says it; an operation has no such parameter,
// because until then a token was one collection, so here it is a header.
//
// Pure: no Prisma, no `next/server`, no `server-only`.

import { invalidRequest } from "./errors";
import type { McpCollection, McpReach } from "./mcp-reach";

export const COLLECTION_HEADER = "Stamporama-Collection";

/**
 * The collection a call to `/api/v1` acts on, or an `ApiError` an agent can correct itself from.
 *
 * Left out, it is the one the token reaches, which is every call a token of the app's own ever made.
 * It is named by its address — the name after `/c/` — or its id. **Nothing outside `reach` is ever
 * matched**, and one that belongs to somebody else is answered as one that does not exist.
 */
export function resolveHeaderCollection({ collections }: McpReach, header: string | null): McpCollection {
  const wanted = header?.trim() ?? "";
  const accepted = collections.map(({ slug }) => slug);
  if (!wanted) {
    if (collections.length === 1) return collections[0];
    throw invalidRequest(
      `This token reaches ${collections.length} collections, so say which one this call is for: send one of the accepted addresses in the header \`${COLLECTION_HEADER}\`.`,
      accepted
    );
  }
  const found =
    collections.find(({ id }) => id === wanted) ?? collections.find(({ slug }) => slug === wanted);
  if (found) return found;
  throw invalidRequest(
    `"${wanted}" is not a collection this token reaches. Send one of the accepted addresses in the header \`${COLLECTION_HEADER}\`.`,
    accepted
  );
}
