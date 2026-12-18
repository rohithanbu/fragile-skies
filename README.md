# Fragile Skies

**If one airport closes, who gets cut off from the rest of the world?**

Fragile Skies is an interactive map of every airline route in the world: 3,214 airports and about 37,000 routes from the
OpenFlights data. Close an airport, or a whole region, and the map shows the damage straight away: which routes are cut,
which airports now need extra flights, which are stranded, and how a trip reroutes.

### ▶ Live dashboard: <https://rohithanbu.github.io/fragile-skies/>

Runs in any modern desktop browser (Chrome, Firefox, Safari, Edge). Nothing to install.

**Project documents:** [Final report (PDF)](docs/Fragile_Skies_Final_Report.pdf) ·
[Slides (PowerPoint)](docs/Fragile_Skies_Presentation.pptx) · [Slides (PDF)](docs/Fragile_Skies_Presentation.pdf)

![Fragile Skies with Dubai closed](.github/screenshot.png)
*Dubai closed: cut routes are dashed red, orange airports now need extra flights, and rings mark stranded airports.*

Rohith Anbu · Information Visualization, Section I (Instructor Raz Saremi), NYU · Final project, December 2026

## What it shows

- **Size is not risk.** Closing Amsterdam or Frankfurt, the two biggest airports, makes 0% of trips impossible.
  Closing Anchorage, only the 284th biggest, strands 82 Alaskan airports and makes 5% of all trips (airport pairs) impossible.
  Weighted by airport size, the loss is 0.8%, still the largest of any airport.
- **The damage ranking finds the weak points.** Closing its top 30 airports leaves 72% of trips working, against 82%
  for the top 30 by the standard importance score (through-traffic).
- **Remote regions are twice as fragile.** 47% of Oceania's airports rely on a single airport to reach the world; in Europe it is 19%.
- **Closing a region mostly makes trips longer.** The 2010 volcanic ash cloud scenario closes 295 airports: only 2.35%
  of trips are lost, but 1,113 airports around the world need extra flights.

## Run the dashboard on your own computer

You need **Python 3.9 or newer** and a modern browser. Running the dashboard needs no extra packages: the built data is
already in `web/data/`.

```bash
git clone https://github.com/rohithanbu/fragile-skies.git
cd fragile-skies
python3 run.py            # on Windows: python run.py
```

This opens <http://localhost:8000> in your browser. Press `Ctrl+C` in the terminal to stop it.
Options: `python3 run.py --port 9000` (use another port), `python3 run.py --no-browser` (don't open a browser tab).

No git? On this page click **Code → Download ZIP**, unzip it, open a terminal in the unzipped folder and run `python3 run.py`.

Why a server? Browsers block data files and Web Workers on `file://` pages, so double-clicking `web/index.html` shows an
empty page. Any static web server works instead of `run.py`, for example `cd web && python3 -m http.server 8000`.

## Full setup: rebuild the data and the analysis

To re-run the analysis from the raw data, install the Python packages in a virtual environment:

```bash
python3 -m venv .venv
source .venv/bin/activate          # on Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

Then any step can be re-run. Each command is run from the project folder:

```bash
python -m fragile_skies.pipeline   # raw data -> web/data/*.json and data/processed/   (about 5 minutes)
python run.py --build              # the same, then starts the dashboard
python analysis/insights.py        # the report's charts (docs/figures/) and every quoted number (docs/insights.json)
python analysis/weighted_loss.py   # size-weighted check of trips lost, docs/weighted_loss.json (about 3 minutes)
python -m pytest -q                # 4 tests; the Python-vs-JavaScript check needs Node.js
node tools/benchmark_worker.js     # what-if timing, docs/benchmark.json (needs Node.js)
```

A quicker test build (fewer candidates, no bundling): `python -m fragile_skies.pipeline --skip-bundling --top-k 60`.
The raw OpenFlights files are included in `data/raw/`; if that folder is empty, the pipeline downloads them.

## How to use it

New to the dashboard? Click **? Help** (top right) for a short "Getting started" pop-up, or any small round **?** button
for help on that part of the screen. The full guide, with a glossary of every term, is `web/guide.html`
([online](https://rohithanbu.github.io/fragile-skies/guide.html)).

| Try this | What you'll see |
|---|---|
| Search **DXB**, then click **Close DXB** in panel 4 | 185 routes dashed red; 225 airports turn orange (they need extra flights); 3 stranded (hollow rings); a violet example detour. Only 0.19% of trips are lost. |
| Panel 2 (**Most critical airports**): click the **ANC** bar | Anchorage: 82 Alaskan airports stranded, 5% of all trips lost |
| Panel 2: **Rank by → Number of routes (size)** | the biggest airports (AMS, FRA). Closing them loses 0% of trips |
| **Scenario → 2010 volcanic ash cloud** | 295 European airports closed; 1,113 airports worldwide need extra flights |
| Tool **Close region**, then drag a box over a region, e.g. South-East Asia | every airport inside is closed |
| Search **Colombia** and pick "Country: Colombia" | its airports (blue rings) and lifeline airports (black rings), e.g. Bogotá for 24 of 48 airports, listed in panel 4 |
| Tool **Explore**: search **JFK**, shift-click **OUA** (Ouagadougou); then tool **Close airport** and click **ACC** (Accra) | gray dashed = the trip via Accra; violet = the detour via Brussels, also spelled out above the map |
| **Show change: Animated / Static** and the **Compare: before ↔ after** slider | two ways to show change; drag the slider to compare |
| **Map: 3D globe** | drag to spin, scroll to zoom in where the cursor is |

Keyboard: `I` explore · `R` close airport · `C` close region · `Z` undo · `Esc` reset (also zooms back out).

Adding `?study=1` to the address opens a built-in task mode for a small user study comparing the animated and static
ways of showing change. Answers stay in your browser and can be downloaded as a CSV file, which
`python study/analyze_study.py study_log.csv` summarises. The study design is in `study/PROTOCOL.md`; the study has not
been run yet.

## How it works

- **Data pipeline (Python).** `fragile_skies/` loads and cleans the OpenFlights routes and airports (2014 snapshot),
  assigns regions, builds the route graph, computes every measure and the criticality ranking, bundles the routes and
  writes `web/data/`. After cleaning: 3,214 airports and 36,906 directed airport pairs, from 67,663 airline routes.
- **Drawing.** D3 v7 and HTML Canvas, as a 2D map or a 3D globe. Routes are bundled into corridors (force-directed edge
  bundling, after Holten & van Wijk 2009) so 37,000 lines stay readable.
- **What-if engine.** A Web Worker (`web/js/worker.js`) recomputes every trip with a breadth-first search after each
  closure, in about 0.2 seconds, so the map updates as you click.

**The measures** (the dashboard uses the plain names; the technical names are in brackets). Metrics count flights, unweighted.

- **Trips lost** (collateral loss): the share of origin-to-destination trips between airports that stay open that become impossible.
  A trip is a pair of airports, counted once however many people fly it, so this is a share of airport pairs, not of passengers.
  `analysis/weighted_loss.py` repeats it with each pair weighted by the size of its two airports.
- **Extra flights** (added hops): per airport, the average increase in flights needed to reach the places it can still reach.
- **Stranded**: an airport that loses more than half of the destinations it could reach before.
- **Lifeline** (dominator): airport *v* is a lifeline for *u* if every path from *u* to the 30 core hubs passes through *v*.
- **Number of routes** (degree) and **through-traffic** (betweenness): the usual importance scores, shown for comparison.

**Limits.** It counts routes, not passengers or seats, and the data is from 2014, so the results describe a model of the
2014 network rather than today's system.

## Files

```
run.py                     starts a local web server and opens the dashboard (--build rebuilds the data first)
requirements.txt           Python packages for the pipeline, analysis, tests and documents
fragile_skies/             Python package: the data pipeline and analysis
  data.py                  load and clean OpenFlights (counts every dropped row)
  regions.py               nine world regions from IANA time zones
  network.py               route graph; degree, betweenness, PageRank; lifelines (dominators)
  resilience.py            all-pairs breadth-first search, what-if impact, criticality ranking, attack curves
  bundling.py              force-directed edge bundling (Holten & van Wijk 2009) with NumPy
  pipeline.py              command line: python -m fragile_skies.pipeline -> web/data/*.json
web/                       the dashboard (D3 v7 + Canvas, no build step)
  index.html, css/style.css
  guide.html               the full "how to use" guide, with a glossary
  js/app.js                map, panels, linking, interaction and animation
  js/worker.js             what-if engine in a Web Worker (same measures as resilience.py)
  js/help.js               the ? help pop-ups
  js/study.js              built-in user-study mode (?study=1)
  data/                    built network, analysis and bundled-route files
  vendor/                  offline copies of D3, topojson-client and the world map
  img/                     labelled screenshot used by the guide
analysis/insights.py       report figures and docs/insights.json (every number quoted in the report and slides)
analysis/weighted_loss.py  size-weighted check of trips lost (docs/weighted_loss.json)
study/                     PROTOCOL.md (user-study design) and analyze_study.py
tests/test_resilience.py   unit tests and a Python-vs-JavaScript consistency test
tools/benchmark_worker.js  times the what-if engine (performance analysis); also used by the tests
data/raw/                  OpenFlights airports.dat, routes.dat, airlines.dat, countries.dat (ODbL)
docs/                      final report (PDF), slides (PPTX and PDF), insights.json (every quoted number),
                           weighted_loss.json and benchmark.json (what-if timing)
.github/                   publishes web/ to GitHub Pages on every push
```

## Dependencies

- **Dashboard:** a modern browser. D3 7.9, topojson-client 3.1 and world-atlas 2.0 are included in `web/vendor/`, so it
  also works offline.
- **`run.py`:** Python 3.9 or newer, standard library only.
- **Pipeline and analysis:** numpy, pandas, scipy, networkx, matplotlib (see `requirements.txt`).
- **Tests:** pytest. Node.js runs the JavaScript benchmark and the Python-vs-JavaScript consistency test.

## Data and credits

- Airport and route data: [OpenFlights](https://openflights.org/data), under the Open Database License (ODbL).
- [D3](https://d3js.org) and [topojson-client](https://github.com/topojson/topojson-client) (ISC license);
  world map from [world-atlas](https://github.com/topojson/world-atlas), based on Natural Earth.
- Edge bundling: D. Holten and J. J. van Wijk, "Force-Directed Edge Bundling for Graph Visualization", EuroVis 2009.
