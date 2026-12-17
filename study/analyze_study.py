"""Summarise the user-study log exported from index.html?study=1.

    python study/analyze_study.py study/study_log.csv [more.csv ...]

Reports accuracy, completion time and confidence per condition (animated vs
static) and a paired Wilcoxon signed-rank test on per-participant medians.
"""
import sys

import pandas as pd
from scipy.stats import wilcoxon


def main(paths):
    df = pd.concat([pd.read_csv(p) for p in paths])
    pref = df[df["task"] == "PREF"]
    df = df[df["task"] != "PREF"].copy()
    df["time_s"] = df["time_ms"] / 1000
    print(f"{df['participant'].nunique()} participants, {len(df)} task answers\n")
    print(df.groupby("condition").agg(accuracy=("correct", "mean"), median_time_s=("time_s", "median"),
                                      mean_conf=("confidence", "mean"), n=("task", "size")).round(3))
    print("\nPer task:")
    print(df.pivot_table(index="task", columns="condition", values="correct", aggfunc="mean").round(2))
    per = df.groupby(["participant", "condition"])["time_s"].median().unstack()
    if per.dropna().shape[0] >= 5:
        stat, p = wilcoxon(per["animated"], per["static"])
        print(f"\nWilcoxon (median time, paired): W={stat:.1f}, p={p:.3f}")
    else:
        print("\n(need >= 5 complete participants for the paired test)")
    if len(pref):
        print("\nPreferences:")
        for _, r in pref.iterrows():
            print(f"  {r['participant']}: {r['answer']}")


if __name__ == "__main__":
    main(sys.argv[1:] or ["study/study_log.csv"])
