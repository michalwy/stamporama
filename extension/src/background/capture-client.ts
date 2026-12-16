import { normalizeBaseUrl, type Profile } from "../core/profile";
import type { CaptureOutcome, LotReadProposal } from "../core/capture";
import type { CapturedLot } from "../platform/capture";

// The instance-facing client for a captured auction lot (#355), run from the background service
// worker so `host_permissions` exempts it from CORS — the window is an extension page and the
// instance is a different origin. Authenticates with the active profile's bearer token, exactly as
// the matcher and the listing kit do.

export type CaptureCallResult =
  | { ok: true; result: CaptureOutcome }
  | { ok: false; error: string };

/**
 * Send one captured listing to the instance. `dryRun` asks what would happen and writes nothing.
 *
 * A domain refusal (409) is the collector's to read and comes back verbatim — an unset Allegro
 * platform above all, which is fixed on a Settings tab and not by capturing again.
 */
export async function callCapture(
  profile: Profile,
  module: string,
  lot: CapturedLot,
  dryRun: boolean
): Promise<CaptureCallResult> {
  const url = `${normalizeBaseUrl(profile.apiBaseUrl)}/api/collections/${profile.collectionId}/auctions/capture`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${profile.token}` },
      // The description and the photos are for **Read lot** alone (#3266): the save never sends them.
      body: JSON.stringify({ ...withoutReadParts(lot), module, dryRun }),
    });
  } catch {
    return { ok: false, error: "Could not reach the instance. Is it running?" };
  }

  if (res.ok) {
    const result = (await res.json()) as CaptureOutcome;
    return { ok: true, result };
  }
  if (res.status === 401) return { ok: false, error: "Unauthorized — check the profile token." };
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return { ok: false, error: body.error || `Capture failed (HTTP ${res.status}).` };
}

function withoutReadParts(lot: CapturedLot): Omit<CapturedLot, "description" | "photoUrls"> {
  const { description: _description, photoUrls: _photoUrls, ...rest } = lot;
  return rest;
}

async function postJson(
  profile: Profile,
  path: string,
  body: unknown
): Promise<{ ok: true; json: unknown } | { ok: false; error: string }> {
  const url = `${normalizeBaseUrl(profile.apiBaseUrl)}/api/collections/${profile.collectionId}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${profile.token}` },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: "Could not reach the instance. Is it running?" };
  }
  if (res.ok) return { ok: true, json: await res.json().catch(() => ({})) };
  if (res.status === 401) return { ok: false, error: "Unauthorized — check the profile token." };
  const answer = (await res.json().catch(() => ({}))) as { error?: string };
  return { ok: false, error: answer.error || `The instance answered HTTP ${res.status}.` };
}

/**
 * **Read lot** (#3266): ask the instance to read the saved lot with the AI, from the description and
 * the photo addresses the page showed. The instance answers a proposal and writes nothing.
 */
export async function callCaptureRead(
  profile: Profile,
  lotId: string,
  description: string | null,
  photoUrls: readonly string[]
): Promise<{ ok: true; proposal: LotReadProposal } | { ok: false; error: string }> {
  const res = await postJson(profile, `/auctions/lots/${encodeURIComponent(lotId)}/read`, {
    description: description ?? "",
    photoUrls,
  });
  return res.ok ? { ok: true, proposal: res.json as LotReadProposal } : res;
}

/** **Save lines** (#3266): write the lines the collector kept as the lot's lines. */
export async function callCaptureLines(
  profile: Profile,
  lotId: string,
  lines: readonly { stampId: string; conditionIds: string[]; quantity: number }[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await postJson(profile, `/auctions/lots/${encodeURIComponent(lotId)}/read/lines`, { lines });
  return res.ok ? { ok: true } : res;
}
