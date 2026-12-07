# Shiki no Ike (四季の池) — Seasonal Foliage

Day 7 of [Advent of AI Slop](https://advent-of-slop.quesma.com) (December 2026): a calm Japanese watercolor pond in a forest clearing.

- **Reactive pond & underwater koi:** Glide or tap across the water to wake calm concentric ripples that gently distort reflections and nudge floating petals and leaves. A small school of translucent watercolor koi (*Nishikigoi*) swims slowly beneath the surface—drifting curiously toward fallen petals, occasionally rising to gently break the surface and wake ripples, and slowing deeper in winter.
- **Organic procedural growth:** Select a Japanese plant seed—**Sakura** (桜), **Momiji** (紅葉), **Take** (竹), **Matsu** (松), **Ichō** (銀杏), **Yanagi** (柳), or **Susuki** (芒)—and touch the far bank to plant it, or summon **Wind (風)** (button or horizontal swipe across the sky) to drift random wild seeds onto the mossy shore.
- **Slow four-season cycle:** Spring blossoms (*hanafubuki*), lush summer greens, blazing autumn foliage, winter snowfall, and spring re-budding drift gently over time, with falling petals, leaves, and snowflakes creating ripples as they kiss the water.
- **Procedural soundscape:** Subtle Web Audio water droplets tuned to a Japanese pentatonic scale, soft breeze washes, distant wind chimes, and papery brush-plant foley (toggleable).

## Sources

All visuals (cold-press washi paper texture, dry-brush strokes, watercolor washes, procedural flora, pond reflections) and audio (Web Audio API synthesis) are generated entirely in the browser with no external images, fonts, or audio assets.

- Watercolor brush grammar & rendering inspiration: [lemomo-ai/lemo-opuscar](https://github.com/lemomo-ai/lemo-opuscar) (`styles/watercolor/STYLE.md`)
- Project template: [QuesmaOrg/advent-of-slop-template](https://github.com/QuesmaOrg/advent-of-slop-template)

## How it was made

- **Model:** Gemini 4 Neon (High)
- **Agent:** Antigravity
- **Tokens used:** ~65k tokens (interactive scoping, watercolor & procedural growth implementation, browser visual QA & polish, deployment)

## Development

```sh
pnpm install
pnpm dev      # http://localhost:5173/
pnpm build    # typecheck and build to dist/
```
