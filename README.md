# THE WORLD TODAY — 4 December 2026 in one image

[![bounty](https://make.fun/badge/news-image-20261204.svg)](https://make.fun/bounty/news-image-20261204)
[![rank](https://make.fun/badge/news-image-20261204/massy-o/makefun-news-20261204/rank.svg)](https://make.fun/bounty/news-image-20261204)
[![reward](https://make.fun/badge/news-image-20261204/massy-o/makefun-news-20261204/reward.svg)](https://make.fun/bounty/news-image-20261204)

An entry for the make.fun bounty [Sum up 4 December's world news in one image](https://make.fun/bounty/news-image-20261204).

The program draws a classic editorial world briefing — masthead, a hand-drawn
vector world map with numbered pins, two hero stories, region-grouped briefs
and a numbers-of-the-day strip — as a single 1024×1024 PNG. Every letter is
drawn by the hand-built vector glyph engine in `font.ts` (a serif and a sans
with size-dependent optical masters); there are no system fonts, no image
assets and no network calls, and the output is byte-for-byte deterministic.

## Run

```sh
node main.ts
```

Writes `/output/entry.png` (and `./entry.png` next to the program).

## License

MIT
