# Travel Atlas

Turn your travel notes into an interactive world map. Countries, cities and places from your notes appear on the map, colored by status: visited, wishlist, described or your own.

![World map with countries, cities and places](docs/overview.gif)

## Features

- **World map.** Countries are filled, cities are drawn by their real borders, places are shown as dots or emoji. Hover anything to see a card with the summary and photos from the note.
- **Note map.** A sidebar map that follows the active note and shows only its country, city or place.
- **Bind notes in seconds.** Search a place, paste coordinates or a Google Maps link, or pick a point on the map.
- **Create notes from the map.** Right-click a country or city to create a note in the right folder from your template.
- **Your own types and statuses.** Add types like "Food" or "Hiking" with an emoji, and statuses with a color. Filter the map by any of them.
- **Ready-made template.** Created automatically: type, coordinates, country, status, summary, Google Maps link, photo gallery and story.
- **English and Russian.** Interface, template and field names follow the **Language** setting.

## How it works

### Bind a note to the map

![Binding a note to the map](docs/bind-note.gif)

Open a note inside your travel folder and run **Travel Atlas: Bind to map** (or use the Travel Atlas menu in the status bar). An empty note is filled from the template.

### Create a city note from the map

![Creating a city note from the map](docs/create-city.gif)

Right-click a city or country on the world map and choose **Create … note**. Cities get their boundary from OpenStreetMap automatically.

### Custom types and photo cards

![Custom type and hover card with photos](docs/custom-types.gif)

Add a type with **+** in the filter panel. Photos placed in a `> [!gallery]` callout appear on the hover card.

### Filters

![Filtering the map by status and type](docs/filters.gif)

## Note format

Only notes inside the **travel folder** (default `Travel`) are shown. Travel Atlas works with the note's properties:

```yaml
---
type: place            # country, city, place or your own type
coordinates:
  - "48.2085"
  - "16.3731"
country_iso: AUT       # filled automatically
status: visited        # visited, wishlist or your own status
summary: Historic cathedral in central Vienna.
google_maps: https://maps.google.com/?q=48.2085,16.3731
---
```

Countries need only `type` and `country_iso`. City notes also get an `osm` field with the boundary reference. The **described** status is set automatically when a note is longer than 300 characters (configurable).

With the language set to Russian, the fields are `тип`, `координаты`, `страна_iso`, `статус`, `кратко`. Both sets are always read, so switching the language does not break existing notes.

## Optional: dropdowns with Metadata Menu

If the [Metadata Menu](https://github.com/mdelobelle/metadatamenu) plugin is enabled, Travel Atlas creates a fileClass that turns `type` and `status` into dropdowns, and adds new types and statuses to it. You can also create it with **Settings → Metadata Menu sync → Create fileClass**.

## Installation

Open **Settings → Community plugins → Browse**, search for **Travel Atlas**, install and enable it. Then run **Travel Atlas: Open world map**.

Manual installation: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/AlexTesl299/travel-atlas/releases/latest) into `<your vault>/.obsidian/plugins/travel-atlas/` and enable the plugin.

Travel Atlas works on desktop only.

## Network use

Travel Atlas uses the internet for these things only:

1. **Map tiles and fonts** from [OpenFreeMap](https://openfreemap.org) (or your own **Tile URL**) while a map is open.
2. **Place search and city boundaries** from [Nominatim / OpenStreetMap](https://nominatim.openstreetmap.org) (or your own **Geocoder URL**): when you search a place, bind or create a city note, and once in the background for a city note that has no boundary yet (for example, after you change a note's type to city). Only the search text, country code, OSM id or coordinates are sent. Requests are limited to one per second and all results are cached in `cache.json`, so the same lookup is never repeated. The public Nominatim server is meant for light use; for heavy use set your own server.
3. **Google Maps short links** (`maps.app.goo.gl`): only when you paste one, to read the coordinates from it.

Country borders are bundled with the plugin and work offline. No analytics or telemetry.

## Credits

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors · Tiles by [OpenFreeMap](https://openfreemap.org) · Rendering by [MapLibre GL JS](https://maplibre.org) · Country borders from [Natural Earth](https://www.naturalearthdata.com) via `world-atlas`.

## License

[MIT](LICENSE)
