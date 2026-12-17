# No Account. No App. No Tracking. Maps.

A Google-Maps-style map that runs in your web browser. No account, no app store, no analytics, no Google.
It has GPS location, search and turn-by-turn navigation, and it prefers quiet, straight routes.

**Live site:** https://dovifeldman.github.io/No-Account-No-App-No-Tracking-Maps/
(It goes live once GitHub Pages is switched on; see [Setup](#setup-github-pages). The path must match the repo name's capital letters exactly.)

Coverage right now: **Chicago** (plus Evanston, Oak Park and Cicero).

---

## What it does

- **Map:** OpenStreetMap vector maps (OpenFreeMap), with 3D buildings and a blue location dot with an accuracy circle.
- **Location:** your device's GPS chip through the browser's standard location feature. No Google location service.
- **Search runs on your device:** a 3.8 MB Chicago file downloads the first time you tap the search box. It holds about 540,000 addresses, 10,500 streets, 52,000 intersections and 43,000 places.
  - Results are sorted by distance from you, so "Walgreens" lists the nearest branches first.
  - Handles typos, St/Ave/N/S forms, ZIP codes and intersections like "Clark and Division".
- **Directions run on your device:** a 5 MB Chicago road map downloads once, and routes are calculated in your browser. Three modes:
  - **Quiet & straight** (default): avoids big roads, traffic lights and extra turns.
  - **Fastest.**
  - **Bike:** prefers bike paths and never uses highways.
- **Navigation:**
  - The map follows you with your direction of travel up, and a banner shows the next turn.
  - Remaining time, distance and arrival time update. The road already travelled turns grey.
  - Being about 35 m off the route for a few seconds gives a new route automatically, and it tells you when you've arrived.
  - Works walking or driving.
- **Fast resume:** when you turn the screen back on, your last spot shows instantly and a fresh GPS fix replaces it, usually within a second or two.
- **Battery-friendly:** GPS stops while the page is hidden, high accuracy is only used while navigating or following you, and nothing redraws while you stand still.
- **Install it like an app (PWA):** menu (☰) → *Install app / Add to Home Screen*, right under Settings.
  - **Android:** one tap.
  - **iPhone:** shows the Share → Add to Home Screen steps, because Apple doesn't let websites show an install button.
  - **Offline:** works offline after the first visit, except for map squares you haven't viewed yet.

---

## Privacy: what goes where

The short version: **your location, your route and your addresses never leave your device.** The only outside services are the map-picture server, the website host and, if you allow it, an online search backup that receives only the words you typed.

| What you do | Who gets a request | What they can see |
|---|---|---|
| Open the site | **GitHub Pages** (the host) | Your IP address and that you loaded the site, like any website. |
| Look at the map | **OpenFreeMap** (`tiles.openfreemap.org`) | Your IP address and which map squares you load, so your rough area. |
| Search an address, street, ZIP code or intersection | **Nobody** | Nothing. Searched on your device only. If it isn't found, the site says "Address not found in Chicago data" instead of going online. |
| Search a store, place or landmark that's in the local data | **Nobody** | Nothing. |
| Search a word the local data doesn't have | **Photon** (`photon.komoot.io`), and Nominatim (`nominatim.openstreetmap.org`) only if Photon fails and you press Enter. Only if "Online search fallback" is on. | The typed words, the fixed Chicago map area (the same for every user) and your IP address. **No location, not even rounded.** Results are sorted by distance on your device. |
| Get directions or navigate | **Nobody** | Nothing. Start, destination and route stay on your device. |
| Your GPS position | **Nobody** | Never sent. The last position is saved only in your own browser, for the fast resume. |

**Also true:**
- No accounts, no cookies used for tracking, no analytics, no ads, no Google anything (no Google Maps, Fonts, location service or Play Services).
- Settings and your last position live only in your browser's local storage. Clearing the site's data erases them.
- The site has a **Privacy** screen (menu → Privacy) that lists exactly the above, with the online-search switch.

### What we concluded about Photon

- Photon is a free place-search service run by **Komoot**, a hiking-app company, using OpenStreetMap data. As far as we know Komoot was bought by Bending Spoons in 2025.
- We can't verify what Photon logs or keeps. **Assume every request is logged with your IP address**, as with most free web services. We found no evidence they sell search data, but we chose not to rely on trusting them.
- In the first version, every search, including full addresses, went to Photon along with your location, accurate to about 10 m. That is why search was rebuilt.
- **Now:**
  1. Search runs on your device by default.
  2. Photon is only a last-resort backup for words that aren't found locally.
  3. Photon never gets addresses, house numbers, ZIP codes or any location.
  4. You can switch the backup off: Settings, or Menu → Privacy → *Online search fallback*. With it off, Photon gets **zero** requests.
- With a VPN, Photon only sees an anonymous search word from a VPN address.
- **Automated tests prove these rules.** Every network request the site makes is recorded during the tests. They confirm:
  - Nothing goes to Photon when the site opens, when you move the map, route, navigate or use an empty search box.
  - Address, store and landmark searches send nothing.
  - A made-up word sends exactly one request, containing no location.
  - With the switch off, nothing is sent.

### Is local search as good as Photon?

67 real Chicago searches were run through both. Photon was tested at its best: it got the test location as a hint, which the app never sends it.

| | On your device | Photon |
|---|---|---|
| Addresses | 22/22 | 21/22 |
| Stores and chains (nearest branch) | 21/21 | 21/21 |
| Landmarks, intersections, typos | 23/24 | 17/24 |
| **Total** | **66/67 (99%)** | **59/67 (88%)** |
| Typical speed | ~34 ms, offline | ~121 ms, online |

The full table is in [`gps-maps/tests/search-benchmark.md`](gps-maps/tests/search-benchmark.md). Known misses:
- "O'Hare" finds the neighbourhood rather than the airport. Photon does the same.
- "1400 S Lake Shore Dr" returned 1400 **N** Lake Shore Dr. The benchmark scored this as correct, but the direction is wrong.

### Remaining privacy exposures, and how to remove them

- **Map server:** OpenFreeMap sees your IP and rough area. To remove this, self-host the map file on your own server. The `gps-maps/router/` setup does this with nginx and a PMTiles extract; then set the map source in Settings.
- **Website host:** GitHub sees your IP when the site loads. Once installed as a PWA, the site mostly starts from your device's cache.
- **Online search backup:** switch it off, or later self-host Photon on your own server so searches never leave it.

---

## Limits

- **Chicago only** for now, for both search and directions. Outside Chicago the map still shows, but search and routes won't work.
- **No tracking with the screen off.** No website can do this on Android or iPhone. Tracking resumes the moment the screen comes back on, and the screen stays on while navigating.
- **No live traffic** and no turn-restriction signs.
- **First GPS fix outdoors** can take 30 seconds to 2 minutes without Google's assisted location. After that it's fast.

---

## Setup (GitHub Pages)

1. Go to the repo's **Settings → Pages**.
2. Set **Source** to **GitHub Actions**.
3. Open **Actions → "GPS Maps Pages" → Run workflow** (or push any change under `gps-maps/web/`).

The workflow:
1. Downloads the Chicago OpenStreetMap data and builds the road map and search file.
2. Tests the site in desktop Chrome, a simulated Galaxy phone, a simulated iPhone (Safari's engine) and the older-browser version.
3. Deploys the site, then runs the same tests again on the live site.

## What's in this repo

| Path | What it is |
|---|---|
| `gps-maps/web/` | The website (PWA): map, on-device search (`search-worker.js`), on-device router (`router-worker.js`), service worker, manifest. |
| `gps-maps/graph/` | `build_graph.py` (road map) and `build_search.py` (search file). Both run in CI from the OpenStreetMap extract. |
| `gps-maps/tests/` | Browser tests (`e2e.js`, including the network-request privacy checks) and the Photon comparison (`search-benchmark.js`). |
| `gps-maps/android/` | Optional Android app that wraps the same website, uses only the GPS chip (no Google Play Services) and adds a home-screen GPS widget. |
| `gps-maps/router/` | Optional self-hosted server: GraphHopper with a quiet-roads profile, plus nginx for the site and offline maps. |
| `gps-maps/README.md` | Technical details. |
| `gps-maps/PROJECT-LOG.md` | The story: what we started with, what testing found, and what was changed. |
| `.github/workflows/gps-maps*.yml` | Build, test and deploy for the website and the Android app. |

## Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
- Map tiles: [OpenFreeMap](https://openfreemap.org).
- Map engine: [MapLibre GL JS](https://maplibre.org).
- Optional search backup: [Photon](https://photon.komoot.io) by Komoot.
