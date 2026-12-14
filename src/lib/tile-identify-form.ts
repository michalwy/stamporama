/**
 * The fields of the identification's form as its two writes read them — pure, so the mapping the
 * server actions do can be run without one (#3218): a correction reaches its write from two screens,
 * the condition step and the run with one row, and both submit **this** form.
 */
import { parseItemStampEntries } from "@/lib/item-stamp-entries";
import { isFranking, type Franking } from "@/lib/piece-valuation";
import type { TileReidentification } from "@/lib/scan-tiles";

/**
 * The step's answer to *use the tile's photo as the stamp's photo* (#1340), in the three states
 * `TileIdentification.stampPhotoTileId` reads: the field absent is the auto-seed, empty is *no*, and
 * a tile id is *yes, this tile's*.
 */
export function stampPhotoTileIdOf(formData: FormData): string | null | undefined {
  const v = formData.get("stampPhotoTileId");
  if (typeof v !== "string") return undefined;
  return v.trim() === "" ? null : v.trim();
}

/** The `franking` field (#2359): present only while the step describes a piece. */
export function frankingOf(formData: FormData): Franking | undefined {
  const raw = formData.get("franking");
  return isFranking(raw) ? raw : undefined;
}

/** The `candidateStampIds` field (#1651): a JSON list of stamp ids, or null when absent or unreadable. */
export function parseCandidateStampIds(raw: FormDataEntryValue | null): string[] | null {
  if (typeof raw !== "string" || raw === "") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((id) => typeof id === "string") ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The form as a **correction** reads it (#584) — what `reidentifyTileAction` hands
 * `reidentifyTileCopy`, or null while the form names no stamp. A field left empty is the collector
 * clearing an answer, since the step opened on what the copy is. `lotId` is not read — the copy has
 * a lot, and moving it between lots is a decision about money rather than about what the piece is —
 * nor a `photoChangeSet`, the tile's crops already being the copy's front and back.
 */
export function tileReidentificationFromForm(formData: FormData): TileReidentification | null {
  const str = (name: string): string | null => {
    const v = formData.get(name);
    return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
  };
  const stampId = str("stampId");
  if (!stampId) return null;
  return {
    stampId,
    // The stamps the piece might be (#1651), when the step was given a set.
    candidateStampIds: parseCandidateStampIds(formData.get("candidateStampIds")),
    // No condition is a piece's answer (#2383); the domain refuses a loose stamp without one.
    conditionId: str("conditionId"),
    certificateStatusId: str("certificateStatusId"),
    locationId: str("locationId"),
    locationRef: str("locationRef"),
    formatId: str("formatId"),
    inCollection: formData.get("inCollection") === "true",
    forSale: formData.get("forSale") === "true",
    forTrade: formData.get("forTrade") === "true",
    stamps: parseItemStampEntries(formData.get("stamps")),
    franking: frankingOf(formData),
    stampPhotoTileId: stampPhotoTileIdOf(formData),
  };
}
