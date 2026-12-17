"""Build every data file the web app and the report need.

Usage::

    python -m fragile_skies.pipeline            # full build (~3-6 min)
    python -m fragile_skies.pipeline --skip-bundling --top-k 60   # quick build
"""
from __future__ import annotations

import argparse
import json
import logging
import time
from pathlib import Path

import numpy as np

from .bundling import bundle, natural_earth
from .data import load_clean
from .network import RouteNetwork
from .resilience import criticality_ranking, hop_matrix, impact, targeted_attack

ROOT = Path(__file__).resolve().parents[1]
log = logging.getLogger("fragile_skies")

# Scenario presets (also offered as buttons in the web app).
SCENARIOS = {
    "ash2010": {"label": "2010 ash cloud: N. & central Europe closed",
                "bbox": [-25.0, 47.0, 32.0, 72.0]},             # lon0, lat0, lon1, lat1
    "gulf": {"label": "Gulf super-connectors: DXB + DOH + AUH", "codes": ["DXB", "DOH", "AUH"]},
    "top5deg": {"label": "Five most-connected hubs", "top_degree": 5},
    "mideast": {"label": "Middle East region closed", "region": "Middle East"},
}


def scenario_nodes(spec: dict, net: RouteNetwork, metrics) -> list[int]:
    ap = net.airports
    if "codes" in spec:
        return [net.code_index[c] for c in spec["codes"] if c in net.code_index]
    if "bbox" in spec:
        x0, y0, x1, y1 = spec["bbox"]
        m = ap["lon"].between(x0, x1) & ap["lat"].between(y0, y1)
        return list(np.flatnonzero(m.to_numpy()))
    if "top_degree" in spec:
        return list(metrics["neighbours"].nlargest(spec["top_degree"]).index)
    if "region" in spec:
        return list(np.flatnonzero((ap["region"] == spec["region"]).to_numpy()))
    raise ValueError(spec)


def r(x, nd=6):
    return float(round(float(x), nd))


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--raw", type=Path, default=ROOT / "data" / "raw")
    ap.add_argument("--out", type=Path, default=ROOT / "web" / "data")
    ap.add_argument("--processed", type=Path, default=ROOT / "data" / "processed")
    ap.add_argument("--top-k", type=int, default=150, help="candidates per centrality for criticality ranking")
    ap.add_argument("--skip-bundling", action="store_true")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    args.out.mkdir(parents=True, exist_ok=True)
    args.processed.mkdir(parents=True, exist_ok=True)
    timings = {}

    t = time.time()
    clean = load_clean(args.raw)
    net = RouteNetwork(clean)
    timings["load_clean_s"] = time.time() - t

    t = time.time()
    m = net.node_metrics()
    timings["metrics_s"] = time.time() - t

    t = time.time()
    base = hop_matrix(net)
    timings["apsp_s"] = time.time() - t
    fin = np.isfinite(base) & (base > 0)
    global_stats = {
        **clean.stats,
        "reachable_pairs": int(fin.sum()),
        "reachable_share": r(fin.sum() / (net.n * (net.n - 1)), 5),
        "avg_hops": r(base[fin].mean(), 4),
        "diameter": int(base[fin].max()),
        "giant_scc": int(m["in_giant_scc"].sum()),
        "undirected_edges": 0,
    }

    t = time.time()
    crit = criticality_ranking(net, m, base, top_k=args.top_k)
    timings["criticality_s"] = time.time() - t
    timings["criticality_candidates"] = len(crit)

    # cumulative removal curves (Albert-style attack tolerance)
    t = time.time()
    by_deg = list(m["neighbours"].sort_values(ascending=False).index)
    by_btw = list(m["betweenness"].sort_values(ascending=False).index)
    by_crit = [row["idx"] for row in crit]
    rng = np.random.default_rng(7)
    attack = {
        "degree": targeted_attack(net, by_deg, 30),
        "betweenness": targeted_attack(net, by_btw, 30),
        "criticality": targeted_attack(net, by_crit, 30),
        "random": targeted_attack(net, list(rng.permutation(net.n)), 30),
    }
    timings["attack_curves_s"] = time.time() - t

    scenarios = {}
    for key, spec in SCENARIOS.items():
        nodes = scenario_nodes(spec, net, m)
        imp = impact(net, base, nodes)
        scenarios[key] = {"label": spec["label"], **{k: v for k, v in spec.items() if k != "label"},
                          "n_removed": len(nodes), **imp.summary(net)}
        log.info("scenario %s: %s", key, scenarios[key]["collateral_loss"])

    # per-country lifeline: for each country, airports (anywhere) that dominate >= 1 of its airports
    und = net.undirected_pairs()
    global_stats["undirected_edges"] = len(und)

    airports = net.airports
    px, py = natural_earth(airports["lon"].to_numpy(), airports["lat"].to_numpy())
    nodes_out = {
        "code": net.code,
        "name": airports["name"].tolist(), "city": airports["city"].fillna("").tolist(),
        "country": airports["country"].tolist(), "region": airports["region"].tolist(),
        "lat": [r(v, 4) for v in airports["lat"]], "lon": [r(v, 4) for v in airports["lon"]],
        "neighbours": m["neighbours"].astype(int).tolist(),
        "out_degree": m["out_degree"].astype(int).tolist(), "in_degree": m["in_degree"].astype(int).tolist(),
        "betweenness": [r(v, 7) for v in m["betweenness"]],
        "lifeline_out": m["lifeline_out"].astype(int).tolist(),
        "lifeline_in": m["lifeline_in"].astype(int).tolist(),
        "idom_out": m["idom_out"].astype(int).tolist(), "idom_in": m["idom_in"].astype(int).tolist(),
        "giant": m["in_giant_scc"].astype(int).tolist(),
    }
    network_json = {
        "stats": global_stats,
        "nodes": nodes_out,
        "edges": {"src": net.src.tolist(), "dst": net.dst.tolist()},
        "pairs": {"a": und["a"].astype(int).tolist(), "b": und["b"].astype(int).tolist(),
                  "both": (und["n_dir"] == 2).astype(int).tolist()},
    }
    (args.out / "network.json").write_text(json.dumps(network_json, separators=(",", ":")))
    (args.out / "analysis.json").write_text(json.dumps({
        "criticality": crit, "attack": attack, "scenarios": scenarios,
        "baseline_hist": impact(net, base, []).hist_before,
    }, separators=(",", ":")))

    if not args.skip_bundling:
        t = time.time()
        lon, lat = airports["lon"].to_numpy(), airports["lat"].to_numpy()
        a, b = und["a"].to_numpy(), und["b"].to_numpy()
        dlon = np.abs(lon[a] - lon[b])
        ok = dlon <= 170  # antimeridian crossers drawn as great circles in the client
        poly = bundle(lon[a][ok], lat[a][ok], lon[b][ok], lat[b][ok])
        timings["bundling_s"] = time.time() - t
        flat = np.round(poly * 1000).astype(np.int32)
        bundles = {"scale": 1000, "points": int(poly.shape[1]),
                   "edge": np.flatnonzero(ok).astype(int).tolist(),
                   "coords": flat.reshape(len(flat), -1).tolist()}
        (args.out / "bundles.json").write_text(json.dumps(bundles, separators=(",", ":")))
        log.info("bundled %d of %d edges in %.1fs", ok.sum(), len(ok), timings["bundling_s"])

    # cache for the report / insight script
    np.save(args.processed / "base_hops.npy", base)
    m.assign(code=net.code, name=airports["name"], country=airports["country"],
             region=airports["region"], lat=airports["lat"], lon=airports["lon"]
             ).to_csv(args.processed / "airport_metrics.csv", index=False)
    (args.processed / "build_info.json").write_text(json.dumps(
        {"timings": timings, "stats": global_stats, "nx_px_example": [r(px[0]), r(py[0])]}, indent=2))
    log.info("done: %s", {k: round(v, 1) if isinstance(v, float) else v for k, v in timings.items()})


if __name__ == "__main__":
    main()
