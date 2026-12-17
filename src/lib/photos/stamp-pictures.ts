// Which photo stands for a stamp (#2003, #2075; moved out of the phone's files in #3318): its own
// photos, else its copies'. One rule for the phone's stamp screen, every phone stamp row and the
// phone's *What stamp is this?* shortlist. Pure, so the unit suite holds it; the read is
// `stamp-thumbs.ts`.

import { normalizeRole, sortPhotos } from "../photo-order";

/**
 * The stamp's picture on the phone (#2003): its own photos, else its copies' (#1290), else none —
 * `ofCopies` says which, since a copy's photo is of one piece rather than the catalogue's specimen.
 * **One rule for the stamp screen and every stamp row** (#2075): a row's thumbnail is the first of
 * these, through {@link stampThumbIds}.
 */
export function stampPictures<T>(own: readonly T[], copies: readonly T[]): { photos: readonly T[]; ofCopies: boolean } {
  return own.length > 0 ? { photos: own, ofCopies: false } : { photos: copies, ofCopies: copies.length > 0 };
}

/** A photo as the row thumbnails read it: the stamp's own (`stampId`), or one of its copies'. */
export interface StampThumbSource {
  id: string;
  role: string | null;
  sortOrder: number;
  stampId: string | null;
  copy: { stampId: string; itemNo: number } | null;
}

/**
 * Each stamp's row thumbnail (#2075): the lead of {@link stampPictures}, the photos ordered as
 * the stamp screen draws them — the stamp's own front → back → extras, a copy's by copy number, then
 * the same order within the copy. A stamp with no photo has no entry.
 */
export function stampThumbIds(photos: readonly StampThumbSource[]): Map<string, string> {
  const byStamp = new Map<string, { own: StampThumbSource[]; copies: StampThumbSource[] }>();
  const slot = (stampId: string) => {
    let entry = byStamp.get(stampId);
    if (!entry) byStamp.set(stampId, (entry = { own: [], copies: [] }));
    return entry;
  };
  for (const p of photos) {
    if (p.stampId) slot(p.stampId).own.push(p);
    else if (p.copy) slot(p.copy.stampId).copies.push(p);
  }
  const byRole = (a: StampThumbSource, b: StampThumbSource) =>
    sortPhotos(
      { role: normalizeRole(a.role), sortOrder: a.sortOrder },
      { role: normalizeRole(b.role), sortOrder: b.sortOrder }
    );
  const thumbs = new Map<string, string>();
  for (const [stampId, { own, copies }] of byStamp) {
    const lead = stampPictures(
      [...own].sort(byRole),
      [...copies].sort((a, b) => a.copy!.itemNo - b.copy!.itemNo || byRole(a, b))
    ).photos[0];
    if (lead) thumbs.set(stampId, lead.id);
  }
  return thumbs;
}
