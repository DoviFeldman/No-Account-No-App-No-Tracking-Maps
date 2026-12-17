// Default configuration for the web app.
// Values here can be overridden by the Settings dialog (stored in localStorage)
// and, inside the Android app, by the native settings screen.
window.GPSMAPS_CONFIG = {
  // Routing. Empty routerUrl = built-in router: the Chicago road graph below is loaded
  // into the browser and routed in a Web Worker (no server). Set a GraphHopper base URL
  // (e.g. "/api" behind router/nginx.conf) to use a self-hosted server instead.
  routerUrl: "",
  // (gzip inside; not named .gz because the Android build would silently gunzip it)
  graphUrl: "data/chicago-graph.gmg",
  // Local search index (addresses, streets, places; built by CI from the same OSM extract)
  searchIndexUrl: "data/chicago-search.gms",
  // GraphHopper profile (only used with routerUrl)
  profile: "quiet",
  // Online search fallback (only for words the local index does not know; can be switched
  // off in Privacy): Photon (komoot, OpenStreetMap data), Nominatim after Enter. No Google.
  searchUrl: "https://photon.komoot.io/api",
  searchType: "photon",
  fallbackSearchUrl: "https://nominatim.openstreetmap.org/search",
  // Search is limited to this box (W,S,E,N; the area of the Chicago road graph) and results
  // are ranked by distance from you, or from this point when your position is unknown.
  searchBbox: [-87.96, 41.62, -87.50, 42.08],
  biasCenter: [-87.6298, 41.8781],
  // auto | pmtiles | online
  mapSource: "auto",
  // Self-hosted PMTiles extract produced by router/setup.sh (served by nginx with Range support).
  // Empty = skip (the GitHub Pages build has none).
  pmtilesUrl: "",
  // Online map: OpenFreeMap vector tiles (OpenStreetMap data, no API key, no Google)
  onlineStyle: "https://tiles.openfreemap.org/styles/liberty",
  onlineTiles: "https://tiles.openfreemap.org/planet",
  // Initial view before the first GPS fix: Chicago
  center: [-87.6298, 41.8781],
  zoom: 12,
  units: "auto"
};
