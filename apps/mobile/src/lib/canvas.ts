/**
 * Where things sit on the infinite canvas. Pure math, no React, so all of it
 * can be tested with plain Node.
 *
 * Saves are laid out in a square spiral of cells: the newest in the middle,
 * older ones further out. The spiral can be read both ways — save → cell and
 * cell → save — so finding what is on screen means looking only at the cells
 * on screen. The cost of a frame depends on the size of the phone, never on
 * the size of the library.
 *
 * World units are points at zoom 1, with (0, 0) at the center of the spiral.
 */

export const CELL_W = 176;
export const CELL_H = 208;
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2.5;

/** Up to this many cards, two tidy columns fit a phone better than a spiral. */
const SMALL_MAX = 8;
/** Extra cells kept mounted on every side, so a drag never shows a blank edge. */
const OVERSCAN = 1;

export type Cell = { col: number; row: number };
export type Point = { x: number; y: number };
export type Rect = { minX: number; maxX: number; minY: number; maxY: number };
/** Inclusive range of world cells. */
export type CellWindow = { c0: number; c1: number; r0: number; r1: number };
/** Screen = viewport center + t + world × scale. */
export type Camera = { tx: number; ty: number; scale: number };

/** Ring of the spiral an index falls on (0 = the single center cell). */
function ringOf(index: number): number {
  return Math.ceil((Math.sqrt(index + 1) - 1) / 2);
}

export function spiralCell(index: number): Cell {
  if (index <= 0) return { col: 0, row: 0 };
  const k = ringOf(index);
  const p = index - (2 * k - 1) ** 2;
  const side = Math.floor(p / (2 * k));
  const along = p % (2 * k);
  if (side === 0) return { col: k, row: -k + 1 + along };
  if (side === 1) return { col: k - 1 - along, row: k };
  if (side === 2) return { col: -k, row: k - 1 - along };
  return { col: -k + 1 + along, row: -k };
}

export function spiralIndex(col: number, row: number): number {
  const k = Math.max(Math.abs(col), Math.abs(row));
  if (k === 0) return 0;
  const start = (2 * k - 1) ** 2;
  if (col === k && row > -k) return start + row + k - 1;
  if (row === k) return start + 2 * k + (k - 1 - col);
  if (col === -k) return start + 4 * k + (k - 1 - row);
  return start + 6 * k + (col + k - 1);
}

/** Cell of the i-th of `count` cards. Small sets may land on half cells. */
export function slotCell(i: number, count: number): Cell {
  if (count > SMALL_MAX) return spiralCell(i);
  if (count <= 1) return { col: 0, row: 0 };
  const rows = Math.ceil(count / 2);
  const row = Math.floor(i / 2) - (rows - 1) / 2;
  // an odd last card sits under the middle of the pair above it
  const alone = count % 2 === 1 && i === count - 1;
  return { col: alone ? 0 : (i % 2) - 0.5, row };
}

/** World rectangle covered by `count` cards, around an origin given in cells. */
export function contentRect(count: number, origin: Cell): Rect {
  let halfC: number;
  let halfR: number;
  if (count > SMALL_MAX) {
    halfC = halfR = ringOf(count - 1) + 0.5;
  } else {
    halfC = count > 1 ? 1 : 0.5;
    halfR = Math.max(1, Math.ceil(count / 2)) / 2;
  }
  return {
    minX: (origin.col - halfC) * CELL_W,
    maxX: (origin.col + halfC) * CELL_W,
    minY: (origin.row - halfR) * CELL_H,
    maxY: (origin.row + halfR) * CELL_H,
  };
}

/** Cells a camera can see, plus the overscan. Runs on the UI thread. */
export function cellWindow(
  tx: number,
  ty: number,
  scale: number,
  viewW: number,
  viewH: number
): CellWindow {
  "worklet";
  return {
    c0: Math.floor((-viewW / 2 - tx) / scale / CELL_W + 0.5) - OVERSCAN,
    c1: Math.floor((viewW / 2 - tx) / scale / CELL_W + 0.5) + OVERSCAN,
    r0: Math.floor((-viewH / 2 - ty) / scale / CELL_H + 0.5) - OVERSCAN,
    r1: Math.floor((viewH / 2 - ty) / scale / CELL_H + 0.5) + OVERSCAN,
  };
}

export function windowCenter(w: CellWindow): Cell {
  return { col: (w.c0 + w.c1) / 2, row: (w.r0 + w.r1) / 2 };
}

/** Indices of the cards inside a window. Walks cells, never the whole list. */
export function visibleSlots(w: CellWindow, count: number, origin: Cell): number[] {
  if (count <= 0) return [];
  const out: number[] = [];
  if (count <= SMALL_MAX) {
    for (let i = 0; i < count; i++) out.push(i);
    return out;
  }
  const k = ringOf(count - 1);
  const c0 = Math.max(-k, Math.floor(w.c0 - origin.col));
  const c1 = Math.min(k, Math.ceil(w.c1 - origin.col));
  const r0 = Math.max(-k, Math.floor(w.r0 - origin.row));
  const r1 = Math.min(k, Math.ceil(w.r1 - origin.row));
  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) {
      const i = spiralIndex(col, row);
      if (i < count) out.push(i);
    }
  }
  return out;
}

/**
 * Camera that shows `count` cards well: all of a small set, or the middle of a
 * big one. `covered` is how much of the bottom of the view the keyboard hides.
 */
export function homeCamera(
  count: number,
  origin: Cell,
  viewW: number,
  viewH: number,
  covered: number,
  bigScale: number
): Camera {
  const freeH = Math.max(120, viewH - covered);
  const rect = contentRect(count, origin);
  const cx = (rect.minX + rect.maxX) / 2;
  let cy = (rect.minY + rect.maxY) / 2;
  let scale = bigScale;
  if (count <= SMALL_MAX) {
    const h = rect.maxY - rect.minY;
    scale = Math.min(1, Math.max(0.72, Math.min(viewW / (rect.maxX - rect.minX), freeH / h)));
    // too tall even so: start at the top, where the best matches are
    if (h * scale > freeH) cy = rect.minY + freeH / 2 / scale;
  }
  return { tx: -cx * scale, ty: -covered / 2 - cy * scale, scale };
}

/** Clear space kept between two cards, whatever their shape and lean. */
export const CARD_GAP = 8;
const MAX_LEAN = 6;

/**
 * How a card sits in its cell: a lean, and a nudge off center. The nudge only
 * spends the room left once the leaning card's full extent, plus half the gap,
 * is inside the cell — cells don't overlap, so cards can't either.
 *
 * `mess` runs from 0 (squared up) to 1 (scattered).
 */
export function scatter(
  id: string,
  w: number,
  h: number,
  mess: number
): { dx: number; dy: number; deg: number } {
  const n = hashId(id);
  const deg = ((Math.floor(n / 64) % (2 * MAX_LEAN + 1)) - MAX_LEAN) * mess;
  const a = (Math.abs(deg) * Math.PI) / 180;
  const roomX = (CELL_W - CARD_GAP - (w * Math.cos(a) + h * Math.sin(a))) / 2;
  const roomY = (CELL_H - CARD_GAP - (w * Math.sin(a) + h * Math.cos(a))) / 2;
  return {
    dx: Math.max(0, roomX) * (((n % 57) - 28) / 28) * mess,
    dy: Math.max(0, roomY) * (((Math.floor(n / 8) % 57) - 28) / 28) * mess,
    deg,
  };
}

/** Stable per-id number behind each card's lean, nudge, and print shape. */
export function hashId(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** White edge around a print, and the strip its title sits on. */
export const PAPER = 5;
export const TITLE_H = 24;
/** Print shapes: a mix, but the same one for a save every time. */
const PRINTS = [
  { w: 124, h: 124 },
  { w: 116, h: 142 },
  { w: 134, h: 104 },
];

/** Outer size of a save's print, and the height of its picture. */
export function printSize(id: string): { w: number; h: number; pictureH: number } {
  const p = PRINTS[(hashId(id) >>> 9) % PRINTS.length];
  return { w: p.w + PAPER * 2, h: p.h + TITLE_H + PAPER * 2, pictureH: p.h };
}

/** Is a world point on a card leaning by `deg` around its center? */
export function hitsCard(
  p: Point,
  card: { x: number; y: number; w: number; h: number; deg: number }
): boolean {
  const a = (-card.deg * Math.PI) / 180;
  const dx = p.x - card.x;
  const dy = p.y - card.y;
  const x = dx * Math.cos(a) - dy * Math.sin(a);
  const y = dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(x) <= card.w / 2 && Math.abs(y) <= card.h / 2;
}
