import { TFile } from "obsidian";
import { findCountryIdByCoordinates, normalizeLongitude } from "./countries";
import { resolveFrontmatterKey } from "./fields";
import { normalizeOsmRef } from "./geocoder";
import type TravelAtlasPlugin from "./main";
import type { TravelNoteEntry } from "./noteIndex";

const SYNC_DEBOUNCE_MS = 1500;

/**
 * Следит за индексом заметок и подгружает границы (полигон OSM) для городов, у которых их ещё нет:
 * например, когда тип заметки поменяли с «место» на «город» вручную или через меню.
 * Найденная ссылка `osm` записывается в заметку, поэтому повторных запросов не будет.
 */
export class CityPolygonSync {
	private plugin: TravelAtlasPlugin;
	private timer: number | null = null;
	private running = false;
	private rerunRequested = false;
	/** Уже обработанные состояния заметок (`путь|osm`), чтобы не повторять запросы в рамках сессии. */
	private attempted = new Set<string>();

	constructor(plugin: TravelAtlasPlugin) {
		this.plugin = plugin;
	}

	start(): void {
		this.plugin.registerEvent(this.plugin.noteIndex.on("changed", () => this.schedule()));
		this.plugin.register(() => this.stop());
		this.schedule();
	}

	stop(): void {
		if (this.timer !== null) {
			window.clearTimeout(this.timer);
			this.timer = null;
		}
	}

	private schedule(): void {
		this.stop();
		this.timer = window.setTimeout(() => {
			this.timer = null;
			void this.run();
		}, SYNC_DEBOUNCE_MS);
	}

	private async run(): Promise<void> {
		if (this.running) {
			this.rerunRequested = true;
			return;
		}
		this.running = true;
		try {
			const geocoder = this.plugin.geocoder;
			if (!geocoder) {
				return;
			}
			await geocoder.warmupCache();
			const pending = this.plugin.noteIndex
				.getEntries()
				.filter((entry) => entry.geometry === "city" && entry.coordinates !== null)
				.filter((entry) => !entry.osm || !geocoder.getCachedPolygon(entry.osm))
				.filter((entry) => !this.attempted.has(this.attemptKey(entry)));

			for (const entry of pending) {
				this.attempted.add(this.attemptKey(entry));
				await this.syncEntry(entry);
			}
		} finally {
			this.running = false;
			if (this.rerunRequested) {
				this.rerunRequested = false;
				this.schedule();
			}
		}
	}

	private attemptKey(entry: TravelNoteEntry): string {
		return `${entry.path}|${normalizeOsmRef(entry.osm) ?? ""}`;
	}

	private async syncEntry(entry: TravelNoteEntry): Promise<void> {
		const { app, geocoder } = this.plugin;
		const file = app.vault.getAbstractFileByPath(entry.path);
		if (!(file instanceof TFile) || !entry.coordinates) {
			return;
		}

		try {
			const [lat, lon] = entry.coordinates;
			const result = await geocoder.getOrFetchCityPolygon({
				osm: entry.osm,
				query: geocoder.buildQuery(file),
				countryCode: entry.countryIso ?? findCountryIdByCoordinates(lat, normalizeLongitude(lon)),
			});
			const foundOsm = normalizeOsmRef(result.osm);
			if (!result.geometry || !foundOsm || foundOsm === normalizeOsmRef(entry.osm)) {
				return;
			}
			await app.fileManager.processFrontMatter(file, (frontmatter) => {
				const record = frontmatter as Record<string, unknown>;
				record[resolveFrontmatterKey(record, "osm")] = foundOsm;
			});
		} catch (error) {
			console.warn("Travel Atlas: failed to load city boundary", entry.path, error);
		}
	}
}
