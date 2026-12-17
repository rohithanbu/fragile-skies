"""Load and clean the OpenFlights airports and routes tables.

The raw files have no header row and use ``\\N`` for missing values.
Cleaning steps (each one is counted so the report can quote them):

1. drop routes whose source/destination airport id is missing (``\\N``);
2. drop routes whose airport id does not exist in airports.dat;
3. drop codeshare and multi-stop duplicates by collapsing to unique
   directed (source, destination) pairs, keeping the number of airlines
   and the number of distinct operating airlines as edge attributes;
4. drop self-loops.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from pathlib import Path

import pandas as pd

from .regions import assign_regions

log = logging.getLogger(__name__)

AIRPORT_COLS = [
    "airport_id", "name", "city", "country", "iata", "icao", "lat", "lon",
    "altitude", "utc_offset", "dst", "tz", "type", "source",
]
ROUTE_COLS = [
    "airline", "airline_id", "src_iata", "src_id", "dst_iata", "dst_id",
    "codeshare", "stops", "equipment",
]
RAW_URL = "https://raw.githubusercontent.com/jpatokal/openflights/master/data/{name}.dat"


@dataclass
class CleanData:
    airports: pd.DataFrame          # airports that appear in at least one route
    routes: pd.DataFrame            # unique directed airport pairs
    stats: dict = field(default_factory=dict)


def download_raw(raw_dir: Path) -> None:
    """Download the raw OpenFlights files if they are not present."""
    import urllib.request

    raw_dir.mkdir(parents=True, exist_ok=True)
    for name in ("airports", "routes", "airlines"):
        target = raw_dir / f"{name}.dat"
        if not target.exists():
            log.info("downloading %s", name)
            urllib.request.urlretrieve(RAW_URL.format(name=name), target)


def load_clean(raw_dir: Path) -> CleanData:
    download_raw(raw_dir)
    airports = pd.read_csv(raw_dir / "airports.dat", header=None, names=AIRPORT_COLS,
                           na_values=["\\N"], keep_default_na=False)
    routes = pd.read_csv(raw_dir / "routes.dat", header=None, names=ROUTE_COLS,
                         na_values=["\\N"], keep_default_na=False)
    stats: dict = {"raw_routes": len(routes), "raw_airports": len(airports),
                   "raw_airlines": int(routes["airline"].nunique())}

    missing = routes["src_id"].isna() | routes["dst_id"].isna()
    stats["dropped_missing_id"] = int(missing.sum())
    routes = routes[~missing].copy()
    routes["src_id"] = routes["src_id"].astype(int)
    routes["dst_id"] = routes["dst_id"].astype(int)

    known = set(airports["airport_id"])
    unknown = ~(routes["src_id"].isin(known) & routes["dst_id"].isin(known))
    stats["dropped_unknown_airport"] = int(unknown.sum())
    routes = routes[~unknown]

    loops = routes["src_id"] == routes["dst_id"]
    stats["dropped_self_loops"] = int(loops.sum())
    routes = routes[~loops]
    stats["multi_stop_routes"] = int((routes["stops"] > 0).sum())
    stats["codeshare_routes"] = int((routes["codeshare"] == "Y").sum())
    stats["valid_routes"] = len(routes)

    pairs = (routes.groupby(["src_id", "dst_id"])
             .agg(airlines=("airline", "nunique"), carriers=("airline", "size"))
             .reset_index())
    stats["unique_directed_pairs"] = len(pairs)

    used = set(pairs["src_id"]) | set(pairs["dst_id"])
    airports = airports[airports["airport_id"].isin(used)].copy()
    airports["iata"] = airports["iata"].fillna(airports["icao"]).fillna("?")
    airports = assign_regions(airports)
    stats["airports_in_network"] = len(airports)
    stats["airlines_in_network"] = int(routes["airline"].nunique())
    stats["countries"] = int(airports["country"].nunique())
    log.info("clean data: %s", stats)
    return CleanData(airports=airports.reset_index(drop=True), routes=pairs, stats=stats)
