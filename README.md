# Syzygy

Plan a trip to a solar eclipse: pick any spot on Earth and see how long totality lasts there, exact local times, the odds of clear sky, and every place to stay nearby. Live at [syzygy.jakobiwells.com](https://syzygy.jakobiwells.com).

## How it fits together

- **The math** is in `src/eclipse/localEclipse.js`. It computes Besselian elements from astronomy-engine and solves everything from them: contact times, duration, path edges, the moving shadow.
- **The page** is `src/eclipse/EclipsePage.jsx` (map) and `Panel.jsx` (everything beside it).
- **Satellites** use `orbits.js` (where they are), `skyFrame.js` (shared geometry) and `transitEngine.js` (Sun and Moon crossings).
- **City pages** are plain HTML written by `scripts/buildPages.mjs` during the build. They're what search engines find.
- **`api/orbit.js`** is a small Vercel function that fetches NASA's space station trajectory.

Hotels, cloud records and city lists are bundled files in `public/`, so there's no server to keep running and nothing to pay per lookup.

## Run it

```
echo "VITE_MAPBOX_TOKEN=your-public-token" > .env.local
npm install
npm run dev
```

`/api/orbit` only runs on Vercel (or with `vercel dev`), so satellites are missing under plain `npm run dev`.

## Adding the next eclipse

About once a year, add it to `src/eclipse/featured.js`, then:

```
pip install duckdb
npm install --no-save all-the-cities
node scripts/exportCells.mjs > cells.json
python3 scripts/buildHotels.py cells.json     # about 7 minutes
python3 scripts/fetchHotelAddresses.py addresses.json
python3 scripts/fetchHotelDetails.py osm.json # stars, pools, Wi-Fi and beaches from OpenStreetMap
python3 scripts/buildHotelDetails.py osm.json addresses.json
python3 scripts/buildClouds.py cells.json     # about 15 minutes per eclipse
node scripts/buildCities.mjs
node scripts/buildStays.mjs                    # hotel totals, towns and picks for the opening screen
```

Hotels go stale, so re-running the hotel steps above (and `buildStays.mjs` last) every few months is worthwhile. The well-known hotels are hand-picked in `scripts/popularHotels.json`: check they're open before each eclipse. The Winter Palace in Luxor is left out because it's closed for restoration.

## Hotel pages and filters

- `Hotels.jsx` is the list, `HotelView.jsx` one hotel's page, `HotelFilters.jsx` the filter buttons and `HotelLayer.jsx` the dots on the map. All of them share one set of filters, defined in `hotelFilters.js`.
- About a quarter of the hotels have details in OpenStreetMap, and coverage is thin in Egypt. That's why every filter shows a count and says "where known".
- There are no prices, guest reviews or (mostly) photos in open data, so those open on other sites.

## Viewers and shade

- `terrain.js` works out the skyline from any spot using AWS Terrain Tiles, out to about 120 km. `SkyViewer.jsx` places the sun, moon, planets and stars (bright-star list from d3-celestial, BSD license); `skyShader.js` paints them.
- `SolarSystem.jsx` draws the planets, and the moon's tilted orbit, from real positions.
- `shadeLayer.js` is the shade map. Building shade appears from zoom 14.5 and is only as good as the building heights in the map data. Hill shade was compared with a separate calculation at about 3,800 points near Golden and Ronda: 99.8% agreed.

## Turning on hotel commissions

Every "Prices and dates" link comes from `bookingUrl()` in `src/eclipse/placeData.js`. Change that one function to add a partner ID, and add a short disclosure next to the hotel list.

## Checking the transit finder

`scripts/verifyTransits.py` compares results with Skyfield and JPL planet positions. Last run: times within 0.02 s, positions within 0.005 degrees.

Also compared with transit-finder.com on Dec 29, 2026: four cities, three satellites, two weeks. All 32 of its transits matched, with none extra. Tiangong and Hubble agree within a second. Station times drift apart by up to 29 s two weeks out because this site uses NASA's trajectory instead of catalog elements. Scored against where the station really was (96 past NASA files, July 2025 to July 2026), NASA is as good up to 5 days ahead and far better after a week.

## Data and credits

Eclipse list: NASA Five Millennium Canon. Clouds: NASA POWER. Station orbit: NASA. Hotels: Overture Maps (CDLA Permissive 2.0), with details © OpenStreetMap contributors (ODbL, which also covers the files in `public/hotels`). Cities: GeoNames (CC BY 4.0). Light pollution: VIIRS. Map: Mapbox, OpenStreetMap.
