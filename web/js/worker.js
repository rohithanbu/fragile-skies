/* Fragile Skies: what-if engine (runs in a Web Worker).
 *
 * Holds the directed route graph in CSR form plus the baseline all-pairs hop
 * matrix (Uint8, 255 = unreachable). For a set of removed airports it reruns
 * BFS from every surviving airport and compares against the baseline.
 * Metric definitions mirror fragile_skies/resilience.py exactly.
 */
"use strict";
const INF = 255;
let n = 0, off, adj, base, degree;

function buildCSR(src, dst) {
  off = new Int32Array(n + 1);
  for (let i = 0; i < src.length; i++) off[src[i] + 1]++;
  for (let i = 0; i < n; i++) off[i + 1] += off[i];
  adj = new Int32Array(src.length);
  const fill = off.slice(0, n);
  for (let i = 0; i < src.length; i++) adj[fill[src[i]]++] = dst[i];
}

const queue = new Int32Array(1 << 16);
function bfs(s, removed, dist, parent) {
  dist.fill(INF);
  if (parent) parent.fill(-1);
  dist[s] = 0;
  let head = 0, tail = 0;
  queue[tail++] = s;
  while (head < tail) {
    const u = queue[head++];
    const du = dist[u] + 1;
    for (let k = off[u]; k < off[u + 1]; k++) {
      const v = adj[k];
      if (dist[v] !== INF || (removed && removed[v])) continue;
      dist[v] = du > 254 ? 254 : du;
      if (parent) parent[v] = u;
      queue[tail++] = v;
    }
  }
}

function baseline() {
  base = new Uint8Array(n * n);
  const row = new Uint8Array(n);
  for (let s = 0; s < n; s++) { bfs(s, null, row, null); base.set(row, s * n); }
}

function impact(removed) {
  const t0 = performance.now();
  const row = new Uint8Array(n);
  const added = new Float32Array(n), lost = new Float32Array(n);
  const histB = [0, 0, 0, 0, 0], histA = [0, 0, 0, 0, 0];
  let pb = 0, pa = 0, sumB = 0, sumA = 0;
  let best = { s: -1, t: -1, delta: 0, score: -1 };
  for (let s = 0; s < n; s++) {
    if (removed[s]) continue;
    bfs(s, removed, row, null);
    const bo = s * n;
    let nb = 0, na = 0, nboth = 0, dsum = 0;
    for (let t = 0; t < n; t++) {
      if (t === s || removed[t]) continue;
      const b = base[bo + t];
      if (b === INF) continue;
      nb++; sumB += b; histB[b >= 5 ? 4 : b - 1]++;
      const a = row[t];
      if (a === INF) continue;
      na++; nboth++; sumA += a; histA[a >= 5 ? 4 : a - 1]++;
      const d = a - b;
      dsum += d;
      if (d > 0) {
        // example reroute: biggest detour between two well-connected airports
        const score = d * 1e6 + Math.min(degree[s], degree[t]);
        if (score > best.score && degree[s] >= 15 && degree[t] >= 15) best = { s, t, delta: d, score };
      }
    }
    pb += nb; pa += na;
    added[s] = nboth ? dsum / nboth : 0;
    lost[s] = nb ? (nb - na) / nb : 0;
  }
  return {
    added, lost, pairsBefore: pb, pairsAfter: pa,
    collateralLoss: pb ? 1 - pa / pb : 0,
    avgBefore: pb ? sumB / pb : 0, avgAfter: pa ? sumA / pa : 0,
    histBefore: histB, histAfter: histA, best,
    ms: performance.now() - t0,
  };
}

function path(s, t, removed) {
  if (removed && (removed[s] || removed[t])) return null;
  const dist = new Uint8Array(n), parent = new Int32Array(n);
  bfs(s, removed, dist, parent);
  if (dist[t] === INF) return null;
  const p = [t];
  while (p[p.length - 1] !== s) p.push(parent[p[p.length - 1]]);
  return p.reverse();
}

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === "init") {
    n = m.n; degree = Int32Array.from(m.degree);
    buildCSR(m.src, m.dst);
    const t0 = performance.now();
    baseline();
    self.postMessage({ type: "ready", ms: performance.now() - t0 });
  } else if (m.type === "impact") {
    const r = impact(m.removed);
    const res = { type: "impact", id: m.id, ...r };
    if (r.best.s >= 0) {
      res.bestBefore = path(r.best.s, r.best.t, null);
      res.bestAfter = path(r.best.s, r.best.t, m.removed);
    }
    self.postMessage(res, [r.added.buffer, r.lost.buffer]);
  } else if (m.type === "path") {
    self.postMessage({ type: "path", id: m.id, before: path(m.s, m.t, null),
                       after: m.removed ? path(m.s, m.t, m.removed) : null });
  }
};

if (typeof module !== "undefined") module.exports = { _test: { setN: (k) => { n = k; }, buildCSR, baseline, impact, path,
  setDegree: (d) => { degree = d; } } };
