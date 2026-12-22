// What a picture is by its first bytes (#2150, #3577), whatever its name or the browser said. Pure.

/** How much of a file {@link pictureMimeOf} needs to see. */
export const PICTURE_HEAD_BYTES = 12;

/** Null for anything that is not a picture the app takes. */
export function pictureMimeOf(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  const says = (at: number, ...signature: number[]) => signature.every((byte, i) => bytes[at + i] === byte);
  if (says(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (says(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  // RIFF, a length, WEBP.
  if (says(0, 0x52, 0x49, 0x46, 0x46) && says(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}
