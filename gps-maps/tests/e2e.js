// Headless browser test of the GPS Maps web app.
//   BASE_URL=http://localhost:8765/ OUT=out DEVICE=desktop|android|iphone node e2e.js
//   DEVICE   desktop = Chromium 1280x800; android = Chromium emulating a Galaxy S phone;
//            iphone = WebKit emulating an iPhone (needs `npx playwright install webkit`).
//   STUB=1   answer OpenFreeMap / Photon / Nominatim requests locally (for sandboxes
//            without internet); everything else, including the road graph, is real.
//   Add ?legacy=1 to BASE_URL for the MapLibre 1.15 engine used by old WebViews.
// Checks: map + location dot, Chicago-only search ranked by distance (place and chain),
// debounced search-as-you-type, routes in all modes, install menu item, page hidden ->
// GPS watch stopped -> visible -> fresh fix within a second, turn-by-turn navigation fed
// with simulated GPS at walking and driving speed (camera follows, steps advance, distance
// left drops, off-route reroute, arrival), last known position after reload, manifest +
// service worker + offline start (Chromium), and no console errors.
"use strict";
const fs = require("fs");
const path = require("path");
let pw;
try { pw = require("playwright"); } catch (e) { pw = require(path.join(process.env.NODE_PATH || "", "playwright")); }

const BASE = process.env.BASE_URL || "http://localhost:8765/";
const OUT = process.env.OUT || "out";
const STUB = process.env.STUB === "1";
const DEVICE = process.env.DEVICE || "android";
const LEGACY = /[?&]legacy=1/.test(BASE);
const HERE = { latitude: 41.9088, longitude: -87.6776, accuracy: 25 }; // Wicker Park
const AREA = [-87.96, 41.62, -87.50, 42.08]; // config.js searchBbox
fs.mkdirSync(OUT, { recursive: true });

const errors = [];
const logs = [];
const results = { base: BASE, device: DEVICE, stub: STUB, checks: [] };
function check(name, ok, detail) {
  results.checks.push({ name, ok: !!ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " - " + detail : ""));
  return !!ok;
}

// ---------- stubs (STUB=1 only) ----------
const PLACES = [
  { name: "Millennium Park", city: "Chicago", lon: -87.6226, lat: 41.8826, osm_value: "park" },
  { name: "Millennium Park Station", city: "Chicago", lon: -87.6243, lat: 41.8843, osm_value: "station" },
  { name: "Millennium Park", city: "Columbus", lon: -82.9988, lat: 39.9612, osm_value: "park" } // outside the area
];
const WALGREENS = [ // deliberately unsorted, two outside the Chicago area
  { name: "Walgreens", street: "N Michigan Ave", housenumber: "757", city: "Chicago", lon: -87.6244, lat: 41.8968 },
  { name: "Walgreens", street: "Broadway", housenumber: "1372", city: "New York", lon: -73.9873, lat: 40.7527 },
  { name: "Walgreens", street: "N Milwaukee Ave", housenumber: "1372", city: "Chicago", lon: -87.6702, lat: 41.9067 },
  { name: "Walgreens", street: "W North Ave", housenumber: "1601", city: "Chicago", lon: -87.6680, lat: 41.9104 },
  { name: "Walgreens", street: "Main St", city: "Springfield", lon: -89.6501, lat: 39.7817 },
  { name: "Walgreens", street: "N Ashland Ave", housenumber: "1554", city: "Chicago", lon: -87.6675, lat: 41.9099 }
];
function stubGrid() {
  const f = [];
  for (let i = 0; i <= 60; i++) {
    const lon = -87.95 + i * 0.0075, lat = 41.65 + i * 0.0065;
    f.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[lon, 41.6], [lon, 42.05]] } });
    f.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[-88, lat], [-87.5, lat]] } });
  }
  return { type: "FeatureCollection", features: f };
}
async function stub(context) {
  await context.route("https://tiles.openfreemap.org/**", (route) => {
    const u = route.request().url();
    if (u.includes("/styles/")) {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({
        version: 8, name: "stub", sources: { grid: { type: "geojson", data: stubGrid() } },
        layers: [{ id: "bg", type: "background", paint: { "background-color": "#eef0e6" } },
          { id: "grid", type: "line", source: "grid", paint: { "line-color": "#f5c26b", "line-width": 3 } }] }) });
    }
    if (/\/planet$/.test(u)) {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({
        tilejson: "2.2.0", tiles: ["https://tiles.openfreemap.org/stub/{z}/{x}/{y}.pbf"], minzoom: 0, maxzoom: 14 }) });
    }
    return route.fulfill({ status: 200, contentType: "application/x-protobuf", body: Buffer.alloc(0) });
  });
  await context.route("https://photon.komoot.io/**", (route) => {
    const q = new URL(route.request().url()).searchParams.get("q") || "";
    const list = /walg/i.test(q) ? WALGREENS : PLACES;
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ type: "FeatureCollection",
      features: list.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] },
        properties: { name: p.name, street: p.street, housenumber: p.housenumber, city: p.city, osm_value: p.osm_value || "pharmacy",
          state: "Illinois", country: "United States" } })) }) });
  });
  await context.route("https://nominatim.openstreetmap.org/**", (route) => route.fulfill({ contentType: "application/json",
    body: JSON.stringify(PLACES.map((p) => ({ name: p.name, display_name: p.name + ", " + p.city + ", United States", lon: String(p.lon), lat: String(p.lat) }))) }));
}

// ---------- test hooks injected before the app loads ----------
// navigator.geolocation wrapper: passes through to the browser (Playwright's emulated
// position) until __geo.takeover(); then positions come from __geo.push(), with speed,
// heading and timestamps. Counts active watches so the test can see them stop.
// Document visibility override: __vis.hide() / __vis.show() fire visibilitychange.
function hooks() {
  const real = navigator.geolocation;
  const cfg = JSON.parse(sessionStorage.getItem("geoShim") || "{}");
  const G = window.__geo = { mode: cfg.mode || "real", watches: {}, nextId: 1, last: null, gcpCalls: 0, watchCalls: 0, clearCalls: 0,
    gcpDelay: 100, watchDelay: 1000, silent: !!cfg.silent, log: [] };
  function pos(p) {
    return { timestamp: p.ts || Date.now(), coords: { latitude: p.lat, longitude: p.lon, accuracy: p.acc || 8, altitude: null,
      altitudeAccuracy: null, heading: p.heading == null ? null : p.heading, speed: p.speed == null ? null : p.speed } };
  }
  const fake = {
    watchPosition(ok, err, opts) {
      const id = G.nextId++;
      const w = { ok, err, opts, realId: null };
      G.watchCalls++;
      G.log.push("watch " + id + " high=" + !!(opts && opts.enableHighAccuracy));
      if (G.mode === "real") w.realId = real.watchPosition.call(real, ok, err, opts);
      else if (G.last && !G.silent) setTimeout(() => { if (G.watches[id] && G.last) ok(pos(G.last)); }, G.watchDelay);
      G.watches[id] = w;
      return id;
    },
    clearWatch(id) {
      G.clearCalls++;
      const w = G.watches[id];
      if (w && w.realId != null) real.clearWatch.call(real, w.realId);
      delete G.watches[id];
    },
    getCurrentPosition(ok, err, opts) {
      G.gcpCalls++;
      if (G.mode === "real") return real.getCurrentPosition.call(real, ok, err, opts);
      setTimeout(() => { if (G.last && !G.silent) ok(pos(G.last)); }, G.gcpDelay);
    }
  };
  G.active = () => Object.keys(G.watches).length;
  G.takeover = () => {
    G.mode = "fake";
    Object.keys(G.watches).forEach((k) => { const w = G.watches[k]; if (w.realId != null) { real.clearWatch.call(real, w.realId); w.realId = null; } });
  };
  G.setLast = (p) => { G.last = p; };
  G.push = (p) => { G.last = p; G.silent = false; Object.keys(G.watches).forEach((k) => G.watches[k].ok(pos(p))); };
  G.pushSeq = (list, gap) => new Promise((resolve) => {
    let i = 0;
    (function next() {
      if (i >= list.length) return resolve(i);
      G.push(list[i++]);
      setTimeout(next, gap);
    })();
  });
  Object.defineProperty(Navigator.prototype, "geolocation", { get() { return fake; }, configurable: true });

  let hidden = false;
  Object.defineProperty(Document.prototype, "hidden", { get() { return hidden; }, configurable: true });
  Object.defineProperty(Document.prototype, "visibilityState", { get() { return hidden ? "hidden" : "visible"; }, configurable: true });
  window.__vis = {
    hide() { hidden = true; document.dispatchEvent(new Event("visibilitychange")); },
    show() { hidden = false; document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("focus")); }
  };
}

function waitLog(re, ms, from) {
  const t0 = Date.now();
  const start = from === undefined ? logs.length : from;
  return new Promise((resolve, reject) => {
    const iv = setInterval(() => {
      for (let i = start; i < logs.length; i++) if (re.test(logs[i])) { clearInterval(iv); return resolve(logs[i]); }
      if (Date.now() - t0 > ms) { clearInterval(iv); reject(new Error("timeout waiting for log " + re)); }
    }, 50);
  });
}

// ---------- geometry for the GPS simulation ----------
const D2R = Math.PI / 180;
function distM(a, b) { // [lon, lat]
  const dLat = (b[1] - a[1]) * D2R, dLon = (b[0] - a[0]) * D2R;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * D2R) * Math.cos(b[1] * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(s)));
}
function bearing(a, b) {
  const y = Math.sin((b[0] - a[0]) * D2R) * Math.cos(b[1] * D2R);
  const x = Math.cos(a[1] * D2R) * Math.sin(b[1] * D2R) - Math.sin(a[1] * D2R) * Math.cos(b[1] * D2R) * Math.cos((b[0] - a[0]) * D2R);
  return (Math.atan2(y, x) / D2R + 360) % 360;
}
function offset(p, brg, m) {
  return [p[0] + m * Math.sin(brg * D2R) / (111320 * Math.cos(p[1] * D2R)), p[1] + m * Math.cos(brg * D2R) / 110574];
}
// points every `step` metres along a line from s0 to s1, with heading
function sample(coords, s0, s1, step) {
  const out = [];
  let acc = 0, s = s0;
  for (let i = 0; i < coords.length - 1 && s <= s1; i++) {
    const L = distM(coords[i], coords[i + 1]);
    while (s <= acc + L && s <= s1) {
      const k = L ? (s - acc) / L : 0;
      out.push({ p: [coords[i][0] + (coords[i + 1][0] - coords[i][0]) * k, coords[i][1] + (coords[i + 1][1] - coords[i][1]) * k],
        heading: bearing(coords[i], coords[i + 1]) });
      s += step;
    }
    acc += L;
  }
  return out;
}
function lineLength(coords) { let t = 0; for (let i = 1; i < coords.length; i++) t += distM(coords[i - 1], coords[i]); return t; }

function pickDevice(names) {
  for (const n of names) if (pw.devices[n]) return Object.assign({ name: n }, pw.devices[n]);
  return null;
}

(async () => {
  let browserType = pw.chromium, ctxOpts;
  if (DEVICE === "iphone") {
    browserType = pw.webkit;
    const d = pickDevice(["iPhone 15", "iPhone 14", "iPhone 13", "iPhone 12"]);
    results.deviceName = d.name;
    delete d.name; delete d.defaultBrowserType;
    ctxOpts = d;
  } else if (DEVICE === "android") {
    const d = pickDevice(["Galaxy S24", "Galaxy S9+", "Galaxy S8"]);
    results.deviceName = d.name;
    delete d.name; delete d.defaultBrowserType;
    ctxOpts = d;
  } else {
    results.deviceName = "Desktop Chromium";
    ctxOpts = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
  }
  console.log("device: " + results.deviceName + " (" + browserType.name() + ")" + (LEGACY ? " legacy engine" : ""));
  const launch = browserType === pw.chromium
    ? { channel: process.env.PW_CHANNEL || undefined, args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--force-gpu-mem-available-mb=2048"] }
    : {};
  const browser = await browserType.launch(launch);
  const context = await browser.newContext(Object.assign({}, ctxOpts, {
    geolocation: HERE, permissions: ["geolocation"], locale: "en-US",
    serviceWorkers: "block" // deterministic; the service worker has its own test below
  }));
  if (STUB) await stub(context);
  await context.addInitScript(hooks);
  const page = await context.newPage();
  page.on("console", (m) => {
    const t = m.text();
    logs.push(t);
    if (/^GPSMAPS (nav|resume|geo|install|search)/.test(t)) console.log("   [app] " + t);
    if (m.type() === "error") errors.push("console: " + t);
  });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("requestfailed", (r) => {
    const f = r.failure() && r.failure().errorText;
    if (f && !/ERR_ABORTED|cancel|abort/i.test(f)) errors.push("requestfailed: " + r.url() + " " + f);
  });
  const searchRequests = [];
  page.on("request", (r) => { if (/photon\.komoot\.io|nominatim\.openstreetmap\.org/.test(r.url())) searchRequests.push(r.url()); });

  async function settle(ms, name) {
    const t0 = Date.now();
    const r = await page.evaluate((limit) => new Promise((resolve) => {
      const m = window.__map;
      if (!m) return resolve("no map");
      const t = setTimeout(() => resolve("timeout, tiles loaded=" + (m.areTilesLoaded ? m.areTilesLoaded() : "?")), limit);
      const done = () => { clearTimeout(t); setTimeout(() => resolve("idle"), 300); };
      if (m.loaded() && !m.isMoving() && (!m.areTilesLoaded || m.areTilesLoaded())) done(); else m.once("idle", done);
    }), STUB ? 8000 : 30000).catch((e) => "error " + e.message);
    console.log("   settle " + (name || "") + ": " + r + " after " + (Date.now() - t0) + " ms");
    await page.waitForTimeout(ms || 500);
  }
  async function shot(name, quick) {
    if (!quick) await settle(STUB ? 200 : 1200, name);
    await page.screenshot({ path: path.join(OUT, name) });
    const png = await page.evaluate(() => { try { return window.__map.getCanvas().toDataURL("image/png"); } catch (e) { return null; } }).catch(() => null);
    if (png) fs.writeFileSync(path.join(OUT, name.replace(/\.png$/, "-canvas.png")), Buffer.from(png.split(",")[1], "base64"));
  }
  const state = () => page.evaluate(() => window.gpsMaps.getState());
  const evalq = (fn, arg) => page.evaluate(fn, arg);

  async function searchFor(q, typeDelay, logRe) {
    await page.fill("#searchInput", "");
    await page.click("#searchInput");
    const before = searchRequests.length, m0 = logs.length;
    if (typeDelay) await page.type("#searchInput", q, { delay: typeDelay });
    else await page.fill("#searchInput", q);
    const esc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await waitLog(logRe || new RegExp('GPSMAPS search (local|online) "' + esc + '"'), 30000, m0).catch(() => null);
    await page.waitForFunction(() => document.querySelectorAll("#searchResults li").length > 0 &&
      !document.getElementById("searchResults").classList.contains("hidden"), null, { timeout: 20000 });
    await page.waitForTimeout(300);
    const items = await page.$$eval("#searchResults li", (lis) => lis.map((l) => ({
      text: l.textContent, name: (l.querySelector(".r-name") || {}).textContent, dist: l.getAttribute("data-dist"),
      tier: l.getAttribute("data-tier"), w: +(l.getAttribute("data-w") || 1), lat: +l.getAttribute("data-lat"), lon: +l.getAttribute("data-lon"),
      src: l.getAttribute("data-src"), cls: l.className, distLabel: (l.querySelector(".r-dist") || {}).textContent })));
    return { items: items.filter((i) => i.dist != null), all: items, requests: searchRequests.slice(before),
      note: items.filter((i) => /r-empty/.test(i.cls)).map((i) => i.text).join(" | ") };
  }
  function sortedByTierThenDist(items) {
    for (let i = 1; i < items.length; i++) {
      const a = items[i - 1], b = items[i];
      // same tier: nearest first, distance weighted (longer names / minor features count as farther)
      if (+a.tier > +b.tier || (+a.tier === +b.tier && a.dist * a.w > b.dist * b.w + 1)) return false;
    }
    return true;
  }
  const inArea = (it) => it.lon >= AREA[0] && it.lon <= AREA[2] && it.lat >= AREA[1] && it.lat <= AREA[3];

  let failed = false;
  let mark = 0;
  try {
    // ---------- start ----------
    const tStart = Date.now();
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("body.map-ready", { timeout: 60000 });
    check("map loaded", true, ((await waitLog(/GPSMAPS map loaded/, 5000, 0).catch(() => "")) || "") + " in " + (Date.now() - tStart) + " ms");
    const engine = logs.find((l) => /GPSMAPS engine=/.test(l)) || "";
    console.log("   " + engine.slice(0, 160));

    await page.waitForFunction(() => window.gpsMaps && window.gpsMaps.getState().myLoc && window.gpsMaps.getState().myLoc.source !== "cache", null, { timeout: 20000 });
    let st = await state();
    const puckOk = await evalq(() => !!document.querySelector(".puck .puck-dot"));
    check("blue location dot", puckOk && st.shown && Math.abs(st.shown.lat - HERE.latitude) < 1e-5 && Math.abs(st.myLoc.lat - HERE.latitude) < 1e-6,
      JSON.stringify({ lat: st.myLoc.lat, lon: st.myLoc.lon, acc: st.myLoc.acc, follow: st.follow }));
    check("GPS watch running (high accuracy at start)", st.watch.id != null && st.watch.high === true, JSON.stringify(st.watch));
    await waitLog(/GPSMAPS graph loaded/, 60000, 0).then((l) => check("road graph loaded", true, l), (e) => check("road graph loaded", false, e.message));
    await shot("01-map-location.png");

    // ---------- install menu item ----------
    if (browserType === pw.chromium) {
      await evalq(() => {
        const e = new Event("beforeinstallprompt", { cancelable: true });
        e.prompt = () => { window.__prompted = (window.__prompted || 0) + 1; return Promise.resolve(); };
        e.userChoice = Promise.resolve({ outcome: "accepted", platform: "web" });
        window.dispatchEvent(e);
      });
    }
    await page.click("#menuBtn");
    await page.waitForTimeout(400);
    const menu = await evalq(() => {
      const it = document.getElementById("miInstall");
      return { visible: !!(it && it.offsetParent), afterSettings: !!(it && it.previousElementSibling && it.previousElementSibling.id === "miSettings"),
        text: it && it.textContent };
    });
    check("install item in menu directly under Settings", menu.visible && menu.afterSettings, JSON.stringify(menu));
    await shot("02-menu-install.png", true);
    mark = logs.length;
    await page.click("#miInstall");
    if (browserType === pw.chromium) {
      const l = await waitLog(/GPSMAPS install prompt: /, 5000, mark).catch((e) => e.message);
      const prompted = await evalq(() => window.__prompted || 0);
      check("install uses beforeinstallprompt (Android/Chrome)", prompted === 1 && /accepted/.test(l), l + ", prompt() calls: " + prompted);
    } else {
      await page.waitForSelector("#installDlg:not(.hidden)", { timeout: 5000 });
      await page.waitForTimeout(400); // drawer slide-out
      const txt = await page.textContent("#installIOS");
      const vis = await evalq(() => !!document.getElementById("installIOS").offsetParent);
      check("install shows iPhone instructions (Share > Add to Home Screen)", vis && /Share/.test(txt) && /Add to Home Screen/.test(txt), txt.replace(/\s+/g, " ").trim().slice(0, 120));
      await shot("02b-install-ios.png", true);
      await page.click("#installClose");
    }

    // ---------- privacy: nothing is sent to a geocoder unless needed ----------
    check("no online search request on load", searchRequests.length === 0, searchRequests.join(" "));
    await page.click("#searchInput");
    await page.type("#searchInput", "W", { delay: 50 });
    await page.fill("#searchInput", "");
    await page.waitForTimeout(1200);
    const box0 = await page.locator("#map").boundingBox();
    await page.mouse.move(box0.x + box0.width / 2, box0.y + box0.height * 0.7);
    await page.mouse.down();
    await page.mouse.move(box0.x + box0.width / 2 - 120, box0.y + box0.height * 0.7 - 80, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(1500);
    check("no online search request for empty input or map pan", searchRequests.length === 0, searchRequests.join(" "));
    await waitLog(/GPSMAPS search index loaded/, 30000, 0).then((l) => check("local search index loaded (lazily, on first search)", true, l),
      (e) => check("local search index loaded (lazily, on first search)", false, e.message));

    // ---------- search: a place, from the local index ----------
    let sr = await searchFor("Millennium Park");
    check("place search: local results, all in the Chicago area, no online request",
      sr.items.length > 0 && sr.items.every(inArea) && sr.items.every((i) => i.src === "local") && sr.requests.length === 0,
      sr.items.length + " results: " + sr.items.slice(0, 4).map((i) => i.name + " " + i.distLabel).join(" | ") + "; online requests: " + sr.requests.length);
    check("place search: best match first, then nearest first, distance shown",
      /^millennium park$/i.test(sr.items[0] && sr.items[0].name) && sortedByTierThenDist(sr.items) && sr.items.every((i) => /\d/.test(i.distLabel || "")),
      sr.items.slice(0, 5).map((i) => "t" + i.tier + " " + i.dist + "m").join(", "));
    check("'Search online' row offered for word queries", sr.all.some((i) => /r-online/.test(i.cls)), "");
    await shot("03-search-place.png", true);

    // ---------- search: a chain, typed character by character ----------
    sr = await searchFor("Walgreens", 90);
    check("chain search: typed letter by letter, local only, zero online requests", sr.requests.length === 0, sr.requests.length + " online requests for 9 keystrokes");
    check("chain search: several branches, all in Chicago", sr.items.length >= 2 && sr.items.every(inArea) && sr.items.filter((i) => /walgreens/i.test(i.name)).length >= 2,
      sr.items.length + " results: " + sr.items.slice(0, 5).map((i) => i.name + " " + i.distLabel).join(" | "));
    const dists = sr.items.filter((i) => i.tier === "0").map((i) => +i.dist);
    check("chain search: closest first", dists.length >= 2 && dists.every((d, i) => !i || d >= dists[i - 1]) && dists[0] < 5000,
      dists.slice(0, 8).join(", ") + " m");
    await shot("04-search-chain.png", true);

    // ---------- addresses: local only, never online ----------
    for (const [q, re] of [["233 S Wacker Dr", /^233 S(outh)? Wacker Dr/i], ["1060 W Addison", /^1060 W(est)? Addison/i]]) {
      sr = await searchFor(q);
      check("address \"" + q + "\" resolves locally, zero online requests", sr.items.length && re.test(sr.items[0].name) && sr.items[0].src === "local" && sr.requests.length === 0,
        sr.items.slice(0, 3).map((i) => i.name + " (" + i.distLabel + ")").join(" | ") + "; online requests: " + sr.requests.length);
    }
    await shot("04b-search-address.png", true);
    sr = await searchFor("99999 Nowhere Blvd", 0, /GPSMAPS search local "99999 Nowhere Blvd"/);
    await page.waitForTimeout(1200);
    check("unknown address: 'Address not found in Chicago data', nothing sent online", /Address not found in Chicago data/.test(sr.note) && searchRequests.length === 0,
      sr.note + "; total online requests so far: " + searchRequests.length);

    // ---------- a word the local data does not know: exactly one online request, coarse position ----------
    const junk = "Qwzxkvbnm";
    sr = await searchFor(junk, 0, new RegExp('GPSMAPS search online "' + junk + '"'));
    await page.waitForTimeout(1500);
    const onl = searchRequests.slice();
    const ou = onl[0] ? new URL(onl[0]) : null;
    const dec = (v) => (String(v).split(".")[1] || "").length;
    const params = ou ? Array.from(ou.searchParams.keys()) : [];
    check("unknown word: exactly one online request, only the words + fixed Chicago box, no location",
      onl.length === 1 && ou && ou.searchParams.get("q") === junk && ou.searchParams.get("bbox") === AREA.join(",") &&
      !params.some((k) => /^(lat|lon|lng|location_bias_scale|zoom|viewbox_center)$/i.test(k)) &&
      !/41\.9\d|87\.6\d/.test(onl[0].replace(ou.searchParams.get("bbox"), "")),
      onl.map((u) => u.replace(/^.*\?/, "?")).join(" "));
    void dec;
    const onlineCount = searchRequests.length;

    // back to Millennium Park and route to it
    sr = await searchFor("Millennium Park");
    await page.click("#searchResults li[data-dist]");
    await page.waitForSelector("#sheetDir", { timeout: 10000 });
    mark = logs.length;
    await page.click("#sheetDir");
    const q = await waitLog(/GPSMAPS route (ok|failed)/, 60000, mark);
    check("route quiet", /route ok mode=quiet/.test(q), q);
    const steps = await page.$$eval("#stepList li", (lis) => lis.map((l) => l.textContent.trim()));
    check("turn list", steps.length >= 2, steps.length + " steps: " + steps.slice(0, 4).join(" / "));
    const summary = await page.textContent("#sheetBody");
    check("route summary shows time and distance", /min/.test(summary) && /(mi|km|ft|m)\)/.test(summary), summary.slice(0, 80));
    await shot("05-route-quiet.png");
    // the route really is drawn: count route-blue pixels in the map canvas (read back from WebGL)
    const blue = await evalq(() => {
      const c = window.__map.getCanvas(), t = document.createElement("canvas");
      t.width = Math.max(1, c.width >> 2); t.height = Math.max(1, c.height >> 2);
      const x = t.getContext("2d"); x.drawImage(c, 0, 0, t.width, t.height);
      const d = x.getImageData(0, 0, t.width, t.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 160 && d[i] < 110 && d[i + 1] > 70 && d[i + 1] < 170) n++;
      return n;
    }).catch((e) => -1);
    check("route line drawn on the map canvas", blue > 30, blue + " route-coloured pixels (1/4 scale)");
    for (const mode of ["fastest", "bike", "quiet"]) {
      mark = logs.length;
      await page.click('#modes .mode[data-mode="' + mode + '"]');
      const r = await waitLog(/GPSMAPS route (ok|failed)/, 60000, mark);
      check("route " + mode, new RegExp("route ok mode=" + mode).test(r), r);
      if (mode === "bike") await shot("06-route-bike.png");
    }

    // ---------- page hidden -> visible ----------
    await evalq(() => window.__geo.takeover());
    await evalq((h) => window.__geo.push({ lat: h.latitude, lon: h.longitude, acc: 10 }), HERE);
    await page.waitForTimeout(300);
    mark = logs.length;
    await evalq(() => window.__vis.hide());
    await page.waitForTimeout(300);
    let g = await evalq(() => ({ active: window.__geo.active(), saved: localStorage.getItem("gpsmaps.lastloc") }));
    st = await state();
    check("GPS watch stopped while the page is hidden", g.active === 0 && st.watch.id == null, "active watches=" + g.active);
    check("last position saved for the next start", !!g.saved && Math.abs(JSON.parse(g.saved).lat - HERE.latitude) < 1e-4, g.saved);
    const fresh = { lat: 41.9105, lon: -87.6745, acc: 6 };
    await evalq((f) => window.__geo.setLast(f), fresh);
    const tVis = Date.now();
    await evalq(() => window.__vis.show());
    const okFresh = await page.waitForFunction((f) => {
      const s = window.gpsMaps.getState();
      return s.myLoc && Math.abs(s.myLoc.lat - f.lat) < 1e-6 && s.shown && Math.abs(s.shown.lat - f.lat) < 1e-6;
    }, fresh, { timeout: 5000 }).then(() => true, () => false);
    const dtVis = Date.now() - tVis;
    const resumeLog = await waitLog(/GPSMAPS resume fix after/, 2000, mark).catch(() => "");
    g = await evalq(() => ({ active: window.__geo.active(), gcp: window.__geo.gcpCalls }));
    check("visible again: fresh position shown within 1.5 s", okFresh && dtVis < 1500, dtVis + " ms; " + resumeLog);
    check("visible again: GPS watch restarted", g.active === 1 && g.gcp >= 1, JSON.stringify(g));
    check("map not re-initialised on resume", logs.filter((l) => /GPSMAPS map loaded/.test(l)).length === 1 &&
      logs.filter((l) => /GPSMAPS engine=/.test(l)).length === 1, "one map load");

    // ---------- navigation ----------
    // start where the route starts (we are standing at the old position)
    await evalq((h) => window.__geo.push({ lat: h.latitude, lon: h.longitude, acc: 8 }), HERE);
    await page.waitForTimeout(300);
    let coords = await evalq(() => window.gpsMaps.routeCoords());
    mark = logs.length;
    await page.click("#startNav");
    await waitLog(/GPSMAPS nav start/, 5000, mark);
    st = await state();
    const bannerVis = await evalq(() => !document.getElementById("navBanner").classList.contains("hidden") && !!document.getElementById("nbText").textContent);
    check("navigation started (banner, following)", st.nav.active && st.follow && bannerVis, JSON.stringify(st.nav));
    let total = lineLength(coords);
    let ts = Date.now();
    const walkTo = Math.min(total - 150, 900);
    const walk = sample(coords, 5, walkTo, 4.2); // 1.4 m/s, one fix every 3 s
    const remainings = [], stepsSeen = [];
    let camOk = 0, camChecks = 0;
    for (let i = 0; i < walk.length; i += 25) {
      const chunk = walk.slice(i, i + 25).map((w) => ({ lat: w.p[1], lon: w.p[0], acc: 6, speed: 1.4, heading: w.heading, ts: (ts += 3000) }));
      await evalq((c) => window.__geo.pushSeq(c, 20), chunk);
      await page.waitForTimeout(1100); // let the last animation finish
      st = await state();
      const c = await evalq(() => { const m = window.__map; return { c: m.getCenter(), z: m.getZoom(), b: m.getBearing() }; });
      const last = chunk[chunk.length - 1];
      const d = distM([c.c.lng, c.c.lat], [last.lon, last.lat]);
      camChecks++; if (d < 12) camOk++;
      remainings.push(Math.round(st.nav.remaining)); stepsSeen.push(st.nav.step);
      if (i === 0) await shot("07-nav-walking-start.png", true);
    }
    const c1 = await evalq(() => ({ z: window.__map.getZoom(), p: window.__map.getPitch() }));
    check("walking: camera follows the user", camChecks > 0 && camOk === camChecks, camOk + "/" + camChecks + " checks within 12 m, zoom " + c1.z.toFixed(1) + ", pitch " + c1.p.toFixed(0));
    check("walking: walking zoom level", Math.abs(c1.z - 17.5) < 0.3, c1.z.toFixed(2));
    check("walking: remaining distance drops", remainings.length >= 2 && remainings[remainings.length - 1] < remainings[0] - 200 &&
      remainings.every((r, i) => !i || r <= remainings[i - 1] + 5), remainings.join(" > ") + " m");
    check("walking: current step advances past manoeuvres", stepsSeen[stepsSeen.length - 1] > stepsSeen[0] || st.nav.stepCount <= 2,
      "steps " + stepsSeen.join(",") + " of " + st.nav.stepCount);
    const done = await evalq(() => { const d = window.__map.getSource("route-done").serialize().data; return d && d.geometry ? d.geometry.coordinates.length : 0; });
    check("travelled part of the route drawn grey", done >= 2, done + " points");
    const hl = await evalq(() => { const li = document.querySelector("#navSteps li.current"); return li ? +li.getAttribute("data-step") : -1; });
    check("current step highlighted in the step list", hl === st.nav.step, "highlighted " + hl + ", step " + st.nav.step);
    await shot("08-nav-walking.png", true);

    // user pans the map: following stops, Re-center brings it back
    const box = await page.locator("#map").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height * 0.6 + 60, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const panned = await evalq(() => ({ follow: window.gpsMaps.getState().follow, btn: !document.getElementById("recenterBtn").classList.contains("hidden") }));
    await shot("09-nav-panned.png", true);
    await page.click("#recenterBtn");
    await page.waitForTimeout(700);
    const re = await evalq(() => window.gpsMaps.getState().follow);
    check("panning stops following; Re-center resumes", !panned.follow && panned.btn && re, JSON.stringify(panned) + " -> follow " + re);

    // off the route: walk 100 m sideways
    const lastW = walk[walk.length - 1];
    const side = (lastW.heading + 90) % 360;
    const offPts = [15, 35, 55, 75, 95, 100, 100].map((m) => { const p = offset(lastW.p, side, m); return { lat: p[1], lon: p[0], acc: 6, speed: 1.4, heading: side, ts: (ts += 2500) }; });
    mark = logs.length;
    await evalq((c) => window.__geo.pushSeq(c, 60), offPts);
    const rr = await waitLog(/GPSMAPS nav reroute (ok|failed)/, 30000, mark).catch((e) => e.message);
    const offLog = logs.slice(mark).find((l) => /nav off route/.test(l)) || "";
    st = await state();
    coords = await evalq(() => window.gpsMaps.routeCoords());
    const offEnd = [offPts[offPts.length - 1].lon, offPts[offPts.length - 1].lat];
    check("off route > 35 m for a few seconds: automatic reroute", /reroute ok/.test(rr) && st.nav.reroutes >= 1 && distM(coords[0], offEnd) < 60,
      offLog + " / " + rr + " / new start " + Math.round(distM(coords[0], offEnd)) + " m from you");
    await page.waitForTimeout(800);
    await shot("10-nav-rerouted.png", true);

    // driving speed along the new route to the end
    total = lineLength(coords);
    const drive = sample(coords, 3, total + 1, 13); // 13 m/s, one fix per second
    drive.push({ p: coords[coords.length - 1], heading: drive.length ? drive[drive.length - 1].heading : 0 });
    let zDrive = null, camDrive = null, arrived = false, drivePushed = 0, lastPushed = null;
    mark = logs.length;
    for (let i = 0; i < drive.length && !arrived; i += 30) {
      const chunk = drive.slice(i, i + 30).map((w) => ({ lat: w.p[1], lon: w.p[0], acc: 5, speed: 13, heading: w.heading, ts: (ts += 1000) }));
      await evalq((c) => window.__geo.pushSeq(c, 20), chunk);
      drivePushed += chunk.length;
      lastPushed = [chunk[chunk.length - 1].lon, chunk[chunk.length - 1].lat];
      st = await state();
      arrived = st.nav.arrived;
      if (zDrive == null && i >= 60 && !arrived) {
        await page.waitForTimeout(1100);
        const c = await evalq(() => ({ c: window.__map.getCenter(), z: window.__map.getZoom() }));
        const last = chunk[chunk.length - 1];
        zDrive = c.z; camDrive = distM([c.c.lng, c.c.lat], [last.lon, last.lat]);
        await shot("11-nav-driving.png", true);
      }
    }
    if (zDrive != null) check("driving: camera follows with a wider view", camDrive < 15 && zDrive <= 16.3, "zoom " + zDrive.toFixed(2) + ", centre " + camDrive.toFixed(1) + " m from the car");
    const arr = await waitLog(/GPSMAPS nav arrived/, 5000, mark).catch((e) => e.message);
    st = await state();
    check("arrival detected, navigation ends", /arrived/.test(arr) && st.nav.arrived && !st.nav.active, arr + " after " + drivePushed + "/" + drive.length + " fixes");
    await page.waitForTimeout(900);
    const cam = await evalq(() => ({ b: window.__map.getBearing(), p: window.__map.getPitch() }));
    check("after arrival: map back to north-up, flat", Math.abs(cam.b) < 1 && Math.abs(cam.p) < 1, JSON.stringify(cam));
    await shot("12-nav-arrived.png", true);
    st = await state();
    check("after navigation: GPS watch keeps running", st.watch.id != null, JSON.stringify(st.watch));

    check("no online search request during routing and navigation", searchRequests.length === onlineCount, (searchRequests.length - onlineCount) + " extra requests");

    // ---------- online fallback switched off: zero requests ----------
    await page.click("#arrDone").catch(() => {});
    await page.click("#menuBtn");
    await page.waitForTimeout(400);
    await page.click("#miPrivacy");
    await page.waitForSelector("#privacyDlg:not(.hidden)");
    const privTxt = await page.textContent("#privacyDlg");
    const privOn = await evalq(() => document.getElementById("privOnline").checked);
    await page.waitForTimeout(300);
    await shot("13a-privacy.png", true);
    await page.click("#privOnline");
    await page.click("#privClose");
    check("Privacy section explains what is sent where; online fallback on by default", privOn && /No location is sent/.test(privTxt) && /OpenFreeMap/.test(privTxt) && /never/i.test(privTxt), privTxt.replace(/\s+/g, " ").slice(0, 100));
    sr = await searchFor("Zzqxwvutk", 0, /GPSMAPS search local "Zzqxwvutk"/);
    await page.waitForTimeout(1500);
    sr = await searchFor("Walgreens");
    await page.waitForTimeout(500);
    check("online fallback off: zero online requests, local search still works", searchRequests.length === onlineCount && sr.items.length > 0 && !sr.all.some((i) => /r-online/.test(i.cls)),
      (searchRequests.length - onlineCount) + " extra requests; " + sr.items.length + " local results");
    await evalq(() => localStorage.setItem("gpsmaps.onlineSearch", "1"));

    // ---------- reload: last known position at once, before any GPS fix ----------
    await evalq(() => sessionStorage.setItem("geoShim", JSON.stringify({ mode: "fake", silent: true })));
    const far = process.env.FAR_ROUTE || "41.9088,-87.6776;41.7943,-87.5966;quiet";
    mark = logs.length;
    await page.goto(BASE + "#route=" + far, { waitUntil: "domcontentloaded" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("body.map-ready", { timeout: 60000 });
    const cached = await page.waitForFunction(() => { const s = window.gpsMaps.getState(); return s.myLoc && s.myLoc.source === "cache" ? s.myLoc : null; }, null, { timeout: 5000 })
      .then((h) => h.jsonValue(), () => null);
    const staleDot = await evalq(() => !!document.querySelector(".puck.stale"));
    check("after reload: last known position shown at once (grey until a fix)", cached && staleDot && lastPushed && distM([cached.lon, cached.lat], lastPushed) < 300,
      cached ? cached.lat.toFixed(5) + "," + cached.lon.toFixed(5) + " stale=" + staleDot : "none");
    const l = await waitLog(/GPSMAPS route (ok|failed)/, 90000, mark);
    check("route from #route= link", /route ok/.test(l), l);
    await shot("13-route-link.png");
    await evalq(() => sessionStorage.removeItem("geoShim"));
  } catch (e) {
    failed = true;
    check("scenario completed", false, e.stack || e.message);
    await page.screenshot({ path: path.join(OUT, "99-failure.png") }).catch(() => {});
  }

  // ---------- manifest, service worker, offline start (Chromium, modern engine) ----------
  if (browserType === pw.chromium && !LEGACY && process.env.SKIP_SW !== "1") {
    const ctx2 = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
      serviceWorkers: "allow", geolocation: HERE, permissions: ["geolocation"] });
    if (STUB) await stub(ctx2);
    const p2 = await ctx2.newPage();
    const swErrors = [];
    p2.on("pageerror", (e) => swErrors.push(e.message));
    try {
      const mUrl = new URL("manifest.webmanifest", BASE).href;
      const mres = await ctx2.request.get(mUrl);
      const m = await mres.json();
      const pngSize = (buf) => buf.length > 24 && buf.readUInt32BE(12) === 0x49484452 ? buf.readUInt32BE(16) + "x" + buf.readUInt32BE(20) : "?";
      const iconInfo = [];
      for (const ic of m.icons || []) {
        const r = await ctx2.request.get(new URL(ic.src, mUrl).href);
        const b = await r.body();
        iconInfo.push({ src: ic.src, purpose: ic.purpose || "any", sizes: ic.sizes, ok: r.ok(), real: /png/.test(ic.type) ? pngSize(b) : "svg" });
      }
      const has = (size, purpose) => iconInfo.some((i) => i.ok && i.sizes === size && i.real === size && i.purpose.split(" ").indexOf(purpose) >= 0);
      const scopeUrl = new URL(m.scope || ".", mUrl).href, startUrl = new URL(m.start_url, mUrl).href;
      check("manifest: installable fields", m.name && m.short_name && m.display === "standalone" && m.theme_color && m.background_color &&
        startUrl.startsWith(scopeUrl) && scopeUrl === new URL(".", BASE).href.replace(/\?.*$/, ""),
        JSON.stringify({ name: m.name, display: m.display, start: startUrl, scope: scopeUrl, theme: m.theme_color }));
      check("manifest: icons 192 + 512, any + maskable", has("192x192", "any") && has("512x512", "any") && has("192x192", "maskable") && has("512x512", "maskable"),
        iconInfo.map((i) => i.src + " " + i.real + " " + i.purpose + (i.ok ? "" : " MISSING")).join(", "));
      await p2.goto(BASE, { waitUntil: "domcontentloaded" });
      const head = await p2.evaluate(() => ({
        manifest: !!document.querySelector('link[rel="manifest"]'),
        apple: (document.querySelector('link[rel="apple-touch-icon"]') || {}).href || "",
        capable: (document.querySelector('meta[name="apple-mobile-web-app-capable"]') || {}).content,
        viewport: (document.querySelector('meta[name="viewport"]') || {}).content
      }));
      const appleRes = head.apple ? await ctx2.request.get(head.apple) : null;
      check("iPhone meta: apple-touch-icon, web-app-capable, viewport-fit=cover", head.manifest && appleRes && appleRes.ok() && head.capable === "yes" && /viewport-fit=cover/.test(head.viewport), JSON.stringify(head));
      const swState = await p2.evaluate(() => Promise.race([
        navigator.serviceWorker.ready.then((r) => (r.active ? r.active.state : "none") + " scope=" + r.scope),
        new Promise((res) => setTimeout(() => res("timeout"), 30000))]));
      await p2.reload({ waitUntil: "domcontentloaded" });
      await p2.waitForSelector("body.map-ready", { timeout: 60000 }).catch(() => {});
      const ctl = await p2.evaluate(() => !!navigator.serviceWorker.controller);
      const keys = await p2.evaluate(() => caches.keys());
      check("service worker registered and controlling the page", /activ/.test(swState) && ctl && keys.some((k) => /^gpsmaps-shell-/.test(k)), swState + " controller=" + ctl + " caches=" + keys.join(","));
      await ctx2.setOffline(true);
      const tOff = Date.now();
      await p2.reload({ waitUntil: "domcontentloaded" });
      const offOk = await p2.waitForFunction(() => window.gpsMaps && window.maplibregl && document.getElementById("topbar") &&
        document.getElementById("topbar").offsetParent, null, { timeout: 20000 }).then(() => true, () => false);
      const graphOff = await p2.evaluate(() => fetch("data/chicago-graph.gmg").then((r) => r.status + " " + r.headers.get("content-length"), (e) => e.message));
      check("offline: app shell starts from the cache", offOk, "in " + (Date.now() - tOff) + " ms; graph offline: " + graphOff);
      await p2.screenshot({ path: path.join(OUT, "14-offline-shell.png") });
      await ctx2.setOffline(false);
      check("service worker test: no page errors", swErrors.length === 0, swErrors.slice(0, 3).join(" | "));
    } catch (e) {
      check("service worker scenario completed", false, e.stack || e.message);
    }
    await ctx2.close();
  }

  const realErrors = errors.filter((e) => !/favicon/.test(e));
  check("no console errors", realErrors.length === 0, realErrors.slice(0, 5).join(" || "));
  results.errors = realErrors;
  results.logs = logs;
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
  await browser.close();
  const bad = results.checks.filter((c) => !c.ok);
  console.log(results.checks.length - bad.length + "/" + results.checks.length + " checks passed (" + results.deviceName + ")");
  if (failed || bad.length) { console.error(bad.length + " check(s) failed"); process.exit(1); }
  console.log("E2E OK");
})();
