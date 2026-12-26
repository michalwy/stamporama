import { NextRequest, NextResponse } from "next/server";
import { resolveCollectionOwner } from "@/lib/route-auth";
import { readCertificate } from "@/lib/ai-suggestions/certificate-read";
import { MAX_CERTIFICATE_BYTES } from "@/lib/ai-suggestions/certificate-read-rules";
import { isNotFound } from "@/lib/platform/not-found";
import { routeError } from "@/lib/platform/route-error";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// **Read certificate** (#3270; ADR-0089 §14): the copy page sends a photo or a PDF of the copy's
// certificate and waits for the proposal. A route rather than a server action because a scanned
// certificate can be larger than an action's body limit. The file is read and not kept.

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ collectionId: string; itemId: string }> }
) {
  const { collectionId, itemId } = await params;
  const ownerId = await resolveCollectionOwner(request, collectionId);
  if (!ownerId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "The form could not be read." }, { status: 400 });
  const file = form.get("file");
  if (!file || typeof file !== "object" || !("arrayBuffer" in file)) {
    return NextResponse.json({ error: "Choose the certificate's photo or PDF first." }, { status: 400 });
  }
  if (file.size > MAX_CERTIFICATE_BYTES) {
    return NextResponse.json({ error: "The file is larger than 10 MB." }, { status: 400 });
  }

  try {
    const result = await readCertificate(ownerId, collectionId, itemId, {
      mimeType: file.type,
      bytes: Buffer.from(await file.arrayBuffer()),
    });
    if (!result.ok) return NextResponse.json({ error: result.message }, { status: 409 });
    countUse(collectionId, used("ai_help_used", { kind: "certificate_read" }));
    return NextResponse.json({ proposal: result.proposal });
  } catch (error) {
    if (isNotFound(error)) return NextResponse.json({ error: "Copy not found." }, { status: 404 });
    return routeError(error);
  }
}
