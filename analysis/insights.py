"""Turn the pipeline output into the report's figures and quoted numbers.

    python analysis/insights.py      # after `python -m fragile_skies.pipeline`

Writes docs/figures/fig_*.png and docs/insights.json.
"""
from __future__ import annotations

import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from scipy.stats import spearmanr

ROOT = Path(__file__).resolve().parents[1]
FIG = ROOT / "docs" / "figures"
FIG.mkdir(parents=True, exist_ok=True)
BLUE, ORANGE, GRAY, VIOLET, AQUA = "#2370cd", "#e76624", "#9aa3ae", "#6a4ce2", "#00a888"
TEXT2 = "#5c6370"

plt.rcParams.update({
    "font.family": "sans-serif", "font.size": 9, "axes.spines.top": False, "axes.spines.right": False,
    "axes.edgecolor": "#9aa3ae", "axes.labelcolor": "#191919", "xtick.color": TEXT2, "ytick.color": TEXT2,
    "axes.grid": True, "grid.color": "#eef0f3", "grid.linewidth": 0.8, "axes.axisbelow": True,
    "figure.dpi": 200, "savefig.bbox": "tight", "legend.frameon": False,
})


def load():
    a = json.loads((ROOT / "web/data/analysis.json").read_text())
    n = json.loads((ROOT / "web/data/network.json").read_text())
    m = pd.read_csv(ROOT / "data/processed/airport_metrics.csv")
    info = json.loads((ROOT / "data/processed/build_info.json").read_text())
    return a, n, m, info


def fig_degree_vs_impact(crit: pd.DataFrame, out: dict):
    fig, ax = plt.subplots(figsize=(6.2, 3.4))
    ax.scatter(crit["neighbours"], crit["collateral_loss"] * 100, s=14, color=BLUE, alpha=0.7, edgecolor="white", linewidth=0.5)
    ax.set_xscale("log")
    ax.set_xlabel("Direct connections (degree, log scale)")
    ax.set_ylabel("Reachable pairs lost if removed (%)")
    lab = pd.concat([crit.nlargest(8, "collateral_loss"), crit.nlargest(6, "neighbours")]).drop_duplicates("code")
    for _, r in lab.iterrows():
        ax.annotate(r["code"], (r["neighbours"], r["collateral_loss"] * 100), xytext=(4, 2), textcoords="offset points", fontsize=8)
    rho, p = spearmanr(crit["neighbours"], crit["collateral_loss"])
    ax.set_title(f"Most-connected ≠ most critical (Spearman ρ = {rho:.2f}, n = {len(crit)} candidates)", fontsize=9, loc="left")
    fig.savefig(FIG / "fig_degree_vs_impact.png")
    plt.close(fig)
    out["spearman_degree_vs_loss"] = round(float(rho), 3)
    out["spearman_p"] = float(p)
    rho2, _ = spearmanr(crit["betweenness"], crit["collateral_loss"])
    out["spearman_betweenness_vs_loss"] = round(float(rho2), 3)


def fig_attack(attack: dict, out: dict):
    fig, ax = plt.subplots(figsize=(6.2, 3.0))
    styles = {"criticality": (ORANGE, "-", "by single-removal impact (this tool)"),
              "betweenness": (VIOLET, "--", "by betweenness"),
              "degree": (BLUE, "-.", "by degree"),
              "random": (GRAY, ":", "random order")}
    for key, (c, ls, lab) in styles.items():
        k = [r["k"] for r in attack[key]]
        v = [r["reachable_share"] * 100 for r in attack[key]]
        ax.plot(k, v, color=c, ls=ls, lw=2, label=lab)
        ax.annotate(f"{v[-1]:.1f}%", (k[-1], v[-1]), xytext=(4, 0), textcoords="offset points", fontsize=8, va="center", color="#191919")
        out[f"attack30_{key}"] = round(v[-1], 2)
        out[f"attack10_{key}"] = round(v[10], 2)
    ax.set_xlabel("Airports removed (cumulative)")
    ax.set_ylabel("Original reachable pairs kept (%)")
    ax.legend(loc="lower left", fontsize=8)
    ax.set_xlim(0, 33)
    fig.savefig(FIG / "fig_attack.png")
    plt.close(fig)


def fig_scenarios(sc: dict, out: dict):
    rows = sorted(sc.values(), key=lambda r: r["collateral_loss"])
    fig, axes = plt.subplots(1, 2, figsize=(6.6, 2.0), sharey=True, gridspec_kw={"wspace": 0.08})
    labels = [f'{r["label"]}  ({r["n_removed"]} removed)' for r in rows]
    for ax, key, title, color, f in [
        (axes[0], "collateral_loss", "Reachable pairs lost (%)", ORANGE, lambda v: v * 100),
        (axes[1], "stranded", "Airports stranded", ORANGE, lambda v: v)]:
        vals = [f(r[key]) for r in rows]
        ax.barh(labels, vals, color=color, height=0.6)
        for y, v in enumerate(vals):
            ax.text(v, y, f" {v:.2f}" if key == "collateral_loss" else f" {v:.0f}", va="center", fontsize=8)
        ax.set_title(title, fontsize=9, loc="left")
        ax.grid(axis="y", visible=False)
        ax.margins(x=0.25)
    fig.savefig(FIG / "fig_scenarios.png")
    plt.close(fig)
    out["scenarios"] = {k: {kk: v[kk] for kk in ("label", "n_removed", "collateral_loss", "stranded", "affected",
                                                  "avg_hops_before", "avg_hops_after")} for k, v in sc.items()}


def fig_degree_dist(m: pd.DataFrame, out: dict):
    fig, ax = plt.subplots(figsize=(3.1, 2.4))
    counts = m["neighbours"].value_counts().sort_index()
    ccdf = counts[::-1].cumsum()[::-1] / counts.sum()
    ax.loglog(ccdf.index, ccdf.values, marker="o", ms=2.5, lw=0, color=BLUE)
    ax.set_xlabel("Degree k")
    ax.set_ylabel("P(degree ≥ k)")
    ax.set_title("Heavy-tailed degree distribution", fontsize=9, loc="left")
    fig.savefig(FIG / "fig_degree_ccdf.png")
    plt.close(fig)
    out["median_degree"] = float(m["neighbours"].median())
    out["max_degree"] = int(m["neighbours"].max())
    out["max_degree_code"] = m.loc[m["neighbours"].idxmax(), "code"]
    out["share_deg_le_2"] = round(float((m["neighbours"] <= 2).mean()), 3)


def fig_regions(m: pd.DataFrame, out: dict):
    """Share of each region's airports whose access to the hub core hangs on one other airport."""
    m = m.copy()
    m["single_lifeline"] = (m["idom_out"] >= 0)
    g = m.groupby("region").agg(n=("code", "size"), dep=("single_lifeline", "mean")).sort_values("dep")
    fig, ax = plt.subplots(figsize=(4.4, 2.6))
    ax.barh(g.index, g["dep"] * 100, color=BLUE, height=0.6)
    for y, (v, n) in enumerate(zip(g["dep"] * 100, g["n"])):
        ax.text(v, y, f" {v:.0f}%  (n={n})", va="center", fontsize=8)
    ax.set_xlabel("Airports with a single-point lifeline (%)")
    ax.grid(axis="y", visible=False)
    ax.margins(x=0.3)
    fig.savefig(FIG / "fig_regions.png")
    plt.close(fig)
    out["lifeline_share_by_region"] = {k: round(float(v), 3) for k, v in g["dep"].items()}
    out["lifeline_share_global"] = round(float(m["single_lifeline"].mean()), 3)


def main():
    a, n, m, info = load()
    out = {"stats": info["stats"], "timings": info["timings"]}
    crit = pd.DataFrame(a["criticality"]).merge(
        m.reset_index().rename(columns={"index": "idx"})[["idx", "neighbours", "betweenness", "lifeline_out", "name", "country"]], on="idx")
    fig_degree_vs_impact(crit, out)
    fig_attack(a["attack"], out)
    fig_scenarios(a["scenarios"], out)
    fig_degree_dist(m, out)
    fig_regions(m, out)
    crit["deg_rank"] = crit["neighbours"].rank(ascending=False, method="min").astype(int)
    m_rank = m["neighbours"].rank(ascending=False, method="min")
    top = crit.nlargest(10, "collateral_loss")
    out["top_critical"] = [{"code": r.code, "name": r.name, "country": r.country, "loss": r.collateral_loss,
                            "stranded": r.stranded, "degree": int(r.neighbours), "degree_rank": int(m_rank[r.idx]),
                            "lifeline_out": int(r.lifeline_out)} for r in top.itertuples()]
    out["top_degree"] = [{"code": r.code, "degree": int(r.neighbours), "loss": r.collateral_loss, "stranded": r.stranded,
                          "hops": r.avg_hops_increase} for r in crit.nlargest(8, "neighbours").itertuples()]
    out["top_hops"] = [{"code": r.code, "hops": r.avg_hops_increase, "loss": r.collateral_loss}
                       for r in crit.nlargest(6, "avg_hops_increase").itertuples()]
    out["zero_loss_share_top20deg"] = round(float((crit.nlargest(20, "neighbours")["collateral_loss"] < 0.001).mean()), 2)
    (ROOT / "docs" / "insights.json").write_text(json.dumps(out, indent=2))
    print(json.dumps({k: v for k, v in out.items() if k not in ("stats", "timings")}, indent=1)[:4000])


if __name__ == "__main__":
    main()
