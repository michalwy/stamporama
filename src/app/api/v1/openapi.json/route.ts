import { NextRequest, NextResponse } from "next/server";
import { externalProvider } from "@/lib/auth-source";
import { resolveAgentApiAccess } from "@/lib/route-auth";
import { accessPlace } from "@/lib/agent-api/access-place";
import { buildOpenApiDocument } from "@/lib/agent-api/openapi";
import { OPERATIONS } from "@/lib/agent-api/registry";
import { apiErrorResponse, apiUnauthorized } from "@/lib/agent-api/http";
import { getAppVersion } from "@/lib/version";

// `GET /api/v1/openapi.json` (#706) — the agent API described, generated from the operation
// registry and from nothing else.
//
// A static segment, so Next resolves it before the `[...path]` catch-all beside it and the document
// never goes through the registry lookup.
//
// **It requires the same token as every operation.** The document contains no collection data — it
// is the same bytes for every caller of a given build — so this is not about secrecy of content. It
// is that this is a self-hosted single-user app whose instance is often reachable from the internet,
// and publishing the list of things a valid token could do buys an unauthenticated reader something
// and buys the collector nothing: the agent that needs the document already holds a token. **Which
// collection is meant is not asked** (#3481): the document is where a caller learns how to say it.

export async function GET(request: NextRequest) {
  try {
    if (!(await resolveAgentApiAccess(request))) throw apiUnauthorized();
    const provider = externalProvider();
    return NextResponse.json(
      buildOpenApiDocument(OPERATIONS, {
        appVersion: getAppVersion(),
        tokensFrom: provider ? accessPlace(provider) : undefined,
      })
    );
  } catch (error) {
    return apiErrorResponse(error, request, "api/v1/openapi.json");
  }
}
