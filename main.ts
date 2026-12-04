// main.ts — "THE WORLD TODAY": the world's news of Friday 4 December 2026
// summed up in one 1024x1024 image (make.fun bounty news-image-20261204).
//
// V2 — the dense broadsheet architecture: 34 stories. Three illustrated
// hero cards, eight illustrated secondary cards, a day timeline, a
// region-count bar, a small pinned world map, a 23-item "ALSO ON FRIDAY"
// one-liner block, a DATE CHECK box and a methodology footer. Everything
// is drawn with the hand-built vector glyph engine in ./font.ts — no
// system fonts, no image assets, no network. Deterministic: two runs
// write byte-identical PNGs to /output/entry.png (and ./entry.png).

import { mkdirSync } from "node:fs";
import {
  SERIF, SANS, Canvas, drawText, textWidth, savePNG,
  type Font, type RGB,
} from "./font.ts";

// ---------------------------------------------------------------- palette
const PAPER: RGB = [250, 248, 243];
const INK: RGB = [22, 22, 28];
const RED: RGB = [163, 38, 30];
const NAVY: RGB = [30, 42, 68];
const TEAL: RGB = [70, 102, 110];
const OCHRE: RGB = [166, 124, 52];
const BROWN: RGB = [122, 84, 50];
const GRAY: RGB = [104, 106, 112];
const LAND: RGB = [219, 211, 192];
const COAST: RGB = [84, 80, 68];
const OCEAN: RGB = [235, 238, 239];
const MUTED: RGB = [104, 110, 128];
const FAINT: RGB = [203, 205, 211];
const WHITE: RGB = [255, 255, 255];
const GREEN: RGB = [43, 106, 62];       // badge: CONFIRMED
const AMBER: RGB = [171, 110, 18];      // badge: REPORTED
const BADGE_OFF: RGB = [33, 54, 102];   // badge: OFFICIAL

const W = 1024;
const MX = 26;             // page margin
const CW = W - 2 * MX;     // content width (972)

// ------------------------------------------------------- drawing helpers
// Anti-aliased filled disc.
function disc(cv: Canvas, cx: number, cy: number, r: number, color: RGB): void {
  const x0 = Math.floor(cx - r - 1), x1 = Math.ceil(cx + r + 1);
  const y0 = Math.floor(cy - r - 1), y1 = Math.ceil(cy + r + 1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const a = Math.max(0, Math.min(1, r + 0.5 - d));
      if (a > 0) cv.blend(x, y, color, a);
    }
  }
}

// Anti-aliased straight segment of the given width.
function seg(
  cv: Canvas, x0: number, y0: number, x1: number, y1: number,
  wdt: number, color: RGB,
): void {
  const r = wdt / 2;
  const minx = Math.floor(Math.min(x0, x1) - r - 1);
  const maxx = Math.ceil(Math.max(x0, x1) + r + 1);
  const miny = Math.floor(Math.min(y0, y1) - r - 1);
  const maxy = Math.ceil(Math.max(y0, y1) + r + 1);
  const dx = x1 - x0, dy = y1 - y0;
  const len2 = dx * dx + dy * dy || 1;
  for (let y = miny; y <= maxy; y++) {
    for (let x = minx; x <= maxx; x++) {
      const px = x + 0.5, py = y + 0.5;
      let t = ((px - x0) * dx + (py - y0) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
      const a = Math.max(0, Math.min(1, r + 0.5 - d));
      if (a > 0) cv.blend(x, y, color, a);
    }
  }
}

type Pt = [number, number];

// Scanline polygon fill (even-odd spans per row).
function polyFill(cv: Canvas, pts: Pt[], color: RGB): void {
  let miny = Infinity, maxy = -Infinity;
  for (const [, y] of pts) { miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
  const yStart = Math.max(0, Math.floor(miny));
  const yEnd = Math.min(cv.h - 1, Math.ceil(maxy));
  for (let y = yStart; y <= yEnd; y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= yc && y2 > yc) || (y2 <= yc && y1 > yc)) {
        xs.push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xa = Math.round(xs[i]);
      cv.fillRect(xa, y, Math.max(1, Math.round(xs[i + 1]) - xa), 1, color);
    }
  }
}

function polyStroke(cv: Canvas, pts: Pt[], wdt: number, color: RGB, close = true): void {
  const n = close ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    seg(cv, x1, y1, x2, y2, wdt, color);
  }
}

// Points along an arc (for domes and half-discs), as a polygon through the
// centre so polyFill gives a filled sector.
function arcPts(cx: number, cy: number, r: number, a0: number, a1: number, steps = 20): Pt[] {
  const pts: Pt[] = [[cx, cy]];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

// Rectangle outline.
function boxStroke(cv: Canvas, x: number, y: number, w: number, h: number, wdt: number, color: RGB): void {
  cv.fillRect(x, y, w, wdt, color);
  cv.fillRect(x, y + h - wdt, w, wdt, color);
  cv.fillRect(x, y, wdt, h, color);
  cv.fillRect(x + w - wdt, y, wdt, h, color);
}

// ---------------------------------------------------------- text helpers
function fitSize(font: Font, text: string, size: number, maxW: number, tracking = 0, min = 9): number {
  let s = size;
  while (s > min && textWidth(font, text, s, tracking) > maxW) s -= 1;
  return s;
}

function centered(cv: Canvas, font: Font, text: string, cx: number, yBase: number, size: number, color: RGB, tracking = 0): void {
  const w = textWidth(font, text, size, tracking);
  drawText(cv, font, text, Math.round(cx - w / 2), yBase, size, color, tracking);
}

function rightAligned(cv: Canvas, font: Font, text: string, xRight: number, yBase: number, size: number, color: RGB, tracking = 0): void {
  const w = textWidth(font, text, size, tracking);
  drawText(cv, font, text, Math.round(xRight - w), yBase, size, color, tracking);
}

// Greedy word wrap measured with the real glyph advances.
function wrap(font: Font, text: string, size: number, maxW: number, tracking = 0): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const wd of words) {
    const t = cur ? cur + " " + wd : wd;
    if (cur && textWidth(font, t, size, tracking) > maxW) {
      lines.push(cur);
      cur = wd;
    } else {
      cur = t;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Largest size <= `size` at which `text` wraps to at most `maxLines` lines.
function fitLines(font: Font, text: string, size: number, maxW: number, maxLines: number, min = 11): number {
  let s = size;
  while (s > min && wrap(font, text, s, maxW).length > maxLines) s -= 0.5;
  return s;
}

// --------------------------------------------------------------- chips
type BadgeKind = "CONFIRMED" | "REPORTED" | "OFFICIAL";
const BADGE_BG: Record<BadgeKind, RGB> = { CONFIRMED: GREEN, REPORTED: AMBER, OFFICIAL: BADGE_OFF };

// Small filled verification badge; returns its width. Height is 14.
function badge(cv: Canvas, x: number, y: number, kind: BadgeKind): number {
  const w = Math.ceil(textWidth(SANS, kind, 9, 0.5)) + 11;
  cv.fillRect(x, y, w, 14, BADGE_BG[kind]);
  centered(cv, SANS, kind, x + w / 2, y + 10.5, 9, WHITE, 0.5);
  return w;
}

// Dark stat chip: big serif numeral + small sans label. Returns width.
function statChip(cv: Canvas, xRight: number, y: number, numeral: string, label: string): number {
  const nw = textWidth(SERIF, numeral, 16);
  const lw = label ? textWidth(SANS, label, 9, 0.5) + 5 : 0;
  const w = Math.ceil(nw + lw) + 16;
  cv.fillRect(xRight - w, y, w, 24, INK);
  let pen = xRight - w + 8;
  drawText(cv, SERIF, numeral, pen, y + 17, 16, WHITE);
  pen += nw;
  if (label) drawText(cv, SANS, label, pen + 5, y + 16, 9, WHITE, 0.5);
  return w;
}

// ------------------------------------------------------------- masthead
function drawMasthead(cv: Canvas): void {
  // Kicker band: the day in numbers, above the nameplate rule.
  centered(
    cv, SANS,
    "THE WORLD IN ONE DAY — 34 STORIES — 6 REGIONS — 22 SOURCES",
    W / 2, 15, 11, MUTED, 2,
  );
  // Classic newspaper double rule.
  cv.fillRect(MX, 21, CW, 3, INK);
  cv.fillRect(MX, 27, CW, 1, INK);
  // Nameplate.
  centered(cv, SERIF, "THE WORLD TODAY", W / 2, 94, 88, INK, 3);
  // Dateline strip.
  cv.fillRect(MX, 104, CW, 1.5, INK);
  drawText(cv, SANS, "LATE EDITION", MX, 118, 12.5, INK, 1.5);
  centered(cv, SANS, "FRIDAY 4 DECEMBER 2026", W / 2, 118, 13.5, INK, 1);
  rightAligned(cv, SANS, "ONE IMAGE — ALL THE NEWS", MX + CW, 118, 12.5, INK, 1.5);
  cv.fillRect(MX, 126, CW, 1.5, INK);
}

// --------------------------------------------------------- region bar
// Story counts by region; segments are proportional to the true counts
// (EUROPE 7, ASIA 12, AMERICAS 10, MIDDLE EAST 3, AFRICA 1, WORLD 1 = 34).
const REGIONS: { name: string; n: number; color: RGB }[] = [
  { name: "EUROPE", n: 7, color: TEAL },
  { name: "ASIA", n: 12, color: RED },
  { name: "AMERICAS", n: 10, color: NAVY },
  { name: "MIDDLE EAST", n: 3, color: OCHRE },
  { name: "AFRICA", n: 1, color: BROWN },
  { name: "WORLD", n: 1, color: GRAY },
];

function drawRegionBar(cv: Canvas): void {
  const y = 134, h = 17, total = 34;
  let x = MX;
  REGIONS.forEach((r, i) => {
    const w = i === REGIONS.length - 1 ? MX + CW - x : Math.round((CW * r.n) / total);
    cv.fillRect(x, y, w, h, r.color);
    if (r.n >= 3) {
      centered(cv, SANS, `${r.name} ${r.n}`, x + w / 2, y + 12.5, 10.5, WHITE, 0.5);
    } else {
      centered(cv, SANS, `${r.n}`, x + w / 2, y + 12.5, 10.5, WHITE, 0.5);
    }
    x += w;
  });
  // Bar captions: what the bar is (left), the two one-story regions whose
  // names cannot fit inside a 28px segment (right).
  drawText(cv, SANS, "STORIES BY REGION", MX, 163, 10, MUTED, 1.5);
  rightAligned(cv, SANS, "AFRICA 1 — WORLD 1", MX + CW, 163, 10, MUTED, 1.5);
}

// ------------------------------------------------------------- timeline
const STOPS: { t: string; text: string }[] = [
  { t: "OVERNIGHT", text: "Kyiv struck again" },
  { t: "MORNING", text: "Delhi passes quota package" },
  { t: "MIDDAY", text: "Oslo drops Nobel chief" },
  { t: "AFTERNOON", text: "Senate grills Nvidia chief" },
  { t: "EVENING", text: "El Niño warning lands" },
  { t: "TONIGHT", text: "Chess Game 8 in Geneva" },
];

function drawTimeline(cv: Canvas): void {
  drawText(cv, SANS, "FRIDAY AROUND THE CLOCK", MX, 179, 11.5, RED, 1.5);
  const lineY = 186;
  cv.fillRect(MX, lineY, CW, 1.5, FAINT);
  const cellW = CW / STOPS.length;
  STOPS.forEach((s, i) => {
    const x = MX + cellW * i;
    const cx = x + cellW / 2;
    disc(cv, cx, lineY + 0.75, 3.5, RED);
    centered(cv, SANS, s.t, cx, 201, 11, RED, 1);
    const lines = wrap(SANS, s.text, 12, cellW - 10);
    lines.forEach((ln, li) => {
      centered(cv, SANS, ln, cx, 215 + li * 13, 12, INK);
    });
  });
}

// ---------------------------------------------------------- hero scenes
// Flat vector scenes, 316x44 panoramic bands, muted newspaper palette.
function sceneKyiv(cv: Canvas, x: number, y: number): void {
  cv.fillRect(x, y, 316, 44, [33, 39, 61]);
  // Skyline silhouettes with lit windows (deterministic pattern).
  for (let i = 0; i < 14; i++) {
    const bw = 17 + ((i * 37) % 13);
    const bh = 13 + ((i * 53) % 19);
    const bx = x + 3 + i * 22;
    cv.fillRect(bx, y + 44 - bh, bw, bh, [13, 17, 29]);
    if (bh > 20) {
      cv.fillRect(bx + 4, y + 44 - bh + 5, 2, 2, [232, 206, 150]);
      cv.fillRect(bx + bw - 6, y + 44 - bh + 10, 2, 2, [232, 206, 150]);
    }
  }
  // Explosion burst.
  const cx = x + 216, cy = y + 15;
  const star: Pt[] = [];
  for (let k = 0; k < 16; k++) {
    const a = (k * Math.PI) / 8 + 0.3;
    const r = k % 2 === 0 ? 14 : 5.5;
    star.push([cx + r * Math.cos(a), cy + r * Math.sin(a) * 0.8]);
  }
  polyFill(cv, star, [233, 141, 54]);
  disc(cv, cx, cy, 4.5, [247, 199, 94]);
  // Smoke.
  disc(cv, x + 240, y + 8, 6, [110, 116, 128]);
  disc(cv, x + 254, y + 12, 8, [110, 116, 128]);
  disc(cv, x + 228, y + 5, 4.5, [110, 116, 128]);
  cv.fillRect(x, y + 41, 316, 3, [10, 13, 22]);
}

function sceneCapitol(cv: Canvas, x: number, y: number): void {
  cv.fillRect(x, y, 316, 44, [203, 214, 211]);
  cv.fillRect(x, y + 38, 316, 6, [148, 158, 146]);
  const stone: RGB = [238, 235, 227], shade: RGB = [196, 192, 180];
  cv.fillRect(x + 52, y + 30, 120, 12, stone);
  for (let i = 0; i < 8; i++) cv.fillRect(x + 58 + i * 14, y + 30, 3, 12, shade);
  cv.fillRect(x + 48, y + 26, 128, 4, stone);
  cv.fillRect(x + 100, y + 20, 24, 6, stone);
  polyFill(cv, arcPts(x + 112, y + 20, 13, Math.PI, 2 * Math.PI), stone);
  cv.fillRect(x + 111, y + 4, 2, 3, shade);
  // Microchip.
  const bx = x + 234, by = y + 7;
  cv.fillRect(bx, by, 30, 30, [23, 27, 37]);
  boxStroke(cv, bx + 8, by + 8, 14, 14, 1.5, [120, 200, 160]);
  for (let i = 0; i < 3; i++) {
    seg(cv, bx - 5, by + 6 + i * 9, bx, by + 6 + i * 9, 1.5, [120, 200, 160]);
    seg(cv, bx + 30, by + 6 + i * 9, bx + 35, by + 6 + i * 9, 1.5, [120, 200, 160]);
  }
}

function sceneDelhi(cv: Canvas, x: number, y: number): void {
  cv.fillRect(x, y, 316, 44, [233, 225, 201]);
  cv.fillRect(x, y + 40, 316, 4, [190, 178, 148]);
  const stone: RGB = [216, 205, 180], shade: RGB = [172, 160, 134];
  cv.fillRect(x + 26, y + 30, 150, 12, stone);
  for (let i = 0; i < 17; i++) cv.fillRect(x + 31 + i * 9, y + 30, 2, 12, shade);
  cv.fillRect(x + 22, y + 26, 158, 4, stone);
  polyFill(cv, arcPts(x + 101, y + 26, 14, Math.PI, 2 * Math.PI), stone);
  seg(cv, x + 101, y + 12, x + 101, y + 8, 1.5, [120, 110, 90]);
  // Flag of India on a pole.
  seg(cv, x + 238, y + 6, x + 238, y + 42, 2, [80, 80, 80]);
  cv.fillRect(x + 238, y + 6, 26, 4, [224, 138, 60]);
  cv.fillRect(x + 238, y + 10, 26, 5, [246, 246, 246]);
  cv.fillRect(x + 238, y + 15, 26, 4, [58, 128, 70]);
  disc(cv, x + 251, y + 12.5, 2.2, NAVY);
}

// --------------------------------------------------------------- heroes
interface Hero {
  kick: string; head: string; dek: string; source: string;
  bkind: BadgeKind; stat: [string, string];
  scene: (cv: Canvas, x: number, y: number) => void;
}
const HEROES: Hero[] = [
  {
    kick: "1 — KYIV — WAR",
    head: "Russia strikes Kyiv for a third day",
    dek: "A missile hit a shopping mall, killing four; attacks killed two dozen civilians.",
    source: "Reuters", bkind: "CONFIRMED", stat: ["4", "KILLED"],
    scene: sceneKyiv,
  },
  {
    kick: "2 — WASHINGTON — TECH",
    head: "Senators grill Nvidia chief over China chips",
    dek: "Huang tells the Senate AI chips were smuggled to China; denies knowing diversion.",
    source: "Reuters", bkind: "CONFIRMED", stat: ["-0.8%", "NVIDIA"],
    scene: sceneCapitol,
  },
  {
    kick: "3 — NEW DELHI — POLITICS",
    head: "India passes women's reservation package",
    dek: "Rajya Sabha votes 177–65 for delimitation, reserving 33% of seats for women.",
    source: "The Hindu", bkind: "CONFIRMED", stat: ["177–65", ""],
    scene: sceneDelhi,
  },
];

function drawHeroes(cv: Canvas): void {
  const top = 248, cardW = 316;
  cv.fillRect(MX, top, CW, 2, INK);
  // Gutter hairlines.
  cv.fillRect(348, top + 8, 1, 168, FAINT);
  cv.fillRect(676, top + 8, 1, 168, FAINT);
  HEROES.forEach((h, i) => {
    const x = MX + i * (cardW + 12);
    h.scene(cv, x, top + 6);
    boxStroke(cv, x, top + 6, cardW, 44, 1, FAINT);
    badge(cv, x + 6, top + 11, h.bkind);
    drawText(cv, SANS, h.kick, x, top + 68, 11, RED, 1);
    const hs = fitLines(SERIF, h.head, 23, cardW, 2);
    wrap(SERIF, h.head, hs, cardW).forEach((ln, li) => {
      drawText(cv, SERIF, ln, x, top + 90 + li * 25, hs, INK);
    });
    wrap(SANS, h.dek, 13, cardW).forEach((ln, li) => {
      drawText(cv, SANS, ln, x, top + 139 + li * 15, 13, INK);
    });
    drawText(cv, SANS, `SOURCE: ${h.source.toUpperCase()}`, x, top + 171, 9.5, MUTED, 0.5);
    statChip(cv, x + cardW, top + 48, h.stat[0], h.stat[1]);
  });
  cv.fillRect(MX, top + 179, CW, 2, INK);
}

// ------------------------------------------------------ secondary cards
type IconFn = (cv: Canvas, cx: number, cy: number, bg: RGB) => void;
const iconSun: IconFn = (cv, cx, cy) => {
  disc(cv, cx, cy - 2.5, 4.5, WHITE);
  for (const yy of [cy + 4.5, cy + 7.5]) {
    polyStroke(cv, [[cx - 7, yy], [cx - 3.5, yy - 2], [cx, yy], [cx + 3.5, yy - 2], [cx + 7, yy]], 1.4, WHITE, false);
  }
};
const iconCoin: IconFn = (cv, cx, cy) => {
  // Falling trend line with an arrowhead (crypto slide).
  polyStroke(cv, [[cx - 7, cy - 4], [cx - 2, cy + 0.5], [cx + 1, cy - 2], [cx + 5.5, cy + 3.5]], 1.8, WHITE, false);
  polyFill(cv, [[cx + 6, cy - 0.2], [cx + 6.4, cy + 4.6], [cx + 1.8, cy + 4]], WHITE);
};
const iconMedal: IconFn = (cv, cx, cy, bg) => {
  polyFill(cv, [[cx - 5, cy - 8], [cx - 1.5, cy - 8], [cx - 2, cy - 2], [cx - 4.5, cy - 2]], WHITE);
  polyFill(cv, [[cx + 5, cy - 8], [cx + 1.5, cy - 8], [cx + 2, cy - 2], [cx + 4.5, cy - 2]], WHITE);
  disc(cv, cx, cy + 3.5, 4.2, WHITE);
  disc(cv, cx, cy + 3.5, 2.2, bg);
};
const iconCourt: IconFn = (cv, cx, cy) => {
  polyFill(cv, [[cx - 8, cy - 3], [cx + 8, cy - 3], [cx, cy - 8]], WHITE);
  cv.fillRect(Math.round(cx - 6.5), Math.round(cy - 1), 2, 7, WHITE);
  cv.fillRect(Math.round(cx - 1), Math.round(cy - 1), 2, 7, WHITE);
  cv.fillRect(Math.round(cx + 4.5), Math.round(cy - 1), 2, 7, WHITE);
  cv.fillRect(Math.round(cx - 8), Math.round(cy + 7), 16, 2, WHITE);
};
const iconQuake: IconFn = (cv, cx, cy) => {
  polyStroke(cv, [[cx - 8, cy + 1], [cx, cy - 6], [cx + 8, cy + 1]], 1.5, WHITE, false);
  polyStroke(cv, [[cx - 6, cy + 1], [cx - 6, cy + 7], [cx + 6, cy + 7], [cx + 6, cy + 1]], 1.5, WHITE, false);
  polyStroke(cv, [[cx - 1, cy + 1], [cx + 1, cy + 3.5], [cx - 0.5, cy + 6.5]], 1.3, WHITE, false);
};
const iconExit: IconFn = (cv, cx, cy, bg) => {
  disc(cv, cx - 1, cy, 7, WHITE);
  disc(cv, cx - 1, cy, 5.2, bg);
  seg(cv, cx - 3, cy, cx + 6, cy, 2, WHITE);
  polyFill(cv, [[cx + 3.5, cy - 3], [cx + 8, cy], [cx + 3.5, cy + 3]], WHITE);
};
const iconDome: IconFn = (cv, cx, cy) => {
  polyFill(cv, arcPts(cx, cy + 4, 7, Math.PI, 2 * Math.PI), WHITE);
  cv.fillRect(Math.round(cx - 8), Math.round(cy + 4), 16, 2, WHITE);
  cv.fillRect(Math.round(cx - 0.75), Math.round(cy - 9), 2, 5, WHITE);
  cv.fillRect(Math.round(cx - 2.5), Math.round(cy - 7.5), 5, 2, WHITE);
};
const iconChess: IconFn = (cv, cx, cy, bg) => {
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if ((r + c) % 2 === 0) cv.fillRect(Math.round(cx - 8 + c * 4), Math.round(cy - 8 + r * 4), 4, 4, WHITE);
    }
  }
  disc(cv, cx, cy - 1.5, 2.8, bg);
  polyFill(cv, [[cx - 3.5, cy + 6], [cx + 3.5, cy + 6], [cx - 1.5, cy + 1], [cx + 1.5, cy + 1]], bg);
};

interface Card {
  kick: string; color: RGB; icon: IconFn; head: string; sum: string;
  source: string; bkind: BadgeKind;
}
const CARDS: Card[] = [
  { kick: "4 — GENEVA — CLIMATE", color: GRAY, icon: iconSun, head: "Super El Niño to peak within weeks", sum: "Peaks Dec-Jan; among the strongest El Niños since 1950.", source: "WMO", bkind: "OFFICIAL" },
  { kick: "5 — NEW YORK — MARKETS", color: NAVY, icon: iconCoin, head: "Crypto falls under $2 trillion", sum: "Bitcoin slid 14% in a day on Big Tech's encryption alarm.", source: "Reuters", bkind: "CONFIRMED" },
  { kick: "6 — OSLO — POLITICS", color: TEAL, icon: iconMedal, head: "Nobel Peace chief denied a second term", sum: "Ruling party drops Frydnes as Nobel Peace chief.", source: "Reuters", bkind: "REPORTED" },
  { kick: "7 — PARIS — JUSTICE", color: TEAL, icon: iconCourt, head: "Assad aide faces French judges", sum: "Assad's ex-aide to French judges over Ghouta attack.", source: "AFP", bkind: "REPORTED" },
  { kick: "8 — ANKARA — DISASTER", color: RED, icon: iconQuake, head: "M5.5 quake shakes central Turkey", sum: "Magnitude 5.5 earthquake struck Corum province.", source: "AFAD", bkind: "OFFICIAL" },
  { kick: "9 — KHARTOUM — DIPLOMACY", color: OCHRE, icon: iconExit, head: "UAE walks out of Sudan Quad", sum: "Abu Dhabi quits the Sudan peace group, citing differences.", source: "Reuters", bkind: "REPORTED" },
  { kick: "10 — VATICAN — CHURCH", color: TEAL, icon: iconDome, head: "Report finds abuse of nuns, friars", sum: "Many nuns, friars suffered abuse by superiors — report.", source: "Vatican commission", bkind: "OFFICIAL" },
  { kick: "11 — GENEVA — CHESS", color: TEAL, icon: iconChess, head: "Gukesh draws; Sindarov leads 4–2", sum: "The champion halts a two-game slide with a Game 7 draw.", source: "Chess.com", bkind: "CONFIRMED" },
];

function drawCards(cv: Canvas): void {
  const cardW = 236, cardH = 100, gapX = 9, gapY = 8, y0 = 436;
  CARDS.forEach((c, i) => {
    const x = MX + (i % 4) * (cardW + gapX);
    const y = y0 + Math.floor(i / 4) * (cardH + gapY);
    boxStroke(cv, x, y, cardW, cardH, 1, FAINT);
    cv.fillRect(x + 7, y + 7, 20, 20, c.color);
    c.icon(cv, x + 17, y + 17, c.color);
    const bw = Math.ceil(textWidth(SANS, c.bkind, 9, 0.5)) + 11;
    const ks = fitSize(SANS, c.kick, 10.5, cardW - 33 - bw - 10, 0.5, 8);
    drawText(cv, SANS, c.kick, x + 33, y + 21, ks, RED, 0.5);
    badge(cv, x + cardW - 7 - bw, y + 6, c.bkind);
    const hs = fitLines(SERIF, c.head, 15.5, cardW - 14, 2);
    wrap(SERIF, c.head, hs, cardW - 14).forEach((ln, li) => {
      drawText(cv, SERIF, ln, x + 7, y + 42 + li * 16, hs, INK);
    });
    wrap(SANS, c.sum, 13, cardW - 14).forEach((ln, li) => {
      drawText(cv, SANS, ln, x + 7, y + 74 + li * 14, 13, INK);
    });
    drawText(cv, SANS, `SOURCE: ${c.source.toUpperCase()}`, x + 7, y + 97, 9.5, MUTED, 0.5);
  });
}

// ------------------------------------------------------------------ map
// Small pinned world map: v1's stylised continent polygons, reprojected
// onto a 460x110 panel. Pins 1-11 match the hero/card numbering; the
// numbered disc is offset from the true point with a leader line so the
// European cluster stays readable.
const MAPX = MX, MAPY = 660, MAPW = 460, MAPH = 110;
const PX = (lon: number): number => MAPX + ((lon + 180) * MAPW) / 360;
const PY = (lat: number): number => MAPY + ((82 - lat) * MAPH) / 128;
const proj = (pts: [number, number][]): Pt[] => pts.map(([lo, la]) => [PX(lo), PY(la)]);

const NORTH_AMERICA: [number, number][] = [
  [-168, 66], [-158, 71], [-145, 70], [-135, 69], [-128, 70], [-120, 71],
  [-112, 68], [-102, 69], [-95, 69], [-90, 69], [-86, 66], [-84, 66],
  [-80, 70], [-78, 62], [-82, 58], [-85, 55], [-82, 54], [-79, 51],
  [-76, 49], [-70, 46], [-66, 45], [-68, 44], [-70, 42], [-73, 40],
  [-75, 38], [-76, 35], [-79, 33], [-80, 31], [-81, 28], [-80, 26],
  [-82, 24], [-84, 28], [-85, 29], [-89, 29], [-92, 29], [-95, 28],
  [-97, 26], [-97, 23], [-95, 19], [-92, 17], [-90, 14], [-86, 13],
  [-83, 9], [-79, 9], [-83, 12], [-88, 14], [-92, 15], [-95, 16],
  [-97, 16], [-102, 18], [-105, 20], [-108, 21], [-110, 23], [-112, 27],
  [-114, 30], [-117, 33], [-121, 34], [-122, 37], [-124, 42], [-124, 47],
  [-128, 52], [-133, 57], [-140, 60], [-152, 59], [-158, 58], [-162, 61],
  [-166, 60],
];
const GREENLAND: [number, number][] = [
  [-46, 60], [-42, 62], [-38, 65], [-32, 68], [-28, 70], [-22, 70],
  [-20, 73], [-25, 76], [-32, 79], [-45, 80], [-55, 78], [-58, 73],
  [-56, 68], [-53, 63],
];
const SOUTH_AMERICA: [number, number][] = [
  [-78, 7], [-77, 3], [-80, -3], [-81, -6], [-77, -12], [-72, -17],
  [-70, -19], [-70, -24], [-70, -30], [-71, -35], [-72, -40], [-73, -46],
  [-74, -50], [-71, -54], [-68, -55], [-66, -52], [-65, -47], [-65, -42],
  [-62, -39], [-58, -35], [-52, -32], [-48, -28], [-41, -23], [-39, -18],
  [-39, -13], [-35, -8], [-38, -5], [-44, -3], [-50, 0], [-54, 3],
  [-58, 6], [-62, 9], [-68, 11], [-72, 12], [-76, 10], [-79, 9],
];
const EURASIA: [number, number][] = [
  [-9, 37], [-9, 43], [-2, 44], [-1, 46], [-4, 48], [-1, 50], [2, 51],
  [5, 53], [7, 54], [8, 57], [11, 55], [14, 55], [18, 55], [20, 54],
  [24, 56], [24, 59], [28, 60], [30, 61], [28, 63], [23, 64], [21, 63],
  [18, 61], [17, 59], [14, 58], [12, 58], [11, 59], [13, 61], [16, 64],
  [20, 67], [24, 70], [30, 71], [38, 69], [45, 67], [52, 68], [60, 69],
  [68, 69], [75, 71], [85, 72], [95, 73], [105, 76], [113, 74], [120, 73],
  [130, 72], [140, 72], [150, 71], [158, 70], [165, 69], [172, 66],
  [178, 65], [179, 63], [170, 62], [162, 60], [158, 57], [162, 53],
  [156, 51], [150, 55], [145, 52], [142, 50], [141, 46], [139, 44],
  [135, 44], [133, 43], [130, 42], [127, 40], [129, 38], [126, 39],
  [123, 38], [121, 37], [120, 34], [121, 31], [122, 28], [119, 25],
  [114, 22], [110, 20], [108, 16], [109, 13], [107, 10], [104, 8],
  [102, 7], [100, 3], [98, 7], [96, 9], [94, 12], [92, 16], [90, 21],
  [88, 22], [85, 19], [81, 15], [79, 12], [77, 8], [75, 12], [73, 17],
  [72, 20], [69, 22], [66, 25], [61, 25], [57, 26], [54, 26], [52, 28],
  [50, 29], [48, 28], [52, 25], [55, 24], [58, 23], [59, 22], [55, 18],
  [52, 15], [48, 14], [44, 12], [43, 13], [41, 16], [39, 20], [36, 24],
  [35, 28], [34, 29], [36, 33], [36, 36], [33, 36], [30, 36], [27, 37],
  [23, 36], [21, 38], [19, 40], [18, 41], [15, 40], [16, 38], [16, 37],
  [17, 39], [15, 41], [13, 44], [12, 45], [10, 44], [8, 44], [7, 43],
  [3, 43], [3, 41], [0, 39], [-1, 37], [-5, 36],
];
const AFRICA: [number, number][] = [
  [-6, 35], [0, 35], [5, 37], [10, 37], [11, 34], [15, 32], [20, 32],
  [25, 32], [30, 31], [32, 31], [33, 29], [35, 27], [36, 24], [38, 21],
  [39, 19], [41, 15], [43, 12], [44, 11], [48, 11], [51, 12], [48, 6],
  [46, 2], [42, -3], [40, -8], [40, -13], [39, -18], [37, -21], [35, -24],
  [33, -27], [30, -30], [27, -33], [20, -35], [18, -33], [16, -29],
  [14, -23], [13, -17], [12, -13], [13, -8], [12, -4], [9, -1], [9, 3],
  [6, 4], [0, 5], [-4, 5], [-8, 4], [-12, 7], [-15, 10], [-17, 13],
  [-17, 16], [-16, 20], [-15, 24], [-14, 27], [-11, 30], [-9, 32],
];
const MADAGASCAR: [number, number][] = [
  [44, -13], [47, -14], [49, -15], [50, -18], [48, -22], [46, -24],
  [45, -25], [44, -22], [43, -18], [44, -15],
];
const SUMATRA: [number, number][] = [
  [95, 5], [98, 4], [101, 1], [103, -2], [105, -4], [106, -5], [103, -4],
  [100, 0], [97, 3],
];
const JAVA: [number, number][] = [
  [106, -6], [110, -7], [114, -8], [114, -9], [109, -8], [106, -7],
];
const BORNEO: [number, number][] = [
  [109, 1], [110, 3], [113, 4], [116, 5], [118, 3], [119, 0], [117, -2],
  [114, -3], [111, -2], [109, 0],
];
const NEW_GUINEA: [number, number][] = [
  [131, -1], [134, -2], [138, -2], [141, -3], [144, -4], [147, -6],
  [150, -9], [149, -10], [145, -8], [141, -7], [137, -5], [133, -3],
  [131, -2],
];
const AUSTRALIA: [number, number][] = [
  [113, -22], [113, -26], [115, -31], [115, -34], [117, -35], [121, -34],
  [124, -33], [128, -32], [130, -32], [132, -32], [134, -33], [135, -35],
  [137, -35], [138, -36], [140, -38], [143, -39], [145, -38], [147, -38],
  [149, -37], [150, -36], [152, -33], [153, -30], [153, -26], [151, -23],
  [149, -20], [146, -19], [143, -15], [142, -11], [141, -13], [141, -17],
  [139, -18], [136, -15], [135, -13], [135, -12], [132, -11], [129, -14],
  [126, -14], [123, -16], [121, -18], [118, -20], [116, -21],
];
const TASMANIA: [number, number][] = [
  [145, -41], [148, -41], [148, -43], [146, -44], [145, -43],
];
const BRITAIN: [number, number][] = [
  [-5, 50], [-3, 50], [-1, 51], [0, 52], [-1, 54], [-2, 56], [-3, 58],
  [-5, 58], [-6, 56], [-5, 54], [-4, 52], [-5, 51],
];
const HONSHU: [number, number][] = [
  [130, 31], [132, 33], [134, 34], [136, 35], [138, 36], [139, 37],
  [140, 38], [141, 39], [141, 41], [140, 40], [139, 38], [137, 36],
  [135, 34], [133, 34], [131, 32],
];
const HOKKAIDO: [number, number][] = [
  [140, 42], [141, 43], [143, 43], [144, 44], [143, 45], [141, 45],
  [140, 44],
];
const LANDMASS: [number, number][][] = [
  NORTH_AMERICA, GREENLAND, SOUTH_AMERICA, EURASIA, AFRICA, MADAGASCAR,
  SUMATRA, JAVA, BORNEO, NEW_GUINEA, AUSTRALIA, TASMANIA, BRITAIN,
  HONSHU, HOKKAIDO,
];

interface Pin { n: string; lon: number; lat: number; dx: number; dy: number }
const PINS: Pin[] = [
  { n: "1", lon: 30.5, lat: 50.4, dx: 16, dy: -16 },    // Kyiv
  { n: "2", lon: -77.0, lat: 38.9, dx: -26, dy: 12 },   // Washington
  { n: "3", lon: 77.2, lat: 28.6, dx: 22, dy: -14 },    // Delhi
  { n: "4", lon: 6.14, lat: 46.2, dx: 18, dy: -14 },    // Geneva (climate)
  { n: "5", lon: -74.0, lat: 40.7, dx: 4, dy: -24 },    // New York
  { n: "6", lon: 10.75, lat: 59.9, dx: -14, dy: -13 },  // Oslo
  { n: "7", lon: 2.35, lat: 48.85, dx: -30, dy: -2 },   // Paris
  { n: "8", lon: 32.9, lat: 39.9, dx: 27, dy: -6 },     // Ankara
  { n: "9", lon: 32.6, lat: 15.6, dx: 24, dy: 12 },     // Khartoum
  { n: "10", lon: 12.45, lat: 41.9, dx: 16, dy: 17 },   // Vatican
  { n: "11", lon: 6.14, lat: 46.2, dx: -4, dy: 26 },    // Geneva (chess)
];

function drawMap(cv: Canvas): void {
  drawText(cv, SANS, "WHERE IT HAPPENED", MX, 654, 11.5, RED, 1.5);
  cv.fillRect(MAPX, MAPY, MAPW, MAPH, OCEAN);
  for (const land of LANDMASS) {
    const pts = proj(land);
    polyFill(cv, pts, LAND);
    polyStroke(cv, pts, 1, COAST);
  }
  for (const p of PINS) {
    const tx = PX(p.lon), ty = PY(p.lat);
    const cx = tx + p.dx, cy = ty + p.dy;
    seg(cv, tx, ty, cx, cy, 1, MUTED);
    disc(cv, cx, cy, 8.5, RED);
    disc(cv, tx, ty, 2.6, INK);
    centered(cv, SERIF, p.n, cx, cy + 3.5, 10, WHITE);
  }
  boxStroke(cv, MAPX, MAPY, MAPW, MAPH, 1.5, INK);
  centered(
    cv, SANS,
    "PINS: 1 KYIV — 2 WASHINGTON — 3 NEW DELHI — 4 GENEVA — 5 NEW YORK — 6 OSLO — 7 PARIS — 8 ANKARA — 9 KHARTOUM — 10 VATICAN — 11 GENEVA",
    W / 2, 784, 10, MUTED, 0.5,
  );
}

// ------------------------------------------------------------ date check
const DATECHECK: { text: string; date: string }[] = [
  { text: "Kim ends his Beijing visit", date: "3 DEC" },
  { text: "Hormuz tanker hit by mines", date: "2 DEC" },
  { text: "Epstein files bill passes", date: "3 DEC" },
  { text: "Salesforce down 10% after hours", date: "3 DEC" },
];

function drawDateCheck(cv: Canvas): void {
  const x = 498, w = CW - (x - MX);
  drawText(cv, SANS, "DATE CHECK — NOT 4 DECEMBER", x, 654, 11.5, RED, 1.5);
  boxStroke(cv, x, MAPY, w, MAPH, 1.5, INK);
  const rowH = MAPH / DATECHECK.length;
  DATECHECK.forEach((d, i) => {
    const ry = MAPY + i * rowH;
    if (i > 0) cv.fillRect(x + 1, Math.round(ry), w - 2, 1, FAINT);
    drawText(cv, SANS, d.text, x + 14, ry + 19, 12.5, INK);
    rightAligned(cv, SERIF, d.date, x + w - 14, ry + 19.5, 14, RED);
  });
}

// --------------------------------------------------------- also on friday
// One-liners: ALL-CAPS dateline (red), text (ink), source (muted). Words
// carry their segment colour through the greedy wrap.
interface AlsoItem { dl: string; text: string; src: string }
const ALSO_L: AlsoItem[] = [
  { dl: "NEW YORK", text: "Tech giants urge post-quantum encryption rush", src: "Reuters" },
  { dl: "UNITED NATIONS", text: "UN seeks $2.8B as Horn famine risk grows", src: "UN" },
  { dl: "DHAKA", text: "Hasina postpones her return to Bangladesh", src: "agencies" },
  { dl: "BENGALURU", text: "Anthropic to open India AI lab in early 2027", src: "company" },
  { dl: "MUMBAI", text: "Walmart names Bhagat Flipkart CEO from Feb 2027", src: "Walmart" },
  { dl: "NEW DELHI", text: "Gagan Narang confirmed as next IOA president", src: "PTI" },
  { dl: "LADAKH", text: "First elections called to eight Hill Councils", src: "officials" },
  { dl: "KATHMANDU", text: "Nepal declares 3,915 missing in floods dead", src: "disaster authority" },
  { dl: "NAGPUR", text: "Four tigers found dead in a wildlife sanctuary", src: "officials" },
  { dl: "DHAKA", text: "ADB approves $350M for inclusive education", src: "ADB" },
  { dl: "STOCKHOLM", text: "Sweden signals deeper India partnership", src: "government" },
];
const ALSO_R: AlsoItem[] = [
  { dl: "WASHINGTON", text: "Jobless claims fall to a 57.5-year low", src: "Labor Dept" },
  { dl: "NEW YORK", text: "Nasdaq +0.3% as tech rises 1%; IBM jumps 8.7%", src: "Reuters" },
  { dl: "AUSTIN", text: "Musk: two SpaceX shares for every US child, $18B", src: "reports" },
  { dl: "WASHINGTON", text: "Trump takes a call from Fed chair Warsh", src: "White House" },
  { dl: "WASHINGTON", text: "Trump secures his 300th judicial appointment", src: "Senate" },
  { dl: "NEW YORK", text: "Tesla, SpaceX weigh a megamerger by Christmas", src: "reports" },
  { dl: "JERUSALEM", text: "Eisenkot back on track to oust Netanyahu", src: "Reuters" },
  { dl: "MANCHESTER", text: "Haaland hits scoring milestone as City win", src: "agencies" },
  { dl: "NEW DELHI", text: "Bank strike over IDBI sale disrupts services", src: "unions" },
  { dl: "GULF", text: "Energy giants hedge Iran war risks overseas", src: "Reuters" },
  { dl: "TORONTO", text: "Loonie weakens; US crude -2.6% at $84.72", src: "Reuters" },
  { dl: "NEW DELHI", text: "CAT 2026 provisional answer key released", src: "IIM" },
];

function drawAlsoItem(cv: Canvas, x: number, yBase: number, it: AlsoItem, maxW: number): number {
  const size = 13;
  type Tok = { w: string; c: RGB };
  const toks: Tok[] = [
    ...`${it.dl} —`.split(" ").map((w): Tok => ({ w, c: RED })),
    ...it.text.split(" ").map((w): Tok => ({ w, c: INK })),
    ..."—".split(" ").map((w): Tok => ({ w, c: MUTED })),
    ...it.src.split(" ").map((w): Tok => ({ w, c: MUTED })),
  ];
  const spaceW = textWidth(SANS, " ", size);
  // Greedy wrap into lines of tokens.
  const lines: Tok[][] = [];
  let cur: Tok[] = [];
  let curW = 0;
  for (const t of toks) {
    const ww = textWidth(SANS, t.w, size);
    const add = cur.length === 0 ? ww : ww + spaceW;
    if (cur.length > 0 && curW + add > maxW) {
      lines.push(cur);
      cur = [t];
      curW = ww;
    } else {
      cur.push(t);
      curW += add;
    }
  }
  if (cur.length > 0) lines.push(cur);
  lines.forEach((ln, li) => {
    let pen = x;
    const y = yBase + li * 13.8;
    ln.forEach((t, ti) => {
      if (ti > 0) pen += spaceW;
      pen += drawText(cv, SANS, t.w, pen, y, size, t.c);
    });
  });
  return lines.length;
}

function drawAlso(cv: Canvas): void {
  cv.fillRect(MX, 798, 8, 8, RED);
  drawText(cv, SANS, "ALSO ON FRIDAY", MX + 16, 804, 12, INK, 2);
  cv.fillRect(MX, 810, CW, 1.5, INK);
  const colW = 478, xR = MX + CW - colW;
  let y = 822;
  for (const it of ALSO_L) y += drawAlsoItem(cv, MX, y, it, colW) * 13.8;
  y = 822;
  for (const it of ALSO_R) y += drawAlsoItem(cv, xR, y, it, colW) * 13.8;
}

// --------------------------------------------------------------- footer
function drawFooter(cv: Canvas): void {
  cv.fillRect(MX, 982, CW, 1.5, INK);
  const text =
    "HOW SURE: OFFICIAL = the authority's own word — CONFIRMED = two or more major outlets — " +
    "REPORTED = one outlet. Every story here happened, or was first reported, on Friday " +
    "4 December 2026 in some time zone. Scenes are drawn, not photographs.";
  wrap(SANS, text, 9.5, CW).forEach((ln, li) => {
    drawText(cv, SANS, ln, MX, 994 + li * 12, 9.5, MUTED);
  });
}

// ------------------------------------------------------------------ main
function main(): void {
  const cv = new Canvas(W, W, PAPER);
  drawMasthead(cv);
  drawRegionBar(cv);
  drawTimeline(cv);
  drawHeroes(cv);
  drawCards(cv);
  drawMap(cv);
  drawDateCheck(cv);
  drawAlso(cv);
  drawFooter(cv);
  try {
    mkdirSync("/output", { recursive: true });
    savePNG("/output/entry.png", cv);
    console.log("wrote /output/entry.png");
  } catch (e) {
    console.error("could not write /output/entry.png:", e);
  }
  const local = new URL("./entry.png", import.meta.url).pathname;
  savePNG(local, cv);
  console.log("wrote", local);
}

main();
