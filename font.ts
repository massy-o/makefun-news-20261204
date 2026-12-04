// glyphlab/font.ts — hand-drawn vector glyph engine + fonts.
// Authored from scratch for news-image-20261204, phase 1 (lettering lab).
// No system fonts, no canvas text APIs: every glyph is a set of stroked
// centerline paths and filled shapes in a 1000-unit em space, rasterized
// by signed-distance coverage. Baseline y=0, y grows UP. Cap height 700,
// x-height 500, descender floor -220.

import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

// ---------------------------------------------------------------------------
// Path command builders. A Cmd is a tuple: ["M",x,y] | ["L",x,y] |
// ["Q",cx,cy,x,y] | ["C",x1,y1,x2,y2,x,y] | ["Z"].
export type Cmd = (string | number)[];
export const M = (x: number, y: number): Cmd => ["M", x, y];
export const L = (x: number, y: number): Cmd => ["L", x, y];
export const Q = (cx: number, cy: number, x: number, y: number): Cmd => ["Q", cx, cy, x, y];
export const C = (x1: number, y1: number, x2: number, y2: number, x: number, y: number): Cmd =>
  ["C", x1, y1, x2, y2, x, y];
export const Z: Cmd = ["Z"];

// A Part is either a stroked centerline path (k:"s", w = stroke width in em
// units) or a filled closed path (k:"f"). A stroked part may carry a role:
// r:"bar" marks crossbars, whose width is set by the size master, not by w.
export interface Part {
  k: "s" | "f";
  w: number;
  r?: string;
  // Optional per-vertex stroke widths (aligned with the flattened points
  // of a single polyline subpath) for smoothly stressed strokes.
  wv?: number[];
  p: Cmd[];
}
export const S = (w: number, ...p: Cmd[]): Part => ({ k: "s", w, p });
export const BAR = (...p: Cmd[]): Part => ({ k: "s", w: 10, r: "bar", p });
export const F = (...p: Cmd[]): Part => ({ k: "f", w: 0, p });

export interface Glyph {
  a: number; // advance width in em units
  parts: Part[];
}
export const G = (a: number, ...parts: Part[]): Glyph => ({ a, parts });

// Filled disc (for i/j dots, periods, colons).
const KAPPA = 0.5522847498;
export function disc(cx: number, cy: number, r: number): Part {
  const k = KAPPA * r;
  return F(
    M(cx + r, cy),
    C(cx + r, cy + k, cx + k, cy + r, cx, cy + r),
    C(cx - k, cy + r, cx - r, cy + k, cx - r, cy),
    C(cx - r, cy - k, cx - k, cy - r, cx, cy - r),
    C(cx + k, cy - r, cx + r, cy - k, cx + r, cy),
    Z,
  );
}

// Stroked closed ellipse (bowls, o, 0, 8, ...).
export function ell(cx: number, cy: number, rx: number, ry: number, w: number): Part {
  const kx = KAPPA * rx;
  const ky = KAPPA * ry;
  return S(
    w,
    M(cx + rx, cy),
    C(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry),
    C(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy),
    C(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry),
    C(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy),
    Z,
  );
}

// Filled axis-aligned box in glyph space (serif slabs, bars).
export function box(x: number, y: number, w: number, h: number): Part {
  return F(M(x, y), L(x + w, y), L(x + w, y + h), L(x, y + h), Z);
}

// Open elliptical arc as a stroked polyline (centerline on the ellipse).
// Angles in degrees, 0 = +x axis, positive CCW (y grows up).
export function arcPath(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number): Cmd[] {
  const cmds: Cmd[] = [];
  const steps = Math.max(2, Math.ceil(Math.abs(a1 - a0) / 9));
  for (let i = 0; i <= steps; i++) {
    const t = (a0 + ((a1 - a0) * i) / steps) * (Math.PI / 180);
    const x = cx + rx * Math.cos(t), y = cy + ry * Math.sin(t);
    cmds.push(i === 0 ? M(x, y) : L(x, y));
  }
  return cmds;
}

// A bowl (o, 0, the rounds of a/b/d/p/q/g, 6/8/9) as ONE closed elliptical
// polyline whose stroke width varies smoothly with angle: full wThick at
// the sides, wThin at top and bottom. Real thick-thin contrast with a
// smooth oval counter — no width steps at arc joins — and because the
// widths ride through the size masters, bowls lighten at text size too.
export function stressedBowl(
  cx: number, cy: number, rx: number, ry: number, wThick: number, wThin: number,
): Part {
  const pts: Cmd[] = [];
  const wv: number[] = [];
  const N = 60;
  for (let i = 0; i <= N; i++) {
    const th = (i / N) * Math.PI * 2;
    const x = cx + rx * Math.cos(th), y = cy + ry * Math.sin(th);
    pts.push(i === 0 ? M(x, y) : L(x, y));
    wv.push(wThin + (wThick - wThin) * Math.pow(Math.abs(Math.cos(th)), 1.5));
  }
  return { k: "s", w: wThick, wv, p: pts };
}

// Width model: glyphs are authored against (thickRef, thinRef). Each size
// master maps authored widths to rendered widths: display keeps full stems
// with thin horizontals (~2.5:1 serif contrast); the text master (~16px)
// lightens stems ~30%, relaxes contrast to ~1.6:1, and gives crossbars
// (role "bar") a fixed fraction of the master's thin width.
export interface WidthModel {
  thickRef: number;
  thinRef: number;
  dispThick: number;
  dispThin: number;
  textThick: number;
  textThin: number;
  barDispF: number; // crossbar width = thin target * factor
  barTextF: number;
}
export interface Font {
  name: string;
  glyphs: Record<string, Glyph>;
  wm: WidthModel;
}
export function makeFont(name: string, glyphs: Record<string, Glyph>, wm: WidthModel): Font {
  return { name, glyphs, wm };
}
export function getGlyph(font: Font, ch: string): Glyph {
  return font.glyphs[ch] ?? font.glyphs["?"] ?? { a: 500, parts: [] };
}

// ---------------------------------------------------------------------------
// Flattening: curves become polylines in glyph space.
type Pt = [number, number];

function flatten(cmds: Cmd[], steps = 14): Pt[][] {
  const subs: Pt[][] = [];
  let cur: Pt[] = [];
  let pos: Pt = [0, 0];
  let start: Pt = [0, 0];
  const push = (p: Pt) => cur.push(p);
  for (const c of cmds) {
    const op = c[0] as string;
    if (op === "M") {
      if (cur.length > 1) subs.push(cur);
      pos = [c[1] as number, c[2] as number];
      start = pos;
      cur = [pos];
    } else if (op === "L") {
      pos = [c[1] as number, c[2] as number];
      push(pos);
    } else if (op === "Q") {
      const cx = c[1] as number, cy = c[2] as number;
      const x = c[3] as number, y = c[4] as number;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        push([
          u * u * pos[0] + 2 * u * t * cx + t * t * x,
          u * u * pos[1] + 2 * u * t * cy + t * t * y,
        ]);
      }
      pos = [x, y];
    } else if (op === "C") {
      const x1 = c[1] as number, y1 = c[2] as number;
      const x2 = c[3] as number, y2 = c[4] as number;
      const x = c[5] as number, y = c[6] as number;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        push([
          u * u * u * pos[0] + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x,
          u * u * u * pos[1] + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y,
        ]);
      }
      pos = [x, y];
    } else if (op === "Z") {
      if (cur.length > 0 && (cur[0][0] !== pos[0] || cur[0][1] !== pos[1])) push(start);
      pos = start;
    }
  }
  if (cur.length > 1) subs.push(cur);
  return subs;
}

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
}

// ---------------------------------------------------------------------------
// Glyph rasterizer with per-(font, char, size) bitmap cache.
// Coverage is computed on a 2x2 subpixel grid: strokes use a signed-distance
// falloff, fills use the nonzero winding rule.
interface Bitmap {
  w: number;
  h: number;
  a: Float32Array;
  gx0: number; // glyph-space x of bitmap left edge
  gy1: number; // glyph-space y of bitmap top edge
  adv: number; // advance in px
}
const bitmapCache = new Map<string, Bitmap>();

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const ex = ax + t * dx - px, ey = ay + t * dy - py;
  return Math.sqrt(ex * ex + ey * ey);
}

// ---------------------------------------------------------------------------
// Optical size masters. sizePx <= 20 is the "text" master (brief copy):
// lighter stems, taller x-height, looser fitting. Larger is "display".
export const isTextMaster = (sizePx: number): boolean => sizePx <= 20;

// Map an authored stroke width to the rendered width for this master.
function mapWidth(font: Font, w: number, textM: boolean): number {
  const wm = font.wm;
  const thickT = textM ? wm.textThick : wm.dispThick;
  const thinT = textM ? wm.textThin : wm.dispThin;
  if (w >= wm.thickRef) return (w * thickT) / wm.thickRef;
  if (w >= wm.thinRef) return thinT + ((w - wm.thinRef) * (thickT - thinT)) / (wm.thickRef - wm.thinRef);
  return (w * thinT) / wm.thinRef;
}
function mapW(font: Font, part: Part, textM: boolean): number {
  const wm = font.wm;
  if (part.r === "bar") {
    const thinT = textM ? wm.textThin : wm.dispThin;
    return thinT * (textM ? wm.barTextF : wm.barDispF);
  }
  return mapWidth(font, part.w, textM);
}

// Text master: stretch the x-height zone (0..500) by 1.09, blending back to
// the authored height at cap height (700) so caps and ascenders stay put.
function optY(y: number): number {
  if (y <= 0) return y;
  if (y < 500) return y * 1.09;
  if (y < 700) return 545 + (y - 500) * 0.775;
  return y;
}

// Advance (px) of one character under the current master: text master fits
// looser (+4%) and boosts the serif capital I so it can never vanish.
export function advanceFor(font: Font, ch: string, sizePx: number): number {
  let a = getGlyph(font, ch).a;
  if (isTextMaster(sizePx)) {
    a *= 1.04;
    if (font.name === "serif" && ch === "I") a *= 1.12;
  }
  return a * (sizePx / 1000);
}
// Extra tracking (px) the text master adds on top of any caller tracking.
// Repo edit (phase 2): the Qwen audit found the sans text master slightly
// tight at 16px, so SANS text-master copy gets its auto tracking raised
// from 3% to 6% of size (+3pt of size). Serif tracking is unchanged.
function autoTracking(font: Font, sizePx: number): number {
  if (!isTextMaster(sizePx)) return 0;
  return sizePx * (font.name === "sans" ? 0.06 : 0.03);
}

// Distance from a point to a butt cap: the flat segment across the stroke
// end, perpendicular to the path direction. Gives strokes sharp, angled
// terminal cuts instead of round caps.
function capDist(px: number, py: number, ex: number, ey: number, ix: number, iy: number, hw: number): number {
  let dx = ex - ix, dy = ey - iy;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;
  dx /= len; dy /= len;
  const nx = -dy, ny = dx;
  return segDist(px, py, ex + nx * hw, ey + ny * hw, ex - nx * hw, ey - ny * hw);
}

// Signed distance to a convex quad: negative inside, positive outside.
// Used for miter joins.
function quadSDist(px: number, py: number, q: Pt[]): number {
  let sign = 0;
  let d = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const cross = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
    if (cross !== 0) {
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (s !== sign) sign = 2;
    }
    const dd = segDist(px, py, a[0], a[1], b[0], b[1]);
    if (dd < d) d = dd;
  }
  return sign !== 2 ? -d : d;
}

// Clearance of a stroked polyline: signed distance to the stroke REGION
// (negative inside, positive outside). Butt caps on open ends, mitered
// joins at sharp interior vertices, round joins elsewhere. Supports
// per-vertex widths (ws) for smoothly stressed strokes; the width at a
// segment's closest point is interpolated between its endpoint widths.
function strokeClear(px: number, py: number, sub: Pt[], closed: boolean, w: number, ws: number[] | null): number {
  const n = sub.length;
  let best = Infinity;
  for (let i = 0; i + 1 < n; i++) {
    const a = sub[i], b = sub[i + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : ((px - a[0]) * dx + (py - a[1]) * dy) / len2;
    const tc = Math.max(0, Math.min(1, t));
    const ex = a[0] + tc * dx - px, ey = a[1] + tc * dy - py;
    const d = Math.sqrt(ex * ex + ey * ey);
    const hw = (ws ? ws[i] + (ws[i + 1] - ws[i]) * tc : w) / 2;
    let clr = d - hw;
    // Beyond a butt cap, clearance is the distance to the cap face itself.
    if (!closed && i === 0 && t <= 0) clr = capDist(px, py, a[0], a[1], b[0], b[1], hw);
    else if (!closed && i === n - 2 && t >= 1) clr = capDist(px, py, b[0], b[1], a[0], a[1], hw);
    if (clr < best) best = clr;
    if (best <= -40) return best;
  }
  // Miter joins at sharp vertices (uniform-width strokes only).
  if (!ws) {
    const hw = w / 2;
    const m = closed ? n - 1 : n; // unique vertex count
    const vFrom = closed ? 0 : 1;
    const vTo = closed ? m - 1 : n - 2;
    for (let i = vFrom; i <= vTo; i++) {
      const v = sub[i];
      const prev = sub[closed ? (i + m - 1) % m : i - 1];
      const next = sub[closed ? (i + 1) % m : i + 1];
      let d1x = v[0] - prev[0], d1y = v[1] - prev[1];
      let d2x = next[0] - v[0], d2y = next[1] - v[1];
      const l1 = Math.sqrt(d1x * d1x + d1y * d1y), l2 = Math.sqrt(d2x * d2x + d2y * d2y);
      if (l1 === 0 || l2 === 0) continue;
      d1x /= l1; d1y /= l1; d2x /= l2; d2y /= l2;
      const cosA = d1x * d2x + d1y * d2y;
      if (cosA > 0.86) continue; // gentle bend: round join is fine
      const n1x = -d1y, n1y = d1x, n2x = -d2y, n2y = d2x;
      for (const s of [1, -1]) {
        let mx = (n1x + n2x) * s, my = (n1y + n2y) * s;
        const ml = Math.sqrt(mx * mx + my * my);
        if (ml < 0.05) continue;
        mx /= ml; my /= ml;
        const cosHalf = ml / 2;
        const mlen = Math.min(hw / Math.max(cosHalf, 0.35), hw * 2.4);
        const quad: Pt[] = [
          v,
          [v[0] + n1x * hw * s, v[1] + n1y * hw * s],
          [v[0] + mx * mlen, v[1] + my * mlen],
          [v[0] + n2x * hw * s, v[1] + n2y * hw * s],
        ];
        const dd = quadSDist(px, py, quad);
        if (dd < best) best = dd;
        if (best <= -40) return best;
      }
    }
  }
  return best;
}

function rasterize(font: Font, ch: string, sizePx: number): Bitmap {
  const key = font.name + "|" + ch + "|" + sizePx;
  const hit = bitmapCache.get(key);
  if (hit) return hit;
  const glyph = getGlyph(font, ch);
  const scale = sizePx / 1000;
  const SS = 2;
  const textM = isTextMaster(sizePx);
  // Text-master point transform: taller x-height; serif I widened in place.
  const txPt = (p: Pt): Pt => {
    if (!textM) return p;
    const x = font.name === "serif" && ch === "I" ? 215 + (p[0] - 215) * 1.3 : p[0];
    return [x, optY(p[1])];
  };

  // Flatten all parts once (widths mapped through the size master, points
  // through the master transform), tracking the glyph-space bounding box.
  interface FlatPart {
    k: "s" | "f";
    w: number;
    subs: Pt[][];
    closed: boolean[];
    ws: (number[] | null)[];
    minx: number; miny: number; maxx: number; maxy: number;
  }
  const flats: FlatPart[] = [];
  let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
  for (const part of glyph.parts) {
    const w = part.k === "s" ? mapW(font, part, textM) : 0;
    const rawSubs = flatten(part.p);
    const subs = rawSubs.map((sub) => sub.map(txPt));
    const closed = subs.map(
      (sub) =>
        sub.length > 2 &&
        sub[0][0] === sub[sub.length - 1][0] &&
        sub[0][1] === sub[sub.length - 1][1],
    );
    // Per-vertex widths (stressed strokes), mapped through the master.
    const ws: (number[] | null)[] = rawSubs.map((sub, si) =>
      part.wv && rawSubs.length === 1 && part.wv.length === sub.length
        ? part.wv.map((wv) => mapWidth(font, wv, textM))
        : null,
    );
    const maxW = part.wv ? Math.max(...part.wv.map((wv) => mapWidth(font, wv, textM))) : w;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const sub of subs) {
      for (const p of sub) {
        if (p[0] < minx) minx = p[0];
        if (p[0] > maxx) maxx = p[0];
        if (p[1] < miny) miny = p[1];
        if (p[1] > maxy) maxy = p[1];
      }
    }
    const pad = part.k === "s" ? maxW / 2 + 4 : 4;
    minx -= pad; miny -= pad; maxx += pad; maxy += pad;
    flats.push({ k: part.k, w, subs, closed, ws, minx, miny, maxx, maxy });
    if (minx < gx0) gx0 = minx;
    if (miny < gy0) gy0 = miny;
    if (maxx > gx1) gx1 = maxx;
    if (maxy > gy1) gy1 = maxy;
  }
  if (!isFinite(gx0)) {
    gx0 = 0; gy0 = 0; gx1 = 0; gy1 = 0;
  }
  const bw = Math.max(1, Math.ceil((gx1 - gx0) * scale));
  const bh = Math.max(1, Math.ceil((gy1 - gy0) * scale));
  const alpha = new Float32Array(bw * bh);
  const fall = (1 / scale) / SS; // subpixel size in glyph units

  for (let j = 0; j < bh; j++) {
    for (let i = 0; i < bw; i++) {
      let cov = 0;
      for (let sj = 0; sj < SS; sj++) {
        for (let si = 0; si < SS; si++) {
          const px = gx0 + ((i + (si + 0.5) / SS) / scale);
          const py = gy1 - ((j + (sj + 0.5) / SS) / scale);
          let best = 0;
          for (const fp of flats) {
            if (px < fp.minx || px > fp.maxx || py < fp.miny || py > fp.maxy) continue;
            if (fp.k === "s") {
              let clr = Infinity;
              for (let sIdx = 0; sIdx < fp.subs.length; sIdx++) {
                const cc = strokeClear(px, py, fp.subs[sIdx], fp.closed[sIdx], fp.w, fp.ws[sIdx]);
                if (cc < clr) clr = cc;
              }
              const c = Math.max(0, Math.min(1, -clr / fall + 0.5));
              if (c > best) best = c;
            } else {
              // nonzero winding over all subpaths of this fill part
              let wn = 0;
              for (const sub of fp.subs) {
                for (let sIdx = 0; sIdx + 1 < sub.length; sIdx++) {
                  const ax = sub[sIdx][0], ay = sub[sIdx][1];
                  const bx = sub[sIdx + 1][0], by = sub[sIdx + 1][1];
                  if (ay <= py) {
                    if (by > py && (bx - ax) * (py - ay) - (px - ax) * (by - ay) > 0) wn++;
                  } else {
                    if (by <= py && (bx - ax) * (py - ay) - (px - ax) * (by - ay) < 0) wn--;
                  }
                }
              }
              if (wn !== 0) best = 1;
            }
            if (best >= 1) break;
          }
          cov += best;
        }
      }
      alpha[j * bw + i] = cov / (SS * SS);
    }
  }
  const bmp: Bitmap = { w: bw, h: bh, a: alpha, gx0, gy1, adv: advanceFor(font, ch, sizePx) };
  bitmapCache.set(key, bmp);
  return bmp;
}

// ---------------------------------------------------------------------------
// Text layout + drawing. (x, y) is the pen position at the baseline.
export function textWidth(font: Font, text: string, sizePx: number, tracking = 0): number {
  const effT = tracking + autoTracking(font, sizePx);
  let w = 0;
  for (const ch of text) {
    w += advanceFor(font, ch, sizePx) + effT;
  }
  return text.length > 0 ? w - effT : 0;
}

export function drawText(
  cv: Canvas,
  font: Font,
  text: string,
  x: number,
  yBaseline: number,
  sizePx: number,
  color: RGB,
  tracking = 0,
): number {
  const effT = tracking + autoTracking(font, sizePx);
  let pen = x;
  for (const ch of text) {
    if (ch === " ") {
      pen += advanceFor(font, " ", sizePx) + effT;
      continue;
    }
    const bmp = rasterize(font, ch, sizePx);
    const dx = Math.round(pen + bmp.gx0 * (sizePx / 1000));
    const dy = Math.round(yBaseline - bmp.gy1 * (sizePx / 1000));
    for (let j = 0; j < bmp.h; j++) {
      for (let i = 0; i < bmp.w; i++) {
        const a = bmp.a[j * bmp.w + i];
        if (a > 0.003) cv.blend(dx + i, dy + j, color, a);
      }
    }
    pen += bmp.adv + effT;
  }
  return pen - x;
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
// SERIF family. Main stroke 148, thin stroke 94 (horizontals and the rising
// diagonals). Serifs are BRACKETED slabs: a filled polygon that runs full
// width along the baseline, steps in at a shallow angle, and meets the stem
// (half-width ~74) with a small triangular bracket instead of a stick-on
// tick. Stems get one at the baseline and at their head.
const SB = (cx: number, half = 95): Part => {
  const sh = Math.min(70, half * 0.72);
  return F(
    M(cx - half, 0), L(cx + half, 0), L(cx + half, 18),
    L(cx + sh, 54), L(cx - sh, 54), L(cx - half, 18), Z,
  );
};
const ST = (cx: number, top: number, half = 95): Part => {
  const sh = Math.min(70, half * 0.72);
  return F(
    M(cx - half, top), L(cx + half, top), L(cx + half, top - 18),
    L(cx + sh, top - 54), L(cx - sh, top - 54), L(cx - half, top - 18), Z,
  );
};

export const SERIF_GLYPHS: Record<string, Glyph> = {
  // ---- lowercase -----------------------------------------------------------
  a: G(545, // double-storey: compact upper bowl + lower bowl, open counters
    stressedBowl(246, 390, 152, 102, 148, 62),
    stressedBowl(252, 148, 168, 140, 148, 62),
    S(148, M(424, 500), L(424, 0)),
    SB(424)),
  b: G(560,
    S(148, M(115, 700), L(115, 0)), SB(115), ST(115, 700),
    stressedBowl(292, 250, 178, 248, 148, 62)),
  c: G(505,
    S(148, M(445, 415), C(390, 495, 270, 510, 195, 445), C(95, 360, 95, 140, 195, 58), C(270, -8, 390, 5, 445, 85))),
  d: G(560,
    stressedBowl(278, 250, 178, 248, 148, 62),
    S(148, M(460, 700), L(460, 0)), SB(460), ST(460, 700)),
  e: G(545, // crossbar lower (238) and thin (role "bar"): bigger upper eye
    BAR(M(102, 238), L(452, 238)),
    S(148, M(452, 238), C(452, 428, 382, 512, 266, 512), C(148, 512, 98, 398, 98, 252), C(98, 112, 192, 0, 294, 0), C(366, 0, 426, 30, 452, 82))),
  f: G(330,
    S(148, M(395, 655), C(300, 690, 195, 665, 190, 545), L(185, 0)),
    SB(185),
    S(94, M(70, 468), L(330, 468))),
  g: G(580, // upper bowl ~55% x-height tall, thin neck, wide lower loop, ear
    stressedBowl(262, 362, 168, 138, 148, 60),
    S(120, M(430, 494), C(468, 538, 508, 524, 514, 456)), // ear
    S(120, M(430, 470), L(430, -30), C(430, -72, 408, -100, 372, -112)), // neck into loop
    stressedBowl(258, -105, 178, 105, 148, 60)), // lower loop
  h: G(565,
    S(148, M(115, 700), L(115, 0)), SB(115), ST(115, 700),
    S(148, M(115, 332), C(121, 452, 215, 500, 297, 497), C(387, 494, 449, 428, 455, 300), L(455, 0)),
    SB(455)),
  i: G(300,
    S(148, M(115, 500), L(115, 0)), SB(115), ST(115, 500),
    disc(115, 652, 84)), // dot well clear of the 500 stem head
  j: G(320,
    S(148, M(320, 500), L(320, -85), C(320, -180, 255, -222, 175, -212), C(120, -205, 95, -175, 90, -138)),
    disc(320, 652, 84)),
  k: G(545,
    S(148, M(115, 700), L(115, 0)), SB(115), ST(115, 700),
    S(148, M(435, 500), L(150, 255)),
    S(148, M(190, 305), L(445, 0))),
  l: G(300,
    S(148, M(115, 700), L(115, 0)), SB(115), ST(115, 700)),
  m: G(645, // three full stems to the baseline, two arches springing at ~66%
    S(148, M(100, 500), L(100, 0)), SB(100), ST(100, 500),
    S(148, M(318, 500), L(318, 0)), SB(318),
    S(148, M(536, 500), L(536, 0)), SB(536),
    S(148, M(100, 332), C(105, 450, 172, 498, 232, 494), C(288, 490, 314, 432, 318, 310)),
    S(148, M(318, 332), C(323, 450, 390, 498, 450, 494), C(506, 490, 532, 432, 536, 310))),
  n: G(565,
    S(148, M(100, 500), L(100, 0)), SB(100), ST(100, 500),
    S(148, M(452, 500), L(452, 0)), SB(452),
    S(148, M(100, 332), C(106, 452, 200, 500, 282, 497), C(372, 494, 446, 428, 452, 290))),
  o: G(540, stressedBowl(272, 250, 202, 262, 148, 62)), // overshoot: -12..512
  p: G(560,
    S(148, M(115, 500), L(115, -220)), ST(115, 500),
    stressedBowl(292, 250, 178, 248, 148, 62)),
  q: G(560,
    stressedBowl(278, 250, 178, 248, 148, 62),
    S(148, M(460, 500), L(460, -220)), ST(460, 500),
    S(120, M(460, -220), C(505, -215, 532, -188, 540, -148))),
  r: G(500, // arm ~26% shorter, springs high, teardrop terminal
    S(148, M(115, 500), L(115, 0)), SB(115), ST(115, 500),
    S(148, M(115, 315), C(122, 445, 205, 478, 282, 472), C(330, 465, 352, 442, 360, 392)),
    disc(360, 392, 36)),
  s: G(500, // wider spine, open counters, slight overshoot
    S(140, M(438, 430), C(395, 505, 275, 518, 200, 465), C(105, 398, 120, 300, 228, 250), C(336, 200, 440, 165, 425, 70), C(410, -2, 255, -20, 172, 25), C(125, 52, 100, 80, 92, 118))),
  t: G(360,
    S(148, M(245, 640), L(245, 120), C(245, 35, 295, -6, 385, 4)),
    S(94, M(115, 468), L(385, 468))),
  u: G(565,
    S(148, M(110, 500), L(110, 190), C(112, 60, 200, -6, 285, 2), C(370, 10, 448, 65, 450, 195), L(450, 500)),
    S(148, M(450, 500), L(450, 0)), SB(450), ST(110, 500), ST(450, 500)),
  v: G(525,
    S(150, M(85, 500), L(262, 0)),
    S(96, M(262, 0), L(440, 500)),
    ST(85, 500, 78), ST(440, 500, 78)),
  w: G(645, // widened ~20%: one zigzag, shared middle vertex pinched high
    S(150, M(60, 500), L(178, 0)),
    S(96, M(178, 0), L(310, 470)),
    S(150, M(310, 470), L(438, 0)),
    S(96, M(438, 0), L(562, 500)),
    ST(60, 500, 72), ST(562, 500, 72)),
  x: G(530,
    S(150, M(95, 500), L(435, 0)),
    S(96, M(435, 500), L(95, 0))),
  y: G(530,
    S(150, M(90, 500), L(258, 128)),
    S(96, M(442, 500), L(258, 128)),
    S(148, M(258, 128), C(252, -30, 205, -150, 112, -182), C(58, -200, 24, -172, 18, -128))), // descender sweeps away left
  z: G(545,
    S(94, M(105, 500), L(440, 500)),
    S(148, M(440, 500), L(100, 0)),
    S(94, M(100, 0), L(445, 0))),
  "ñ": G(565,
    S(148, M(100, 500), L(100, 0)), SB(100),
    S(148, M(452, 500), L(452, 0)), SB(452),
    S(148, M(100, 332), C(106, 452, 200, 500, 282, 497), C(372, 494, 446, 428, 452, 290)),
    S(120, M(105, 668), C(180, 618, 252, 700, 322, 662), C(378, 634, 424, 650, 450, 680))),

  // ---- capitals ------------------------------------------------------------
  A: G(570,
    S(150, M(75, 0), L(285, 700)), SB(75),
    S(96, M(285, 700), L(495, 0)), SB(495),
    S(94, M(160, 238), L(410, 238))),
  B: G(580,
    S(148, M(120, 700), L(120, 0)), SB(120), ST(120, 700),
    S(148, M(120, 692), C(300, 700, 415, 645, 412, 528), C(409, 425, 315, 368, 120, 362)),
    S(148, M(120, 362), C(330, 362, 452, 305, 448, 182), C(444, 62, 315, 8, 120, 6))),
  C: G(560,
    S(148, M(462, 555), C(405, 672, 258, 705, 178, 622), C(62, 495, 62, 205, 178, 78), C(258, -5, 405, 28, 462, 145))),
  D: G(600,
    S(148, M(120, 700), L(120, 0)), SB(120), ST(120, 700),
    S(148, M(120, 695), C(330, 700, 468, 565, 468, 350), C(468, 135, 330, 5, 120, 5))),
  E: G(545,
    S(148, M(120, 700), L(120, 0)), SB(120), ST(120, 700),
    S(94, M(120, 700), L(465, 700)),
    S(94, M(120, 352), L(415, 352)),
    S(94, M(120, 0), L(465, 0))),
  F: G(510,
    S(148, M(120, 700), L(120, 0)), SB(120), ST(120, 700),
    S(94, M(120, 700), L(465, 700)),
    S(94, M(120, 352), L(405, 352))),
  G: G(590,
    S(148, M(462, 555), C(405, 672, 258, 705, 178, 622), C(62, 495, 62, 205, 178, 78), C(258, -5, 405, 28, 462, 145)),
    S(148, M(468, 318), L(345, 318)),
    S(148, M(468, 318), L(468, 80))),
  H: G(570,
    S(148, M(115, 700), L(115, 0)), SB(115), ST(115, 700),
    S(148, M(455, 700), L(455, 0)), SB(455), ST(455, 700),
    S(94, M(115, 350), L(455, 350))),
  I: G(430, // wide bracketed slabs top and bottom: the I can never vanish
    S(148, M(215, 700), L(215, 0)),
    ST(215, 700, 150), SB(215, 150)),
  J: G(430,
    S(148, M(430, 700), L(430, 150), C(430, 35, 345, -12, 252, -6), C(168, 0, 115, 48, 106, 118)),
    ST(430, 700)),
  K: G(580,
    S(148, M(120, 700), L(120, 0)), SB(120), ST(120, 700),
    S(148, M(442, 700), L(155, 338)),
    S(148, M(200, 392), L(462, 0))),
  L: G(520,
    S(148, M(120, 700), L(120, 0)), SB(120), ST(120, 700),
    S(94, M(120, 0), L(462, 0))),
  M: G(725, // widened ~15%
    S(150, M(90, 0), L(90, 700)), SB(90), ST(90, 700),
    S(150, M(90, 700), L(360, 185)),
    S(96, M(360, 185), L(630, 700)),
    S(150, M(630, 700), L(630, 0)), SB(630), ST(630, 700)),
  N: G(580,
    S(148, M(110, 700), L(110, 0)), SB(110), ST(110, 700),
    S(148, M(460, 700), L(460, 0)), SB(460), ST(460, 700),
    S(148, M(110, 700), L(460, 0))),
  O: G(580, stressedBowl(288, 350, 222, 362, 148, 62)), // overshoot: -12..712
  P: G(560,
    S(148, M(120, 700), L(120, 0)), SB(120), ST(120, 700),
    S(148, M(120, 695), C(320, 700, 442, 625, 440, 515), C(438, 408, 320, 335, 120, 332))),
  Q: G(580,
    stressedBowl(288, 350, 222, 362, 148, 62),
    S(148, M(330, 128), L(505, -58))),
  R: G(580,
    S(148, M(120, 700), L(120, 0)), SB(120), ST(120, 700),
    S(148, M(120, 695), C(320, 700, 442, 625, 440, 515), C(438, 408, 320, 335, 120, 332)),
    S(148, M(255, 332), L(468, 0))),
  S: G(520,
    S(148, M(472, 592), C(415, 692, 262, 708, 182, 628), C(88, 532, 118, 402, 252, 344), C(386, 286, 482, 212, 452, 108), C(424, 12, 238, -14, 148, 48), C(102, 80, 80, 122, 72, 168))),
  T: G(570,
    S(94, M(65, 700), L(505, 700)),
    S(148, M(285, 700), L(285, 0)), SB(285)),
  U: G(580,
    S(148, M(110, 700), L(110, 205), C(110, 62, 205, -6, 288, 0), C(371, 6, 468, 62, 468, 205), L(468, 700)),
    S(148, M(468, 700), L(468, 0)), SB(468), ST(110, 700), ST(468, 700)),
  V: G(575,
    S(150, M(80, 700), L(288, 0)),
    S(96, M(288, 0), L(496, 700)),
    ST(80, 700, 78), ST(496, 700, 78)),
  W: G(665, // widened ~17%, shared middle vertex pinched high at (308,560)
    S(150, M(60, 700), L(180, 0)),
    S(96, M(180, 0), L(308, 560)),
    S(150, M(308, 560), L(436, 0)),
    S(96, M(436, 0), L(560, 700)),
    ST(60, 700, 72), ST(560, 700, 72)),
  X: G(570,
    S(150, M(95, 700), L(475, 0)),
    S(96, M(475, 700), L(95, 0))),
  Y: G(575,
    S(150, M(75, 700), L(283, 335)),
    S(96, M(500, 700), L(283, 335)),
    S(148, M(283, 335), L(283, 0)), SB(283)),
  Z: G(570,
    S(94, M(105, 700), L(470, 700)),
    S(148, M(470, 700), L(100, 0)),
    S(94, M(100, 0), L(475, 0))),
  "Ñ": G(580,
    S(148, M(110, 700), L(110, 0)), SB(110), ST(110, 700),
    S(148, M(460, 700), L(460, 0)), SB(460), ST(460, 700),
    S(148, M(110, 700), L(460, 0)),
    S(120, M(120, 812), C(200, 762, 280, 845, 360, 806), C(415, 780, 450, 792, 472, 818))),

  // ---- digits (tabular advance 560, full 700 height) -----------------------
  "0": G(560, stressedBowl(280, 350, 198, 362, 148, 62)), // full height, stressed
  "1": G(560,
    S(148, M(170, 560), L(330, 700)),
    S(148, M(330, 700), L(330, 0)),
    S(94, M(165, 0), L(495, 0))),
  "2": G(560, // diagonal lands on a flat filled base bar
    S(148, M(108, 548), C(140, 672, 258, 706, 342, 662), C(452, 604, 442, 478, 332, 366), C(238, 270, 150, 150, 128, 44)),
    box(100, -2, 382, 42)),
  "3": G(560,
    S(140, M(118, 598), C(198, 694, 358, 702, 420, 612), C(472, 538, 432, 424, 322, 396), C(442, 366, 496, 262, 450, 142), C(406, 28, 232, -6, 136, 54), C(104, 76, 86, 106, 80, 138))),
  "4": G(560,
    S(148, M(368, 700), L(368, 0)),
    S(148, M(368, 700), L(96, 196)),
    S(94, M(58, 196), L(482, 196))),
  "5": G(560,
    S(94, M(432, 700), L(152, 700)),
    S(148, M(152, 700), L(152, 428)),
    S(148, M(152, 428), C(238, 486, 356, 482, 424, 418), C(502, 344, 482, 138, 392, 54), C(302, -28, 158, -2, 102, 82))),
  "6": G(560,
    S(148, M(448, 606), C(368, 692, 228, 694, 158, 584), C(96, 484, 92, 330, 104, 196)),
    stressedBowl(272, 178, 176, 182, 140, 58)), // larger counter
  "7": G(560,
    S(94, M(92, 700), L(492, 700)),
    S(148, M(492, 700), L(262, 0))),
  "8": G(560,
    stressedBowl(290, 518, 146, 182, 140, 58),
    stressedBowl(290, 182, 180, 182, 140, 58)),
  "9": G(560,
    stressedBowl(285, 522, 172, 180, 140, 58), // larger counter
    S(148, M(460, 560), L(460, 230), C(458, 110, 385, 15, 275, -2))),

  // ---- punctuation ---------------------------------------------------------
  ".": G(280, disc(140, 72, 72)),
  ",": G(280, disc(150, 60, 68), S(130, M(150, 60), C(150, -10, 120, -70, 80, -95))),
  ":": G(280, disc(150, 470, 70), disc(150, 70, 70)),
  ";": G(280, disc(150, 470, 70), disc(150, 60, 68), S(130, M(150, 60), C(150, -10, 120, -70, 80, -95))),
  "'": G(260, disc(150, 600, 68), S(130, M(150, 600), C(150, 545, 125, 505, 88, 488))),
  '"': G(400,
    disc(110, 600, 62), S(120, M(110, 600), C(110, 548, 88, 510, 55, 495)),
    disc(290, 600, 62), S(120, M(290, 600), C(290, 548, 268, 510, 235, 495))),
  "!": G(280, S(140, M(150, 700), L(150, 180)), disc(150, 72, 72)),
  "?": G(520,
    S(140, M(105, 590), C(140, 690, 260, 706, 335, 652), C(415, 595, 400, 490, 320, 440), C(255, 400, 240, 350, 242, 290)),
    disc(242, 72, 72)),
  "-": G(390, S(150, M(45, 250), L(345, 250))), // lengthened: gap-dash-gap
  "–": G(480, S(150, M(50, 250), L(420, 250))),
  "—": G(620, S(150, M(40, 250), L(560, 250))),
  "$": G(560,
    S(140, M(280, 770), L(280, -70)),
    S(140, M(445, 600), C(400, 690, 240, 700, 180, 610), C(120, 520, 190, 440, 285, 400), C(380, 360, 450, 300, 420, 190), C(390, 85, 220, 60, 145, 140))),
  "%": G(620, // rings and slash thinned ~30% so they stay open at 16px
    S(88, M(455, 700), L(105, 0)),
    ell(165, 565, 95, 105, 82),
    ell(395, 135, 95, 105, 82)),
  "&": G(580,
    S(95, M(452, 655), C(400, 712, 295, 700, 272, 612), C(250, 528, 330, 462, 398, 408), C(478, 340, 486, 205, 408, 118), C(322, 25, 148, 45, 118, 160), C(92, 262, 180, 352, 292, 392), C(360, 418, 420, 400, 452, 340)),
    S(85, M(292, 392), L(478, -10))),
  "(": G(400, S(115, M(348, 725), C(195, 600, 118, 430, 118, 312), C(118, 195, 195, 25, 348, -105))), // open arc, never a "0"
  ")": G(400, S(115, M(52, 725), C(205, 600, 282, 430, 282, 312), C(282, 195, 205, 25, 52, -105))),
  "/": G(420, S(140, M(420, 720), L(120, -40))),
  "+": G(560, S(140, M(280, 90), L(280, 470)), S(140, M(110, 280), L(450, 280))),
  "=": G(560, S(140, M(110, 380), L(450, 380)), S(140, M(110, 180), L(450, 180))),
  "@": G(640, // rings thinned ~30%
    ell(300, 300, 215, 240, 88),
    ell(300, 300, 110, 130, 88),
    S(88, M(410, 300), L(410, 120), C(410, 40, 470, 30, 505, 80))),
  "#": G(560,
    S(130, M(200, 720), L(140, -40)), S(130, M(420, 720), L(360, -40)),
    S(130, M(90, 430), L(500, 430)), S(130, M(75, 170), L(485, 170))),
  "*": G(400,
    S(120, M(200, 300), L(200, 560)),
    S(120, M(90, 365), L(310, 495)),
    S(120, M(310, 365), L(90, 495))),
  " ": G(280),
};

// ---------------------------------------------------------------------------
// SANS family. Uniform stroke 160 (about 1/6 em) so nothing goes hairline at
// brief size. Arches are true ∩ curves over full-height stems; the 'u' cup
// is a true ∪. Dots sit a clear gap above their stems.
export const SANS_GLYPHS: Record<string, Glyph> = {
  // ---- lowercase -----------------------------------------------------------
  a: G(560, // single-storey: bowl + right stem
    S(160, M(455, 460), C(350, 505, 120, 470, 105, 255), C(90, 60, 320, -15, 455, 40)),
    S(160, M(455, 500), L(455, 0))),
  b: G(560,
    S(160, M(110, 700), L(110, 0)),
    S(160, M(110, 330), C(110, 480, 260, 505, 340, 470), C(470, 415, 470, 80, 340, 25), C(260, -5, 110, 20, 110, 170))),
  c: G(500,
    S(160, M(440, 420), C(380, 500, 260, 505, 190, 440), C(90, 350, 90, 150, 190, 60), C(260, -5, 380, 0, 440, 80))),
  d: G(560,
    S(160, M(450, 460), C(350, 505, 120, 470, 105, 255), C(90, 60, 320, -15, 450, 40)),
    S(160, M(450, 700), L(450, 0))),
  e: G(545, // crossbar lower (235) and thin (role "bar"): bigger upper eye
    BAR(M(105, 235), L(455, 235)),
    S(160, M(455, 235), C(455, 430, 380, 510, 265, 510), C(140, 510, 95, 390, 95, 250), C(95, 110, 190, 5, 290, 5), C(360, 5, 420, 35, 450, 80))),
  f: G(340,
    S(160, M(400, 640), C(300, 680, 190, 660, 185, 520), L(180, 0)),
    S(160, M(60, 470), L(330, 470))),
  g: G(560, // single-storey: closed bowl + descender stem with hook + ear
    S(160, M(455, 460), C(350, 505, 120, 470, 105, 255), C(90, 60, 320, -15, 455, 40)),
    S(160, M(455, 500), L(455, -60), C(455, -170, 380, -215, 290, -210), C(210, -205, 160, -170, 150, -120)),
    S(140, M(470, 505), L(545, 470))),
  h: G(565,
    S(160, M(110, 700), L(110, 0)),
    S(160, M(110, 330), C(116, 455, 215, 503, 300, 499), C(392, 495, 450, 432, 455, 300), L(455, 0))),
  i: G(280,
    S(160, M(110, 500), L(110, 0)),
    disc(110, 660, 82)), // dot bottom at 578: a clear 78-unit gap over the stem
  j: G(300,
    S(160, M(300, 500), L(300, -90), C(300, -190, 240, -225, 170, -215), C(120, -208, 95, -175, 92, -140)),
    disc(300, 660, 82)),
  k: G(540,
    S(160, M(110, 700), L(110, 0)),
    S(160, M(420, 500), L(150, 260)),
    S(160, M(185, 300), L(440, 0))),
  l: G(280, S(160, M(110, 700), L(110, 0))),
  m: G(640, // three full stems + two arches springing organically at ~66%
    S(160, M(100, 500), L(100, 0)),
    S(160, M(320, 500), L(320, 0)),
    S(160, M(540, 500), L(540, 0)),
    S(160, M(100, 330), C(105, 455, 185, 503, 242, 497), C(298, 491, 320, 432, 320, 310)),
    S(160, M(320, 330), C(325, 455, 405, 503, 462, 497), C(518, 491, 540, 432, 540, 310))),
  n: G(530,
    S(160, M(100, 500), L(100, 0)),
    S(160, M(430, 500), L(430, 0)),
    S(160, M(100, 330), C(106, 455, 200, 503, 282, 499), C(368, 495, 424, 432, 430, 300))),
  o: G(540, ell(265, 250, 205, 255, 160)),
  p: G(560,
    S(160, M(110, 500), L(110, -220)),
    S(160, M(110, 330), C(110, 480, 260, 505, 340, 470), C(470, 415, 470, 80, 340, 25), C(260, -5, 110, 20, 110, 170))),
  q: G(560,
    S(160, M(450, 460), C(350, 505, 120, 470, 105, 255), C(90, 60, 320, -15, 450, 40)),
    S(160, M(450, 500), L(450, -220))),
  r: G(490, // arm ~26% shorter, flat-cut terminal (butt cap)
    S(160, M(110, 500), L(110, 0)),
    S(160, M(110, 330), C(116, 452, 205, 482, 278, 476), C(325, 470, 350, 450, 358, 400))),
  s: G(490,
    S(160, M(430, 430), C(380, 505, 270, 510, 205, 460), C(110, 390, 130, 290, 230, 245), C(330, 200, 430, 160, 415, 75), C(400, 5, 260, -15, 175, 25), C(130, 45, 105, 75, 95, 110))),
  t: G(360,
    S(160, M(240, 640), L(240, 120), C(240, 30, 290, -5, 380, 5)),
    S(160, M(110, 470), L(380, 470))),
  u: G(565, // true ∪ cup: left stem down, bowl bottom, right stem up and down
    S(160, M(110, 500), L(110, 190), C(112, 60, 200, -5, 285, 0), C(370, 5, 448, 70, 450, 200), L(450, 500)),
    S(160, M(450, 500), L(450, 0))),
  v: G(530, S(160, M(90, 500), L(265, 0), L(440, 500))),
  w: G(640, // widened ~15%: split strokes, thin up-strokes, pinched vertex
    S(160, M(75, 500), L(185, 0)),
    S(112, M(185, 0), L(320, 440)),
    S(160, M(320, 440), L(455, 0)),
    S(112, M(455, 0), L(565, 500))),
  x: G(530,
    S(160, M(100, 500), L(430, 0)),
    S(160, M(430, 500), L(100, 0))),
  y: G(530,
    S(160, M(95, 500), L(265, 120)),
    S(160, M(445, 500), L(265, 120), L(265, -60), C(265, -160, 210, -215, 130, -210), C(80, -206, 55, -180, 48, -145))),
  z: G(545,
    S(160, M(100, 500), L(440, 500), L(100, 0), L(445, 0))),
  "ñ": G(530,
    S(160, M(100, 500), L(100, 0)),
    S(160, M(430, 500), L(430, 0)),
    S(160, M(100, 330), C(106, 455, 200, 503, 282, 499), C(368, 495, 424, 432, 430, 300)),
    S(140, M(110, 668), C(180, 618, 250, 700, 320, 662), C(375, 632, 420, 648, 448, 676))),

  // ---- capitals ------------------------------------------------------------
  A: G(580,
    S(160, M(80, 0), L(290, 700), L(500, 0)),
    S(160, M(165, 240), L(415, 240))),
  B: G(580,
    S(160, M(120, 700), L(120, 0)),
    S(160, M(120, 695), C(300, 700, 420, 640, 415, 525), C(410, 420, 320, 365, 120, 360)),
    S(160, M(120, 360), C(340, 360, 460, 300, 455, 185), C(450, 60, 320, 5, 120, 5))),
  C: G(560,
    S(160, M(460, 560), C(400, 680, 250, 705, 175, 620), C(60, 490, 60, 210, 175, 80), C(250, -5, 400, 20, 460, 140))),
  D: G(600,
    S(160, M(120, 700), L(120, 0)),
    S(160, M(120, 695), C(330, 700, 470, 560, 470, 350), C(470, 140, 330, 5, 120, 5))),
  E: G(545,
    S(160, M(130, 700), L(130, 0)),
    S(160, M(130, 700), L(470, 700)),
    S(160, M(130, 355), L(420, 355)),
    S(160, M(130, 0), L(470, 0))),
  F: G(510,
    S(160, M(130, 700), L(130, 0)),
    S(160, M(130, 700), L(470, 700)),
    S(160, M(130, 355), L(420, 355))),
  G: G(590,
    S(160, M(460, 560), C(400, 680, 250, 705, 175, 620), C(60, 490, 60, 210, 175, 80), C(250, -5, 400, 20, 460, 140)),
    S(160, M(470, 300), L(350, 300)),
    S(160, M(470, 300), L(470, 90))),
  H: G(580,
    S(160, M(120, 700), L(120, 0)),
    S(160, M(460, 700), L(460, 0)),
    S(160, M(120, 350), L(460, 350))),
  I: G(400, // stem with clear top/bottom arms so it never vanishes
    S(160, M(200, 700), L(200, 0)),
    S(160, M(80, 700), L(320, 700)),
    S(160, M(80, 0), L(320, 0))),
  J: G(440,
    S(160, M(420, 700), L(420, 140), C(420, 30, 340, -15, 250, -8), C(170, 0, 120, 45, 110, 110))),
  K: G(580,
    S(160, M(120, 700), L(120, 0)),
    S(160, M(440, 700), L(150, 330)),
    S(160, M(190, 380), L(460, 0))),
  L: G(520,
    S(160, M(120, 700), L(120, 0)),
    S(160, M(120, 0), L(460, 0))),
  M: G(730, // widened ~14%: split strokes, thin rising diagonal
    S(160, M(95, 0), L(95, 700)),
    S(160, M(95, 700), L(365, 175)),
    S(112, M(365, 175), L(635, 700)),
    S(160, M(635, 700), L(635, 0))),
  N: G(580,
    S(160, M(110, 0), L(110, 700), L(470, 0), L(470, 700))),
  O: G(580, ell(290, 350, 230, 355, 160)),
  P: G(560,
    S(160, M(120, 700), L(120, 0)),
    S(160, M(120, 695), C(320, 700, 440, 620, 438, 510), C(436, 400, 320, 330, 120, 330))),
  Q: G(580,
    ell(290, 350, 230, 355, 160),
    S(160, M(330, 120), L(500, -60))),
  R: G(580,
    S(160, M(120, 700), L(120, 0)),
    S(160, M(120, 695), C(320, 700, 440, 620, 438, 510), C(436, 400, 320, 330, 120, 330)),
    S(160, M(250, 330), L(470, 0))),
  S: G(520,
    S(160, M(470, 590), C(410, 690, 260, 705, 185, 625), C(90, 525, 120, 400, 250, 340), C(380, 280, 480, 210, 450, 110), C(420, 15, 240, -15, 150, 45), C(105, 75, 85, 115, 78, 155))),
  T: G(570,
    S(160, M(70, 700), L(510, 700)),
    S(160, M(290, 700), L(290, 0))),
  U: G(580,
    S(160, M(110, 700), L(110, 200), C(110, 60, 210, -5, 290, 0), C(370, 5, 470, 60, 470, 200), L(470, 700)),
    S(160, M(470, 700), L(470, 0))),
  V: G(575, S(160, M(80, 700), L(290, 0), L(500, 700))),
  W: G(650, // widened ~14%: split strokes, thin up-strokes, pinched vertex
    S(160, M(65, 700), L(180, 0)),
    S(112, M(180, 0), L(320, 570)),
    S(160, M(320, 570), L(460, 0)),
    S(112, M(460, 0), L(575, 700))),
  X: G(570,
    S(160, M(100, 700), L(480, 0)),
    S(160, M(480, 700), L(100, 0))),
  Y: G(575,
    S(160, M(80, 700), L(290, 330)),
    S(160, M(500, 700), L(290, 330), L(290, 0))),
  Z: G(570,
    S(160, M(110, 700), L(470, 700), L(110, 0), L(475, 0))),
  "Ñ": G(580,
    S(160, M(110, 0), L(110, 700), L(470, 0), L(470, 700)),
    S(140, M(120, 812), C(200, 762, 280, 845, 360, 806), C(415, 780, 450, 792, 472, 818))),

  // ---- digits (tabular advance 560, full 700 height) -----------------------
  "0": G(560, stressedBowl(280, 350, 203, 362, 160, 118)), // full height, mild stress
  "1": G(560,
    S(160, M(185, 575), L(335, 700)),
    S(160, M(335, 700), L(335, 0)),
    S(160, M(175, 0), L(495, 0))),
  "2": G(560, // diagonal lands on a flat filled base bar
    S(160, M(112, 552), C(145, 678, 262, 706, 344, 660), C(452, 600, 440, 472, 330, 362), C(230, 262, 132, 142, 130, 44)),
    box(102, -2, 376, 42)),
  "3": G(560,
    S(155, M(120, 600), C(200, 695, 360, 700, 420, 610), C(470, 535, 430, 420, 320, 395), C(440, 365, 495, 260, 450, 140), C(405, 25, 230, -5, 135, 55), C(105, 75, 88, 105, 82, 135))),
  "4": G(560,
    S(160, M(372, 700), L(98, 198)),
    S(160, M(60, 198), L(484, 198)),
    S(160, M(372, 700), L(372, 0))),
  "5": G(560,
    S(160, M(150, 700), L(434, 700)),
    S(160, M(150, 700), L(150, 430)),
    S(160, M(150, 430), C(236, 488, 358, 484, 426, 418), C(504, 342, 484, 136, 392, 52), C(300, -30, 158, -2, 102, 84))),
  "6": G(560,
    S(160, M(450, 604), C(342, 698, 182, 680, 130, 522), C(104, 438, 102, 320, 112, 214)),
    stressedBowl(276, 180, 172, 182, 160, 118)), // larger counter
  "7": G(560,
    S(160, M(94, 700), L(492, 700)),
    S(160, M(492, 700), L(264, 0))),
  "8": G(560,
    stressedBowl(290, 520, 148, 182, 155, 112),
    stressedBowl(290, 182, 182, 182, 155, 112)),
  "9": G(560,
    stressedBowl(286, 522, 172, 180, 160, 118), // larger counter
    S(160, M(460, 566), L(460, 232), C(458, 112, 386, 16, 276, -2))),

  // ---- punctuation ---------------------------------------------------------
  ".": G(280, disc(140, 78, 78)),
  ",": G(280, disc(150, 66, 74), S(140, M(150, 66), C(150, -6, 118, -68, 76, -94))),
  ":": G(280, disc(150, 472, 76), disc(150, 76, 76)),
  ";": G(280, disc(150, 472, 76), disc(150, 66, 74), S(140, M(150, 66), C(150, -6, 118, -68, 76, -94))),
  "'": G(260, disc(150, 606, 74), S(140, M(150, 606), C(150, 548, 124, 506, 86, 490))),
  '"': G(400,
    disc(110, 606, 68), S(130, M(110, 606), C(110, 552, 88, 512, 54, 497)),
    disc(290, 606, 68), S(130, M(290, 606), C(290, 552, 268, 512, 234, 497))),
  "!": G(280, S(150, M(150, 700), L(150, 185)), disc(150, 78, 78)),
  "?": G(520,
    S(150, M(105, 590), C(140, 690, 260, 706, 335, 652), C(415, 595, 400, 490, 320, 440), C(255, 400, 240, 350, 242, 290)),
    disc(242, 78, 78)),
  "-": G(390, S(160, M(45, 250), L(345, 250))), // lengthened: gap-dash-gap
  "–": G(480, S(160, M(50, 250), L(420, 250))),
  "—": G(620, S(160, M(40, 250), L(560, 250))),
  "$": G(560,
    S(150, M(280, 770), L(280, -70)),
    S(150, M(445, 600), C(400, 690, 240, 700, 180, 610), C(120, 520, 190, 440, 285, 400), C(380, 360, 450, 300, 420, 190), C(390, 85, 220, 60, 145, 140))),
  "%": G(620, // rings and slash thinned ~30%
    S(92, M(455, 700), L(105, 0)),
    ell(165, 565, 95, 105, 88),
    ell(395, 135, 95, 105, 88)),
  "&": G(580,
    S(102, M(452, 655), C(400, 712, 295, 700, 272, 612), C(250, 528, 330, 462, 398, 408), C(478, 340, 486, 205, 408, 118), C(322, 25, 148, 45, 118, 160), C(92, 262, 180, 352, 292, 392), C(360, 418, 420, 400, 452, 340)),
    S(92, M(292, 392), L(478, -10))),
  "(": G(400, S(120, M(348, 725), C(195, 600, 118, 430, 118, 312), C(118, 195, 195, 25, 348, -105))), // open arc, never a "0"
  ")": G(400, S(120, M(52, 725), C(205, 600, 282, 430, 282, 312), C(282, 195, 205, 25, 52, -105))),
  "/": G(420, S(150, M(420, 720), L(120, -40))),
  "+": G(560, S(150, M(280, 90), L(280, 470)), S(150, M(110, 280), L(450, 280))),
  "=": G(560, S(150, M(110, 380), L(450, 380)), S(150, M(110, 180), L(450, 180))),
  "@": G(640, // rings thinned ~30%
    ell(300, 300, 215, 240, 95),
    ell(300, 300, 110, 130, 95),
    S(95, M(410, 300), L(410, 120), C(410, 40, 470, 30, 505, 80))),
  "#": G(560,
    S(140, M(200, 720), L(140, -40)), S(140, M(420, 720), L(360, -40)),
    S(140, M(90, 430), L(500, 430)), S(140, M(75, 170), L(485, 170))),
  "*": G(400,
    S(130, M(200, 300), L(200, 560)),
    S(130, M(90, 365), L(310, 495)),
    S(130, M(310, 365), L(90, 495))),
  " ": G(280),
};

// ---------------------------------------------------------------------------
// Assembled fonts. Serif: display contrast 148:59 ≈ 2.5:1, text master
// 100:62 ≈ 1.6:1 with stems ~32% lighter. Sans: near-uniform, text master
// simply lightens everything ~30%.
export const SERIF: Font = makeFont("serif", SERIF_GLYPHS, {
  thickRef: 148, thinRef: 94,
  dispThick: 148, dispThin: 59,
  textThick: 100, textThin: 62,
  barDispF: 0.65, barTextF: 0.8,
});
export const SANS: Font = makeFont("sans", SANS_GLYPHS, {
  thickRef: 160, thinRef: 130,
  dispThick: 160, dispThin: 130,
  textThick: 112, textThin: 92,
  barDispF: 0.7, barTextF: 0.85,
});
