/** Where a collection's photo is served from, so the route is named in one place. */
export function photoThumbUrl(collectionId: string, photoId: string): string {
  return `/api/collections/${collectionId}/photos/${photoId}/thumb`;
}

/** …and the full-size one, for a picture drawn large. */
export function photoFullUrl(collectionId: string, photoId: string): string {
  return `/api/collections/${collectionId}/photos/${photoId}/full`;
}
