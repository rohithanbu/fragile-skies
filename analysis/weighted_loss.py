"""Size-weighted version of "trips lost", as a check on the unweighted measure.

    python analysis/weighted_loss.py      # after `python -m fragile_skies.pipeline`

The unweighted measure counts every origin-destination airport pair once, so a pair
of small Alaskan airports counts as much as London-New York. OpenFlights has no
passenger or seat numbers, so here each airport gets a size s = the number of
airline-routes that touch it (a route flown by three airlines counts three times),
and each pair (u, v) gets the weight s(u) * s(v), a simple gravity-model proxy for
traffic. The script re-runs every candidate closure from the criticality ranking
with both measures and writes docs/weighted_loss.json.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from fragile_skies.data import load_clean  # noqa: E402
from fragile_skies.network import RouteNetwork  # noqa: E402
from fragile_skies.resilience import hop_matrix  # noqa: E402


def main() -> None:
    net = RouteNetwork(load_clean(ROOT / "data" / "raw"))
    size = np.bincount(net.src, net.airlines, net.n) + np.bincount(net.dst, net.airlines, net.n)
    weight = np.outer(size, size)
    base = np.isfinite(hop_matrix(net))
    np.fill_diagonal(base, False)

    cands = [r["code"] for r in json.loads((ROOT / "web/data/analysis.json").read_text())["criticality"]]
    rows = []
    for code in cands:
        i = net.code_index[code]
        removed = np.zeros(net.n, bool)
        removed[i] = True
        alive = np.outer(~removed, ~removed)
        before = base & alive
        after = np.isfinite(hop_matrix(net, removed)) & alive
        np.fill_diagonal(after, False)
        lost = before & ~after
        rows.append({"code": code,
                     "trips_lost": round(lost.sum() / before.sum(), 5),
                     "weighted_lost": round(weight[lost].sum() / weight[before].sum(), 6),
                     "airline_routes": int(size[i]),
                     "share_of_airline_routes": round(size[i] / net.airlines.sum(), 5)})

    by_w = sorted(rows, key=lambda r: -r["weighted_lost"])
    for k, r in enumerate(by_w, 1):
        r["weighted_rank"] = k
    by_u = sorted(rows, key=lambda r: -r["trips_lost"])
    out = {"note": "weight of pair (u, v) = s(u) * s(v), s = airline-routes at the airport",
           "total_airline_routes": int(net.airlines.sum()),
           "top10_unweighted": by_u[:10], "top10_weighted": by_w[:10],
           "selected": {r["code"]: r for r in rows if r["code"] in ("ANC", "AMS", "FRA", "DXB", "ACC", "BOG", "PPT")}}
    (ROOT / "docs" / "weighted_loss.json").write_text(json.dumps(out, indent=1))
    for name, rs in (("unweighted", by_u[:10]), ("weighted", by_w[:10])):
        print(name, [(r["code"], r["trips_lost"], r["weighted_lost"]) for r in rs])


if __name__ == "__main__":
    main()
