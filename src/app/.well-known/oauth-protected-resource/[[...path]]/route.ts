import { NextResponse, type NextRequest } from "next/server";
import { requestBaseUrl } from "@/lib/oauth-http";
import { MCP_RESOURCE_PATH, externalResourceMetadata, protectedResourceMetadata } from "@/lib/oauth-rules";
import { API_BASE_PATH } from "@/lib/agent-api/openapi";
import { externalProvider } from "@/lib/auth-source";

// `GET /.well-known/oauth-protected-resource[/api/mcp]` (#2715, ADR-0084) — RFC 9728: what protects
// the MCP endpoint and where a token for it is issued. A client reaches it from the
// `resource_metadata` in `/api/mcp`'s `401`, or by constructing the address itself; the root form
// and the form with the resource's path inserted answer the same document, because the instance has
// one protected resource. Any other path under it names a resource that does not exist here.
//
// **With an external provider the document names it instead, and `/api/v1` has one too** (#3481,
// ADR-0096): there both surfaces take the provider's tokens, each issued for its own address.

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path?: string[] }> }
): Promise<NextResponse> {
  const suffix = `/${((await params).path ?? []).join("/")}`;
  const provider = externalProvider();
  if (provider) {
    const resource = suffix === "/" ? MCP_RESOURCE_PATH : suffix;
    if (resource !== MCP_RESOURCE_PATH && resource !== API_BASE_PATH) return notFound();
    return metadata(externalResourceMetadata(provider, resource));
  }
  if (suffix !== "/" && suffix !== MCP_RESOURCE_PATH) {
    return notFound();
  }
  return metadata(protectedResourceMetadata(requestBaseUrl(request)));
}

function metadata(document: Record<string, unknown>): NextResponse {
  return NextResponse.json(document, { headers: { "Cache-Control": "public, max-age=3600" } });
}

function notFound(): NextResponse {
  return NextResponse.json({ error: "not_found" }, { status: 404 });
}
