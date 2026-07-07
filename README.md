# ⛰ CragScout

A browser-only prototype for **prospecting cliff and crag candidates in open elevation models**. Draw a box on the map, pick a DEM source, and CragScout fetches the raster, computes slope / relief / curvature / TPI / TRI in a Web Worker, and ranks connected steep-terrain features — spires, escarpments, walls, and "overhang-suspect" zones — as scored markers with elevation profiles.

Everything runs client-side: no server, no build-time secrets, no persistence. API keys are pasted at runtime and held **in memory only**.

---

## Running it

```bash
npm install
npm run dev        # Vite dev server → http://localhost:5173
```

Production build / preview:

```bash
npm run build
npm run preview
```

Type-check (svelte-check, errors only): `npm run check`.

Stack: Svelte 4 + Vite + TypeScript, Leaflet (OSM base), geotiff.js, native `fetch`, Svelte stores, one Web Worker for raster math.

---

## Elevation sources & configuration

Open **API keys** in the header to paste keys. Nothing is stored — refresh clears them.

| Source | Key | Resolution | Coverage | Per-request limit | Best for |
|---|---|---|---|---|---|
| OpenTopography `/globaldem` — NASADEM, SRTMGL1, COP30, AW3D30 | required (free) | 30 m | global (SRTM lineage: 60°N–56°S) | ~450,000 km² | primary prospecting |
| OpenTopography — COP90, SRTMGL3 | required | 90 m | global | ~4,050,000 km² | coarse wide-area recon |
| OpenTopography `/usgsdem` — USGS30m | required | 30 m | United States | ~450,000 km² | US searches (3DEP-derived) |
| AWS Terrain Tiles (Terrarium PNG) | **none** | ~10–90 m (zoom-dependent) | global ±85° | tile-count cap (~150) | keyless quick starts, fallback |
| Custom GeoTIFF URL | none | source-dependent | source-dependent | fetched whole | your own DEM / a Copernicus COG |
| Google Maps Elevation | required (**billed**) | point samples | global | 100 locations/request | spot checks & profile cross-checks only |
| Nextzen Tilezen vector tiles | required | — | global | — | basemap *style* only (see note) |

**Keys & docs**

- OpenTopography: create a free account and request an API key at <https://opentopography.org/developers>. Errors like HTTP 401 usually mean a missing/invalid key; HTTP 400 usually means the AOI exceeds the dataset's area limit.
- AWS Terrain Tiles: none needed — public S3 bucket `elevation-tiles-prod` (Terrarium encoding; the decode formula lives in one helper, `decodeTerrariumTile`, per the Mapzen/AWS spec).
- Google Maps Elevation: <https://developers.google.com/maps/documentation/elevation/get-api-key>. **Every call is billed.** CragScout only ever sends single points (map-click check) and one `path=` request per profile you explicitly ask for — never bulk rasters. ⚠️ *CORS caveat:* the classic Elevation web service frequently rejects direct browser calls depending on key restrictions; if you see a CORS-style failure, that's the endpoint, not your key. A production app would proxy this server-side or use the JS SDK — out of scope for this prototype.
- Nextzen: <https://developers.nextzen.org>. Implemented **minimally by design**: the keyed Tilezen `.mvt` URL is wired into a raster tile layer purely to exercise the endpoint. Browsers can't paint protobuf tiles as images, so you'll effectively see the OSM fallback underneath. Real rendering would need a vector-tile plugin.
- Custom GeoTIFF: any HTTPS URL with CORS enabled; EPSG:4326 (geographic degrees) georeferencing is assumed. If it overlaps your AOI it's cropped; with no AOI set, the whole file is analyzed.

If OpenTopography is selected without a key, the app can transparently fall back to AWS tiles (toggle in Settings).

---

## How detection works (and what it can't do)

1. **Tiling & guards** — The AOI is validated against per-dataset area limits and split into overlapping sub-requests when needed; total fetch size is capped (~45 Mpx) and any raster above ~9 Mpx is block-averaged down before analysis (you'll see a toast). AWS tile plans clamp zoom 5–15 and ~150 tiles.
2. **Derivatives** — Horn 3×3 **slope/aspect**, Laplacian **curvature**, windowed (3/5/9 px) **local relief**, **TPI** (elevation − focal mean) and 3×3 **TRI**.
3. **Mask & components** — pixels with `slope ≥ min slope` **and** `relief ≥ min height` form the cliff mask; 8-connected components become candidates with per-component stats (max/mean slope, relief, elongation, TPI, TRI, extreme-slope share, convexity proxy, mean aspect).
4. **Scoring & type** — a 0–100 score blends slope and relief, plus optional emphasis boosts: compact + high-TPI → *spire*; elongated → *escarpment*; extreme steepness × crest convexity → *overhang-suspect* (a pure proxy — see below); otherwise *wall*. Nearby duplicates across tiles are merged, then results are ranked.
5. **Profiles** — the detail panel samples a bilinear elevation line through the centroid along the mean downslope aspect (i.e., across the face), optionally overlaid with a Google Elevation line for an independent check.

### Honest limitations — read before trusting a marker

- **DEM resolution smooths cliffs.** At 30–90 m/px, a vertical 40 m wall often reads as 50–70°, and crags smaller than a couple of pixels vanish. If a search over serious terrain returns little, lower the min-slope first.
- **No true overhangs.** A DEM is a 2.5-D surface (one elevation per x,y); overhanging rock is geometrically invisible. "Overhang-suspect" only means *extremely steep with a convex crest* — a hint, never a detection.
- **DSM vs DTM.** COP30/AW3D30 are surface models: forests and buildings are in the data. A "cliff" can be a treeline edge, quarry, or dam.
- **Voids & artifacts.** SRTM-lineage data has voids on steep shaded walls (ironically, where you're looking); voids become NaN and are skipped, seams between sub-requests are overlap-buffered but not perfect.
- **Overlay alignment.** Hillshade/relief overlays are stretched linearly by Leaflet; mercator-native grids (AWS tiles) align exactly, geographic GeoTIFFs can warp slightly north–south at high latitude.
- **Scores are heuristics**, tuned for plausibility, not ground truth, and contours are a coarse marching-squares approximation for orientation only.
- **Go carefully.** A candidate says nothing about rock quality, protection, approach, land ownership, access rules, seasonal wildlife closures, or local ethics. Verify all of that through local guidebooks, land managers, and climbers before visiting — and never rely on this tool for navigation or safety decisions.

---

## Architecture

```
index.html                 fonts, favicon, #app mount
src/main.ts                Leaflet CSS + app.css + App mount
src/App.svelte             header (contour band), triptych layout, toasts, modals
src/components/
  MapView.svelte           Leaflet map, AOI drawing, overlays, markers, click-elevation
  SearchPanel.svelte       provider/dataset, AOI (draw + manual), parameters, run/clear
  ResultsList.svelte       sortable ranked candidates
  ResultDetail.svelte      full stats, SVG profile, Google cross-check, zoom-to-extent
  SettingsModal.svelte     map style, viz toggles, defaults, fallback, Google warning
  QuickStartModal.svelte   6-step onboarding (opens on load)
  ApiKeysPanel.svelte      memory-only key entry with doc links
src/lib/
  types.ts                 shared data types + provider interfaces
  state.ts                 Svelte stores + module-level raster cache
  tiling.ts                area math, subdivision, slippy math, pixel⇄lat/lon
  terrainAnalysis.ts       derivatives, components, scoring, profiles, downsampling
  visualization.ts         hillshade, color relief, marching-squares contours
  demApis.ts               OpenTopography endpoints + GeoTIFF decoding
  mapLayers.ts             Leaflet layer factories, RGBA→dataURL
  searchController.ts      (added) orchestration: plan → fetch → guard → analyze → render
  format.ts                (added) number/coordinate formatting + score color ramp
  providers/               OpenTopo · AwsTerrainTiles · GoogleElevation · CustomGeoTiff
  workers/terrainWorker.ts analysis off the main thread (main-thread fallback built in)
```

`searchController.ts` and `format.ts` were added beyond the requested file list to keep orchestration and formatting out of the components; everything else follows the specified layout.

Tunable constants live at the top of `searchController.ts` (fetch/analysis pixel caps, sub-request cap, contour budget) and `AwsTerrainTilesProvider.ts` (tile cap, concurrency).
