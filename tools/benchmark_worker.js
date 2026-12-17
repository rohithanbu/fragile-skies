// Benchmark the browser what-if engine (web/js/worker.js) under Node.
//   node tools/benchmark_worker.js                 # timing table
//   node tools/benchmark_worker.js --codes ANC --json
"use strict";
const fs = require("fs");
const path = require("path");
global.self = {};
global.performance = require("perf_hooks").performance;
const W = require(path.join(__dirname, "../web/js/worker.js"))._test;
const net = JSON.parse(fs.readFileSync(path.join(__dirname, "../web/data/network.json")));
const N = net.nodes.code.length;
W.setN(N); W.setDegree(Int32Array.from(net.nodes.neighbours));
W.buildCSR(net.edges.src, net.edges.dst);
let t = performance.now(); W.baseline(); const baseMs = performance.now() - t;
const idx = new Map(net.nodes.code.map((c, i) => [c, i]));
const args = process.argv.slice(2);

function run(codes) {
  const removed = new Uint8Array(N);
  codes.forEach((c) => (removed[idx.get(c)] = 1));
  const r = W.impact(removed);
  let stranded = 0;
  for (let i = 0; i < N; i++) if (!removed[i] && r.lost[i] > 0.5) stranded++;
  return { codes, ms: r.ms, collateralLoss: r.collateralLoss, stranded, avgBefore: r.avgBefore, avgAfter: r.avgAfter };
}

if (args[0] === "--codes") {
  const res = run(args[1].split(","));
  console.log(JSON.stringify(res));
} else {
  const rows = [];
  for (const codes of [["FRA"], ["ANC"], ["DXB", "DOH", "AUH"], ["ATL", "ORD", "LHR", "CDG", "FRA"]]) {
    const times = [];
    for (let k = 0; k < 3; k++) times.push(run(codes).ms);
    rows.push({ scenario: codes.join("+"), median_ms: Math.round(times.sort((a, b) => a - b)[1]) });
  }
  const out = { nodes: N, edges: net.edges.src.length, baseline_ms: Math.round(baseMs), scenarios: rows, node: process.version };
  console.log(JSON.stringify(out, null, 1));
  fs.writeFileSync(path.join(__dirname, "../docs/benchmark.json"), JSON.stringify(out, null, 1));
}
