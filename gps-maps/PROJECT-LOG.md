# No-Google Maps: project log

Plain-language notes on what we started with, what you found, what we changed, and what's in progress.

Live site: https://dovifeldman.github.io/No-Account-No-App-No-Tracking-Maps/ (this repo). It first ran from DoviFeldman/Claude-Duet at https://dovifeldman.github.io/Claude-Duet/, where it still is.

---

## 1. What we started with

- **Goal:** a no-Google map that looks like Google Maps, gives accurate GPS and has its own router that picks quiet, straight routes. Self-hosted, simple, no account, no tracking.
- **First version (v0.1):**
  - **Map:** a website on GitHub Pages using free OpenStreetMap maps from OpenFreeMap. No Google.
  - **Location:** your phone's GPS chip only. No Google location service.
  - **Directions:** the whole Chicago road network (about 5 MB) downloads into the browser, and routes are calculated on your phone. Three modes:
    - **Quiet & straight:** avoids big roads, traffic lights and extra turns.
    - **Fastest.**
    - **Bike.**
  - **Search:** went to Photon, a free search service run by Komoot that uses OpenStreetMap data. OpenStreetMap's own search (Nominatim) was the backup.
  - **Android app (APK):** wraps the same website, with a home-screen GPS widget.
  - **Testing:** automatic browser tests, plus an Android 9 emulator for the app.

## 2. What you found when testing

| # | What you found | Cause |
|---|---|---|
| 1 | "GitHub Pages doesn't work" | The link I gave you was lowercase (`/claude-duet/`). GitHub needs the exact repo name, `/Claude-Duet/`. The site itself was working and had passed every test. |
| 2 | Search suggested random places, not Chicago | Search used your location only as a hint, not a limit, so places worldwide could show up. |
| 3 | Searching a store didn't show the closest one first | Results weren't sorted by distance from you. |
| 4 | After pressing Directions and walking, the map stayed on the route line and didn't follow you | There was no real navigation mode, just a route drawn on the map. Your blue dot moved fine. |
| 5 | You wanted a very fast location fix after turning the screen back on | The site didn't do anything special when you returned. It waited for normal GPS updates. |
| 6 | You wanted good battery use | GPS kept running while the page was hidden. |
| 7 | You wanted a PWA install button under Settings, and iPhone support | There was no install button and no iPhone-specific setup. |
| 8 | You asked what Photon is and whether it gets your data | Every search, including full addresses, went to Photon with your location (accurate to about 10 m). Directions never went there. |

## 3. What we learned about privacy

- **Directions:** calculated on your phone. Nobody gets your start, destination or route.
- **GPS position:** stays on your phone.
- **OpenFreeMap (map pictures):** sees which map squares you load, so your rough area, plus your IP address.
- **GitHub Pages:** sees your IP when you open the site, like any website.
- **Photon (the old way):** got your search words, including addresses, plus your exact location.
  - I can't check what Komoot logs. Assume every request is logged with your IP.
  - As far as I know, Komoot was bought by Bending Spoons in 2025.
  - No evidence they sell the data, but we don't trust it.
- **Your decision:** don't rely on Photon. Keep it only as a backup, ideally used with a VPN, and it should never get your address or location.

## 4. What we did in v0.2 (built, tested and live)

**Fixes for what you found**
- **Search:** limited to Chicago, sorted by distance from you, with suggestions as you type. Store names like "Walgreens" list the closest branches first, with distances (for example 0.3 mi, 0.6 mi, 0.8 mi from Wicker Park).
- **Navigation:**
  - The map follows you, with your direction of travel at the top (the compass button switches to north-up).
  - The current turn is shown in a banner and moves forward as you pass it.
  - Remaining time, distance and arrival time update, and the part already travelled greys out.
  - About 35 m off the route for a few seconds gives a new route automatically. You're told when you've arrived.
  - Works at walking and driving speeds. A Re-center button appears if you pan away. The screen stays on while navigating.
- **Screen back on:** your last position shows instantly (grey until fresh), then a fresh GPS fix is requested right away. The map isn't reloaded.
- **Battery:** GPS stops while the page is hidden, high-accuracy GPS is only used while navigating or following you, and the map doesn't redraw while you stand still.
- **PWA:** "Install app / Add to Home Screen" is in the top-left menu, right under Settings.
  - **Android:** one tap opens Chrome's install prompt.
  - **iPhone:** shows the Share → Add to Home Screen steps, because Apple doesn't let websites show an install button.
  - The item hides once the app is installed. The site loads offline after the first visit, and a "new version" bar offers updates.
- **iPhone support:** home-screen icon, full-screen layout that respects the notch and home bar, and every test also runs in Safari's engine.

**Privacy changes for search**
- **Search on your phone:**
  - A Chicago search file (3.8 MB, downloaded the first time you tap the search box, then kept) holds about 540,000 addresses, 10,500 streets, 52,000 intersections and 43,000 places: stores, restaurants, parks, stations and landmarks.
  - Searching happens in your browser. It handles typos ("millenium park", "wrigley feild"), St/Ave/N/S/W/E in any form, ZIP codes and intersections ("Clark and Division").
- **Addresses never go online.** If one isn't found on your phone, the site says "Address not found in Chicago data".
- **Photon only as a last resort:** you typed a word, it isn't an address, and your phone found nothing (or you tap "Search online").
  - Then Photon gets only the words plus the fixed Chicago area, which is the same for everyone.
  - No location goes out, not even rounded. Your phone sorts the results by distance.
- **Never sent to Photon:** nothing on opening the site, moving the map, directions, navigation, or an empty search box. The tests check this.
- **Off switch:** "Online search fallback" in Settings (and in Menu › Privacy). Off means Photon gets zero requests ever.
- **Privacy note** in the menu listing exactly what's sent where.

**Search comparison: our phone search vs Photon** (67 real Chicago searches, full table in `tests/search-benchmark.md`)

| | Phone search | Photon |
|---|---|---|
| Addresses (right number on the right street) | 22 of 22 | 21 of 22 |
| Stores and chains (right chain first) | 21 of 21 | 21 of 21 |
| Closest branch really the closest | 21 of 21 | (reference) |
| Landmarks, intersections, typos (right spot) | 23 of 24 | 17 of 24 |
| **Total** | **66 of 67 (99%)** | **59 of 67 (88%)** |
| Typical time | about 30 ms, no internet | about 120 ms, over the internet |

- Photon was tested at its best (we gave it the test location; the app never does). Our search still came out ahead, mostly on intersections and typos.
- The one miss: "O'Hare" finds the O'Hare neighbourhood rather than the airport terminals. Photon does the same.

**Testing results**
- **Browsers:** desktop Chrome, a Galaxy S24 simulation, an iPhone 15 simulation (Safari's engine) and the older-browser version, all passing: 56, 56, 50 and 50 checks.
- **Navigation:** simulated walks and drives check that the map follows, turns advance, rerouting works and arrival is detected.
- **Other checks:** screen off and back on, GPS stopping while hidden, the install button, offline loading, no errors.
- **Network watch:** every request is recorded. Address, store and landmark searches sent nothing online. A made-up word sent exactly one request to Photon, with no location in it.
- **Live site:** the same tests run again on the real site after each update. The Android app gets the same fixes.

## 5. Known limits

- **Chicago only** for now, both directions and phone search.
- **No tracking with the screen off:** no website can do it, on Android or iPhone. It picks up again the moment the screen comes on.
- **No live traffic data.**
- **First GPS fix outdoors** can take 30 seconds to 2 minutes without Google's help. After that it's fast.

## 6. Later options

- **Run your own Photon on your VPS,** so online search never leaves your server.
- **Run your own map server on your VPS** (the setup already exists in `router/`), so OpenFreeMap doesn't see your area either.
- **Add more cities.**
