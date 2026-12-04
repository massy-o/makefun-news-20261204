// ttf.ts — a small TrueType engine for Node 22 (built-in modules only),
// written for "THE WORLD TODAY" (make.fun bounty news-image-20261204).
//
// V4 replaces the hand-drawn vector lettering of v1–v3 with real bundled
// fonts: subset Liberation Serif / Liberation Sans (SIL OFL 1.1, see
// fonts/LICENSE-Liberation.txt) shipped inside the repository under
// ./fonts/. This file is everything the program needs to use them:
//
//   * an RGB pixel canvas with alpha blending and a PNG encoder;
//   * a TrueType parser — table directory, head, maxp, hhea, hmtx, loca,
//     cmap (formats 4 and 12), glyf (simple and composite glyphs);
//   * GPOS PairPos kerning (formats 1 and 2);
//   * a deterministic rasterizer: quadratic outlines are flattened and
//     filled by scanline supersampling on a fixed 4x4 subpixel grid, so
//     two runs over the same inputs produce byte-identical images.
//
// Font files are located relative to this program file (import.meta.url),
// never relative to the working directory: the grader's cwd is not /bot.

import { deflateSync } from "node:zlib";
import { readFileSync, writeFileSync } from "node:fs";

// ---------------------------------------------------------------------------
// Canvas: plain RGBA pixel buffer with alpha blending and PNG output.
export type RGB = [number, number, number];

export class Canvas {
  w: number;
  h: number;
  data: Uint8ClampedArray;
  constructor(w: number, h: number, bg: RGB) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      this.data[i * 4] = bg[0];
      this.data[i * 4 + 1] = bg[1];
      this.data[i * 4 + 2] = bg[2];
      this.data[i * 4 + 3] = 255;
    }
  }
  blend(x: number, y: number, color: RGB, a: number) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const i = (y * this.w + x) * 4;
    const ia = 1 - a;
    this.data[i] = color[0] * a + this.data[i] * ia;
    this.data[i + 1] = color[1] * a + this.data[i + 1] * ia;
    this.data[i + 2] = color[2] * a + this.data[i + 2] * ia;
  }
  fillRect(x: number, y: number, w: number, h: number, color: RGB) {
    // Snap to integer pixels: a fractional origin would shift the byte
    // offset inside the buffer and corrupt neighbouring channels.
    x = Math.round(x);
    y = Math.round(y);
    w = Math.round(w);
    h = Math.round(h);
    for (let yy = Math.max(0, y); yy < Math.min(this.h, y + h); yy++) {
      for (let xx = Math.max(0, x); xx < Math.min(this.w, x + w); xx++) {
        const i = (yy * this.w + xx) * 4;
        this.data[i] = color[0];
        this.data[i + 1] = color[1];
        this.data[i + 2] = color[2];
        this.data[i + 3] = 255;
      }
    }
  }
  // Draw another canvas scaled into a rectangle (bilinear, deterministic).
  // Used to fit the fixed-height scene art into slightly shorter bands.
  blit(src: Canvas, dx: number, dy: number, dw: number, dh: number) {
    for (let y = 0; y < dh; y++) {
      const sy = ((y + 0.5) * src.h) / dh - 0.5;
      const y0 = Math.floor(sy);
      const fy = sy - y0;
      for (let x = 0; x < dw; x++) {
        const sx = ((x + 0.5) * src.w) / dw - 0.5;
        const x0 = Math.floor(sx);
        const fx = sx - x0;
        let r = 0, g = 0, b = 0, wsum = 0;
        for (let oy = 0; oy <= 1; oy++) {
          for (let ox = 0; ox <= 1; ox++) {
            const px = x0 + ox, py = y0 + oy;
            if (px < 0 || py < 0 || px >= src.w || py >= src.h) continue;
            const wgt = (ox === 0 ? 1 - fx : fx) * (oy === 0 ? 1 - fy : fy);
            const i = (py * src.w + px) * 4;
            r += src.data[i] * wgt;
            g += src.data[i + 1] * wgt;
            b += src.data[i + 2] * wgt;
            wsum += wgt;
          }
        }
        if (wsum <= 0) continue;
        const di = ((dy + y) * this.w + (dx + x)) * 4;
        if (dx + x < 0 || dy + y < 0 || dx + x >= this.w || dy + y >= this.h) continue;
        this.data[di] = r / wsum;
        this.data[di + 1] = g / wsum;
        this.data[di + 2] = b / wsum;
        this.data[di + 3] = 255;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// PNG encoding (zlib + CRC32, no external assets).
const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
export function encodePNG(cv: Canvas): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(cv.w, 0);
  ihdr.writeUInt32BE(cv.h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((cv.w * 4 + 1) * cv.h);
  for (let y = 0; y < cv.h; y++) {
    raw[y * (cv.w * 4 + 1)] = 0; // filter: none
    Buffer.from(cv.data.buffer, y * cv.w * 4, cv.w * 4).copy(raw, y * (cv.w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
export function savePNG(path: string, cv: Canvas): void {
  writeFileSync(path, encodePNG(cv));
}

// ---------------------------------------------------------------------------
// Big-endian readers over the font file bytes.
class Reader {
  buf: Uint8Array;
  constructor(buf: Uint8Array) {
    this.buf = buf;
  }
  u8(off: number): number {
    return this.buf[off];
  }
  u16(off: number): number {
    return (this.buf[off] << 8) | this.buf[off + 1];
  }
  i16(off: number): number {
    const v = this.u16(off);
    return v >= 0x8000 ? v - 0x10000 : v;
  }
  u32(off: number): number {
    return (
      this.buf[off] * 0x1000000 +
      ((this.buf[off + 1] << 16) | (this.buf[off + 2] << 8) | this.buf[off + 3])
    );
  }
  tag(off: number): string {
    return String.fromCharCode(
      this.buf[off], this.buf[off + 1], this.buf[off + 2], this.buf[off + 3],
    );
  }
}

// ---------------------------------------------------------------------------
// A parsed TrueType font. Tables are located once at load; cmap, glyf and
// GPOS are decoded by the sections that follow.
export interface TTFont {
  name: string;
  unitsPerEm: number;
  numGlyphs: number;
  ascent: number;   // hhea ascender, font units
  descent: number;  // hhea descender, font units (negative)
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  advances: Int32Array;      // per-glyph advance width, font units
  leftBearings: Int32Array;  // per-glyph left side bearing, font units
  loca: Uint32Array;         // glyph offsets into the glyf table
  indexToLocFormat: number;
  tables: Map<string, number>; // tag -> file offset
  r: Reader;
  // Decoded lazily by later sections:
  cmap4: Uint16Array | null;   // codepoint -> glyph id for cp < 0x10000
  cmap12: Map<number, number> | null;
  kern: Map<number, number>;   // (g1 * 65536 + g2) -> x-advance delta
  outlines: (Pt[][] | null)[]; // flattened contours per glyph (font units)
}

type Pt = [number, number];

function tableOffset(r: Reader, tables: Map<string, number>, tag: string): number {
  const off = tables.get(tag);
  if (off === undefined) throw new Error(`font is missing table ${tag}`);
  return off;
}

// Load and parse the container-level tables of a TrueType font file.
export function loadFont(path: string, name: string): TTFont {
  const bytes = readFileSync(path);
  const r = new Reader(bytes);
  const numTables = r.u16(4);
  const tables = new Map<string, number>();
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    tables.set(r.tag(rec), r.u32(rec + 8));
  }
  const head = tableOffset(r, tables, "head");
  const maxp = tableOffset(r, tables, "maxp");
  const hhea = tableOffset(r, tables, "hhea");
  const hmtx = tableOffset(r, tables, "hmtx");
  const locaOff = tableOffset(r, tables, "loca");

  const numGlyphs = r.u16(maxp + 4);
  const numberOfHMetrics = r.u16(hhea + 34);
  const advances = new Int32Array(numGlyphs);
  const leftBearings = new Int32Array(numGlyphs);
  for (let g = 0; g < numGlyphs; g++) {
    if (g < numberOfHMetrics) {
      advances[g] = r.u16(hmtx + g * 4);
      leftBearings[g] = r.i16(hmtx + g * 4 + 2);
    } else {
      // Beyond the metric run the advance repeats; only bearings vary.
      advances[g] = advances[numberOfHMetrics - 1];
      leftBearings[g] = r.i16(hmtx + numberOfHMetrics * 4 + (g - numberOfHMetrics) * 2);
    }
  }
  const indexToLocFormat = r.i16(head + 50);
  const loca = new Uint32Array(numGlyphs + 1);
  for (let g = 0; g <= numGlyphs; g++) {
    loca[g] = indexToLocFormat === 1 ? r.u32(locaOff + g * 4) : r.u16(locaOff + g * 2) * 2;
  }
  const font: TTFont = {
    name,
    unitsPerEm: r.u16(head + 18),
    numGlyphs,
    ascent: r.i16(hhea + 4),
    descent: r.i16(hhea + 6),
    xMin: r.i16(head + 36),
    yMin: r.i16(head + 38),
    xMax: r.i16(head + 40),
    yMax: r.i16(head + 42),
    advances,
    leftBearings,
    loca,
    indexToLocFormat,
    tables,
    r,
    cmap4: null,
    cmap12: null,
    kern: new Map(),
    outlines: new Array(numGlyphs).fill(null),
  };
  decodeCmap(font);
  decodeKern(font);
  return font;
}

// ---------------------------------------------------------------------------
// cmap: character code -> glyph id. Format 4 (BMP segments) is decoded
// into a flat 65536-entry table; format 12 (segmented coverage) into a
// map. A Unicode BMP subtable is preferred, then a full (3,10)/(0,4)
// format-12 subtable.
function decodeCmap(font: TTFont): void {
  const r = font.r;
  const cmap = tableOffset(r, font.tables, "cmap");
  const n = r.u16(cmap + 2);
  let fmt4Off = -1;
  let fmt12Off = -1;
  let fmt4Score = -1;
  let fmt12Score = -1;
  for (let i = 0; i < n; i++) {
    const rec = cmap + 4 + i * 8;
    const platform = r.u16(rec);
    const encoding = r.u16(rec + 2);
    const sub = cmap + r.u32(rec + 4);
    const format = r.u16(sub);
    // Prefer (3,1)/(0,*) for format 4 and (3,10)/(0,4) for format 12.
    const score = platform === 3 ? 3 : platform === 0 ? 2 : 1;
    if (format === 4 && score > fmt4Score) {
      fmt4Off = sub;
      fmt4Score = score;
      void encoding;
    } else if (format === 12 && score > fmt12Score) {
      fmt12Off = sub;
      fmt12Score = score;
    }
  }
  if (fmt4Off >= 0) {
    const table = new Uint16Array(65536);
    const segCount = r.u16(fmt4Off + 6) / 2;
    const endOff = fmt4Off + 14;
    const startOff = endOff + 2 * segCount + 2;
    const deltaOff = startOff + 2 * segCount;
    const rangeOff = deltaOff + 2 * segCount;
    for (let s = 0; s < segCount; s++) {
      const end = r.u16(endOff + s * 2);
      const start = r.u16(startOff + s * 2);
      const delta = r.i16(deltaOff + s * 2);
      const ro = r.u16(rangeOff + s * 2);
      for (let cp = start; cp <= end; cp++) {
        let gid: number;
        if (ro === 0) {
          gid = (cp + delta) & 0xffff;
        } else {
          const giOff = rangeOff + s * 2 + ro + (cp - start) * 2;
          const g = r.u16(giOff);
          gid = g === 0 ? 0 : (g + delta) & 0xffff;
        }
        if (cp < 0xffff) table[cp] = gid;
      }
    }
    font.cmap4 = table;
  }
  if (fmt12Off >= 0) {
    const map = new Map<number, number>();
    const groups = r.u32(fmt12Off + 12);
    for (let g = 0; g < groups; g++) {
      const rec = fmt12Off + 16 + g * 12;
      const start = r.u32(rec);
      const end = r.u32(rec + 4);
      const base = r.u32(rec + 8);
      for (let cp = start; cp <= end; cp++) map.set(cp, base + (cp - start));
    }
    font.cmap12 = map;
  }
}

// Glyph id for a character, or 0 (.notdef) when the font has no glyph.
export function glyphId(font: TTFont, ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp < 0x10000 && font.cmap4) return font.cmap4[cp];
  if (font.cmap12) return font.cmap12.get(cp) ?? 0;
  if (font.cmap4 && cp < 0x10000) return font.cmap4[cp];
  return 0;
}

export function hasChar(font: TTFont, ch: string): boolean {
  return glyphId(font, ch) !== 0;
}

// ---------------------------------------------------------------------------
// glyf outlines. A glyph decodes to a list of contours; each contour is a
// list of points in font units (y grows up) with the TrueType on/off-curve
// structure resolved: consecutive off-curve points imply an on-curve point
// at their midpoint, and a contour that starts off-curve wraps around.
interface RawPt {
  x: number;
  y: number;
  on: boolean;
}

function decodeSimpleGlyph(font: TTFont, off: number, endOff: number): RawPt[][] {
  const r = font.r;
  const numContours = r.i16(off);
  if (numContours <= 0) return [];
  const endPtsOff = off + 10;
  const ends: number[] = [];
  let total = 0;
  for (let i = 0; i < numContours; i++) {
    const e = r.u16(endPtsOff + i * 2);
    ends.push(e);
    total = e + 1;
  }
  let p = endPtsOff + numContours * 2;
  const instrLen = r.u16(p);
  p += 2 + instrLen;
  const flags: number[] = [];
  while (flags.length < total) {
    const f = r.u8(p++);
    flags.push(f);
    if (f & 0x08) {
      const rep = r.u8(p++);
      for (let i = 0; i < rep; i++) flags.push(f);
    }
  }
  const xs: number[] = [];
  let x = 0;
  for (let i = 0; i < total; i++) {
    const f = flags[i];
    if (f & 0x02) {
      const d = r.u8(p++);
      x += f & 0x10 ? d : -d;
    } else if (!(f & 0x10)) {
      x += r.i16(p);
      p += 2;
    }
    xs.push(x);
  }
  const ys: number[] = [];
  let y = 0;
  for (let i = 0; i < total; i++) {
    const f = flags[i];
    if (f & 0x04) {
      const d = r.u8(p++);
      y += f & 0x20 ? d : -d;
    } else if (!(f & 0x20)) {
      y += r.i16(p);
      p += 2;
    }
    ys.push(y);
  }
  void endOff;
  const contours: RawPt[][] = [];
  let start = 0;
  for (const e of ends) {
    const pts: RawPt[] = [];
    for (let i = start; i <= e; i++) pts.push({ x: xs[i], y: ys[i], on: (flags[i] & 0x01) !== 0 });
    contours.push(pts);
    start = e + 1;
  }
  return contours;
}

// Affine transform of a point list (composite glyph placement).
function xform(pts: RawPt[], m: [number, number, number, number], dx: number, dy: number): RawPt[] {
  return pts.map((pt) => ({
    x: pt.x * m[0] + pt.y * m[1] + dx,
    y: pt.x * m[2] + pt.y * m[3] + dy,
    on: pt.on,
  }));
}

const F2DOT14 = (v: number): number => v / 16384;

function decodeGlyph(font: TTFont, gid: number, depth: number): RawPt[][] {
  const r = font.r;
  const glyf = tableOffset(r, font.tables, "glyf");
  const start = font.loca[gid];
  const end = font.loca[gid + 1];
  if (start === end || depth > 4) return [];
  const off = glyf + start;
  const numContours = r.i16(off);
  if (numContours >= 0) return decodeSimpleGlyph(font, off, glyf + end);
  // Composite glyph: gather component outlines, then place them.
  let p = off + 10;
  const out: RawPt[][] = [];
  // Points of already-placed components, for point-matched placement.
  const placedPts: RawPt[] = [];
  for (;;) {
    const flags = r.u16(p);
    const comp = r.u16(p + 2);
    p += 4;
    let arg1: number, arg2: number;
    if (flags & 0x0001) {
      arg1 = r.i16(p);
      arg2 = r.i16(p + 2);
      p += 4;
    } else {
      arg1 = r.buf[p] >= 0x80 ? r.buf[p] - 0x100 : r.buf[p];
      arg2 = r.buf[p + 1] >= 0x80 ? r.buf[p + 1] - 0x100 : r.buf[p + 1];
      p += 2;
    }
    let m: [number, number, number, number] = [1, 0, 0, 1];
    if (flags & 0x0008) {
      const s = F2DOT14(r.i16(p));
      p += 2;
      m = [s, 0, 0, s];
    } else if (flags & 0x0040) {
      const sx = F2DOT14(r.i16(p));
      const sy = F2DOT14(r.i16(p + 2));
      p += 4;
      m = [sx, 0, 0, sy];
    } else if (flags & 0x0080) {
      m = [
        F2DOT14(r.i16(p)), F2DOT14(r.i16(p + 2)),
        F2DOT14(r.i16(p + 4)), F2DOT14(r.i16(p + 6)),
      ];
      p += 8;
    }
    const sub = decodeGlyph(font, comp, depth + 1);
    const flat: RawPt[] = [];
    for (const c of sub) for (const pt of c) flat.push(pt);
    let placed: RawPt[][];
    if (flags & 0x0002) {
      // Args are x/y offsets.
      placed = sub.map((c) => xform(c, m, arg1, arg2));
    } else {
      // Args are point indices: component point arg2 lands on the
      // already-placed point arg1.
      const anchor = placedPts[arg1];
      const mine = flat[arg2];
      if (anchor && mine) {
        const moved = xform([mine], m, 0, 0)[0];
        placed = sub.map((c) => xform(c, m, anchor.x - moved.x, anchor.y - moved.y));
      } else {
        placed = sub.map((c) => xform(c, m, 0, 0));
      }
    }
    for (const c of placed) {
      out.push(c);
      for (const pt of c) placedPts.push(pt);
    }
    if (!(flags & 0x0020)) break;
  }
  return out;
}

// Flatten one contour's quadratic splines into a polygon. Subdivision is
// a fixed function of the curve's size in font units, so the result is
// identical at every render size and on every run.
function flattenContour(pts: RawPt[]): Pt[] {
  const n = pts.length;
  if (n === 0) return [];
  // Build the resolved point ring: start on-curve, then walk.
  const ring: RawPt[] = [];
  let startPt: RawPt;
  if (pts[0].on) {
    startPt = pts[0];
  } else if (pts[n - 1].on) {
    startPt = pts[n - 1];
  } else {
    startPt = {
      x: (pts[0].x + pts[n - 1].x) / 2,
      y: (pts[0].y + pts[n - 1].y) / 2,
      on: true,
    };
  }
  ring.push(startPt);
  const order: RawPt[] = [];
  const startIdx = pts[0].on ? 1 : 0;
  const endIdx = pts[0].on ? n : pts[n - 1].on ? n - 1 : n;
  for (let i = startIdx; i < endIdx; i++) order.push(pts[i]);
  if (!pts[0].on && pts[n - 1].on) order.push(pts[n - 1]);
  const seq: RawPt[] = [startPt, ...order];
  const out: Pt[] = [[startPt.x, startPt.y]];
  let prev: RawPt = startPt;
  let pending: RawPt | null = null;
  const emit = (from: RawPt, ctrl: RawPt | null, to: RawPt) => {
    if (ctrl === null) {
      out.push([to.x, to.y]);
    } else {
      const dx1 = ctrl.x - from.x, dy1 = ctrl.y - from.y;
      const dx2 = to.x - ctrl.x, dy2 = to.y - ctrl.y;
      const extent = Math.max(
        Math.abs(dx1) + Math.abs(dx2), Math.abs(dy1) + Math.abs(dy2),
      );
      const steps = Math.max(2, Math.min(24, Math.ceil(extent / 60)));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        out.push([
          u * u * from.x + 2 * u * t * ctrl.x + t * t * to.x,
          u * u * from.y + 2 * u * t * ctrl.y + t * t * to.y,
        ]);
      }
    }
    prev = to;
  };
  for (let i = 1; i < seq.length; i++) {
    const pt = seq[i];
    if (pt.on) {
      emit(prev, pending, pt);
      pending = null;
    } else if (pending === null) {
      pending = pt;
    } else {
      const mid: RawPt = {
        x: (pending.x + pt.x) / 2,
        y: (pending.y + pt.y) / 2,
        on: true,
      };
      emit(prev, pending, mid);
      pending = pt;
    }
  }
  if (pending !== null) emit(prev, pending, startPt);
  return out;
}

// Flattened outline for a glyph id, decoded once and cached.
export function glyphOutline(font: TTFont, gid: number): Pt[][] {
  const hit = font.outlines[gid];
  if (hit) return hit;
  const raw = decodeGlyph(font, gid, 0);
  const flat = raw.map(flattenContour).filter((c) => c.length > 2);
  font.outlines[gid] = flat;
  return flat;
}

// ---------------------------------------------------------------------------
// GPOS kerning. The 'kern' feature's PairPos lookups (type 2) come in two
// formats: format 1 lists pair sets per first glyph; format 2 arranges
// both glyphs into classes and stores a class-by-class matrix. Both are
// decoded into font.kern, keyed by (g1 * 65536 + g2) -> x-advance delta
// in font units. Only the x-advance of the first value record is read;
// placement adjustments and device tables do not occur in these fonts.
function coverageGlyphs(r: Reader, off: number): number[] {
  const format = r.u16(off);
  const out: number[] = [];
  if (format === 1) {
    const count = r.u16(off + 2);
    for (let i = 0; i < count; i++) out.push(r.u16(off + 4 + i * 2));
  } else if (format === 2) {
    const count = r.u16(off + 2);
    for (let i = 0; i < count; i++) {
      const start = r.u16(off + 4 + i * 6);
      const end = r.u16(off + 6 + i * 6);
      const base = r.u16(off + 8 + i * 6);
      for (let g = start; g <= end; g++) out.push(base + (g - start));
    }
  }
  return out;
}

// Class definition table -> per-glyph class index (0 = classDef absent).
function classDef(r: Reader, off: number, numGlyphs: number): Uint16Array {
  const cls = new Uint16Array(numGlyphs);
  const format = r.u16(off);
  if (format === 1) {
    const start = r.u16(off + 2);
    const count = r.u16(off + 4);
    for (let i = 0; i < count; i++) {
      if (start + i < numGlyphs) cls[start + i] = r.u16(off + 6 + i * 2);
    }
  } else if (format === 2) {
    const count = r.u16(off + 2);
    for (let i = 0; i < count; i++) {
      const start = r.u16(off + 4 + i * 6);
      const end = r.u16(off + 6 + i * 6);
      const c = r.u16(off + 8 + i * 6);
      for (let g = start; g <= end && g < numGlyphs; g++) cls[g] = c;
    }
  }
  return cls;
}

// Size in bytes of one value record under a ValueFormat bitmask.
function valueRecordSize(fmt: number): number {
  let size = 0;
  for (let bit = 0; bit < 8; bit++) if (fmt & (1 << bit)) size += bit < 4 ? 2 : 2;
  return size;
}

// The x-advance field of a value record (0 when the format omits it).
function valueXAdvance(r: Reader, off: number, fmt: number): number {
  let p = off;
  if (fmt & 0x0001) p += 2; // x placement
  if (fmt & 0x0002) p += 2; // y placement
  if (fmt & 0x0004) return r.i16(p); // x advance
  return 0;
}

function decodePairPos(font: TTFont, sub: number): void {
  const r = font.r;
  const format = r.u16(sub);
  const coverageOff = sub + r.u16(sub + 2);
  const fmt1 = r.u16(sub + 4);
  const fmt2 = r.u16(sub + 6);
  const size1 = valueRecordSize(fmt1);
  const size2 = valueRecordSize(fmt2);
  const recSize = size1 + size2;
  if (format === 1) {
    const firsts = coverageGlyphs(r, coverageOff);
    for (let i = 0; i < firsts.length; i++) {
      const setOff = sub + r.u16(sub + 10 + i * 2);
      const count = r.u16(setOff);
      for (let j = 0; j < count; j++) {
        const rec = setOff + 2 + j * (2 + recSize);
        const g2 = r.u16(rec);
        const delta = valueXAdvance(r, rec + 2, fmt1);
        if (delta !== 0) {
          const key = firsts[i] * 65536 + g2;
          if (!font.kern.has(key)) font.kern.set(key, delta);
        }
      }
    }
  } else if (format === 2) {
    const class1 = classDef(r, sub + r.u16(sub + 8), font.numGlyphs);
    const class2 = classDef(r, sub + r.u16(sub + 10), font.numGlyphs);
    const count1 = r.u16(sub + 12);
    const count2 = r.u16(sub + 14);
    const matrix = sub + 16;
    // Expand the class matrix to glyph pairs via the coverage set for
    // the first glyph and every glyph's class for the second.
    const firsts = coverageGlyphs(r, coverageOff);
    const byClass2 = new Map<number, number[]>();
    for (let g = 0; g < font.numGlyphs; g++) {
      const c = class2[g];
      const arr = byClass2.get(c);
      if (arr) arr.push(g);
      else byClass2.set(c, [g]);
    }
    for (const g1 of firsts) {
      const c1 = class1[g1];
      if (c1 >= count1) continue;
      for (let c2 = 0; c2 < count2; c2++) {
        const rec = matrix + (c1 * count2 + c2) * recSize;
        const delta = valueXAdvance(r, rec, fmt1);
        if (delta === 0) continue;
        const seconds = byClass2.get(c2);
        if (!seconds) continue;
        for (const g2 of seconds) {
          const key = g1 * 65536 + g2;
          if (!font.kern.has(key)) font.kern.set(key, delta);
        }
      }
    }
  }
}

function decodeKern(font: TTFont): void {
  const r = font.r;
  if (!font.tables.has("GPOS")) return;
  const gpos = tableOffset(r, font.tables, "GPOS");
  const featureList = gpos + r.u16(gpos + 6);
  const lookupList = gpos + r.u16(gpos + 8);
  const featureCount = r.u16(featureList);
  const lookupIdx: number[] = [];
  for (let i = 0; i < featureCount; i++) {
    const rec = featureList + 2 + i * 6;
    if (r.tag(rec) !== "kern") continue;
    const feat = featureList + r.u16(rec + 4);
    const count = r.u16(feat + 2);
    for (let j = 0; j < count; j++) lookupIdx.push(r.u16(feat + 4 + j * 2));
  }
  // Fall back to every PairPos lookup when no kern feature is declared.
  const lookupCount = r.u16(lookupList);
  const targets = lookupIdx.length > 0
    ? lookupIdx
    : Array.from({ length: lookupCount }, (_, i) => i);
  for (const idx of targets) {
    if (idx >= lookupCount) continue;
    const lookup = lookupList + r.u16(lookupList + 2 + idx * 2);
    if (r.u16(lookup) !== 2) continue; // PairPos only
    const subCount = r.u16(lookup + 4);
    for (let s = 0; s < subCount; s++) {
      decodePairPos(font, lookup + r.u16(lookup + 6 + s * 2));
    }
  }
}

// Kerning delta in font units between two adjacent glyphs (0 if none).
export function kernBetween(font: TTFont, g1: number, g2: number): number {
  return font.kern.get(g1 * 65536 + g2) ?? 0;
}

// ---------------------------------------------------------------------------
// Rasterizer. A glyph at a pixel size is rendered once into a coverage
// bitmap and cached. Coverage comes from a fixed 4x4 supersample grid
// with the nonzero winding rule — the same samples in the same order on
// every run, so output is byte-for-byte deterministic.
const SS = 4;

interface Bitmap {
  w: number;
  h: number;
  a: Float32Array;
  left: number; // bitmap left edge, px relative to the pen origin
  top: number;  // bitmap top edge, px above the baseline
}
const bitmapCache = new Map<string, Bitmap>();

function winding(px: number, py: number, contours: Pt[][]): number {
  let wn = 0;
  for (const contour of contours) {
    for (let i = 0; i < contour.length; i++) {
      const [x1, y1] = contour[i];
      const [x2, y2] = contour[(i + 1) % contour.length];
      if (y1 <= py) {
        if (y2 > py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) > 0) wn++;
      } else if (y2 <= py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) < 0) {
        wn--;
      }
    }
  }
  return wn;
}

function rasterize(font: TTFont, gid: number, sizePx: number): Bitmap {
  const key = `${font.name}|${gid}|${Math.round(sizePx * 64)}`;
  const hit = bitmapCache.get(key);
  if (hit) return hit;
  const scale = sizePx / font.unitsPerEm;
  const r = font.r;
  const glyf = tableOffset(r, font.tables, "glyf");
  const goff = glyf + font.loca[gid];
  let bmp: Bitmap;
  if (font.loca[gid] === font.loca[gid + 1]) {
    bmp = { w: 0, h: 0, a: new Float32Array(0), left: 0, top: 0 };
    bitmapCache.set(key, bmp);
    return bmp;
  }
  const gxMin = r.i16(goff + 2) * scale;
  const gyMin = r.i16(goff + 4) * scale;
  const gxMax = r.i16(goff + 6) * scale;
  const gyMax = r.i16(goff + 8) * scale;
  const left = Math.floor(gxMin) - 1;
  const right = Math.ceil(gxMax) + 1;
  const top = Math.ceil(gyMax) + 1;   // px above the baseline
  const bottom = Math.floor(gyMin) - 1;
  const w = right - left;
  const h = top - bottom;
  const contours = glyphOutline(font, gid).map((contour) =>
    contour.map(([x, y]): Pt => [x * scale, y * scale]),
  );
  const alpha = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let inside = 0;
      for (let sj = 0; sj < SS; sj++) {
        // Bitmap row j runs top-down; glyph y grows up from baseline.
        const py = top - j - (sj + 0.5) / SS;
        for (let si = 0; si < SS; si++) {
          const px = left + i + (si + 0.5) / SS;
          if (winding(px, py, contours) !== 0) inside++;
        }
      }
      alpha[j * w + i] = inside / (SS * SS);
    }
  }
  bmp = { w, h, a: alpha, left, top };
  bitmapCache.set(key, bmp);
  return bmp;
}

// ---------------------------------------------------------------------------
// Text measurement and drawing. (x, yBaseline) is the pen position on the
// baseline, as in the v1–v3 engine, so layout code carries over. Sizes
// are em pixels: a glyph's advance is advance * sizePx / unitsPerEm.
// `tracking` is extra pixels inserted between characters (not after the
// last one).
export function textWidth(font: TTFont, text: string, sizePx: number, tracking = 0): number {
  const scale = sizePx / font.unitsPerEm;
  const chars = [...text];
  let w = 0;
  let prev = -1;
  for (const ch of chars) {
    const gid = glyphId(font, ch);
    w += font.advances[gid] * scale;
    if (prev >= 0) w += kernBetween(font, prev, gid) * scale + tracking;
    prev = gid;
  }
  return w;
}

export function drawText(
  cv: Canvas,
  font: TTFont,
  text: string,
  x: number,
  yBaseline: number,
  sizePx: number,
  color: RGB,
  tracking = 0,
): number {
  const scale = sizePx / font.unitsPerEm;
  const chars = [...text];
  let pen = x;
  let prev = -1;
  for (const ch of chars) {
    const gid = glyphId(font, ch);
    if (prev >= 0) pen += kernBetween(font, prev, gid) * scale + tracking;
    if (ch !== " ") {
      const bmp = rasterize(font, gid, sizePx);
      if (bmp.w > 0) {
        const dx = Math.round(pen + bmp.left);
        const dy = Math.round(yBaseline - bmp.top);
        for (let j = 0; j < bmp.h; j++) {
          for (let i = 0; i < bmp.w; i++) {
            const a = bmp.a[j * bmp.w + i];
            if (a > 0.003) cv.blend(dx + i, dy + j, color, a);
          }
        }
      }
    }
    pen += font.advances[gid] * scale;
    prev = gid;
  }
  return pen - x;
}

// Advance of a single character at a size (no kerning, no tracking).
export function advanceFor(font: TTFont, ch: string, sizePx: number): number {
  return (font.advances[glyphId(font, ch)] * sizePx) / font.unitsPerEm;
}

// ---------------------------------------------------------------------------
// The four bundled faces, loaded relative to this file.
function fontPath(file: string): string {
  return new URL(`./fonts/${file}`, import.meta.url).pathname;
}
export const SERIF_B: TTFont = loadFont(fontPath("serif-bold.ttf"), "serif-bold");
export const SERIF_R: TTFont = loadFont(fontPath("serif-regular.ttf"), "serif-regular");
export const SANS_B: TTFont = loadFont(fontPath("sans-bold.ttf"), "sans-bold");
export const SANS_R: TTFont = loadFont(fontPath("sans-regular.ttf"), "sans-regular");
