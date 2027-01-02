import type { RasterPicture } from "../../src/lib/scan-perforation";

/**
 * A perforated stamp drawn on a dark background (#3805), for the tests of the perforation reading: the
 * gauge, the type and every way a side can be spoiled are then known exactly.
 */
export interface DrawnStamp {
  /** Size in millimetres, from tooth tip to tooth tip. Given a gauge instead, a comb's whole number of
   * teeth is what makes the corners meet. */
  width: number;
  height: number;
  /** Teeth per 2 cm of the horizontal sides and of the vertical ones; null for a straight side. */
  horizontal: number | null;
  vertical: number | null;
  /** Pixels per millimetre. */
  perMm?: number;
  /** How far each side's holes start from the corner, in steps: 0 on every side is a comb. */
  offsets?: { top: number; right: number; bottom: number; left: number };
  /** Degrees the stamp lies askew. */
  tilt?: number;
  /** Background around the stamp, in millimetres; negative cuts into it. */
  margin?: number;
  /** The background's lightness, 0 to 255. */
  background?: number;
  /** Draws over the stamp: whether the point, in the stamp's own millimetres, is torn away. */
  torn?: (x: number, y: number) => boolean;
}

/** The size of a comb-perforated stamp of so many teeth a side. */
export const teeth = (count: number, gauge: number) => (20 / gauge) * count;

const HOLE_RADIUS_MM = 0.5;

export function drawStamp(stamp: DrawnStamp): RasterPicture {
  const { width, height, horizontal, vertical } = stamp;
  const perMm = stamp.perMm ?? 16;
  const margin = stamp.margin ?? 1;
  const offsets = stamp.offsets ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const turn = ((stamp.tilt ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const across = Math.round((width + 2 * margin) * perMm);
  const down = Math.round((height + 2 * margin) * perMm);
  const data = new Uint8Array(across * down * 3);
  // The same picture every time, with a scan's grain on it.
  let seed = 7;
  const grain = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  const inHole = (along: number, deep: number, gauge: number | null, offset: number): boolean => {
    if (gauge === null) return false;
    const step = 20 / gauge;
    const nearest = (Math.round(along / step - offset) + offset) * step;
    return Math.hypot(along - nearest, deep) < HOLE_RADIUS_MM;
  };

  for (let row = 0; row < down; row++) {
    for (let column = 0; column < across; column++) {
      const fromCentreX = (column + 0.5) / perMm - margin - width / 2;
      const fromCentreY = (row + 0.5) / perMm - margin - height / 2;
      const x = cos * fromCentreX + sin * fromCentreY + width / 2;
      const y = -sin * fromCentreX + cos * fromCentreY + height / 2;
      const paper =
        x > 0 && y > 0 && x < width && y < height &&
        !inHole(x, y, horizontal, offsets.top) &&
        !inHole(x, height - y, horizontal, offsets.bottom) &&
        !inHole(y, x, vertical, offsets.left) &&
        !inHole(y, width - x, vertical, offsets.right) &&
        !stamp.torn?.(x, y);
      const printed = x > 2 && y > 2 && x < width - 2 && y < height - 2;
      const value = paper ? (printed ? 130 + 70 * grain() : 225 + 10 * grain()) : (stamp.background ?? 20) + 10 * grain();
      data.fill(Math.min(255, value), (row * across + column) * 3, (row * across + column) * 3 + 3);
    }
  }
  return { data, width: across, height: down, channels: 3 };
}
