# Travel Atlas

**Travel Atlas** is a desktop plugin for Obsidian that turns your travel notes into an interactive world map and a focused note-scoped map sidebar. Track visited, wishlisted, and documented countries, cities, and places directly from YAML frontmatter.

## Features

- **World Map view**: Interactive vector map styled with Obsidian's theme colors, clear contrasted country borders, city boundaries (or circular zones when unbound), custom point markers, and a collapsible filter & marker-size panel.
- **Note Map sidebar**: Automatically follows the currently active travel note, masking surrounding regions (`Note map`) so you see only the active country, city + its places, or point + sibling places in the same city.
- **Hover preview cards**: Hover over any country, city, or place on the map to preview its title, type/status badges, short summary (or body excerpt), up to 3 resolved images (`> [!gallery]` callouts or standard note embeds), and optional Google Maps indicator.
- **Two-way note & map binding**:
  - **Note → Map**: Search places via Nominatim (auto-building queries from filename and folder hierarchy), paste coordinates (`lat, lon`) or Google Maps URLs (long or `maps.app.goo.gl` short links), or click directly on the map to pick a point.
  - **Map → Note**: Right-click any country, city, or spot on the map to open an existing note, bind an existing note (`FuzzySuggestModal`), or create a new note from per-type templates (with folder creation confirmation).
- **Customizable Types & Statuses**: Define custom place/city/country types (with emojis or dot colors) and priority-ordered statuses, including an automatic `described` status triggered by note body character length.
- **Automatic UI localization (`en` / `ru`)**: Follows Obsidian's language (`moment.locale()`), defaulting to English.
- **Optional Metadata Menu sync**: Appends newly created types and statuses into an existing Metadata Menu FileClass (`Select` + `ValuesList`), saving a backup in `backups/` before the first modification.

## Screenshots

> Add screenshots of the plugin views and modals here:
>
> - `![World Map view](docs/screenshot-world-map.png)` — World Map with country/city/place layers and filter panel
> - `![Note Map sidebar](docs/screenshot-note-map.png)` — Note Map isolating the active country/city
> - `![Hover preview card](docs/screenshot-hover-card.png)` — Preview popup with summary and gallery thumbnails
> - `![Bind to Map modal](docs/screenshot-bind-modal.png)` — Search, coordinate/Google Maps link paste, and map picking
> - `![Create Note modal](docs/screenshot-create-note.png)` — Creating a new note from the map with template selection

## Installation

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from a release (or build them from source).
2. Create the folder `<YourVault>/.obsidian/plugins/travel-atlas/`.
3. Copy `main.js`, `manifest.json`, and `styles.css` into that folder.
4. Restart Obsidian or reload Community Plugins, then enable **Travel Atlas** in **Settings → Community plugins**.

### Build from source

Requires Node.js and npm.

```bash
npm install
npm run build
```

This runs TypeScript type checking (`tsc --noEmit --skipLibCheck`) and bundles `main.js` and `styles.css` with `esbuild`.

> **Note:** Travel Atlas is desktop-only (`isDesktopOnly: true`) and requires Obsidian **1.5.1** or later.

### Releasing

To bump `package.json`, `manifest.json`, and `versions.json` together and create a matching release tag (e.g. `0.1.1`, `0.2.0`, `1.0.0`), run:

```bash
npm version patch   # or minor / major
git push origin main --follow-tags
```

You can also run `npm run version-bump` directly to sync `manifest.json` and `versions.json`. Pushing a semver tag (`1.0.0`) matching `manifest.json` triggers [.github/workflows/release.yml](.github/workflows/release.yml) to build and publish a GitHub Release with `main.js`, `manifest.json`, and `styles.css`.

## YAML Frontmatter Format

Only notes inside the configured **Travel root folder** (default `Путешествия`) are indexed. Travel Atlas only modifies YAML frontmatter (via `FileManager.processFrontMatter`) when you run an explicit command, menu action, or modal action—note body content is never rewritten.

```yaml
---
тип: место
координаты:
  - "48.2085"
  - "16.3731"
страна_iso: AUT
статус: посетил
кратко: "Historic cathedral in central Vienna."
osm: relation/109166
google_maps: https://maps.google.com/?q=48.2085,16.3731
---
```

### Field reference

By default, YAML keys use Russian names (`src/fields.ts`) for compatibility with existing vaults, and can be switched centrally in `src/fields.ts` (`ACTIVE_YAML_FIELD_LOCALE = "en"` preset: `type`, `class`, `coordinates`, `country_iso`, `status`, `summary`, `osm`, `google_maps`).

| Default Key | English Preset | Purpose |
| --- | --- | --- |
| `тип` | `type` | Note type (`country`, `city`, `place`, or any custom type from the Settings registry). Legacy `класс` (`class`) is also read for points. |
| `координаты` | `coordinates` | `[lat, lon]` pair. Tolerantly reads arrays or `"lat, lon"` / `"[lat, lon]"` strings; writes as a 2-element YAML list compatible with Obsidian Properties. Not needed for countries. |
| `страна_iso` | `country_iso` | Country code (ISO 3166-1 alpha-3 / alpha-2, e.g. `AUT` or `AT`). Automatically resolved from coordinates via bundled Natural Earth borders when omitted. |
| `статус` | `status` | Status label (`visited`, `wishlist`, or custom status). Accepts a single string or first element of a YAML list. When empty, `described` triggers automatically if body length meets the threshold. |
| `кратко` | `summary` | Optional short description shown on the hover card (falls back to the first ~200 characters of the note body). |
| `osm` | `osm` | OpenStreetMap reference (e.g. `relation/109166`) used to fetch and cache city boundary polygons for `city` notes. |
| `google_maps` | `google_maps` | Google Maps URL shown in context menus and hover cards. Also reads common aliases (`google maps`, `google_map`, `gmaps`, etc.). |

## Commands & Interactions

### Commands

- **Travel Atlas: Open world map** — Opens (or focuses) the main World Map tab. Also available from the left ribbon.
- **Travel Atlas: Open note map** — Opens the Note Map sidebar in the right dock. Also available from the left ribbon.
- **Travel Atlas: Bind to map** — Opens the binding modal for the active Markdown note (search, paste coordinates/Google Maps URL, or pick on map). Also available from the left ribbon (**Bind active note to map**).
- **Travel Atlas: Mark as visited** — Sets the active note's status to the built-in `visited` status.
- **Travel Atlas: Add to wishlist** — Sets the active note's status to the built-in `wishlist` status.
- **Travel Atlas: Clear status** — Removes the explicit status from the active note.

### Other entry points

- **Status bar item**: Displays the active note's map/status indicator and opens a quick-actions menu (bind, pick on map, switch status or type, open Google Maps, open views).
- **File menu**: Right-clicking a travel note in Obsidian's file explorer/header adds **Bind to map...**, **Open note map**, and **Open in Google Maps**.
- **World Map interactions**: Left-click opens the note (`Ctrl/Cmd+click` in a new tab); right-click opens context menus to open or navigate to notes, switch status/type, bind existing notes, or create new notes directly from coordinates, cities, or countries.
- **Filter panel & marker sizing**: Toggle layers, custom types, and statuses, create new types/statuses via `+`, or expand **Marker size ▾** to adjust marker and unbound city-zone scales (`-5` to `+5`) in real time by `(Type, Status)` with live preview, saved rules, and per-rule deletion (without resizing countries or OSM boundary-bound cities).

## Settings

- **Types**: Manage built-in (`country`, `city`, `place`) and custom types, choose geometry (`point`, `city`, `country`), emoji or point color, and list order.
- **Statuses**: Reorder status priority (top overrides bottom), customize colors/emojis, manage custom statuses, and configure **Character threshold for "described"** (default `300`).
- **Map & cache**:
  - **Show emojis instead of dots** (default `true`)
  - **Mask opacity** for the Note Map sidebar (default `0.95`)
  - **Tile URL** TileJSON source (default `https://tiles.openfreemap.org/planet`)
  - **Geocoder URL** Nominatim base URL (default `https://nominatim.openstreetmap.org`)
  - **Place labels** & **Highlight colored country & city labels** (defaults `true`)
  - **Clear cache** to clear saved Nominatim geocoding, reverse geocoding, and city boundary data in `cache.json`
- **Folders**:
  - **Travel root folder** (default `Путешествия`) — immediately rebuilds the note index when changed
  - **Photos folder** (default `_resources`) — fallback folder for resolving gallery/embed images
- **Templates & Note templates**:
  - **Templates folder** (default `_templates`) and **Create default template** button (creates `Путешествие - шаблон.md` without overwriting an existing file)
  - Custom **Note templates** rules mapping vault template files (`{{title}}` and `{{date}}` placeholders) to one or more note types, with one default template per type
- **Metadata Menu sync**:
  - Opt-in toggle (disabled by default) and **FileClass name** (default `Путешествие`) to sync newly added types and statuses into an existing Metadata Menu fileClass.

## Network use

Travel Atlas connects to external services only for map rendering and optional user-triggered geocoding/link expansion:

1. **OpenFreeMap** (`https://tiles.openfreemap.org/planet`, `https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf`, or a custom **Tile URL** you configure)
   - **When:** Opening or panning/zooming the **World map** or **Note map** views.
   - **What is sent:** Standard HTTP requests for vector tiles and label font ranges corresponding to the currently visible map viewport/zoom level.
2. **Nominatim / OpenStreetMap** (`https://nominatim.openstreetmap.org/search`, `/lookup`, `/reverse`, or your custom **Geocoder URL** in Settings)
   - **When:** Only on explicit user action—searching in **Bind to map**, looking up a city's boundary polygon when binding/creating a city note, or clicking **From OSM** in the note creation modal.
   - **What is sent:** Your search query string (derived from the note path or typed manually), country ISO filter, OSM object ID, or point coordinates (`lat`, `lon`). Requests go through Obsidian's `requestUrl` with the identifying `User-Agent: "TravelAtlas Obsidian plugin"`, are strictly rate-limited to at most **1 request per second**, and all lookup results (`/search`, `/reverse`, and city boundaries) are cached permanently in `cache.json` so repeated lookups are not sent again.
   - **Warning:** The default public OpenStreetMap Nominatim server is intended for **light interactive use only** (per the [Nominatim Usage Policy](https://operations.osmfoundation.org/policies/nominatim/)). Travel Atlas does not perform automated bulk geocoding; if you plan heavy usage, configure a self-hosted Nominatim instance under **Settings → Map & cache → Geocoder URL**.
3. **Google Maps short URL expansion** (`https://maps.app.goo.gl/...`)
   - **When:** Only when you paste a shortened `maps.app.goo.gl` link into **Bind to map** or save one without coordinates so redirects can be resolved to extract `lat, lon`. Full Google Maps URLs and raw coordinate pairs are parsed locally offline.
4. **Natural Earth (offline)**
   - Country boundary geometries (`world-atlas` 50m) are bundled directly into the plugin and evaluated offline without any network requests.

## Support

If you find **Travel Atlas** useful for organizing your travel notes and would like to support its development, sponsorship links (such as GitHub Sponsors) will be added here soon.

## Credits

- **OpenStreetMap contributors** — map data, geocoding, and administrative boundaries
- **OpenFreeMap** — free vector map tiles and glyph hosting
- **MapLibre GL JS** — interactive WebGL vector map rendering engine
- **Natural Earth** (via `world-atlas`) — bundled 50m country boundary geometries
