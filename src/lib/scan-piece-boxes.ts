/**
 * Where the pieces lie on the small picture of a scan, before it is uploaded (#3786).
 *
 * **Not the cut.** The boxes a card is cut by are found on the server, on the whole scan
 * (`scan-detect.ts`); these only have to say where each piece is and how large, to within a pixel or two
 * of a 640-pixel picture, so that a front can be compared with its back (`scan-back-turnover.ts`).
 *
 * The background is told from the pieces as `scan-side-recognition.ts` tells it, and then two things are
 * done that reading a side has no need of. **A piece is filled**, so that a dark design inside a white
 * margin is one piece. And **what is only a line is dropped**: the edge of a stockbook's strip catches
 * the light, runs under a whole row and would make one piece of it.
 *
 * Pure — no DOM, no React.
 */

import type { Box } from "./scan-boxes";
import { foregroundOf, type Bounds, type ScanPixels } from "./scan-side-recognition";

/** Pixels taken off every edge to drop lines: what is not thicker than twice this is one. */
const LINE_REACH = 2;
/** Anything shorter on either edge is dust or a slip of paper. */
const MIN_PIECE_EDGE = 14;

/** The pieces on the part of the picture that is the card, in pixels of the picture. */
export function findPieceBoxes(picture: ScanPixels, card: Bounds): Box[] {
  const { width, height } = picture;
  const mark = foregroundOf(picture, card);
  if (!mark) return [];
  fillHoles(mark, width, height);
  const core = thinned(mark, width, height, LINE_REACH);
  const boxes: Box[] = [];
  const stack: number[] = [];
  const take = (p: number) => {
    if (core[p] !== 1) return;
    core[p] = 0;
    stack.push(p);
  };
  for (let start = 0; start < core.length; start++) {
    if (core[start] !== 1) continue;
    let x0 = width;
    let y0 = height;
    let x1 = 0;
    let y1 = 0;
    take(start);
    while (stack.length > 0) {
      const p = stack.pop() as number;
      const x = p % width;
      const y = (p - x) / width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      // `thinned` leaves nothing within its reach of the picture's edge, so no neighbour is outside it.
      take(p - 1);
      take(p + 1);
      take(p - width);
      take(p + width);
    }
    const w = x1 - x0 + 1 + 2 * LINE_REACH;
    const h = y1 - y0 + 1 + 2 * LINE_REACH;
    if (w < MIN_PIECE_EDGE || h < MIN_PIECE_EDGE) continue;
    boxes.push({ x: x0 - LINE_REACH, y: y0 - LINE_REACH, w, h });
  }
  return boxes;
}

/** Make background that the picture's edge cannot reach part of the piece around it. */
function fillHoles(mark: Uint8Array, width: number, height: number): void {
  const OUTSIDE = 2;
  const stack: number[] = [];
  const reach = (p: number) => {
    if (mark[p] !== 0) return;
    mark[p] = OUTSIDE;
    stack.push(p);
  };
  for (let x = 0; x < width; x++) {
    reach(x);
    reach((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    reach(y * width);
    reach(y * width + width - 1);
  }
  while (stack.length > 0) {
    const p = stack.pop() as number;
    const x = p % width;
    if (x > 0) reach(p - 1);
    if (x < width - 1) reach(p + 1);
    if (p >= width) reach(p - width);
    if (p < (height - 1) * width) reach(p + width);
  }
  for (let p = 0; p < mark.length; p++) mark[p] = mark[p] === OUTSIDE ? 0 : 1;
}

/** What is left of `mark` once `by` pixels are taken off every edge. */
function thinned(mark: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const need = 2 * by + 1;
  const across = new Uint8Array(mark.length);
  for (let y = 0; y < height; y++) {
    let run = 0;
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      run = mark[p] === 1 ? run + 1 : 0;
      if (run >= need) across[p - by] = 1;
    }
  }
  const left = new Uint8Array(mark.length);
  for (let x = 0; x < width; x++) {
    let run = 0;
    for (let y = 0; y < height; y++) {
      const p = y * width + x;
      run = across[p] === 1 ? run + 1 : 0;
      if (run >= need) left[p - by * width] = 1;
    }
  }
  return left;
}
