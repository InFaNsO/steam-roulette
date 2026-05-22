# 🎰 Steam Roulette

A local web app that randomly selects a Steam game from a filtered pool — built for YouTube content creators who want a dramatic, slot-machine-style game picker on camera.

## What it does

Set your filters (price cap, tags, release window, review score, Steam Deck compatibility), click **FETCH GAMES**, and the app pulls a live list of matching titles straight from Steam. Hit **ROLL!** and a slot machine spins through your candidates, swivels to a dramatic stop, then reveals the winner with a cinematic sequence: confetti, fireworks, and each stat (price → release date → tags → review score) popping in one by one before the game card appears.

## Features

- **Live Steam data** — proxies Steam's public search API so results are always fresh
- **Rich filters** — price range, multi-tag AND/OR mode, release window, min review score, min review count, Steam Deck compatibility, Early Access toggle
- **Tag relevance filter** — only keeps games where at least one searched tag appears in the game's top-5 Steam tags
- **Shuffled queue** — cycles through every game in the pool before repeating any
- **Slot machine animation** — 3-phase physics: fast deceleration → overshoot → rock-back → settle
- **Cinematic reveal** — confetti + fireworks + sequential spotlight cards stacking on the side
- **Synthesised sound effects** — Web Audio API: reel ticking, jackpot arpeggio, spotlight sweeps, chip lands, firework booms — no external audio files
- **Mute toggle** — 🔊/🔇 button in the topbar
- **Verdict tracking** — IGNORE / A FEW MORE HOURS / FINISH buttons persist per game via `localStorage`
- **Preload gate** — roll button stays disabled until all game artwork has loaded
- **Casino aesthetic** — Bebas Neue + Inter fonts, neon lights, scanlines, full-viewport reel

## Tech stack

| Layer | Tech |
|---|---|
| Backend | Node.js + Express + Axios |
| Frontend | Vanilla JS + CSS (no framework) |
| Audio | Web Audio API (synthesised, no files) |
| Fonts | Google Fonts (Bebas Neue, Inter) |
| Data | Steam public search API (HTML-scraped) |

## Getting started

```bash
# 1. Install dependencies
npm install

# 2. Start the server
node server.js

# 3. Open in browser
# http://localhost:3000
```

Requires **Node.js 16+**. No API key needed — uses Steam's public storefront search.

## How to use

1. Click the **☰ hamburger** to open the filter drawer
2. Set your price range, tags, release window, and review thresholds
3. Click **FETCH GAMES** — the drawer closes and artwork preloads in the background
4. Once the **ROLL!** button turns yellow, click it
5. Watch the slot machine spin and settle
6. After the cinematic reveal, click **OPEN ON STEAM** to check out the winner
7. Rate it with **IGNORE / A FEW MORE HOURS / FINISH** — saved automatically

## Project structure

```
Steam Roulette/
├── server.js          # Express server + Steam API proxy + tag catalogue
├── package.json
├── .gitignore
└── public/
    ├── index.html     # Layout + drawer + machine + result panel
    ├── style.css      # Casino visual design (neon, lights, scanlines)
    └── app.js         # All frontend logic: filters, fetch, animation, audio
```

## Sound effects (Web Audio API)

All sounds are synthesised at runtime — no audio files required:

| Trigger | Sound |
|---|---|
| Roll button click | Short high click |
| Reel spinning | Mechanical ticks decelerating with the reel |
| Winner locked | Jackpot arpeggio (C5 → E5 → G5 → C6) |
| Spotlight reveal | Ascending frequency sweep per item |
| Chip slide-in | Soft thud |
| Firework burst | Low boom + high sparkle cluster |

Use the **🔊** button in the top-right to mute/unmute.
