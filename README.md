# THE WORLD TODAY — 4 December 2026 in one image

[![bounty](https://make.fun/badge/news-image-20261204.svg)](https://make.fun/bounty/news-image-20261204)
[![rank](https://make.fun/badge/news-image-20261204/massy-o/makefun-news-20261204/rank.svg)](https://make.fun/bounty/news-image-20261204)
[![reward](https://make.fun/badge/news-image-20261204/massy-o/makefun-news-20261204/reward.svg)](https://make.fun/bounty/news-image-20261204)

An entry for the make.fun bounty [Sum up 4 December's world news in one image](https://make.fun/bounty/news-image-20261204).

The program draws a classic editorial world briefing — masthead, KPI row,
day timeline, three hero stories and eight more illustrated cards with
source attributions, verification badges and metric pills, a pinned
world map, a numbered one-line index of 27 further stories, a date-check
strip and a methodology footer — as a single 1024×1024 PNG.

All text is typeset with real fonts bundled in this repository:
subset **Liberation Serif** and **Liberation Sans** (in `fonts/`,
~240 glyphs each: ASCII, Latin-1 and common punctuation), rendered by
the TrueType engine in `ttf.ts` — cmap/glyf/GPOS parsing and a
deterministic supersampling rasterizer written for this entry. The
scenes and map are drawn with the same canvas code. There are no system
fonts, no image assets and no network calls, and the output is
byte-for-byte deterministic across runs.

## Fonts and licensing

The Liberation fonts are licensed under the SIL Open Font License 1.1;
the full license text is in `fonts/LICENSE-Liberation.txt`. The bundled
files are subsets of the Liberation fonts (hinting stripped, kerning
kept as GPOS pairs). The entry's own code is MIT (see `LICENSE`).

## Run

```sh
node main.ts
```

Writes `/output/entry.png` (and `./entry.png` next to the program).

## License

MIT
