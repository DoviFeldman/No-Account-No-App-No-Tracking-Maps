// Search quality benchmark: runs ~60 realistic Chicago queries through the LOCAL index
// (web/search-worker.js + data/chicago-search.gms) and through Photon (photon.komoot.io),
// then prints a summary table and writes a Markdown report.
//
//   node search-benchmark.js INDEX.gms [REPORT.md]        (set NO_PHOTON=1 to skip Photon)
//
// Photon is queried from the CI runner only (never from users' phones) with the Chicago
// bbox and the benchmark position as a location bias, i.e. Photon at its best. The app
// itself sends Photon no location at all.
"use strict";
const fs = require("fs");
const path = require("path");
const web = path.join(__dirname, "..", "web");
global.self = global;
global.fflate = require(path.join(web, "vendor", "fflate.min.js"));
require(path.join(web, "search-worker.js"));
const S = global.GPSSearch;

const AREA = [-87.96, 41.62, -87.50, 42.08]; // same box as config.js searchBbox
const POS = {
  loop: { lat: 41.8819, lon: -87.6278, label: "Loop" },
  wicker: { lat: 41.9088, lon: -87.6776, label: "Wicker Park" },
  hyde: { lat: 41.7943, lon: -87.5907, label: "Hyde Park" },
  lakeview: { lat: 41.9400, lon: -87.6530, label: "Lakeview" },
};

// [query, expected street word, house number] — the result must be that number (or the
// nearest existing one within 60) on a street containing the word
const ADDRESSES = [
  ["233 S Wacker Dr", "wacker", 233], ["1060 w addison st", "addison", 1060],
  ["2400 N Lincoln Ave 60614", "lincoln", 2400], ["233 south wacker drive", "wacker", 233],
  ["1060 W Addison", "addison", 1060], ["875 N Michigan Ave", "michigan", 875],
  ["1400 S Lake Shore Dr", "lake", 1400], ["1901 W Madison St", "madison", 1901],
  ["333 N Michigan Ave", "michigan", 333], ["2001 N Clark St", "clark", 2001],
  ["3600 N Halsted St", "halsted", 3600], ["1200 W Harrison St", "harrison", 1200],
  ["4544 N Lincoln Ave", "lincoln", 4544], ["1601 N Milwaukee Ave", "milwaukee", 1601],
  ["6400 N Sheridan Rd", "sheridan", 6400], ["100 W Randolph St", "randolph", 100],
  ["1500 N Damen Ave", "damen", 1500], ["2700 W Division St", "division", 2700],
  ["233 S Wackr Dr", "wacker", 233], ["1060 W Adison St", "addison", 1060],
  ["875 n michgan ave", "michigan", 875], ["3600 N Halsted St 60613", "halsted", 3600],
];
// [query, position, regexp a result name/brand must match]
const CHAINS = [
  ["Walgreens", "wicker", /walgreens/i], ["Walgreens", "hyde", /walgreens/i],
  ["CVS", "loop", /cvs/i], ["CVS", "lakeview", /cvs/i], ["Target", "wicker", /target/i],
  ["Target", "loop", /target/i], ["Jewel-Osco", "lakeview", /jewel/i], ["jewel osco", "hyde", /jewel/i],
  ["Starbucks", "loop", /starbucks/i], ["Starbucks", "hyde", /starbucks/i],
  ["McDonald's", "wicker", /mcdonald/i], ["mcdonalds", "lakeview", /mcdonald/i],
  ["Home Depot", "loop", /home depot/i], ["Whole Foods", "wicker", /whole foods/i],
  ["Mariano's", "lakeview", /mariano/i], ["Dunkin", "loop", /dunkin/i],
  ["Trader Joe's", "wicker", /trader joe/i], ["Chipotle", "hyde", /chipotle/i],
  ["7-Eleven", "loop", /7.?eleven/i], ["Aldi", "wicker", /aldi/i], ["walgrens", "lakeview", /walgreens/i],
];
// [query, lat, lon, tolerance m]
const PLACES = [
  ["Millennium Park", 41.8826, -87.6226, 600], ["Navy Pier", 41.8917, -87.6086, 700],
  ["Wrigley Field", 41.9484, -87.6553, 400], ["O'Hare", 41.9786, -87.9048, 3500],
  ["Willis Tower", 41.8789, -87.6359, 300], ["Midway Airport", 41.7868, -87.7522, 2500],
  ["Lincoln Park Zoo", 41.9211, -87.6340, 600], ["Art Institute of Chicago", 41.8796, -87.6237, 300],
  ["Field Museum", 41.8663, -87.6170, 400], ["Shedd Aquarium", 41.8676, -87.6140, 400],
  ["Museum of Science and Industry", 41.7906, -87.5831, 500], ["Soldier Field", 41.8623, -87.6167, 500],
  ["Union Station", 41.8786, -87.6403, 400], ["United Center", 41.8807, -87.6742, 400],
  ["Garfield Park Conservatory", 41.8863, -87.7173, 400], ["millenium park", 41.8826, -87.6226, 600],
  ["wrigley feild", 41.9484, -87.6553, 400], ["navy peir", 41.8917, -87.6086, 700],
  ["Clark and Division", 41.9036, -87.6313, 150], ["State and Madison", 41.8820, -87.6278, 150],
  ["Belmont & Sheffield", 41.9397, -87.6538, 150], ["Halsted and Fullerton", 41.9254, -87.6487, 150],
  ["Michigan Ave and Chicago Ave", 41.8968, -87.6244, 150], ["North Ave & Damen", 41.9104, -87.6776, 150],
];

function dist(a, b) {
  const x = (b.lon - a.lon) * Math.cos((a.lat + b.lat) / 2 * Math.PI / 180), y = b.lat - a.lat;
  return Math.sqrt(x * x + y * y) * 111195;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function photon(q, o) {
  if (process.env.NO_PHOTON === "1") return { items: null, ms: 0 };
  const url = "https://photon.komoot.io/api/?limit=15&lang=en&bbox=" + AREA.join(",") +
    "&lat=" + o.lat + "&lon=" + o.lon + "&q=" + encodeURIComponent(q);
  const t0 = Date.now();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "gps-maps-search-benchmark (CI)" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      const items = (j.features || []).map((f) => {
        const p = f.properties || {};
        return { name: p.name || [p.housenumber, p.street].filter(Boolean).join(" "), hn: p.housenumber || "",
          street: p.street || "", lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
          brand: "", osm: (p.osm_key || "") + "=" + (p.osm_value || "") };
      });
      items.forEach((it) => { it.dist = dist(o, it); });
      return { items, ms: Date.now() - t0 };
    } catch (e) {
      await sleep(1500);
      if (attempt === 2) return { items: null, ms: Date.now() - t0, error: String(e.message || e) };
    }
  }
}

function local(q, o) {
  const t0 = process.hrtime.bigint();
  const r = S.search(q, o, 20);
  return { items: r.items, ms: Number(process.hrtime.bigint() - t0) / 1e6, addressLike: r.addressLike };
}

const words = (s) => String(s || "").toLowerCase().replace(/['’.]/g, "");
function addrOk(it, word, hn) {
  if (!it) return false;
  const m = /^(\d+)/.exec(it.name) || (it.hn ? [0, it.hn] : null);
  const street = words(it.hn ? it.street : it.name);
  return !!m && Math.abs(+m[1] - hn) <= 60 && street.indexOf(word) >= 0;
}

(async () => {
  const buf = fs.readFileSync(process.argv[2]);
  const st = S.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const rows = [];
  const tally = { addr: { n: 0, l: 0, p: 0, agree: 0, both: 0 }, chain: { n: 0, l: 0, p: 0, near: 0, cmp: 0 },
    place: { n: 0, l: 0, p: 0 }, lms: [], pms: [] };
  const fmt = (m) => (m == null || !isFinite(m) ? "-" : Math.round(m) + " m");

  for (const [q, word, hn] of ADDRESSES) {
    const o = POS.loop, L = local(q, o), P = await photon(q, o);
    const lt = L.items[0], pt = P.items && P.items.find((x) => x.hn);
    const lok = addrOk(lt, word, hn), pok = addrOk(pt, word, hn);
    const agree = lt && pt ? dist(lt, pt) : null;
    tally.addr.n++; if (lok) tally.addr.l++; if (pok) tally.addr.p++;
    if (lok && pok) { tally.addr.both++; if (agree < 150) tally.addr.agree++; }
    tally.lms.push(L.ms); if (P.items) tally.pms.push(P.ms);
    rows.push(["address", q, "Loop", lok ? "yes" : "NO", lt ? lt.name : "-", P.items ? (pok ? "yes" : "NO") : "n/a",
      pt ? pt.name : "-", fmt(agree), L.ms.toFixed(1), P.items ? P.ms : "-"]);
    if (process.env.NO_PHOTON !== "1") await sleep(1100);
  }
  for (const [q, pos, re] of CHAINS) {
    const o = POS[pos], L = local(q, o), P = await photon(q, o);
    const lm = L.items.filter((x) => re.test(x.name) || re.test(x.sub || ""));
    const pm = P.items ? P.items.filter((x) => re.test(x.name)) : null;
    const lok = !!L.items[0] && (re.test(L.items[0].name) || re.test(L.items[0].sub || ""));
    const pok = !!(P.items && P.items[0] && re.test(P.items[0].name));
    const ld = lm.length ? lm[0].dist : null, pd = pm && pm.length ? Math.min(...pm.map((x) => x.dist)) : null;
    tally.chain.n++; if (lok) tally.chain.l++; if (pok) tally.chain.p++;
    if (lok && pd != null) { tally.chain.cmp++; if (ld <= pd + 100) tally.chain.near++; }
    tally.lms.push(L.ms); if (P.items) tally.pms.push(P.ms);
    rows.push(["chain", q, POS[pos].label, lok ? "yes (" + lm.length + ")" : "NO", "nearest " + fmt(ld),
      P.items ? (pok ? "yes (" + pm.length + ")" : "NO") : "n/a", "nearest " + fmt(pd),
      ld != null && pd != null ? (ld <= pd + 100 ? "local nearer/equal" : "Photon nearer") : "-",
      L.ms.toFixed(1), P.items ? P.ms : "-"]);
    if (process.env.NO_PHOTON !== "1") await sleep(1100);
  }
  for (const [q, lat, lon, tol] of PLACES) {
    const o = POS.wicker, L = local(q, o), P = await photon(q, o), truth = { lat, lon };
    const lt = L.items[0], pt = P.items && P.items[0];
    const le = lt ? dist(lt, truth) : null, pe = pt ? dist(pt, truth) : null;
    const lok = le != null && le <= tol, pok = pe != null && pe <= tol;
    tally.place.n++; if (lok) tally.place.l++; if (pok) tally.place.p++;
    tally.lms.push(L.ms); if (P.items) tally.pms.push(P.ms);
    rows.push(["place", q, "Wicker Park", lok ? "yes" : "NO", lt ? lt.name + " (" + fmt(le) + " off)" : "-",
      P.items ? (pok ? "yes" : "NO") : "n/a", pt ? pt.name + " (" + fmt(pe) + " off)" : "-",
      lt && pt ? fmt(dist(lt, pt)) : "-", L.ms.toFixed(1), P.items ? P.ms : "-"]);
    if (process.env.NO_PHOTON !== "1") await sleep(1100);
  }

  const med = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const pct = (a, n) => n ? a + "/" + n + " (" + Math.round(100 * a / n) + "%)" : "-";
  const t = tally, noP = !t.pms.length;
  const summary = [
    ["Addresses (right number on right street)", pct(t.addr.l, t.addr.n), noP ? "n/a" : pct(t.addr.p, t.addr.n),
      noP ? "-" : t.addr.agree + "/" + t.addr.both + " within 150 m of Photon"],
    ["Chains (top result is the chain)", pct(t.chain.l, t.chain.n), noP ? "n/a" : pct(t.chain.p, t.chain.n),
      noP ? "-" : "local nearest branch as near as Photon's nearest (±100 m): " + t.chain.near + "/" + t.chain.cmp],
    ["Places, landmarks, intersections, typos (top result at the real spot)", pct(t.place.l, t.place.n),
      noP ? "n/a" : pct(t.place.p, t.place.n), ""],
    ["Total", pct(t.addr.l + t.chain.l + t.place.l, t.addr.n + t.chain.n + t.place.n),
      noP ? "n/a" : pct(t.addr.p + t.chain.p + t.place.p, t.addr.n + t.chain.n + t.place.n), ""],
    ["Median latency", med(t.lms).toFixed(1) + " ms (on device, no network)", noP ? "n/a" : med(t.pms) + " ms (network round trip)", ""],
  ];

  console.log("Index: " + (buf.length / 1048576).toFixed(2) + " MB " + JSON.stringify(st));
  console.log("\n=== SEARCH BENCHMARK SUMMARY (local index vs Photon) ===");
  for (const r of summary) console.log(r[0].padEnd(70) + " local " + String(r[1]).padEnd(34) + " photon " + String(r[2]).padEnd(16) + " " + r[3]);
  console.log("\n=== PER QUERY ===");
  for (const r of rows) console.log(r.map((c) => String(c)).join(" | "));

  if (process.argv[3]) {
    const esc = (s) => String(s).replace(/\|/g, "\\|");
    let md = "# Search benchmark: local index vs Photon\n\n";
    md += "Generated by `gps-maps/tests/search-benchmark.js` in CI (" + new Date().toISOString().slice(0, 10) + ").\n\n";
    md += "* **Local**: the in-browser index (`data/chicago-search.gms`, " + (buf.length / 1048576).toFixed(2) + " MB gzip: " +
      st.streets + " streets, " + st.addresses + " addresses, " + st.places + " places, " + st.intersections + " intersections), " +
      "searched exactly as the app does it, with the user position used only on the device.\n";
    md += "* **Photon**: photon.komoot.io queried from the CI runner with the Chicago box *and* the test position as a " +
      "location bias (Photon at its best; the app itself never sends Photon a location).\n";
    md += "* Addresses are searched from the Loop, places from Wicker Park, chains from the position listed.\n\n";
    md += "## Summary\n\n| Category | Local | Photon | Notes |\n|---|---|---|---|\n";
    for (const r of summary) md += "| " + r.map(esc).join(" | ") + " |\n";
    md += "\n## Per query\n\n| Type | Query | From | Local found | Local top | Photon found | Photon top | Local↔Photon | Local ms | Photon ms |\n";
    md += "|---|---|---|---|---|---|---|---|---|---|\n";
    for (const r of rows) md += "| " + r.map(esc).join(" | ") + " |\n";
    fs.writeFileSync(process.argv[3], md);
    console.log("\nwrote " + process.argv[3]);
  }
})();
