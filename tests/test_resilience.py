"""Unit tests on a tiny hand-made network, plus a Python <-> JavaScript
consistency check (the web worker must reproduce the Python metrics)."""
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from fragile_skies.data import CleanData
from fragile_skies.network import RouteNetwork
from fragile_skies.resilience import hop_matrix, impact

ROOT = Path(__file__).resolve().parents[1]


def toy() -> RouteNetwork:
    # H is a hub joining two clusters; L is a leaf reachable only through A.
    codes = ["A", "B", "H", "C", "D", "L"]
    edges = [("A", "B"), ("B", "A"), ("A", "H"), ("H", "A"), ("B", "H"), ("H", "B"),
             ("H", "C"), ("C", "H"), ("C", "D"), ("D", "C"), ("H", "D"), ("D", "H"),
             ("A", "L"), ("L", "A"), ("B", "D"), ("D", "B")]
    ap = pd.DataFrame({"airport_id": range(len(codes)), "iata": codes, "name": codes, "city": codes,
                       "country": "X", "region": "Europe", "lat": 0.0, "lon": range(len(codes))})
    ids = {c: i for i, c in enumerate(codes)}
    routes = pd.DataFrame({"src_id": [ids[a] for a, _ in edges], "dst_id": [ids[b] for _, b in edges], "airlines": 1})
    return RouteNetwork(CleanData(airports=ap, routes=routes))


def test_hops_and_leaf_stranding():
    net = toy()
    base = hop_matrix(net)
    assert base[net.code_index["L"], net.code_index["C"]] == 4 - 1  # L-A-H-C
    imp = impact(net, base, [net.code_index["A"]])
    assert imp.lost_share[net.code_index["L"]] == 1.0           # leaf loses everything
    assert imp.stranded == 1
    assert imp.collateral_loss > 0


def test_redundant_hub_costs_hops_not_pairs():
    net = toy()
    base = hop_matrix(net)
    imp = impact(net, base, [net.code_index["H"]])
    assert imp.collateral_loss == 0                              # B-D bypass keeps everything reachable
    assert imp.avg_hops_after > imp.avg_hops_before


def test_lifeline_dominators():
    net = toy()
    net.CORE_SIZE = 1
    import networkx as nx
    g = net.nx_graph()
    counts, idom = net._lifelines(g, {net.code_index["H"]}, reverse=True)
    assert idom[net.code_index["L"]] == net.code_index["A"]
    assert counts[net.code_index["A"]] >= 1


@pytest.mark.skipif(shutil.which("node") is None or not (ROOT / "web/data/network.json").exists(),
                    reason="needs node and a built web/data")
def test_worker_matches_python():
    out = subprocess.run(["node", str(ROOT / "tools/benchmark_worker.js"), "--codes", "ANC", "--json"],
                         capture_output=True, text=True, check=True)
    js = json.loads(out.stdout.strip().splitlines()[-1])
    crit = {r["code"]: r for r in json.loads((ROOT / "web/data/analysis.json").read_text())["criticality"]}
    assert abs(js["collateralLoss"] - crit["ANC"]["collateral_loss"]) < 1e-5
    assert js["stranded"] == crit["ANC"]["stranded"]
