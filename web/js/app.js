/* Fragile Skies: main application.
 *
 * Views (coordinated): (1) route map, 2D Natural Earth with force-directed
 * edge bundling or 3D orthographic globe; (2) hub-criticality ranking;
 * (3) before/after hop histogram; KPI tiles; (4) details & lifelines.
 * A Web Worker (worker.js) recomputes all-pairs BFS after each what-if.
 */
"use strict";
(async function main() {
  // ---------- constants & palette ------------------------------------------
  const C = {
    route: "rgba(35,112,205,0.075)", routeTop: "rgba(35,112,205,0.16)",
    severed: "#c0262d", reroute: "#6a4ce2", pathBefore: "#5c6370",
    land: "#e8ebef", landStroke: "#ffffff", ocean: "#fbfcfd", grat: "#eef1f4",
    unaffected: "#c4cad2",
    // ordinal orange ramp for added hops (light -> dark), validated >= 2:1 on white
    hop: ["#f09a55", "#e76624", "#a8380c"],
    stranded: "#7a2a0a",
  };
  const btwColor = d3.scaleSequentialLog(d3.interpolateRgb("#9dc8f7", "#0e3d7e")).clamp(true);
  const HOP_LABELS = ["1 flight", "2 flights", "3 flights", "4 flights", "5+ flights"];

  const $ = (s) => document.querySelector(s);
  const fmt = d3.format(",");
  const pct = (v, d = 1) => (v * 100).toFixed(d) + "%";

  // ---------- data -----------------------------------------------------------
  const [net, analysis, bundles, world] = await Promise.all([
    d3.json("data/network.json"), d3.json("data/analysis.json"),
    d3.json("data/bundles.json").catch(() => null), d3.json("vendor/countries-110m.json"),
  ]);
  const N = net.nodes.code.length;
  const nodes = d3.range(N).map((i) => ({
    i, code: net.nodes.code[i], name: net.nodes.name[i], city: net.nodes.city[i],
    country: net.nodes.country[i], region: net.nodes.region[i],
    lat: net.nodes.lat[i], lon: net.nodes.lon[i], deg: net.nodes.neighbours[i],
    btw: net.nodes.betweenness[i], lifeOut: net.nodes.lifeline_out[i], lifeIn: net.nodes.lifeline_in[i],
    idomOut: net.nodes.idom_out[i], idomIn: net.nodes.idom_in[i], giant: net.nodes.giant[i],
  }));
  const byCode = new Map(nodes.map((d) => [d.code, d]));
  btwColor.domain([1e-5, d3.max(nodes, (d) => d.btw)]);
  const btwRank = new Map(d3.sort(nodes, (a, b) => b.btw - a.btw).map((d, r) => [d.i, r + 1]));
  const degRank = new Map(d3.sort(nodes, (a, b) => b.deg - a.deg).map((d, r) => [d.i, r + 1]));
  const pairs = net.pairs.a.map((a, k) => ({ k, a, b: net.pairs.b[k], both: net.pairs.both[k] }));
  pairs.forEach((p) => { p.imp = Math.min(nodes[p.a].deg, nodes[p.b].deg); });
  const pairsByImp = d3.sort(pairs, (p) => -p.imp);
  const bundleOf = new Map();
  if (bundles) bundles.edge.forEach((e, j) => bundleOf.set(e, bundles.coords[j]));
  const land = topojson.feature(world, world.objects.countries);
  const graticule = d3.geoGraticule10();
  const rScale = (deg) => 1.3 + 0.62 * Math.sqrt(deg); // radius ∝ sqrt => area ∝ degree

  // ---------- state ----------------------------------------------------------
  const S = {
    mode: "inspect", view: "2d", change: "animated", bundled: !!bundles,
    removed: new Uint8Array(N), history: [], label: "",
    result: null, t: 1, selected: null, country: null, routeA: null,
    route: null, autoRoute: null, rankBy: "collateral_loss", busy: false,
    z2: d3.zoomIdentity, z3: d3.zoomIdentity, rot: [-10, -25, 0],
  };
  const listeners = [];

  // ---------- worker ---------------------------------------------------------
  const worker = new Worker("js/worker.js");
  let reqId = 0;
  const pending = new Map();
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === "ready") { workerReady(m.ms); return; }
    const cb = pending.get(m.id);
    if (cb) { pending.delete(m.id); cb(m); }
  };
  const ask = (msg) => new Promise((res) => { const id = ++reqId; pending.set(id, res); worker.postMessage({ ...msg, id }); });
  worker.postMessage({ type: "init", n: N, src: net.edges.src, dst: net.edges.dst, degree: net.nodes.neighbours });

  // ---------- canvas / projection -------------------------------------------
  const wrap = $("#map-wrap"), canvas = $("#map"), ctx = canvas.getContext("2d");
  const overlay = d3.select("#overlay");
  let W = 0, H = 0, dpr = 1, proj2, proj3, base3Scale, edgePaths = null, quad = null, screenPos = new Float32Array(N * 2);
  const visible = new Uint8Array(N);

  function resize() {
    const r = wrap.getBoundingClientRect();
    W = r.width; H = r.height; dpr = window.devicePixelRatio || 1;
    canvas.width = W * dpr; canvas.height = H * dpr;
    overlay.attr("viewBox", `0 0 ${W} ${H}`);
    // fit to inhabited latitudes (-56..84) so Antarctica does not waste space
    proj2 = d3.geoNaturalEarth1().fitExtent([[10, 10], [W - 10, H - 10]], { type: "MultiPoint", coordinates: d3.range(-180, 181, 10).flatMap((x) => [[x, -56], [x, 84], [x, 0]]) });
    proj3 = d3.geoOrthographic().fitExtent([[20, 20], [W - 20, H - 20]], { type: "Sphere" }).clipAngle(90);
    base3Scale = proj3.scale();
    edgePaths = null;
    draw();
  }

  function currentProj() {
    if (S.view === "2d") return proj2;
    proj3.rotate(S.rot).scale(base3Scale * S.z3.k);
    return proj3;
  }

  // ---------- 3D globe navigation ---------------------------------------------
  // Drag spins the globe under the cursor; the wheel zooms toward the point
  // under the cursor (the globe is rotated so that point stays put).
  const clampLat = (v) => Math.max(-89, Math.min(89, v));
  function rotate3(dx, dy) {
    const f = 180 / Math.PI / proj3.scale();
    S.rot = [S.rot[0] + dx * f, clampLat(S.rot[1] - dy * f), 0];
  }
  function zoom3(pt, k) {
    proj3.rotate(S.rot).scale(base3Scale * S.z3.k);
    const target = pt && proj3.invert(pt);
    proj3.scale(base3Scale * k);
    if (!target || !isFinite(target[0]) || !isFinite(target[1])) return;
    for (let it = 0; it < 4; it++) {
      proj3.rotate(S.rot);
      const now = proj3.invert(pt);
      if (!now || !isFinite(now[0]) || !isFinite(now[1])) break;
      let dl = target[0] - now[0];
      if (dl > 180) dl -= 360; if (dl < -180) dl += 360;
      S.rot = [S.rot[0] - dl, clampLat(S.rot[1] - (target[1] - now[1])), 0];
    }
  }
  let rotTween = null;
  function focus3(d) {
    if (rotTween) rotTween.stop();
    const from = S.rot.slice(), to = [-d.lon, clampLat(-d.lat)];
    let dl = to[0] - from[0]; dl = ((dl + 540) % 360) - 180;
    rotTween = d3.timer((el) => {
      const k = d3.easeCubicInOut(Math.min(1, el / 700));
      S.rot = [from[0] + dl * k, from[1] + (to[1] - from[1]) * k, 0]; draw();
      if (k >= 1) rotTween.stop();
    });
  }

  // Path2D cache for 2D edges (pre-zoom projected coordinates)
  function buildEdgePaths() {
    const k = proj2.scale(), [tx, ty] = proj2.translate();
    const gp = d3.geoPath(proj2);
    edgePaths = pairs.map((p) => {
      const path = new Path2D();
      const coords = S.bundled ? bundleOf.get(p.k) : null;
      if (coords) {
        const sc = 1 / bundles.scale;
        path.moveTo(tx + k * coords[0] * sc, ty - k * coords[1] * sc);
        for (let j = 2; j < coords.length; j += 2) path.lineTo(tx + k * coords[j] * sc, ty - k * coords[j + 1] * sc);
      } else {
        gp.context(path)({ type: "LineString", coordinates: [[nodes[p.a].lon, nodes[p.a].lat], [nodes[p.b].lon, nodes[p.b].lat]] });
      }
      return path;
    });
  }

  // ---------- drawing --------------------------------------------------------
  let frame = null, interacting = false;
  function draw() { if (!frame) frame = requestAnimationFrame(() => { frame = null; render(); }); }

  function nodeStyle(d) {
    const t = S.t, res = S.result;
    const baseFill = btwColor(Math.max(d.btw, 1e-5));
    if (!res || t === 0) return { fill: baseFill, kind: "base" };
    if (S.removed[d.i]) return { fill: C.severed, kind: "removed" };
    const lost = res.lost[d.i], add = res.added[d.i];
    let target, kind = "affected";
    if (lost > 0.5) { target = "#ffffff"; kind = "stranded"; }
    else if (add >= 1.5) target = C.hop[2];
    else if (add >= 0.5) target = C.hop[1];
    else if (add >= 0.05) target = C.hop[0];
    else { target = C.unaffected; kind = "none"; }
    return { fill: d3.interpolateRgb(baseFill, target)(t), kind };
  }

  function render() {
    const proj = currentProj();
    const z = S.view === "2d" ? S.z2 : d3.zoomIdentity;
    const zk = z.k;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.setTransform(dpr * zk, 0, 0, dpr * zk, dpr * z.x, dpr * z.y);
    const path = d3.geoPath(proj, ctx);

    // background
    ctx.beginPath(); path({ type: "Sphere" }); ctx.fillStyle = C.ocean; ctx.fill();
    ctx.lineWidth = 0.6 / zk; ctx.strokeStyle = C.grat; ctx.beginPath(); path(graticule); ctx.stroke();
    ctx.beginPath(); path(land); ctx.fillStyle = C.land; ctx.fill(); ctx.strokeStyle = C.landStroke; ctx.lineWidth = 0.6 / zk; ctx.stroke();
    if (S.view === "3d") { ctx.beginPath(); path({ type: "Sphere" }); ctx.strokeStyle = "#c9d0d8"; ctx.lineWidth = 1; ctx.stroke(); }

    // edges
    const anyRemoved = S.result && S.t > 0;
    const severed = [];
    ctx.lineWidth = 0.7 / zk;
    ctx.strokeStyle = C.route;
    if (S.view === "2d") {
      if (!edgePaths) buildEdgePaths();
      for (const p of pairs) {
        if (anyRemoved && (S.removed[p.a] || S.removed[p.b])) { severed.push(p); continue; }
        ctx.stroke(edgePaths[p.k]);
      }
    } else {
      const list = interacting ? pairsByImp.slice(0, 3500) : pairs;
      for (const p of list) {
        if (anyRemoved && (S.removed[p.a] || S.removed[p.b])) { severed.push(p); continue; }
        ctx.beginPath();
        path({ type: "LineString", coordinates: [[nodes[p.a].lon, nodes[p.a].lat], [nodes[p.b].lon, nodes[p.b].lat]] });
        ctx.stroke();
      }
    }
    // severed: fade from route-blue to dashed red, then recede to a faint dashed trace
    if (severed.length) {
      const t = S.t;
      ctx.setLineDash([4 / zk, 3 / zk]);
      ctx.lineWidth = (0.7 + 0.5 * t) / zk;
      ctx.strokeStyle = d3.interpolateRgb("rgba(35,112,205,0.08)", "rgba(192,38,45,0.42)")(t);
      for (const p of severed) {
        if (S.view === "2d") ctx.stroke(edgePaths[p.k]);
        else { ctx.beginPath(); path({ type: "LineString", coordinates: [[nodes[p.a].lon, nodes[p.a].lat], [nodes[p.b].lon, nodes[p.b].lat]] }); ctx.stroke(); }
      }
      ctx.setLineDash([]);
    }

    // routes (user-traced or automatic example reroute)
    const route = S.route || S.autoRoute;
    if (route) {
      const line = (ids, color, w, dash) => {
        if (!ids) return;
        ctx.beginPath();
        path({ type: "LineString", coordinates: ids.map((i) => [nodes[i].lon, nodes[i].lat]) });
        ctx.setLineDash(dash.map((v) => v / zk)); ctx.strokeStyle = color; ctx.lineWidth = w / zk; ctx.stroke(); ctx.setLineDash([]);
      };
      const showAfter = route.after && S.result;
      line(route.before, C.pathBefore, showAfter ? 1.6 : 2.6, showAfter ? [5, 4] : []);
      if (showAfter) { ctx.globalAlpha = Math.max(0.15, S.t); line(route.after, C.reroute, 3, []); ctx.globalAlpha = 1; }
    }

    // nodes: project, then draw large first so small airports stay visible on top
    const center = S.view === "3d" ? proj.invert([W / 2, H / 2]) : null;
    for (const d of nodes) {
      let p = null;
      if (S.view === "2d") p = proj([d.lon, d.lat]);
      else if (d3.geoDistance([d.lon, d.lat], center) < Math.PI / 2 - 0.02) p = proj([d.lon, d.lat]);
      if (p) { d.x = p[0]; d.y = p[1]; visible[d.i] = 1; screenPos[2 * d.i] = z.applyX(p[0]); screenPos[2 * d.i + 1] = z.applyY(p[1]); }
      else visible[d.i] = 0;
    }
    const order = d3.sort(nodes.filter((d) => visible[d.i]), (d) => -d.deg);
    const scaleR = Math.pow(zk, -0.75); // screen radius grows as zoom^0.25
    for (const d of order) {
      const st = nodeStyle(d);
      const r = rScale(d.deg) * scaleR;
      if (st.kind === "removed") {
        const s = r + 2 / zk;
        ctx.strokeStyle = C.severed; ctx.lineWidth = 2.2 / zk;
        ctx.beginPath(); ctx.moveTo(d.x - s, d.y - s); ctx.lineTo(d.x + s, d.y + s); ctx.moveTo(d.x - s, d.y + s); ctx.lineTo(d.x + s, d.y - s); ctx.stroke();
        continue;
      }
      ctx.beginPath(); ctx.arc(d.x, d.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = st.fill; ctx.fill();
      if (st.kind === "stranded") {
        ctx.lineWidth = 1.8 / zk; ctx.strokeStyle = d3.interpolateRgb("#ffffff", C.stranded)(S.t); ctx.stroke();
      } else {
        ctx.lineWidth = 0.6 / zk; ctx.strokeStyle = st.kind === "none" ? "rgba(255,255,255,.9)" : "rgba(255,255,255,.95)"; ctx.stroke();
        if (st.kind === "affected" && S.t > 0.5) { ctx.lineWidth = 0.5 / zk; ctx.strokeStyle = "rgba(60,30,10,.35)"; ctx.stroke(); }
      }
    }

    // highlight rings: selection, country, route endpoints
    const ring = (d, color, extra) => { if (!visible[d.i]) return; ctx.beginPath(); ctx.arc(d.x, d.y, rScale(d.deg) * scaleR + extra / zk, 0, 2 * Math.PI); ctx.strokeStyle = color; ctx.lineWidth = 2 / zk; ctx.stroke(); };
    if (S.country) {
      for (const d of nodes) if (d.country === S.country) ring(d, "#0f4a96", 2.5);
      for (const [i] of S.countryLifelines || []) ring(nodes[i], "#191919", 5);
    }
    if (S.selected != null) ring(nodes[S.selected], "#191919", 3);
    if (S.routeA != null) ring(nodes[S.routeA], C.reroute, 3);

    // labels: top hubs + removed + selected (text with white halo)
    const labelled = new Set(order.slice(0, S.view === "2d" ? Math.round(14 + 10 * Math.log2(zk + 1)) : 18).map((d) => d.i));
    if (S.result && S.result.nRemoved <= 6) nodes.forEach((d) => { if (S.removed[d.i] && S.t > 0) labelled.add(d.i); });
    if (S.selected != null) labelled.add(S.selected);
    if (S.country && S.countryLifelines) S.countryLifelines.slice(0, 8).forEach(([i]) => labelled.add(i));
    if (route) [route.before, route.after].forEach((r) => r && r.forEach((i) => labelled.add(i)));
    ctx.font = `600 ${11 / zk}px -apple-system, Segoe UI, sans-serif`;
    ctx.textBaseline = "middle"; ctx.lineJoin = "round";
    const placed = [];
    const prio = [...labelled].sort((a, b) => (S.removed[b] - S.removed[a]) || (nodes[b].deg - nodes[a].deg));
    for (const i of prio) {
      const d = nodes[i]; if (!visible[i]) continue;
      const x = d.x + rScale(d.deg) * scaleR + 3 / zk, y = d.y - rScale(d.deg) * scaleR;
      const bw = ctx.measureText(d.code).width, bh = 12 / zk;
      const forced = (S.removed[i] && S.result && S.result.nRemoved <= 6) || i === S.selected;
      if (!forced && placed.some((b) => x < b[0] + b[2] && x + bw > b[0] && y - bh / 2 < b[1] + b[3] && y + bh / 2 > b[1])) continue;
      placed.push([x, y - bh / 2, bw, bh]);
      ctx.lineWidth = 3 / zk; ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.strokeText(d.code, x, y);
      ctx.fillStyle = S.removed[i] && S.t > 0 ? "#8f1a1f" : "#191919"; ctx.fillText(d.code, x, y);
    }

    // quadtree in screen space for hover / click
    quad = d3.quadtree().x((d) => screenPos[2 * d.i]).y((d) => screenPos[2 * d.i + 1]).addAll(nodes.filter((d) => visible[d.i]));
  }

  // ---------- legend ---------------------------------------------------------
  function legend() {
    const el = $("#legend");
    const circ = (r, fill, stroke = "#fff", sw = 0.6) => `<svg width="${2 * r + 2}" height="${2 * r + 2}"><circle cx="${r + 1}" cy="${r + 1}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/></svg>`;
    const sizes = [5, 50, 200].map((d) => `<span class="item">${circ(rScale(d), "#9aa3ae")}${d}</span>`).join("");
    let html = `<button class="help-link" data-help="map">What do the colours mean?</button>`;
    if (!S.result) {
      html += `<span class="item ttl">Size = routes</span>${sizes}
        <span class="item ttl">Blue = through-traffic</span><span class="item">little <svg width="56" height="10"><defs><linearGradient id="lg"><stop offset="0" stop-color="#9dc8f7"/><stop offset="1" stop-color="#0e3d7e"/></linearGradient></defs><rect width="56" height="10" rx="2" fill="url(#lg)"/></svg> a lot</span>`;
    } else {
      html += `<span class="item ttl">Extra flights:</span>
        <span class="item">${circ(5, C.unaffected)}none</span>
        <span class="item">${circ(5, C.hop[0], "rgba(60,30,10,.35)", 0.5)}+0.05</span>
        <span class="item">${circ(5, C.hop[1])}+0.5</span>
        <span class="item">${circ(5, C.hop[2])}+1.5</span>
        <span class="item">${circ(5, "#fff", C.stranded, 1.8)}stranded</span>
        <span class="item"><svg width="12" height="12"><path d="M2 2L10 10M2 10L10 2" stroke="${C.severed}" stroke-width="2.2"/></svg>closed</span>
        <span class="item"><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="${C.severed}" stroke-dasharray="4 3" stroke-width="1.5"/></svg>route cut</span>`;
    }
    if (S.route || S.autoRoute) html += `<span class="item"><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="${C.pathBefore}" stroke-dasharray="5 4" stroke-width="1.6"/></svg>trip before</span><span class="item"><svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="${C.reroute}" stroke-width="3"/></svg>detour</span>`;
    el.innerHTML = html;
    if (window.FSHelp) window.FSHelp.bind(el);
  }

  // ---------- criticality ranking -----------------------------------------------
  const critData = new Map(analysis.criticality.map((r) => [r.idx, r]));
  function critChart() {
    const svg = d3.select("#crit");
    const w = svg.node().clientWidth, h = svg.node().clientHeight;
    const key = S.rankBy;
    let rows;
    if (key === "neighbours" || key === "betweenness") {
      rows = d3.sort(nodes, (d) => -(key === "neighbours" ? d.deg : d.btw)).slice(0, 12)
        .map((d) => ({ i: d.i, code: d.code, v: key === "neighbours" ? d.deg : d.btw }));
    } else {
      rows = d3.sort(analysis.criticality, (r) => -r[key]).slice(0, 12).map((r) => ({ i: r.idx, code: r.code, v: r[key] }));
    }
    const caps = {
      collateral_loss: "% of all trips (airport pairs, not passengers) that become impossible if this one airport closes.",
      avg_hops_increase: "How many more flights the average trip needs if this one airport closes.",
      neighbours: "How many airports it flies to directly. Compare with “Trips lost”: the biggest are not the most critical.",
      betweenness: "Share of all shortest trips that pass through this airport (betweenness).",
    };
    $("#crit-caption").innerHTML = caps[key] + " <b>Click a bar to close that airport.</b>";
    const fmtV = key === "collateral_loss" ? (v) => pct(v, 2) : key === "avg_hops_increase" ? (v) => "+" + v.toFixed(3) : key === "betweenness" ? d3.format(".3f") : fmt;
    const m = { l: 40, r: 56, t: 4, b: 4 };
    const y = d3.scaleBand(rows.map((r) => r.code), [m.t, h - m.b]).padding(0.28);
    const x = d3.scaleLinear([0, d3.max(rows, (r) => r.v) || 1], [m.l, w - m.r]);
    svg.selectAll("*").remove();
    const g = svg.selectAll("g").data(rows).join("g").attr("class", "bar-row")
      .attr("transform", (r) => `translate(0,${y(r.code)})`)
      .on("click", (e, r) => removeNodes([r.i], `${r.code} closed`))
      .on("mouseenter", (e, r) => showTooltipFor(nodes[r.i], e, true)).on("mouseleave", hideTooltip);
    g.append("rect").attr("class", "hit").attr("x", 0).attr("width", w).attr("y", -y.step() * y.paddingInner() / 2).attr("height", y.step()).attr("fill", "transparent");
    g.append("text").attr("class", "bar-code").attr("x", m.l - 6).attr("y", y.bandwidth() / 2).attr("dy", "0.35em").attr("text-anchor", "end").text((r) => r.code);
    g.append("path").attr("fill", (r) => (S.removed[r.i] ? C.severed : "#2370cd"))
      .attr("d", (r) => { const x1 = Math.max(x(r.v), m.l + 1), bh = y.bandwidth(), rr = Math.min(4, (x1 - m.l) / 2, bh / 2);
        return `M${m.l},0H${x1 - rr}Q${x1},0 ${x1},${rr}V${bh - rr}Q${x1},${bh} ${x1 - rr},${bh}H${m.l}Z`; });
    g.append("text").attr("class", "bar-label").attr("x", (r) => Math.max(x(r.v), m.l + 1) + 4).attr("y", y.bandwidth() / 2).attr("dy", "0.35em")
      .text((r) => fmtV(r.v) + (S.removed[r.i] ? "  ✕ closed" : ""));
    svg.append("line").attr("x1", m.l).attr("x2", m.l).attr("y1", m.t).attr("y2", h - m.b).attr("stroke", "#9aa3ae");
  }

  // ---------- hop histogram ---------------------------------------------------
  function hopChart() {
    const svg = d3.select("#hops");
    const w = svg.node().clientWidth, h = svg.node().clientHeight;
    const before = S.result ? S.result.histBefore : analysis.baseline_hist;
    const after = S.result ? S.result.histAfter : null;
    const series = after ? ["before", "after"] : ["before"];
    const data = HOP_LABELS.map((lab, j) => ({ lab, before: before[j], after: after ? after[j] : null }));
    const m = { l: 40, r: 8, t: 18, b: 20 };
    const x0 = d3.scaleBand(HOP_LABELS, [m.l, w - m.r]).padding(0.25);
    const x1 = d3.scaleBand(series, [0, x0.bandwidth()]).padding(0.08);
    const y = d3.scaleLinear([0, d3.max(data, (d) => Math.max(d.before, d.after || 0))], [h - m.b, m.t]).nice();
    svg.selectAll("*").remove();
    svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`)
      .call(d3.axisLeft(y).ticks(3).tickFormat((v) => (v / 1e6).toFixed(0) + "M").tickSize(-(w - m.l - m.r)))
      .call((g) => g.select(".domain").remove()).call((g) => g.selectAll(".tick line").attr("stroke", "#eef0f3"));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${h - m.b + 3})`).call(d3.axisBottom(x0).tickSize(0).tickSizeOuter(0))
      .call((g) => g.select(".domain").remove());
    svg.append("line").attr("x1", m.l).attr("x2", w - m.r).attr("y1", h - m.b).attr("y2", h - m.b).attr("stroke", "#cfd5dc");
    svg.append("text").attr("x", 2).attr("y", 10).attr("class", "bar-label").attr("fill", "#5c6370").text("number of trips (millions)");
    const colors = { before: "#9aa3ae", after: C.hop[1] };
    const g = svg.append("g");
    for (const s of series) {
      g.selectAll(null).data(data).join("path").attr("fill", colors[s])
        .attr("d", (d) => { const xx = x0(d.lab) + x1(s), bw = x1.bandwidth(), y0 = y(0), yy = y(d[s]), rr = Math.min(3, bw / 2, (y0 - yy) / 2);
          return `M${xx},${y0}V${yy + rr}Q${xx},${yy} ${xx + rr},${yy}H${xx + bw - rr}Q${xx + bw},${yy} ${xx + bw},${yy + rr}V${y0}Z`; })
        .append("title").text((d) => `${s}: ${fmt(d[s])} trips need ${d.lab} flight(s)`);
    }
    const names = { before: "before closure", after: "after closure" };
    const lg = svg.append("g").attr("transform", `translate(${w - m.r - (after ? 200 : 100)},2)`);
    series.forEach((s, j) => { lg.append("rect").attr("x", j * 100).attr("width", 9).attr("height", 9).attr("rx", 2).attr("fill", colors[s]);
      lg.append("text").attr("class", "bar-label").attr("x", j * 100 + 13).attr("y", 8).text(names[s]); });
  }

  // ---------- KPIs -------------------------------------------------------------
  function kpis() {
    const r = S.result;
    if (!r) {
      $("#k-pairs-label").textContent = "Trips possible";
      $("#k-pairs").textContent = fmt(net.stats.reachable_pairs); $("#k-pairs").className = "k-val";
      $("#k-pairs-sub").textContent = "between 3,214 airports";
      $("#k-hops").textContent = net.stats.avg_hops.toFixed(2); $("#k-hops").className = "k-val";
      $("#k-hops-sub").textContent = "longest trip: " + net.stats.diameter + " flights";
      $("#k-aff").textContent = "0"; $("#k-aff").className = "k-val"; $("#k-aff-sub").textContent = "nothing closed yet";
      $("#k-str").textContent = "0"; $("#k-str").className = "k-val"; $("#k-str-sub").textContent = "nothing closed yet";
      return;
    }
    const loss = r.collateralLoss;
    $("#k-pairs-label").textContent = "Trips lost";
    $("#k-pairs").textContent = pct(loss, loss < 0.01 ? 2 : 1);
    $("#k-pairs").className = "k-val" + (loss > 0.0005 ? " bad" : "");
    $("#k-pairs-sub").textContent = `${fmt(r.pairsBefore - r.pairsAfter)} airport pairs cut off`;
    $("#k-hops").textContent = `${r.avgBefore.toFixed(2)} → ${r.avgAfter.toFixed(2)}`;
    $("#k-hops").className = "k-val" + (r.avgAfter - r.avgBefore > 0.01 ? " bad" : "");
    $("#k-hops-sub").textContent = "before → after";
    $("#k-aff").textContent = fmt(r.affected);
    $("#k-aff").className = "k-val" + (r.affected ? " bad" : "");
    $("#k-aff-sub").textContent = "shown in orange";
    $("#k-str").textContent = fmt(r.stranded);
    $("#k-str").className = "k-val" + (r.stranded ? " bad" : "");
    $("#k-str-sub").textContent = "shown with a ring";
  }

  // ---------- tooltip & details ------------------------------------------------
  const tip = $("#tooltip");
  function showTooltipFor(d, ev, fromPanel) {
    const r = S.result;
    let rows = `<div class="row"><span>Routes (airports it flies to)</span><span>${d.deg} (#${degRank.get(d.i)})</span></div>
      <div class="row"><span>Through-traffic rank</span><span>#${btwRank.get(d.i)}</span></div>`;
    if (d.lifeOut) rows += `<div class="row"><span>Only way out for</span><span>${d.lifeOut} airport${d.lifeOut > 1 ? "s" : ""}</span></div>`;
    const c = critData.get(d.i);
    if (c) rows += `<div class="row"><span>Trips lost if closed</span><span>${pct(c.collateral_loss, 2)}</span></div>`;
    if (r && S.t > 0) {
      if (S.removed[d.i]) rows += `<div class="row"><span>Status</span><span style="color:${C.severed}">closed</span></div>`;
      else rows += `<div class="row"><span>Extra flights per trip</span><span>+${r.added[d.i].toFixed(2)}</span></div>
        <div class="row"><span>Destinations lost</span><span>${pct(r.lost[d.i])}${r.lost[d.i] > 0.5 ? " · stranded" : ""}</span></div>`;
    }
    tip.innerHTML = `<b>${d.code}</b> ${d.name}<br><span class="muted">${d.city ? d.city + ", " : ""}${d.country} · ${d.region}</span>${rows}`;
    tip.hidden = false;
    if (fromPanel) { if (!visible[d.i]) { tip.hidden = true; return; } placeTip(screenPos[2 * d.i], screenPos[2 * d.i + 1]); }
    else { const b = wrap.getBoundingClientRect(); placeTip(ev.clientX - b.left, ev.clientY - b.top); }
  }
  function placeTip(x, y) {
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.min(W - tw - 6, x + 14) + "px";
    tip.style.top = Math.max(6, Math.min(H - th - 6, y + 14)) + "px";
  }
  function hideTooltip() { tip.hidden = true; }

  function lifelineChain(i) {
    const chain = []; let v = nodes[i].idomOut;
    while (v >= 0 && chain.length < 20) { chain.push(v); v = nodes[v].idomOut; }
    return chain;
  }

  function details() {
    const el = $("#details");
    if (S.country) {
      const ap = d3.sort(nodes.filter((d) => d.country === S.country), (d) => -d.deg);
      const life = S.countryLifelines;
      const reach = S.result ? ap.filter((d) => !S.removed[d.i] && S.result.lost[d.i] > 0.5).length : 0;
      el.innerHTML = `<h3>${S.country} <span class="pill">${ap.length} airports</span></h3>
        ${S.result ? `<p><b>${reach}</b> of its airports are stranded in the current scenario.</p>` : ""}
        <p class="muted">On the map: <b style="color:#0f4a96">blue rings</b> = ${S.country}'s airports, <b>black rings</b> = its lifelines.
        A <b>lifeline</b> is an airport that some of ${S.country}'s airports must pass through to reach the rest of the world. If it closes, they are cut off.</p>
        ${life.length ? `<table><tr><th>Lifeline airport</th><th>Where</th><th class="r">${S.country} airports that depend on it</th></tr>${life.slice(0, 8).map(([i, c]) =>
          `<tr><td><b>${nodes[i].code}</b></td><td>${nodes[i].city}, ${nodes[i].country}</td><td class="r">${c}</td></tr>`).join("")}</table>
          <div class="acts"><button id="rm-life">Close these lifelines</button><button id="clr">Clear</button></div>` :
          `<p>No single airport can cut ${S.country} off: every airport has at least two separate ways out.</p><div class="acts"><button id="clr">Clear</button></div>`}
        <table><tr><th>Airport</th><th>City</th><th class="r">Routes</th><th class="r">Airports that depend on it</th></tr>
        ${ap.slice(0, 25).map((d) => `<tr><td><b>${d.code}</b></td><td>${d.city}</td><td class="r">${d.deg}</td><td class="r">${d.lifeOut || ""}</td></tr>`).join("")}</table>`;
      const b = $("#rm-life"); if (b) b.onclick = () => removeNodes(life.slice(0, 8).map(([i]) => i), `${S.country} lifelines closed`);
      $("#clr").onclick = () => { S.country = null; S.countryLifelines = null; details(); draw(); };
      return;
    }
    if (S.selected == null) {
      el.innerHTML = `<p class="muted">This panel explains one airport or one country in detail. To fill it:</p>
        <ul class="empty-steps">
          <li><b>Click an airport</b> on the map (with the <b>Explore</b> tool), or</li>
          <li>type a <b>country</b> or airport in the search box at the top right (try “Colombia”).</li>
        </ul>
        <p class="muted">You will see how many routes it has, how much damage closing it would do, and its <b>lifelines</b>: the airports its trips must pass through to reach the rest of the world.</p>
        <p class="muted"><b>Trace a trip:</b> click one airport, then <b>shift-click</b> another. After a closure, the detour is drawn in violet.</p>`;
      return;
    }
    const d = nodes[S.selected];
    const chain = lifelineChain(d.i);
    const crit = critData.get(d.i);
    el.innerHTML = `<h3>${d.code} · ${d.name}</h3>
      <p class="muted">${d.city}, ${d.country} · ${d.region}</p>
      <table>
      <tr><td>Routes (airports it flies to directly)</td><td class="r">${d.deg} (#${degRank.get(d.i)} of ${fmt(N)})</td></tr>
      <tr><td>Through-traffic (betweenness) rank</td><td class="r">#${btwRank.get(d.i)}</td></tr>
      <tr><td>Airports whose only way out is through it</td><td class="r">${d.lifeOut}</td></tr>
      ${crit ? `<tr><td>Trips lost if it closes alone</td><td class="r">${pct(crit.collateral_loss, 2)}</td></tr>
      <tr><td>Airports stranded if it closes alone</td><td class="r">${crit.stranded}</td></tr>` : ""}
      ${S.result && !S.removed[d.i] ? `<tr><td>Now: extra flights per trip</td><td class="r">+${S.result.added[d.i].toFixed(2)}</td></tr><tr><td>Now: destinations lost</td><td class="r">${pct(S.result.lost[d.i])}</td></tr>` : ""}
      </table>
      <p>${chain.length ? `<b>Lifeline:</b> every trip from ${d.code} to the world's main hubs passes through <b>${chain.map((i) => nodes[i].code).join(" → ")}</b>. If that closes, ${d.code} is cut off.` : `<b>No lifeline:</b> ${d.code} has at least two separate ways to reach the world's main hubs.`}</p>
      <div class="acts"><button id="rm-sel">${S.removed[d.i] ? "Already closed" : "Close " + d.code}</button>
      <button id="ctry">Show all of ${d.country}</button></div>
      <p class="muted">Shift-click another airport on the map to trace a trip from ${d.code}.</p>`;
    $("#rm-sel").disabled = !!S.removed[d.i];
    $("#rm-sel").onclick = () => removeNodes([d.i], `${d.code} closed`);
    $("#ctry").onclick = () => selectCountry(d.country);
  }

  // Bring the details panel into view and flash it, so a selection is never missed.
  function revealDetails() {
    const p = $("#details-panel");
    p.scrollIntoView({ block: "nearest", behavior: "smooth" });
    p.classList.add("flash"); setTimeout(() => p.classList.remove("flash"), 900);
  }

  function selectCountry(country) {
    S.country = country; S.selected = null;
    const counts = new Map();
    for (const d of nodes) {
      if (d.country !== country) continue;
      for (const v of lifelineChain(d.i)) counts.set(v, (counts.get(v) || 0) + 1);
    }
    S.countryLifelines = d3.sort([...counts], (e) => -e[1]);
    details(); revealDetails(); draw(); emit("country", country);
  }

  // ---------- what-if pipeline ---------------------------------------------------
  let tween = null;
  async function recompute() {
    const nRemoved = d3.sum(S.removed);
    if (!nRemoved) { S.result = null; S.autoRoute = null; refreshAll(); return; }
    S.busy = true; $("#mode-hint").textContent = "Recomputing every shortest trip…";
    const res = await ask({ type: "impact", removed: S.removed.slice() });
    S.busy = false;
    let stranded = 0, affected = 0;
    for (let i = 0; i < N; i++) {
      if (S.removed[i]) continue;
      if (res.lost[i] > 0.5) stranded++; else if (res.added[i] >= 0.05) affected++;
    }
    let severed = 0; for (const p of pairs) if (S.removed[p.a] || S.removed[p.b]) severed++;
    res.stranded = stranded; res.affected = affected; res.nRemoved = nRemoved; res.nSevered = severed;
    S.result = res;
    S.autoRoute = res.bestBefore ? { before: res.bestBefore, after: res.bestAfter } : null;
    if (S.routeEnds) {
      const pr = await ask({ type: "path", s: S.routeEnds[0], t: S.routeEnds[1], removed: S.removed.slice() });
      S.route = { before: pr.before, after: pr.after };
    }
    $("#perf").textContent = ` · last what-if recomputed in ${res.ms.toFixed(0)} ms`;
    impactCard();
    refreshAll(true);
    emit("result", res);
    animate();
  }

  function animate() {
    if (tween) tween.stop();
    if (S.change === "static") { setT(1); return; }
    setT(0);
    const dur = 1600;
    tween = d3.timer((el) => { const k = Math.min(1, el / dur); setT(d3.easeCubicInOut(k)); if (k >= 1) tween.stop(); });
  }
  function setT(t) { S.t = t; $("#transition").value = Math.round(t * 1000); draw(); }

  function impactCard() {
    const r = S.result, el = $("#impact");
    if (!r) { el.hidden = true; return; }
    const ar = S.autoRoute && S.autoRoute.after ? S.autoRoute : null;
    const codes = (p) => p.map((i) => nodes[i].code).join("→");
    let routeTxt = "";
    if (S.route && S.route.before) {   // the trip the user traced (shift-click)
      const b = codes(S.route.before), a = S.route.after ? codes(S.route.after) : null;
      routeTxt = a === null ? ` · Your trip <b>${b}</b> is now <b>impossible</b>`
        : a === b ? ` · Your trip <b>${b}</b> is not affected`
        : ` · Your trip (violet line): <b>${b}</b> becomes <b style="color:${C.reroute}">${a}</b>`;
    } else if (ar) {
      routeTxt = ` · Example detour (violet line): <b>${codes(ar.before)}</b> becomes <b style="color:${C.reroute}">${codes(ar.after)}</b>`;
    }
    el.innerHTML = `<b class="what">${S.label}:</b> ${fmt(r.nSevered)} routes cut${routeTxt}`;
    el.hidden = false;
  }

  function removeNodes(ids, label) {
    ids = ids.filter((i) => !S.removed[i]);
    if (!ids.length || S.busy) return;
    S.history.push({ removed: S.removed.slice(), label: S.label });
    ids.forEach((i) => (S.removed[i] = 1));
    const total = d3.sum(S.removed);
    S.label = total === ids.length ? label : `${total} airports closed (latest: ${label.replace(" closed", "")})`;
    recompute();
  }
  function undo() {
    const h = S.history.pop(); if (!h) return;
    S.removed = h.removed; S.label = h.label; recompute();
  }
  function reset() {
    S.history = []; S.removed = new Uint8Array(N); S.label = ""; S.route = null; S.routeEnds = null; S.routeA = null;
    S.selected = null; S.country = null; S.countryLifelines = null;
    $("#preset").value = ""; recompute(); impactCard();
  }

  function refreshAll(keepT) {
    if (!S.result) { S.t = 1; $("#transition").value = 1000; $("#impact").hidden = true; }
    legend(); critChart(); hopChart(); kpis(); details(); draw();
    if (!S.busy) $("#mode-hint").textContent = hints[S.mode];
  }

  // ---------- presets ----------------------------------------------------------
  const presets = analysis.scenarios;
  const presetNames = {
    ash2010: "2010 volcanic ash cloud (northern Europe closed)",
    gulf: "Gulf hubs closed (Dubai, Doha, Abu Dhabi)",
    top5deg: "5 biggest airports closed",
    mideast: "Whole Middle East closed",
  };
  for (const [k, sc] of Object.entries(presets)) { sc.label = presetNames[k] || sc.label; $("#preset").append(new Option(sc.label, k)); }
  function presetNodes(key) {
    const sc = presets[key];
    if (sc.codes) return sc.codes.map((c) => byCode.get(c)).filter(Boolean).map((d) => d.i);
    if (sc.bbox) { const [x0, y0, x1, y1] = sc.bbox; return nodes.filter((d) => d.lon >= x0 && d.lon <= x1 && d.lat >= y0 && d.lat <= y1).map((d) => d.i); }
    if (sc.top_degree) return d3.sort(nodes, (d) => -d.deg).slice(0, sc.top_degree).map((d) => d.i);
    if (sc.region) return nodes.filter((d) => d.region === sc.region).map((d) => d.i);
    return [];
  }
  $("#preset").onchange = (e) => {
    const k = e.target.value; if (!k) return;
    S.history.push({ removed: S.removed.slice(), label: S.label });
    S.removed = new Uint8Array(N); presetNodes(k).forEach((i) => (S.removed[i] = 1));
    S.label = presets[k].label; recompute();
  };

  // ---------- interaction ------------------------------------------------------
  const hints2 = {
    inspect: "Click an airport for details · shift-click a second one to trace a trip",
    remove: "Close airport: click any airport to close it",
    region: "Close region: drag a box over the map",
  };
  const hints3 = {
    inspect: "Drag to spin · scroll to zoom where the cursor is",
    remove: "Close airport: click any airport to close it",
    region: "Close region: drag a box (switch to Explore to spin)",
  };
  const hints = new Proxy({}, { get: (_, m) => (S.view === "3d" ? hints3 : hints2)[m] });
  const mapTitle = () => (S.view === "3d" ? "3D globe" : S.bundled ? "World route map" : "World route map (unbundled)");
  function setMode(m) {
    S.mode = m;
    d3.selectAll("[data-mode]").classed("on", function () { return this.dataset.mode === m; }).attr("aria-pressed", function () { return this.dataset.mode === m; });
    $("#mode-hint").textContent = hints[m];
    overlay.classed("brushing", m === "region");
    overlay.selectAll(".brush").remove();
    if (m === "region") {
      const brush = d3.brush().extent([[0, 0], [W, H]]).on("end", (e) => {
        if (!e.selection) return;
        const [[x0, y0], [x1, y1]] = e.selection;
        const ids = nodes.filter((d) => visible[d.i] && screenPos[2 * d.i] >= x0 && screenPos[2 * d.i] <= x1 && screenPos[2 * d.i + 1] >= y0 && screenPos[2 * d.i + 1] <= y1).map((d) => d.i);
        overlay.select(".brush").call(brush.move, null);
        if (ids.length) {
          const regions = d3.rollups(ids, (v) => v.length, (i) => nodes[i].region).sort((a, b) => b[1] - a[1]);
          removeNodes(ids, `Region closed: ${ids.length} airports (${regions[0][0]}${regions.length > 1 ? " +" : ""})`);
        }
      });
      overlay.append("g").attr("class", "brush").call(brush);
      overlay.selectAll(".brush .selection").attr("fill", "rgba(192,38,45,.12)").attr("stroke", C.severed);
    }
  }
  d3.selectAll("[data-mode]").on("click", function () { setMode(this.dataset.mode); });
  d3.selectAll("[data-view]").on("click", function () {
    S.view = this.dataset.view;
    d3.selectAll("[data-view]").classed("on", (_, i, n) => n[i].dataset.view === S.view).attr("aria-pressed", (_, i, n) => n[i].dataset.view === S.view);
    d3.select(canvas).call(zoom.transform, S.view === "2d" ? S.z2 : S.z3);
    $("#map-title").textContent = mapTitle();
    if (S.view === "3d" && S.mode === "region") setMode("inspect");
    $("#mode-hint").textContent = hints[S.mode];
    draw(); emit("view", S.view);
  });
  d3.selectAll("[data-change]").on("click", function () {
    S.change = this.dataset.change;
    d3.selectAll("[data-change]").classed("on", (_, i, n) => n[i].dataset.change === S.change).attr("aria-pressed", (_, i, n) => n[i].dataset.change === S.change);
    if (S.change === "static" && S.result) { if (tween) tween.stop(); setT(1); }
  });
  $("#bundled").disabled = !bundles;
  $("#bundled").onchange = (e) => { S.bundled = e.target.checked; edgePaths = null; $("#map-title").textContent = mapTitle(); draw(); };
  $("#undo").onclick = undo; $("#reset").onclick = () => { reset(); resetView(); };
  $("#transition").oninput = (e) => { if (tween) tween.stop(); setT(+e.target.value / 1000); };
  $("#rank-by").onchange = (e) => { S.rankBy = e.target.value; critChart(); };

  // One d3.zoom drives both views. 2D: ordinary pan/zoom toward the cursor, kept
  // inside the map. 3D: the zoom's scale is the globe's zoom, and changes in its
  // translation are turned into rotation (see rotate3 / zoom3 above).
  let last3 = d3.zoomIdentity;
  const zoom = d3.zoom().scaleExtent([1, 24]).filter((e) => !(S.mode === "region" && e.type === "mousedown") && !e.button)
    .constrain((t) => {
      if (S.view === "3d") return t;
      const x = Math.min(0.35 * W, Math.max(0.65 * W - W * t.k, t.x)), y = Math.min(0.35 * H, Math.max(0.65 * H - H * t.k, t.y));
      return d3.zoomIdentity.translate(x, y).scale(t.k);
    })
    .on("start", () => { interacting = true; if (rotTween) rotTween.stop(); })
    .on("zoom", (e) => {
      const t = e.transform;
      if (S.view === "2d") S.z2 = t;
      else {
        const se = e.sourceEvent;
        if (se) {
          if (t.k !== last3.k) zoom3(se.type === "wheel" || se.type.startsWith("mouse") ? d3.pointer(se, canvas) : null, t.k);
          else rotate3(t.x - last3.x, t.y - last3.y);
        }
        last3 = t; S.z3 = t;
      }
      hideTooltip(); draw();
    })
    .on("end", () => { interacting = false; draw(); });
  // Reset button / Esc: also zoom back out to the whole world (FS.reset keeps the view)
  function resetView() {
    const sel = d3.select(canvas);
    if (S.view === "2d") sel.transition().duration(500).call(zoom.transform, d3.zoomIdentity);
    else { last3 = d3.zoomIdentity; S.z3 = last3; sel.call(zoom.transform, last3); draw(); }
  }
  d3.select(canvas).call(zoom).on("dblclick.zoom", null);

  // hover / click target: the airport whose circle the cursor is in, judged by
  // distance relative to the circle's size, so a big hub is easy to hit even when
  // a small airport sits right next to it (e.g. DXB and Sharjah). Falls back to
  // the nearest airport within 10 px for tiny dots.
  const maxDeg = d3.max(nodes, (d) => d.deg);
  function pick(ev) {
    if (!quad) return null;
    const b = canvas.getBoundingClientRect(), mx = ev.clientX - b.left, my = ev.clientY - b.top;
    const sr = Math.pow(S.view === "2d" ? S.z2.k : 1, 0.25), R = rScale(maxDeg) * sr + 3;
    let best = null, bestScore = Infinity;
    quad.visit((nd, x0, y0, x1, y1) => {
      if (!nd.length) {
        let q = nd;
        do {
          const d = q.data, r = rScale(d.deg) * sr + 3;
          const dist = Math.hypot(screenPos[2 * d.i] - mx, screenPos[2 * d.i + 1] - my);
          if (dist <= r && dist / r < bestScore) { bestScore = dist / r; best = d; }
        } while ((q = q.next));
      }
      return x0 > mx + R || x1 < mx - R || y0 > my + R || y1 < my - R;
    });
    return best || quad.find(mx, my, 10) || null;
  }
  canvas.addEventListener("mousemove", (ev) => {
    if (interacting) return;
    const d = pick(ev);
    canvas.style.cursor = d ? (S.mode === "remove" ? "crosshair" : "pointer") : "grab";
    if (d) showTooltipFor(d, ev); else hideTooltip();
  });
  canvas.addEventListener("mouseleave", hideTooltip);
  canvas.addEventListener("click", async (ev) => {
    const d = pick(ev);
    if (!d) return;
    if (S.mode === "remove") { removeNodes([d.i], `${d.code} closed`); return; }
    if (ev.shiftKey && S.selected != null && S.selected !== d.i) {
      S.routeEnds = [S.selected, d.i]; S.routeA = null;
      const pr = await ask({ type: "path", s: S.selected, t: d.i, removed: S.result ? S.removed.slice() : null });
      S.route = { before: pr.before, after: pr.after };
      $("#mode-hint").textContent = `Trip: ${d3.map(pr.before || [], (i) => nodes[i].code).join(" → ") || "not possible"}` +
        (S.result ? ` · after the closure: ${pr.after ? pr.after.map((i) => nodes[i].code).join(" → ") : "not possible"}` : "");
      legend(); impactCard(); draw(); return;
    }
    selectAirport(d);
  });
  function selectAirport(d, focus) {
    S.selected = d.i; S.country = null; S.route = null; S.routeEnds = null;
    if (focus) {
      if (S.view === "3d") focus3(d);
      else if (!visible[d.i] || S.z2.k > 1) { const [x, y] = proj2([d.lon, d.lat]), k = Math.max(S.z2.k, 2.5);
        d3.select(canvas).transition().duration(600).call(zoom.transform, d3.zoomIdentity.translate(W / 2 - k * x, H / 2 - k * y).scale(k)); }
    }
    details(); revealDetails(); legend(); draw(); emit("select", d);
  }



  // search
  const opts = [...new Set(nodes.map((d) => d.country))].sort().map((c) => `<option value="Country: ${c}">`);
  opts.push(...d3.sort(nodes, (d) => -d.deg).map((d) => `<option value="${d.code} · ${d.name.replace(/"/g, "")} (${d.city})">`));
  $("#search-list").innerHTML = opts.join("");
  $("#search").addEventListener("change", (e) => {
    const v = e.target.value.trim();
    if (v.startsWith("Country: ")) selectCountry(v.slice(9));
    else {
      const code = v.split(" ")[0].toUpperCase();
      const d = byCode.get(code) || nodes.find((n) => n.city.toLowerCase() === v.toLowerCase());
      if (d) selectAirport(d, true);
      else { const c = nodes.find((n) => n.country.toLowerCase() === v.toLowerCase()); if (c) selectCountry(c.country); }
    }
    e.target.value = "";
  });

  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    if (e.key === "z" || e.key === "Z") undo();
    else if (e.key === "Escape") { reset(); resetView(); }
    else if (e.key === "i") setMode("inspect"); else if (e.key === "r") setMode("remove"); else if (e.key === "c") setMode("region");
  });
  window.addEventListener("resize", () => { resize(); critChart(); hopChart(); if (S.mode === "region") setMode("region"); });

  // ---------- public API (used by study.js and the screenshot script) -----------
  function emit(type, payload) { listeners.forEach((f) => f(type, payload)); }
  window.FS = {
    nodes, byCode, state: S,
    on: (f) => listeners.push(f),
    removeCodes: (codes, label) => { reset(); return new Promise((res) => {
      const once = (t) => { if (t === "result") { listeners.splice(listeners.indexOf(once), 1); res(S.result); } };
      listeners.push(once);
      setTimeout(() => removeNodes(codes.map((c) => byCode.get(c).i), label || codes.join(" + ") + " closed"), 50); }); },
    preset: (k) => { $("#preset").value = k; $("#preset").dispatchEvent(new Event("change")); },
    reset, setChangeMode: (m) => document.querySelector(`[data-change="${m}"]`).click(),
    setView: (v) => document.querySelector(`[data-view="${v}"]`).click(),
    selectCountry, select: (code) => { S.selected = byCode.get(code).i; S.country = null; details(); draw(); },
    rotateTo: (lon, lat, k) => { S.rot = [-lon, clampLat(-lat), 0]; if (k) { last3 = d3.zoomIdentity.scale(k); S.z3 = last3; d3.select(canvas).call(zoom.transform, last3); } draw(); },
    hideWelcome: () => { if (window.FSHelp) window.FSHelp.close(); },
    trace: async (a, b) => { S.selected = byCode.get(a).i; S.routeEnds = [byCode.get(a).i, byCode.get(b).i];
      const pr = await ask({ type: "path", s: S.routeEnds[0], t: S.routeEnds[1], removed: S.result ? S.removed.slice() : null });
      S.route = { before: pr.before, after: pr.after }; legend(); impactCard(); draw(); return pr; },
    zoomToLonLat: (lon, lat, k) => { const [x, y] = proj2([lon, lat]);
      d3.select(canvas).call(zoom.transform, d3.zoomIdentity.translate(W / 2 - k * x, H / 2 - k * y).scale(k)); },
    setT, zoomTo: (k, x, y) => d3.select(canvas).call(zoom.transform, d3.zoomIdentity.translate(x, y).scale(k)),
    ready: false,
  };

  function workerReady(ms) {
    $("#loading").remove();
    $("#perf").textContent = ` · network ready in ${ms.toFixed(0)} ms`;
    window.FS.ready = true; emit("ready", ms);
  }

  resize(); setMode("inspect"); refreshAll();
})();
