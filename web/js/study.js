/* Fragile Skies: built-in user-study mode (open index.html?study=1).
 *
 * Within-subjects comparison of the two change-blindness remedies:
 *   A = animated transition, S = static difference colouring.
 * Each participant answers 6 tasks; conditions alternate and the starting
 * condition is counterbalanced by participant-ID parity. Answers are scored
 * automatically against the live what-if result, and the log is exported as
 * CSV (analyse with study/analyze_study.py).
 */
"use strict";
(function () {
  if (!new URLSearchParams(location.search).has("study")) return;
  const el = document.getElementById("study");
  const LOG_KEY = "fragile-skies-study";

  const regionOf = (r, pred) => {
    const counts = {};
    FS.nodes.forEach((d) => { if (!FS.state.removed[d.i] && pred(r, d.i)) counts[d.region] = (counts[d.region] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "none";
  };
  const affected = (r, i) => r.lost[i] > 0.5 || r.added[i] >= 0.05;
  const norm = (s) => s.trim().toLowerCase().replace(/[^a-z0-9]/g, "");

  // Each task: scenario to apply, question, kind of answer, truth function.
  const TASKS = [
    { id: "T1", codes: ["DXB"], q: "Dubai (DXB) has been closed. Which world REGION contains the most affected or stranded airports?",
      truth: (r) => regionOf(r, affected), check: (a, t) => norm(t).startsWith(norm(a).slice(0, 5)) && norm(a).length >= 4 },
    { id: "T2", codes: ["ANC"], q: "Anchorage (ANC) has been closed. Roughly how many airports are now STRANDED? (number)",
      truth: (r) => r.stranded, check: (a, t) => Math.abs(+a - t) <= Math.max(2, 0.2 * t) },
    { id: "T3", codes: ["FRA"], q: "Frankfurt (FRA) has been closed. Does ANY airport become stranded? (yes / no)",
      truth: (r) => (r.stranded > 0 ? "yes" : "no"), check: (a, t) => norm(a) === t },
    { id: "T4", codes: ["YYZ"], q: "Toronto (YYZ) has been closed. Name ONE airport whose colour shows it now needs 1.5 or more extra flights per trip, or is stranded (3-letter code).",
      truth: (r) => FS.nodes.filter((d) => !FS.state.removed[d.i] && (r.lost[d.i] > 0.5 || r.added[d.i] >= 1.5)).map((d) => d.code).slice(0, 50).join(" "),
      check: (a, t) => t.split(" ").includes(a.trim().toUpperCase()) },
    { id: "T5", codes: ["POM"], q: "Port Moresby (POM) has been closed. Which world REGION contains the most affected or stranded airports?",
      truth: (r) => regionOf(r, affected), check: (a, t) => norm(t).startsWith(norm(a).slice(0, 5)) && norm(a).length >= 4 },
    { id: "T6", codes: ["NAN"], q: "Nadi (NAN) has been closed. Roughly how many airports are now STRANDED? (number)",
      truth: (r) => r.stranded, check: (a, t) => Math.abs(+a - t) <= Math.max(2, 0.2 * t) },
  ];

  let pid = "", k = -1, t0 = 0, truth = null, cond = "";
  const rows = JSON.parse(localStorage.getItem(LOG_KEY) || "[]");
  el.hidden = false;

  function intro() {
    el.innerHTML = `<h3>User study</h3>
      <p>You will answer 6 short questions about what happens when an airport closes. Answer as quickly and accurately as you can; the timer starts when the map finishes loading the scenario.</p>
      <label>Participant ID <input type="text" id="pid" placeholder="e.g. P03"></label>
      <p><button id="go">Start</button> <button id="dl">Download log (${rows.length} rows)</button> <button id="clear">Clear log</button></p>`;
    el.querySelector("#go").onclick = () => { pid = el.querySelector("#pid").value.trim() || "anon"; next(); };
    el.querySelector("#dl").onclick = download;
    el.querySelector("#clear").onclick = () => { if (confirm("Delete all logged answers?")) { localStorage.removeItem(LOG_KEY); rows.length = 0; intro(); } };
  }

  async function next() {
    k++;
    if (k >= TASKS.length) { done(); return; }
    const task = TASKS[k];
    const startAnimated = (parseInt(pid.replace(/\D/g, "") || "0", 10) % 2) === 0;
    cond = (k % 2 === 0) === startAnimated ? "animated" : "static";
    el.innerHTML = `<h3>Task ${k + 1} / ${TASKS.length}</h3><p class="muted">Loading scenario…</p>`;
    FS.setChangeMode(cond);
    const r = await FS.removeCodes(task.codes);
    truth = task.truth(r);
    t0 = performance.now();
    el.innerHTML = `<h3>Task ${k + 1} / ${TASKS.length}</h3><p>${task.q}</p>
      <input type="text" id="ans" autocomplete="off">
      <p>Confidence: ${[1, 2, 3, 4, 5].map((c) => `<label><input type="radio" name="conf" value="${c}"${c === 3 ? " checked" : ""}> ${c}</label>`).join(" ")}</p>
      <button id="sub">Submit</button>`;
    const ans = el.querySelector("#ans"); ans.focus();
    const submit = () => {
      const a = ans.value; const ms = performance.now() - t0;
      rows.push({ participant: pid, task: task.id, condition: cond, order: k + 1, answer: a, truth: String(truth),
        correct: task.check(a, truth) ? 1 : 0, time_ms: Math.round(ms), confidence: +el.querySelector("input[name=conf]:checked").value,
        timestamp: new Date().toISOString() });
      localStorage.setItem(LOG_KEY, JSON.stringify(rows));
      next();
    };
    el.querySelector("#sub").onclick = submit;
    ans.onkeydown = (e) => { if (e.key === "Enter") submit(); };
  }

  function done() {
    FS.reset();
    el.innerHTML = `<h3>Thank you!</h3><p>Please answer two last questions for the experimenter:</p>
      <p>Which view helped you more: animated or static? Why?</p><textarea id="pref" rows="3"></textarea>
      <p><button id="fin">Finish</button></p>`;
    el.querySelector("#fin").onclick = () => {
      rows.push({ participant: pid, task: "PREF", condition: "", order: 99, answer: el.querySelector("#pref").value.replace(/\n/g, " "),
        truth: "", correct: "", time_ms: "", confidence: "", timestamp: new Date().toISOString() });
      localStorage.setItem(LOG_KEY, JSON.stringify(rows)); k = -1; intro();
    };
  }

  function download() {
    const cols = ["participant", "task", "condition", "order", "answer", "truth", "correct", "time_ms", "confidence", "timestamp"];
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = "study_log.csv"; a.click();
  }

  const wait = () => (window.FS && FS.ready ? intro() : setTimeout(wait, 200));
  wait();
})();
