# User study protocol: animated transition vs static difference colouring

**Question.** For "what changed after this airport closed?" tasks, is static difference colouring or an animated
transition faster and more accurate?

**Design.** Within-subjects, 5–8 participants, 6 tasks, ~15 minutes per person. Conditions alternate task by task;
participants with an even ID number start with *animated*, odd with *static* (counterbalancing). Tasks and answer keys
are built into `web/js/study.js` and scored automatically against the live computation:

| Task | Scenario | Question type |
|---|---|---|
| T1 | DXB closed | Which region has the most affected airports? |
| T2 | ANC closed | How many airports are stranded? (±20 %) |
| T3 | FRA closed | Does any airport become stranded? (yes/no) |
| T4 | YYZ closed | Name one airport that needs 1.5 or more extra flights, or is stranded |
| T5 | POM closed | Which region has the most affected airports? |
| T6 | NAN closed | How many airports are stranded? (±20 %) |

**Procedure.**
1. `python run.py`, open `http://localhost:8000/?study=1` in a full-screen browser (≥ 1440 px wide).
2. Consent and a 3-minute walkthrough of the legend on the DXB example (not timed). Explain: orange = extra flights,
   ring = stranded, ✕ = closed airport, dashed red = route cut. The "What do the colours mean?" link under the map has the full legend.
3. Enter the participant ID (P01, P02, …) and click *Start*. The participant reads each question, explores freely, and types the answer.
4. After the last task the participant writes which view they preferred and why.
5. Click *Download log* → save as `study/study_log_Pxx.csv`. The log is also kept in the browser's localStorage.

**Measures.** Accuracy (auto-scored), completion time (ms, from scenario ready to submit), confidence (1–5), preference (free text).

**Analysis.** `python study/analyze_study.py study/study_log_*.csv`: accuracy, median time and confidence per condition,
per-task accuracy, and a paired Wilcoxon signed-rank test on per-participant median times (needs ≥ 5 participants).

**Threats to validity.** Small sample; tasks differ in difficulty (alternating conditions spreads this but does not remove it);
learning effects (counterbalancing helps); participants are students, not professional planners.
