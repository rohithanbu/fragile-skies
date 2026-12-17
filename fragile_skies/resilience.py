"""What-if analysis: remove airports and measure what the network loses.

Definitions used throughout the project (and mirrored in web/js/worker.js):

reachable pairs  R  ordered pairs (u, v), u != v, with a directed path u -> v
hops                minimum number of flights (legs) on such a path
collateral loss     share of pairs among the *surviving* airports that were
                    reachable before the removal and are not after. Pairs that
                    start or end at a removed airport are excluded, so this
                    measures damage done to everyone else.
added hops (node)   for airport u, mean over destinations still reachable of
                    hops_after - hops_before; "affected" if >= 0.05
stranded (node)     airport that loses more than half of its previously
                    reachable destinations
"""
from __future__ import annotations

import logging
from dataclasses import dataclass

import numpy as np
from scipy.sparse.csgraph import shortest_path

from .network import RouteNetwork

log = logging.getLogger(__name__)
HOP_BINS = ["1", "2", "3", "4", "5+"]


def hop_matrix(net: RouteNetwork, removed: np.ndarray | None = None) -> np.ndarray:
    """All-pairs unweighted shortest paths (BFS) as float32, inf = unreachable."""
    d = shortest_path(net.csr(removed), method="D", unweighted=True, directed=True)
    return d.astype(np.float32)


def hop_histogram(d: np.ndarray, mask: np.ndarray | None = None) -> list[int]:
    finite = np.isfinite(d) & (d > 0)
    if mask is not None:
        finite &= mask
    vals = d[finite]
    counts = [int((vals == k).sum()) for k in (1, 2, 3, 4)] + [int((vals >= 5).sum())]
    return counts


@dataclass
class Impact:
    removed: list[int]
    pairs_before: int
    pairs_after: int
    collateral_loss: float
    avg_hops_before: float
    avg_hops_after: float
    hist_before: list[int]
    hist_after: list[int]
    stranded: int
    affected: int
    plus1: int
    plus2: int
    added_hops: np.ndarray
    lost_share: np.ndarray

    def summary(self, net: RouteNetwork) -> dict:
        return {
            "removed": [net.code[i] for i in self.removed],
            "pairs_before": self.pairs_before, "pairs_after": self.pairs_after,
            "collateral_loss": round(self.collateral_loss, 5),
            "avg_hops_before": round(self.avg_hops_before, 4),
            "avg_hops_after": round(self.avg_hops_after, 4),
            "hist_before": self.hist_before, "hist_after": self.hist_after,
            "stranded": self.stranded, "affected": self.affected, "plus1": self.plus1, "plus2": self.plus2,
        }


def impact(net: RouteNetwork, base: np.ndarray, removed_idx: list[int]) -> Impact:
    removed = np.zeros(net.n, bool)
    removed[removed_idx] = True
    after = hop_matrix(net, removed)
    alive = ~removed
    pair_mask = np.outer(alive, alive)
    np.fill_diagonal(pair_mask, False)
    reach_b = np.isfinite(base) & pair_mask
    reach_a = np.isfinite(after) & pair_mask
    pb, pa = int(reach_b.sum()), int(reach_a.sum())
    both = reach_b & reach_a
    with np.errstate(invalid="ignore"):
        delta = np.where(both, after - base, 0.0)
    n_both = both.sum(axis=1)
    added = np.divide(delta.sum(axis=1), n_both, out=np.zeros(net.n), where=n_both > 0)
    nb = reach_b.sum(axis=1)
    lost = np.divide(nb - reach_a.sum(axis=1), nb, out=np.zeros(net.n), where=nb > 0)
    added[removed] = 0
    lost[removed] = 0
    stranded = (lost > 0.5) & alive
    return Impact(
        removed=list(removed_idx), pairs_before=pb, pairs_after=pa,
        collateral_loss=1 - pa / pb if pb else 0.0,
        avg_hops_before=float(base[reach_b].mean()), avg_hops_after=float(after[reach_a].mean()),
        hist_before=hop_histogram(base, reach_b), hist_after=hop_histogram(after, reach_a),
        stranded=int(stranded.sum()),
        affected=int(((added >= 0.05) & ~stranded & alive).sum()),
        plus1=int(((added >= 0.5) & ~stranded & alive).sum()),
        plus2=int(((added >= 1.5) & ~stranded & alive).sum()),
        added_hops=added.astype(np.float32), lost_share=lost.astype(np.float32),
    )


def criticality_ranking(net: RouteNetwork, metrics, base: np.ndarray, top_k: int = 120) -> list[dict]:
    """Single-airport removal for the union of the top-k airports by degree,
    betweenness and lifeline count. Returns one record per candidate."""
    cands = set(metrics["neighbours"].nlargest(top_k).index)
    cands |= set(metrics["betweenness"].nlargest(top_k).index)
    cands |= set((metrics["lifeline_out"] + metrics["lifeline_in"]).nlargest(top_k // 2).index)
    rows = []
    for k, i in enumerate(sorted(cands)):
        imp = impact(net, base, [i])
        rows.append({
            "idx": int(i), "code": net.code[i],
            "collateral_loss": round(imp.collateral_loss, 6),
            "avg_hops_increase": round(imp.avg_hops_after - imp.avg_hops_before, 5),
            "stranded": imp.stranded, "affected": imp.affected, "plus1": imp.plus1,
        })
        if k % 25 == 0:
            log.info("criticality %d/%d", k, len(cands))
    rows.sort(key=lambda r: (-r["collateral_loss"], -r["avg_hops_increase"]))
    return rows


def targeted_attack(net: RouteNetwork, order: list[int], steps: int = 40) -> list[dict]:
    """Remove airports cumulatively in the given order; track the share of
    the original reachable pairs (among all airports) that survive."""
    base = hop_matrix(net)
    total = int((np.isfinite(base) & (base > 0)).sum())
    out = [{"k": 0, "reachable_share": 1.0, "avg_hops": float(base[np.isfinite(base) & (base > 0)].mean())}]
    removed = np.zeros(net.n, bool)
    for k, i in enumerate(order[:steps], start=1):
        removed[i] = True
        d = hop_matrix(net, removed)
        fin = np.isfinite(d) & (d > 0)
        out.append({"k": k, "reachable_share": float(fin.sum() / total), "avg_hops": float(d[fin].mean())})
    return out
