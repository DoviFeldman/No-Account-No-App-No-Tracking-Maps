// Node test for web/router-worker.js:  node test_router.js GRAPH.bin.gz [fromLon,fromLat toLon,toLat]
// Loads the graph, routes in all modes and checks the results are sane.
"use strict";
const fs = require("fs");
const path = require("path");
const web = path.join(__dirname, "..", "..", "web");
global.self = global;
global.fflate = require(path.join(web, "vendor", "fflate.min.js"));
require(path.join(web, "router-worker.js"));
const R = global.GPSRouter;

const file = process.argv[2];
const buf = fs.readFileSync(file);
const stats = R.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
console.log("loaded", JSON.stringify(stats));

const parse = (s) => s.split(",").map(Number);
const from = process.argv[3] ? parse(process.argv[3]) : [-87.6905, 41.8550];
const to = process.argv[4] ? parse(process.argv[4]) : [-87.6100, 41.9150];
let fail = 0;
const results = {};
for (const mode of ["quiet", "fastest", "bike"]) {
  try {
    const r = R.route(from, to, mode);
    results[mode] = r;
    const turns = r.instructions.filter((i) => i.sign !== 0 && i.sign !== 4).length;
    console.log(`${mode}: ${(r.distance / 1000).toFixed(2)} km, ${(r.time / 60000).toFixed(1)} min, ` +
      `${r.points.coordinates.length} pts, ${r.instructions.length} instr (${turns} turns), ` +
      `settled ${r.stats.settled} in ${r.stats.ms} ms`);
    r.instructions.forEach((i) => console.log(`   ${i.text}  [${Math.round(i.distance)} m]`));
    const straight = Math.hypot((to[0] - from[0]) * 83000, (to[1] - from[1]) * 111000);
    if (!(r.distance > straight * 0.9 && r.distance < straight * 3)) { console.error("  distance not plausible vs straight line", straight); fail++; }
    const sum = r.instructions.reduce((a, i) => a + i.distance, 0);
    if (Math.abs(sum - r.distance) > 1) { console.error("  instruction distances do not add up", sum, r.distance); fail++; }
  } catch (e) {
    console.error(mode, "FAILED:", e.message); fail++;
  }
}
// outside the area must give a clear error
try { R.route([-90, 40], to, "quiet"); console.error("expected outside-area error"); fail++; }
catch (e) { console.log("outside area ->", e.message); }

if (process.env.OUT_JSON) fs.writeFileSync(process.env.OUT_JSON, JSON.stringify(results));
if (fail) { console.error(fail + " check(s) failed"); process.exit(1); }
console.log("router OK");
