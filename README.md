# Medication Cycles Tracker

Browser app that turns the effect timeline of an extended-release medication into a 3D helix you can orbit. You press one button when you take the dose; the app works out where you are in the cycle, how much of the substance is estimated to be active, and sends a notification at each phase change.

The current profile is set up for Venvanse (lisdexamfetamine, an ADHD medication): 1h30 onset, three 4-hour cycles, 1h30 decay, about 15 hours in total. The UI is in Portuguese (pt-BR).

**Live:** https://claytonbrgsdev.github.io/medication-cycles-tracker/

![3D helix showing the five phases of the cycle, with the "now" panel on the left](docs/screenshot.jpg)

> This is a personal productivity tool, not medical software. The timings are a rough model, not a dosing recommendation.

## Features

- **3D helix of the cycle** (Three.js): each phase is a colored segment and a marker shows where you are right now. Drag to orbit, scroll to zoom, Shift+drag to pan.
- **"Now" panel**: current phase, time spent in it, countdown to the next milestone and a short tip for the phase (e.g. "peak: do the hardest tasks").
- **Two concentration models**: linear, or exponential with a configurable half-life (default 45 min).
- **Notifications** at the start and end of each cycle via the Notification API, with an optional beep (Web Audio). The message for each event can be edited.
- **Start now or at a past time**: set the intake time if you forgot to press the button.
- **Saved locally**: the running cycle and your messages live in `localStorage`, so a reload keeps the schedule. Nothing leaves the browser.

## How to run

No build step and no dependencies to install. Three.js r158 is loaded from unpkg at runtime.

```bash
./start.sh        # or: python3 start.py
```

`start.py` serves the folder on the first free port from 5173 and opens the browser. Any static server works too (`npx serve .`). Opening `index.html` straight from disk does not, because `main.js` is an ES module.

Notifications need the page to stay open, and the browser must allow them for the site.

## Stack

Vanilla JavaScript (ES modules), Three.js r158, Notification API, Web Audio API, `localStorage`, plain CSS. Deployed on GitHub Pages from `main`.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Layout: 3D viewport, "now" panel, controls, schedule table |
| `main.js` | Cycle math, notifications, persistence and the Three.js scene |
| `styles.css` | Dark theme and side panel |
| `start.py` / `start.sh` | Tiny local server that opens the browser |

## Status

Working and deployed; small and stable. Ideas for later: make the medication profile configurable instead of fixed, and load OrbitControls from a working URL (see the issues).

## License

[MIT](LICENSE)
