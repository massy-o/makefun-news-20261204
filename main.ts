// main.ts — "THE WORLD TODAY": the world's news of Friday 4 December 2026
// summed up in one 1024x1024 image (make.fun bounty news-image-20261204).
//
// A classic editorial world briefing: masthead, a hand-drawn vector world
// map with numbered pins, two hero stories, region-grouped briefs and a
// numbers-of-the-day strip. Everything is drawn with the hand-built vector
// glyph engine in ./font.ts — no system fonts, no image assets, no network.
// The program is deterministic: two runs write byte-identical PNGs to
// /output/entry.png (and to ./entry.png when run locally).

import { mkdirSync } from "node:fs";
import {
  SERIF, SANS, Canvas, drawText, textWidth, savePNG,
  type Font, type RGB,
} from "./font.ts";

// ---------------------------------------------------------------- palette
const PAPER: RGB = [250, 248, 243];
const INK: RGB = [22, 22, 28];
const RED: RGB = [163, 38, 30];
const LAND: RGB = [219, 211, 192];
const COAST: RGB = [84, 80, 68];
const OCEAN: RGB = [235, 238, 239];
const MUTED: RGB = [104, 110, 128];
const FAINT: RGB = [198, 200, 206];
const WHITE: RGB = [255, 255, 255];

const W = 1024;
const M = 36;              // page margin
const CW = W - 2 * M;      // content width (952)
const COLW = 460;          // two-column width
const COLR = M + CW - COLW; // right column x (528)

// ------------------------------------------------------- drawing helpers
// Anti-aliased filled disc (pin heads, dots).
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

// Anti-aliased straight segment of the given width (coastlines, leaders).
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

function polyStroke(cv: Canvas, pts: Pt[], wdt: number, color: RGB): void {
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    seg(cv, x1, y1, x2, y2, wdt, color);
  }
}

// ---------------------------------------------------------- text helpers
// Largest size <= `size` at which `text` fits `maxW` (never below `min`).
function fitSize(font: Font, text: string, size: number, maxW: number, tracking = 0, min = 10): number {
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

// ------------------------------------------------------------- masthead
function drawMasthead(cv: Canvas): void {
  // Classic newspaper double rule across the top.
  cv.fillRect(M, 30, CW, 6, INK);
  cv.fillRect(M, 41, CW, 2, INK);
  // Nameplate.
  const name = "THE WORLD TODAY";
  const ns = fitSize(SERIF, name, 100, CW);
  centered(cv, SERIF, name, W / 2, 124, ns, INK);
  // Dateline strip: edition left, date centre, motto right, ruled both sides.
  cv.fillRect(M, 142, CW, 2, INK);
  drawText(cv, SANS, "LATE EDITION", M, 168, 15, INK, 1.5);
  centered(cv, SANS, "FRIDAY, 4 DECEMBER 2026", W / 2, 168, 17, INK, 1);
  rightAligned(cv, SANS, "ONE IMAGE — ALL THE NEWS", M + CW, 168, 15, INK, 1.5);
  cv.fillRect(M, 178, CW, 2, INK);
}

// ------------------------------------------------------------------ map
// Stylised world map: continent outlines as (lon, lat) polygons projected
// onto the panel. Recognisable shapes, newspaper-graphic simplicity.
const MAPY = 188, MAPH = 216;
const PX = (lon: number): number => M + ((lon + 180) * CW) / 360;
const PY = (lat: number): number => MAPY + ((80 - lat) * MAPH) / 138;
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
// One Eurasian landmass: Iberia, up the Atlantic coast, along the Arctic
// shore to Bering, down the Pacific, around South-East Asia, India and
// Arabia, then back along the Mediterranean to Gibraltar.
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

// Numbered pins: the dot sits on the true location; the numbered disc is
// offset (dx, dy) with a leader line, so dense Europe never collides.
interface Pin { n: string; lon: number; lat: number; dx: number; dy: number }
const PINS: Pin[] = [
  { n: "1", lon: 30.5, lat: 50.4, dx: 36, dy: -28 },    // Kyiv
  { n: "2", lon: 77.2, lat: 28.6, dx: 32, dy: -26 },    // Delhi
  { n: "3", lon: 10.75, lat: 59.9, dx: -32, dy: -16 },  // Oslo
  { n: "4", lon: 2.35, lat: 48.85, dx: -42, dy: -4 },   // Paris
  { n: "5", lon: 34.6, lat: 40.6, dx: 38, dy: 24 },     // Corum, Turkey
  { n: "6", lon: 90.4, lat: 23.8, dx: 36, dy: 18 },     // Dhaka
  { n: "7", lon: -77.0, lat: 38.9, dx: -40, dy: -16 },  // Washington
  { n: "8", lon: 36.0, lat: 13.0, dx: 4, dy: 34 },      // Sudan / the Horn
  { n: "9", lon: -155, lat: -3, dx: 0, dy: -32 },       // El Niño, Pacific
  { n: "10", lon: 12.45, lat: 41.9, dx: 26, dy: 22 },   // Vatican
  { n: "11", lon: 6.14, lat: 46.2, dx: 18, dy: -30 },   // Geneva
];

function drawMap(cv: Canvas): void {
  // Ocean panel.
  cv.fillRect(M, MAPY, CW, MAPH, OCEAN);
  // Landmasses: sand fill, ink coastline.
  for (const land of LANDMASS) {
    const pts = proj(land);
    polyFill(cv, pts, LAND);
    polyStroke(cv, pts, 1.1, COAST);
  }
  // Ocean names, kept clear of the coasts.
  centered(cv, SANS, "PACIFIC OCEAN", PX(-150), PY(-22), 12, MUTED, 2);
  centered(cv, SANS, "INDIAN OCEAN", PX(83), PY(-26), 12, MUTED, 2);
  // Pins: leader, true-point dot, red numbered disc.
  for (const p of PINS) {
    const tx = PX(p.lon), ty = PY(p.lat);
    const cx = tx + p.dx, cy = ty + p.dy;
    seg(cv, tx, ty, cx, cy, 1.1, MUTED);
    disc(cv, cx, cy, 11, RED);
    disc(cv, tx, ty, 3.2, INK);
    const ns = p.n.length > 1 ? 12 : 14;
    centered(cv, SERIF, p.n, cx, cy + ns * 0.35, ns, WHITE);
  }
  // Panel frame on top of everything.
  cv.fillRect(M, MAPY, CW, 2, INK);
  cv.fillRect(M, MAPY + MAPH - 2, CW, 2, INK);
  cv.fillRect(M, MAPY, 2, MAPH, INK);
  cv.fillRect(M + CW - 2, MAPY, 2, MAPH, INK);
  // Caption under the map.
  centered(
    cv, SANS, "THE DAY ON ONE MAP — PIN NUMBERS MATCH THE STORIES BELOW",
    W / 2, MAPY + MAPH + 24, 13, MUTED, 1,
  );
}

// ---------------------------------------------------------------- heroes
// Two lead stories side by side: red pin kicker, serif display headline,
// sans body in the text master. Both bodies are held to two lines so the
// briefs below keep their room.
function hero(
  cv: Canvas, x: number,
  kicker: string, head1: string, head2: string, body: string,
): void {
  drawText(cv, SANS, kicker, x, 470, 15, RED, 1.5);
  const hs = Math.min(
    fitSize(SERIF, head1, 40, COLW),
    fitSize(SERIF, head2, 40, COLW),
  );
  drawText(cv, SERIF, head1, x, 514, hs, INK);
  drawText(cv, SERIF, head2, x, 558, hs, INK);
  const lines = wrap(SANS, body, 18, COLW);
  lines.forEach((ln, i) => {
    drawText(cv, SANS, ln, x, 586 + i * 24, 18, INK);
  });
}

function drawHeroes(cv: Canvas): void {
  // Rule above the heroes, hairline down the gutter.
  cv.fillRect(M, 444, CW, 2, INK);
  cv.fillRect(511, 458, 1, 150, FAINT);
  hero(
    cv, M,
    "1 — EUROPE: THE WAR IN UKRAINE",
    "RUSSIA STRIKES KYIV",
    "FOR A THIRD DAY",
    "A missile hit a shopping mall, killing four, a day after " +
    "strikes killed two dozen civilians.",
  );
  hero(
    cv, COLR,
    "2 — ASIA: INDIA'S PARLIAMENT",
    "INDIA PASSES WOMEN'S",
    "RESERVATION PACKAGE",
    "The Rajya Sabha votes 177–65 for delimitation, reserving " +
    "33% of seats for women.",
  );
}

// --------------------------------------------------------------- briefs
// Region-grouped one-line briefs. Each item leads with its map pin number
// (or an em dash when it shares a pin) drawn in red; body copy is the sans
// text master at 17px. Columns flow independently and report where they
// end so the layout can be checked.
function drawItem(cv: Canvas, x: number, yBase: number, text: string): number {
  const lines = wrap(SANS, text, 17, COLW);
  lines.forEach((ln, i) => {
    const y = yBase + i * 22;
    if (i === 0) {
      const cut = ln.indexOf("—");
      if (cut >= 0) {
        const head = ln.slice(0, cut + 1);
        drawText(cv, SANS, head, x, y, 17, RED);
        const restX = x + textWidth(SANS, head, 17) + textWidth(SANS, " ", 17);
        drawText(cv, SANS, ln.slice(cut + 1).trim(), restX, y, 17, INK);
        return;
      }
    }
    drawText(cv, SANS, ln, x, y, 17, INK);
  });
  return lines.length;
}

interface Region { name: string; items: string[] }

function briefColumn(cv: Canvas, x: number, regions: Region[], y0: number): number {
  let y = y0;
  let end = y0;
  regions.forEach((r, ri) => {
    if (ri > 0) cv.fillRect(x, y - 13, COLW, 1, FAINT);
    cv.fillRect(x, y - 11, 8, 8, RED);
    drawText(cv, SANS, r.name, x + 16, y, 15, INK, 2);
    let iy = y + 22;
    for (const it of r.items) {
      const n = drawItem(cv, x, iy, it);
      iy += n * 22;
    }
    end = iy - 22;
    y = end + 26;
  });
  return end;
}

function drawBriefs(cv: Canvas): void {
  cv.fillRect(M, 626, CW, 2, INK);
  cv.fillRect(511, 640, 1, 250, FAINT);
  const left: Region[] = [
    {
      name: "EUROPE",
      items: [
        "3 — Norway: Nobel Peace chief denied 2nd term.",
        "4 — Assad aide to French judges over Ghouta.",
        "5 — M5.5 earthquake strikes central Turkey.",
      ],
    },
    {
      name: "ASIA",
      items: [
        "6 — Hasina postpones her return to Bangladesh.",
        "— Anthropic plans India AI lab for early 2027.",
      ],
    },
    {
      name: "CLIMATE",
      items: [
        "9 — Super El Niño to peak Dec–Jan, among the strongest since 1950 — WMO.",
      ],
    },
  ];
  const right: Region[] = [
    {
      name: "AMERICAS",
      items: [
        "7 — Nvidia's Huang tells Senate AI chips were smuggled to China; denies knowing.",
      ],
    },
    {
      name: "AFRICA & MIDDLE EAST",
      items: [
        "8 — UAE quits Sudan Quad; UN seeks $2.8B as famine risk grows in the Horn.",
      ],
    },
    {
      name: "VATICAN",
      items: [
        "10 — Vatican: abuse of nuns, friars widespread.",
      ],
    },
    {
      name: "SPORT",
      items: [
        "11 — Gukesh draws Game 7; Sindarov leads 4–2.",
        "— Haaland hits a scoring milestone as City win.",
      ],
    },
  ];
  const endL = briefColumn(cv, M, left, 650);
  const endR = briefColumn(cv, COLR, right, 650);
  console.log("briefs end: left", endL, "right", endR);
}

// ---------------------------------------------------------- stats strip
const STATS: [string, string][] = [
  ["4", "KILLED IN KYIV"],
  ["177–65", "DELIMITATION VOTE"],
  ["$2.8B", "HORN OF AFRICA APPEAL"],
  ["M5.5", "TURKEY QUAKE"],
  ["4–2", "CHESS TITLE SCORE"],
];

function drawStats(cv: Canvas): void {
  cv.fillRect(M, 926, CW, 3, INK);
  const cellW = CW / STATS.length;
  STATS.forEach(([num, lab], i) => {
    const cx = M + cellW * i + cellW / 2;
    if (i > 0) cv.fillRect(Math.round(M + cellW * i), 940, 1, 56, FAINT);
    centered(cv, SERIF, num, cx, 968, 37, INK);
    centered(cv, SANS, lab, cx, 994, 13, MUTED, 1);
  });
  cv.fillRect(M, 1008, CW, 2, INK);
}

// ------------------------------------------------------------------ main
function main(): void {
  const cv = new Canvas(W, W, PAPER);
  drawMasthead(cv);
  drawMap(cv);
  drawHeroes(cv);
  drawBriefs(cv);
  drawStats(cv);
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
