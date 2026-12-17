/* Fragile Skies: in-place help.
 *
 * Every element with data-help="key" (the small "?" buttons, the "Help" button
 * and the "What do the colours mean?" link) opens a short pop-up next to it,
 * explaining that part of the dashboard. One pop-up at a time; closes with the
 * x button, Esc, or a click elsewhere. The "Getting started" pop-up opens by
 * itself on the first visit (not in study mode, not with ?nowelcome).
 */
"use strict";
(function () {
  const pop = document.getElementById("pop"), body = document.getElementById("pop-body");
  const guide = (anchor, text = "More in the full guide") => `<a class="more" href="guide.html#${anchor}" target="_blank" rel="noopener">${text} →</a>`;
  const dot = (fill, stroke = "#fff", sw = 1) => `<svg width="14" height="14"><circle cx="7" cy="7" r="5.5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/></svg>`;
  const line = (color, dash, w = 2) => `<svg width="24" height="8"><line x1="0" y1="4" x2="24" y2="4" stroke="${color}" stroke-width="${w}" ${dash ? `stroke-dasharray="${dash}"` : ""}/></svg>`;
  const cross = `<svg width="14" height="14"><path d="M2 2L12 12M2 12L12 2" stroke="#c0262d" stroke-width="2.4"/></svg>`;

  const HELP = {
    start: `<h3 id="pop-title">Getting started</h3>
      <p>This map shows every airline route in the world. Close an airport and see who gets cut off.</p>
      <ol>
        <li>Click <b>Close airport</b> (top left), then click <b>DXB</b> (Dubai) on the map.</li>
        <li>Orange airports now need <b>extra flights</b>; ringed ones are <b>stranded</b>. The numbers under the map show the damage.</li>
        <li>Click a bar in <b>Most critical airports</b> (right) to close that airport instead.</li>
        <li>Try a <b>Scenario</b>, or search for a country such as <b>Colombia</b>.</li>
        <li><b>Undo</b> or <b>Reset</b> any time.</li>
      </ol>
      <p>Every part of the screen has a small <span class="help" style="display:inline-grid;vertical-align:middle">?</span> button that explains it.</p>
      ${guide("start", "Open the full guide and glossary")}`,

    tool: `<h3 id="pop-title">What a click on the map does</h3>
      <table>
        <tr><td><b>Explore</b></td><td>Hover an airport to see its numbers. Click it to see details in panel 4. Shift-click a second airport to trace the trip between them.</td></tr>
        <tr><td><b>Close airport</b></td><td>Every airport you click closes: all its routes stop. Close several to add up the damage.</td></tr>
        <tr><td><b>Close region</b></td><td>Drag a box on the map: every airport inside it closes (like a volcano or a war zone closing airspace).</td></tr>
        <tr><td><b>Scenario</b></td><td>Ready-made closures, e.g. the 2010 volcanic ash cloud over northern Europe.</td></tr>
        <tr><td><b>Undo / Reset</b></td><td>Undo re-opens the last closure. Reset re-opens everything, clears selections and zooms back out to the whole world.</td></tr>
      </table>
      <p class="muted">Keys: I explore · R close airport · C close region · Z undo · Esc reset</p>
      ${guide("toolbar")}`,

    view: `<h3 id="pop-title">Map type and moving around</h3>
      <table>
        <tr><td><b>2D map</b></td><td>Flat world map. Scroll to zoom in where the cursor is; drag to move.</td></tr>
        <tr><td><b>3D globe</b></td><td>The Earth as a ball, better for routes over the poles and the Pacific. Drag to spin; scroll to zoom in where the cursor is.</td></tr>
        <tr><td><b>Bundle routes</b></td><td>On: routes going the same way are pulled together into corridors, so the map is readable. Off: every route drawn on its own (exact, but a tangle).</td></tr>
      </table>
      ${guide("toolbar")}`,

    change: `<h3 id="pop-title">How change is shown</h3>
      <table>
        <tr><td><b>Animated</b></td><td>After a closure the map fades from before to after over 1.6 seconds, so your eye catches what changed.</td></tr>
        <tr><td><b>Static</b></td><td>Jumps straight to the result. Faster when you try many closures.</td></tr>
        <tr><td><b>Compare slider</b></td><td>Under the map: drag left for the network before the closure, right for after.</td></tr>
      </table>
      ${guide("map")}`,

    map: `<h3 id="pop-title">Reading the map</h3>
      <p>Each circle is an airport; each line is a route. <b>Before</b> anything is closed:</p>
      <table>
        <tr><td>${dot("#9aa3ae")}</td><td><b>Circle size</b> = how many airports it flies to directly.</td></tr>
        <tr><td>${dot("#1b5fae")}</td><td><b>Darker blue</b> = more of the world's trips connect through it.</td></tr>
      </table>
      <p><b>After</b> you close airports:</p>
      <table>
        <tr><td>${cross}</td><td>an airport you <b>closed</b></td></tr>
        <tr><td>${line("#c0262d", "5 4")}</td><td>a <b>route cut</b> by the closure</td></tr>
        <tr><td>${dot("#c4cad2")}</td><td><b>gray</b>: not affected</td></tr>
        <tr><td>${dot("#f09a55")}${dot("#e76624")}${dot("#a8380c")}</td><td><b>orange</b>: its trips need extra flights. Light = a few (+0.05 to 0.5 per trip), middle = +0.5 to 1.5, dark = +1.5 or more</td></tr>
        <tr><td>${dot("#fff", "#7a2a0a", 2)}</td><td><b>ring</b>: stranded, lost over half the places it could reach</td></tr>
        <tr><td>${line("#6a4ce2", "", 3)}</td><td><b>violet</b>: an example detour around the closure (gray dashes = the trip before)</td></tr>
      </table>
      <p class="muted">The red line above the map says what is closed; the numbers below it sum up the damage.</p>
      ${guide("map")}`,

    ranking: `<h3 id="pop-title">Most critical airports</h3>
      <p>The 12 airports that do the most damage when they close. <b>Click a bar to close that airport.</b></p>
      <table>
        <tr><td><b>Trips lost if closed</b></td><td>% of all trips that become impossible if only this airport closes. A trip is a pair of airports (A to B), counted once however many people fly it, so this is not a share of passengers. The main measure.</td></tr>
        <tr><td><b>Extra flights if closed</b></td><td>How much longer the average trip gets.</td></tr>
        <tr><td><b>Number of routes</b></td><td>How many airports it flies to: the usual way to rank airports. Compare: the biggest lose 0% when closed.</td></tr>
        <tr><td><b>Through-traffic</b></td><td>How many of the world's shortest trips pass through it (betweenness).</td></tr>
      </table>
      ${guide("ranking")}`,

    kpis: `<h3 id="pop-title">The four summary numbers</h3>
      <table>
        <tr><td><b>Trips possible / lost</b></td><td>Before: how many trips between two airports are possible (about 10 million). After a closure: the % that became impossible.</td></tr>
        <tr><td><b>Flights per trip</b></td><td>The average number of flights on the shortest way between two airports, before → after.</td></tr>
        <tr><td><b>Need extra flights</b></td><td>How many airports' trips got longer (the orange ones).</td></tr>
        <tr><td><b>Stranded airports</b></td><td>How many lost over half the places they could reach (the ringed ones).</td></tr>
      </table>
      ${guide("summary")}`,

    hops: `<h3 id="pop-title">Flights needed per trip</h3>
      <p>Every trip between two airports needs some number of flights: 1 if there is a direct route, 2 with one connection, and so on. The bars count the trips in each group, in millions.</p>
      <p><b style="color:#7d8590">Gray</b> = before the closure. <b style="color:#e76624">Orange</b> = after (appears once something is closed).</p>
      <p>Orange shifted to the right = trips got longer. Orange lower overall = some trips became impossible.</p>
      ${guide("hops")}`,

    details: `<h3 id="pop-title">Details &amp; lifelines</h3>
      <p>Click an airport on the map, or search for a country, to fill this panel.</p>
      <p>A <b>lifeline</b> is the one airport that every trip from a place must pass through to reach the rest of the world. If it closes, that place is cut off. Example: Bogotá is the lifeline for 24 of Colombia's 48 airports.</p>
      <p>For a <b>country</b>, its airports get blue rings and its lifelines black rings on the map.</p>
      <p><b>Trace a trip:</b> click one airport, then shift-click another.</p>
      ${guide("details")}`,
  };

  let openFor = null;
  function close() {
    pop.hidden = true;
    if (openFor) { openFor.setAttribute("aria-expanded", "false"); openFor = null; }
    if (!localStorage.getItem("fs-welcome-done")) localStorage.setItem("fs-welcome-done", "1");
  }
  function place(btn) {
    const b = btn.getBoundingClientRect(), vw = innerWidth, vh = innerHeight;
    const pw = pop.offsetWidth, ph = pop.offsetHeight, m = 10;
    let left = Math.min(Math.max(m, b.left + b.width / 2 - pw / 2), vw - pw - m);
    let top = b.bottom + 8;
    if (top + ph > vh - m) top = b.top - ph - 8;        // not enough room below: open above
    if (top < m) top = Math.max(m, Math.min(vh - ph - m, b.top));
    pop.style.left = left + "px"; pop.style.top = top + "px";
  }
  function open(key, btn) {
    if (!HELP[key]) return;
    if (openFor === btn && !pop.hidden) { close(); return; }
    if (openFor) openFor.setAttribute("aria-expanded", "false");
    body.innerHTML = HELP[key];
    pop.hidden = false; openFor = btn; btn.setAttribute("aria-expanded", "true");
    place(btn);
    pop.querySelector(".pop-x").focus({ preventScroll: true });
  }

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-help]");
    if (btn) { e.preventDefault(); e.stopPropagation(); open(btn.dataset.help, btn); return; }
    if (!pop.hidden && !pop.contains(e.target)) close();
  }, true);
  pop.querySelector(".pop-x").addEventListener("click", () => { const b = openFor; close(); if (b) b.focus(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !pop.hidden) { e.stopImmediatePropagation(); const b = openFor; close(); if (b) b.focus(); }
  }, true);
  addEventListener("resize", () => { if (openFor && !pop.hidden) place(openFor); });

  window.FSHelp = { open: (key) => open(key, document.querySelector(`[data-help="${key}"]`)), close, bind: () => {} };

  // first visit: open "Getting started" next to the Help button
  const params = new URLSearchParams(location.search);
  if (!params.has("study") && !params.has("nowelcome") && !localStorage.getItem("fs-welcome-done")) {
    const wait = () => (window.FS && FS.ready ? window.FSHelp.open("start") : setTimeout(wait, 200));
    wait();
  }
})();
