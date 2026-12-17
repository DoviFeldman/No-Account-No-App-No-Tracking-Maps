// Node test for web/search-worker.js:  node test_search.js INDEX.gms [--real]
// Loads the local search index and checks addresses, chains and places resolve locally.
"use strict";
const fs = require("fs");
const path = require("path");
const web = path.join(__dirname, "..", "..", "web");
global.self = global;
global.fflate = require(path.join(web, "vendor", "fflate.min.js"));
require(path.join(web, "search-worker.js"));
const S = global.GPSSearch;
const buf = fs.readFileSync(process.argv[2]);
console.log("index", (buf.length / 1048576).toFixed(2), "MB", JSON.stringify(S.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))));
const here = { lon: -87.6776, lat: 41.9088 }; // Wicker Park
let fail = 0;
function t(q, re, opts) {
  const t0 = Date.now();
  const r = S.search(q, here);
  const ms = Date.now() - t0;
  const top = r.items[0];
  const sorted = r.items.every((x, i) => !i || x.tier > r.items[i - 1].tier || x.dist * (x.w || 1) >= r.items[i - 1].dist * (r.items[i - 1].w || 1));
  const ok = top && re.test(top.name) && sorted && (!opts || opts.addr === undefined || r.addressLike === opts.addr) &&
    (!opts || !opts.sub || opts.sub.test(top.sub)) && (!opts || !opts.minN || r.items.filter((x) => re.test(x.name)).length >= opts.minN);
  console.log((ok ? "PASS " : "FAIL ") + JSON.stringify(q) + " (" + ms + " ms, addressLike=" + r.addressLike + "): " +
    r.items.slice(0, 5).map((x) => x.name + " [" + x.sub + "] " + Math.round(x.dist) + "m").join(" | "));
  if (!ok) fail++;
}
t("Walgreens", /^Walgreens$/, { minN: 3, addr: false });
t("walg", /^Walgreens$/);
t("walgrens", /^Walgreens$/);
t("Millennium Park", /^Millennium Park$/, { addr: false, sub: /Park/ });
t("233 S Wacker Dr", /^233 S Wacker Dr$/, { addr: true });
t("233 south wacker drive chicago", /^233 S Wacker Dr$/, { addr: true });
t("1060 W Addison", /^1060 W Addison St$/, { addr: true });
t("Willis Tower", /Willis Tower/);
t("Wrigley Field", /Wrigley Field/);
t("Starbucks", /Starbucks/);
t("West North Avenue", /^West North Avenue$/);
t("Clark and Division", /^N Clark St & W Division St$/);
t("division & clark", /^W Division St & N Clark St$/);
t("233 S Wacker Dr, Chicago, IL 60606", /^233 S Wacker Dr$/, { addr: true });
t("North Ave & Damen", /^W North Ave & N Damen Ave$/);
t("Home Depot", /^The Home Depot$/);
t("Mariano's", /^Mariano's Fresh Market$/);
t("millenium park", /^Millennium Park$/);
t("wrigley feild", /^Wrigley Field$/);
t("233 S Wackr Dr", /^233 S Wacker Dr$/, { addr: true });
const none = S.search("99999 Nowhere Blvd", here);
console.log((none.items.length === 0 && none.addressLike ? "PASS" : "FAIL") + " unknown address -> no results, addressLike: " + JSON.stringify(none).slice(0, 120));
if (!(none.items.length === 0 && none.addressLike)) fail++;
const junk = S.search("xqzzyv", here);
console.log((junk.items.length === 0 && !junk.addressLike ? "PASS" : "FAIL") + " nonsense word -> nothing local");
if (!(junk.items.length === 0 && !junk.addressLike)) fail++;
if (fail) { console.error(fail + " search check(s) failed"); process.exit(1); }
console.log("search OK");
