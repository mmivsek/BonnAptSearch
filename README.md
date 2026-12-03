# Bonn & Köln Apartment Map

A web map for apartment hunting in Bonn and Köln. Add an apartment and see what's in walking distance, how long the commute is, and whether the rent is fair.

## Features

**Look up an address** without saving it: search it (or click the map) and you get the same analysis as for an apartment (commute, walking distances, score, typical rent in the area) with a dashed "?" pin. *＋ Save as apartment* keeps it (add rent, m² etc. in the form); closing it forgets it.

**Per apartment** (tap it in the list or on the map; *← All apartments* goes back)
- Commute and rent first, then the nearby places as tiles; tap a tile to see that place on the map next to the apartment
- Walking areas (5 / 10 / 15 min) and real walking times to the nearest discounter, gym (with approx. price), train station with direct trains to the other city (Bonn → Köln, Köln → Bonn Hbf) and Düsseldorf, Stadtbahn stop, supermarket and pharmacy
- *More nearby*: bakery, family doctor, park, Packstation/post office, kiosk
- Commute to work by public transport (arrive by 09:00 on a weekday), bike and on foot. Tap the commute to draw the whole journey on the map (walks, each leg in its line colour, stops, boarding times and platforms); tap a line number to see that whole line
- Evening/weekend: last direct train back from the other city, weekend frequency, and the connection home from Köln Hbf after 00:30 on a Friday night
- Rent check: cold €/m² vs. typical asking rents in the Stadtteil (below typical / typical / above typical)
- A 0–100 score weighted by your priorities (⋯ → Settings), and a compare table

**Map** (the *Layers* button on the map)
- *Light map* (faded colours, so the markers stand out) or the full-colour *Detailed map*
- Places: discounters (filter by chain), gyms (studios hidden by default, filter by known price / max price), train stations, supermarkets, Stadtbahn stops, pharmacies, bakeries, family doctors, parks, Packstation & post, kiosks
- Transport lines: trains/S-Bahn/Stadtbahn and buses; tap a line to highlight it with its stops; a bar on the map shows which line it is, and *✕ Back*, Esc or a tap on an empty spot ends it
- Neighbourhood heatmap: Bonn and Köln coloured by your priorities, to see which districts to search in
- Bonn / Köln buttons on the map jump between the two cities; address search prefers the city you are looking at

**Quick add from a listing**
- *📋 Paste listing text*: copy the ad text from ImmoScout24, Kleinanzeigen, Immowelt or WG-Gesucht and paste it; address, cold/warm rent, m², rooms and availability are filled in.
- *Screenshot → Claude → link*: send a listing screenshot to Claude (Claude Code on this repo, or a Claude Project set up with [docs/claude-project-instructions.md](docs/claude-project-instructions.md)); it replies with a link like `…/#add?addr=…&cold=750&size=58` that opens the pre-filled form. `scripts/add_link.py` builds such links.

**Sync & share** between laptop, phone and your partner through a secret GitHub Gist (⋯ → Sync & share with partner). Once sync is on, the dialog shows an invite link; opening it on another browser joins the same list (it carries the sync token, so send it privately). Each person sets a name, shown as "added by" on the apartments they save; changes from the other person appear within a minute. Without sync, apartments stay in the browser; ⋯ → Export/Import also works.

## Data

| What | Source | Updated |
|---|---|---|
| Shops, gyms, doctors, parks, stops, … | OpenStreetMap (Geofabrik extract) → `data/pois.json` | weekly (GitHub Action) |
| Transport lines | OpenStreetMap route relations → `data/lines_rail.json`, `data/lines_bus.json` | weekly |
| Stations + direct trains, weekend, last trains | [gtfs.de](https://gtfs.de) regional + long-distance GTFS (DELFI) → `data/stations.json` | weekly |
| Gym prices | hand-curated `data/gym_prices.json` | by hand |
| Typical asking rents | hand-curated `data/rents.json` | by hand |
| Address search | [Photon](https://photon.komoot.io), fallback Nominatim | live |
| Walking areas / walking & bike times | [FOSSGIS Valhalla](https://valhalla1.openstreetmap.de) | live |
| Public transport journeys, heatmap commute | [Transitous](https://transitous.org) | live |

Missing or wrong place? Fix it on [openstreetmap.org](https://www.openstreetmap.org); the map picks it up after the next weekly refresh.

## Updating gym prices

OSM has no prices. `data/gym_prices.json` maps gym chains to their cheapest plan:

```json
{"chain": "FitX", "match": "fit ?x", "monthly_eur": 29.0, "joining_fee_eur": 29.0,
 "min_term_months": 12, "website": "https://www.fitx.de", "note": "…", "source": "https://…", "checked": "2026-11"}
```

- `match` is a case-insensitive regular expression tested against the gym's brand + name.
- When you check a price, update `monthly_eur` and `checked`. Edit the file directly on GitHub (pencil icon); the site updates in about a minute, no rebuild needed.
- To add a gym, copy an entry and change `chain`, `match` and the prices.

## Updating rents

`data/rents.json` holds typical asking rents (Kaltmiete €/m²) per region (`bonn`, `koeln`) and Stadtteil or Stadtbezirk, from several portals. Area names must match the OSM Stadtteil or Stadtbezirk name (as shown in the app, e.g. "Beuel-Mitte", "Neustadt-Nord", "Ehrenfeld"). Add values as `{"v": 13.5, "s": "is24"}`; `s` refers to that region's `sources`.

## Development

Static site, no build step, no API keys.

```bash
python3 -m http.server 8000                                  # open http://localhost:8000
pip install osmium
python3 scripts/build_pois.py --pbf koeln-regbez-latest.osm.pbf
python3 scripts/build_lines.py koeln-regbez-latest.osm.pbf
python3 scripts/build_stations.py <rv-gtfs-dir> <fv-gtfs-dir>
```

The workflow `.github/workflows/refresh-data.yml` runs these every Monday and commits the results.
