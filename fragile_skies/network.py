"""Directed route graph and node-level structural metrics."""
from __future__ import annotations

import logging

import networkx as nx
import numpy as np
import pandas as pd
from scipy import sparse

from .data import CleanData

log = logging.getLogger(__name__)


class RouteNetwork:
    """Index-based view of the directed airport graph.

    Nodes are numbered 0..n-1 in the order of ``airports``; ``src``/``dst`` are
    edge endpoint arrays. Everything downstream (scipy, the web worker) uses
    these integer indices.
    """

    def __init__(self, clean: CleanData):
        self.airports = clean.airports.copy()
        self.n = len(self.airports)
        idx = {aid: i for i, aid in enumerate(self.airports["airport_id"])}
        self.src = clean.routes["src_id"].map(idx).to_numpy(np.int32)
        self.dst = clean.routes["dst_id"].map(idx).to_numpy(np.int32)
        self.airlines = clean.routes["airlines"].to_numpy(np.int32)
        self.code = self.airports["iata"].tolist()
        self.code_index = {c: i for i, c in enumerate(self.code)}

    # -- representations -------------------------------------------------
    def csr(self, removed: np.ndarray | None = None) -> sparse.csr_matrix:
        keep = np.ones(len(self.src), bool)
        if removed is not None and removed.any():
            keep = ~(removed[self.src] | removed[self.dst])
        data = np.ones(int(keep.sum()), np.int8)
        return sparse.csr_matrix((data, (self.src[keep], self.dst[keep])), shape=(self.n, self.n))

    def nx_graph(self) -> nx.DiGraph:
        g = nx.DiGraph()
        g.add_nodes_from(range(self.n))
        g.add_edges_from(zip(self.src.tolist(), self.dst.tolist()))
        return g

    def undirected_pairs(self) -> pd.DataFrame:
        """Collapse A->B and B->A into one drawable edge with a direction flag."""
        a = np.minimum(self.src, self.dst)
        b = np.maximum(self.src, self.dst)
        df = pd.DataFrame({"a": a, "b": b, "airlines": self.airlines})
        out = df.groupby(["a", "b"]).agg(n_dir=("airlines", "size"),
                                         airlines=("airlines", "max")).reset_index()
        return out

    # -- metrics -----------------------------------------------------------
    def node_metrics(self) -> pd.DataFrame:
        g = self.nx_graph()
        out_deg = np.bincount(self.src, minlength=self.n)
        in_deg = np.bincount(self.dst, minlength=self.n)
        und = self.undirected_pairs()
        neighbours = np.bincount(np.r_[und["a"], und["b"]], minlength=self.n)
        log.info("computing betweenness (exact, %d nodes)...", self.n)
        btw = nx.betweenness_centrality(g, normalized=True)
        log.info("computing pagerank...")
        pr = nx.pagerank(g)
        sccs = list(nx.strongly_connected_components(g))
        giant = max(sccs, key=len)
        df = pd.DataFrame({
            "out_degree": out_deg, "in_degree": in_deg, "neighbours": neighbours,
            "betweenness": [btw[i] for i in range(self.n)],
            "pagerank": [pr[i] for i in range(self.n)],
            "in_giant_scc": [i in giant for i in range(self.n)],
        })
        core = set(df["betweenness"].nlargest(self.CORE_SIZE).index)
        df["is_core"] = [i in core for i in range(self.n)]
        df["lifeline_out"], df["idom_out"] = self._lifelines(g, core, reverse=True)
        df["lifeline_in"], df["idom_in"] = self._lifelines(g, core, reverse=False)
        return df

    CORE_SIZE = 30

    def _lifelines(self, g: nx.DiGraph, core: set, reverse: bool):
        """Dominator analysis relative to the network core.

        The core is the CORE_SIZE airports with the highest betweenness (the
        global hubs). A virtual root is connected to every core airport. In the graph (or its reverse) a node v dominates
        u if every path between u and the core passes through v. The number
        of airports a node dominates is how many places lose *all* access to
        (reverse=True) or from (reverse=False) the world network if v closes.
        """
        h = g.reverse(copy=True) if reverse else g.copy()
        root = -1
        h.add_edges_from((root, v) for v in core)
        idom = nx.immediate_dominators(h, root)
        children: dict[int, list[int]] = {}
        for v, d in idom.items():
            if v != root and d != root:
                children.setdefault(d, []).append(v)
        counts = np.zeros(self.n, np.int32)

        def subtree(v: int) -> int:
            stack, total = [v], 0
            while stack:
                x = stack.pop()
                kids = children.get(x, [])
                total += len(kids)
                stack.extend(kids)
            return total

        for v in children:
            counts[v] = subtree(v)
        idom_arr = np.full(self.n, -1, np.int32)
        for v, d in idom.items():
            if v != root and d != root:
                idom_arr[v] = d
        return counts, idom_arr
