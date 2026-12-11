import type { MultiPolygon, Polygon } from "geojson";
import {
	Events,
	type EventRef,
	normalizePath,
	Plugin,
	requestUrl,
	type RequestUrlParam,
	type RequestUrlResponse,
	TFile,
} from "obsidian";
import { toIso2CountryCode } from "./countryCodes";
import { getUiLocale, tr } from "./i18n";
import { stripOrderPrefix, TRAVEL_ROOT_FOLDER } from "./noteIndex";
import { simplifyPolygonGeometry } from "./noteMapMask";
import { DEFAULT_GEOCODER_URL, normalizeGeocoderUrl } from "./settings";

const NOMINATIM_SEARCH_ENDPOINT = "/search";
const NOMINATIM_LOOKUP_ENDPOINT = "/lookup";
const NOMINATIM_REVERSE_ENDPOINT = "/reverse";
export const GEOCODER_USER_AGENT = "TravelAtlas Obsidian plugin";
const POLYGON_THRESHOLD = "0.001";
const DEFAULT_MIN_INTERVAL_MS = 1000;
const CACHE_FILE_NAME = "cache.json";
const CACHE_VERSION = 1;

const ORDER_PREFIX_ONLY_RE = /^\s*(?:\(\d+(?:\.\d+)*\)\s*|\d+(?:\.\d+)*\)\s*)+$/;

const THEMATIC_FOLDERS = new Set([
	"горы",
	"поселки",
	"места в дали",
]);

export type GeocoderFileInput = TFile | { path: string; basename?: string } | string;

export type NominatimOsmType = "node" | "way" | "relation";

export interface GeocodeResult {
	placeId: number;
	osmType: NominatimOsmType;
	osmId: number;
	/** Значение для YAML-поля `osm`, например "relation/109166". */
	osm: string;
	lat: number;
	lon: number;
	name: string;
	displayName: string;
	category: string;
	type: string;
	countryCode: string | null;
	address: Record<string, string>;
}

export interface GeocodeCacheEntry {
	query: string;
	updatedAt: number;
	results: GeocodeResult[];
}

export interface CachedReverseEntry {
	key: string;
	updatedAt: number;
	result: GeocodeResult | null;
}

export interface CachedPolygonEntry {
	osm: string;
	updatedAt: number;
	geometry: Polygon | MultiPolygon | null;
}

export interface CityPolygonLookupInput {
	osm?: string | null;
	query?: string | null;
	countryCode?: string | null;
}

export interface CityPolygonResult {
	osm: string | null;
	geometry: Polygon | MultiPolygon | null;
}

interface GeocodeCacheFile {
	version: number;
	search: Record<string, GeocodeCacheEntry>;
	reverse?: Record<string, CachedReverseEntry>;
	polygons?: Record<string, CachedPolygonEntry>;
	polygonQueries?: Record<string, string | null>;
}

export type RequestUrlFn = (request: RequestUrlParam | string) => Promise<RequestUrlResponse>;

export interface GeocoderOptions {
	request?: RequestUrlFn;
	minIntervalMs?: number;
}

function stripParentheses(text: string): string {
	let current = text;
	while (true) {
		const next = current.replace(/\([^()]*\)/g, " ");
		if (next === current) {
			break;
		}
		current = next;
	}
	return current;
}

export function cleanQuerySegment(raw: string): string {
	if (ORDER_PREFIX_ONLY_RE.test(raw)) {
		return "";
	}

	const withoutPrefix = stripOrderPrefix(raw);
	const withoutParens = stripParentheses(withoutPrefix);
	const withoutTail = withoutParens.replace(/\s+[-–—]\s+.*$/, "");
	const normalized = withoutTail.replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
	if (normalized) {
		return normalized;
	}

	// Если весь текст был внутри скобок, убираем только сами символы скобок.
	return withoutPrefix
		.replace(/\s+[-–—]\s+.*$/, "")
		.replace(/[()]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function isThematicFolder(segment: string): boolean {
	const normalizeKey = (value: string) =>
		value.trim().toLowerCase().replace(/ё/g, "е");

	if (THEMATIC_FOLDERS.has(normalizeKey(segment))) {
		return true;
	}
	const cleaned = cleanQuerySegment(segment);
	return cleaned ? THEMATIC_FOLDERS.has(normalizeKey(cleaned)) : false;
}

/**
 * Собирает поисковую строку для Nominatim из имени файла и родительских папок вверх до «Путешествия».
 */
export function buildQuery(
	file: GeocoderFileInput,
	rootFolder: string = TRAVEL_ROOT_FOLDER,
): string {
	const rawPath = typeof file === "string" ? file : file.path;
	const normalizedPath = normalizePath(rawPath);
	if (!normalizedPath) {
		return "";
	}

	const cleanRoot = normalizePath(rootFolder || TRAVEL_ROOT_FOLDER)
		.replace(/^\/+|\/+$/g, "")
		.toLowerCase();

	const segments = normalizedPath.split("/").filter(Boolean);
	if (segments.length === 0) {
		return "";
	}

	const fileSegment = segments[segments.length - 1];
	const fileBase = fileSegment.replace(/\.md$/i, "");

	const parts: string[] = [];
	const seen = new Set<string>();

	const addPart = (rawSegment: string) => {
		const cleaned = cleanQuerySegment(rawSegment);
		if (!cleaned) {
			return;
		}
		const dedupKey = cleaned.toLowerCase();
		if (seen.has(dedupKey)) {
			return;
		}
		seen.add(dedupKey);
		parts.push(cleaned);
	};

	addPart(fileBase);

	for (let i = segments.length - 2; i >= 0; i--) {
		const ancestorPath = segments.slice(0, i + 1).join("/").toLowerCase();
		const folder = segments[i];
		if (cleanRoot && ancestorPath === cleanRoot) {
			break;
		}
		if (isThematicFolder(folder)) {
			continue;
		}
		addPart(folder);
	}

	return parts.join(", ");
}

function normalizeSearchQuery(query: string): string {
	return query.trim().replace(/\s+/g, " ");
}

function makeCacheKey(normalizedQuery: string): string {
	return normalizedQuery.toLowerCase();
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => {
		window.setTimeout(resolve, ms);
	});
}

function normalizeGeocodeItem(item: unknown): GeocodeResult | null {
	if (!item || typeof item !== "object") {
		return null;
	}
	const record = item as Record<string, unknown>;
	const lat = Number(record.lat);
	const lon = Number(record.lon);
	if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
		return null;
	}

	const rawOsmTypeValue = record.osmType ?? record.osm_type;
	const rawOsmType = typeof rawOsmTypeValue === "string" ? rawOsmTypeValue.toLowerCase() : "";
	const osmType: NominatimOsmType =
		rawOsmType === "node" || rawOsmType === "way" || rawOsmType === "relation"
			? rawOsmType
			: "node";

	const osmIdNum = Number(record.osmId ?? record.osm_id);
	const osmId = Number.isFinite(osmIdNum) ? osmIdNum : 0;
	const placeIdNum = Number(record.placeId ?? record.place_id);
	const placeId = Number.isFinite(placeIdNum) ? placeIdNum : 0;

	const addressRaw =
		record.address && typeof record.address === "object" && !Array.isArray(record.address)
			? (record.address as Record<string, unknown>)
			: {};
	const address: Record<string, string> = {};
	for (const [key, val] of Object.entries(addressRaw)) {
		if (typeof val === "string") {
			address[key] = val;
		}
	}

	const rawDisplayName = record.displayName ?? record.display_name;
	const displayName = typeof rawDisplayName === "string" ? rawDisplayName : "";
	const name =
		typeof record.name === "string" && record.name.trim()
			? record.name.trim()
			: displayName.split(",")[0]?.trim() ?? "";

	const rawCountryCode = record.countryCode ?? address.country_code;
	const countryCode =
		typeof rawCountryCode === "string" && rawCountryCode.trim()
			? rawCountryCode.trim().toUpperCase()
			: null;

	const osm =
		typeof record.osm === "string" && record.osm
			? record.osm
			: osmId > 0
				? `${osmType}/${osmId}`
				: "";

	return {
		placeId,
		osmType,
		osmId,
		osm,
		lat,
		lon,
		name,
		displayName,
		category: typeof record.category === "string" ? record.category : "",
		type: typeof record.type === "string" ? record.type : "",
		countryCode,
		address,
	};
}

function cloneResults(results: readonly GeocodeResult[]): GeocodeResult[] {
	return results.map((item) => ({
		...item,
		address: { ...item.address },
	}));
}

export function normalizeOsmRef(rawOsm: string | null | undefined): string | null {
	if (!rawOsm) {
		return null;
	}
	const trimmed = rawOsm.trim().toLowerCase();
	const slashMatch = trimmed.match(/^(relation|way|node)\/(\d+)$/);
	if (slashMatch) {
		return `${slashMatch[1]}/${slashMatch[2]}`;
	}
	const shortMatch = trimmed.match(/^([rwn])(\d+)$/);
	if (shortMatch) {
		const prefixMap: Record<string, NominatimOsmType> = {
			r: "relation",
			w: "way",
			n: "node",
		};
		return `${prefixMap[shortMatch[1]]}/${shortMatch[2]}`;
	}
	return null;
}

function toNominatimLookupId(osmRef: string): string | null {
	const match = osmRef.match(/^(relation|way|node)\/(\d+)$/);
	if (!match) {
		return null;
	}
	const prefixMap: Record<NominatimOsmType, string> = {
		relation: "R",
		way: "W",
		node: "N",
	};
	return `${prefixMap[match[1] as NominatimOsmType]}${match[2]}`;
}

function isPolygonGeometryRaw(raw: unknown): raw is Polygon | MultiPolygon {
	if (!raw || typeof raw !== "object") {
		return false;
	}
	const record = raw as { type?: unknown; coordinates?: unknown };
	return (
		(record.type === "Polygon" || record.type === "MultiPolygon") &&
		Array.isArray(record.coordinates) &&
		record.coordinates.length > 0
	);
}

function clonePolygonGeometry(
	geometry: Polygon | MultiPolygon | null,
): Polygon | MultiPolygon | null {
	if (!geometry) {
		return null;
	}
	if (geometry.type === "Polygon") {
		return {
			type: "Polygon",
			coordinates: geometry.coordinates.map((ring) =>
				ring.map(([x, y]) => [x, y]),
			),
		};
	}
	return {
		type: "MultiPolygon",
		coordinates: geometry.coordinates.map((poly) =>
			poly.map((ring) => ring.map(([x, y]) => [x, y])),
		),
	};
}

/**
 * Геокодер Nominatim с очередью не чаще 1 запроса/сек и постоянным кэшем в cache.json.
 */
export class Geocoder extends Events {
	private plugin: Plugin;
	private request: RequestUrlFn;
	private minIntervalMs: number;
	private searchCache = new Map<string, GeocodeCacheEntry>();
	private reverseCache = new Map<string, CachedReverseEntry>();
	private polygonCache = new Map<string, CachedPolygonEntry>();
	private polygonQueryCache = new Map<string, string | null>();
	private inFlight = new Map<string, Promise<GeocodeResult[]>>();
	private reverseInFlight = new Map<string, Promise<GeocodeResult | null>>();
	private polygonInFlight = new Map<string, Promise<CityPolygonResult>>();
	private cacheLoaded = false;
	private cacheLoadPromise: Promise<void> | null = null;
	private cacheEpoch = 0;
	private queueTail: Promise<void> = Promise.resolve();
	private writeQueue: Promise<void> = Promise.resolve();
	private lastRequestAt = 0;

	constructor(plugin: Plugin, options: GeocoderOptions = {}) {
		super();
		this.plugin = plugin;
		this.request = options.request ?? requestUrl;
		this.minIntervalMs = Math.max(
			DEFAULT_MIN_INTERVAL_MS,
			options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS,
		);
	}

	private getBaseUrl(): string {
		const raw = (this.plugin as { settings?: { geocoderUrl?: string } }).settings
			?.geocoderUrl;
		return normalizeGeocoderUrl(raw);
	}

	/**
	 * Ключ кэша для ответов, зависящих от языка (поиск и обратное геокодирование):
	 * названия в них приходят на языке плагина. Русские ключи остаются без префикса,
	 * чтобы кэш, накопленный до появления выбора языка, продолжал работать.
	 */
	private scopeLocalizedCacheKey(rawKey: string): string {
		const locale = getUiLocale();
		return this.scopeCacheKey(locale === "ru" ? rawKey : `${locale}|${rawKey}`);
	}

	private scopeCacheKey(rawKey: string): string {
		const baseUrl = this.getBaseUrl();
		return baseUrl === DEFAULT_GEOCODER_URL ? rawKey : `${baseUrl}|${rawKey}`;
	}

	on(name: "polygons-updated", callback: () => void, ctx?: unknown): EventRef;
	on(name: string, callback: (...data: unknown[]) => unknown, ctx?: unknown): EventRef {
		return super.on(name, callback, ctx);
	}

	buildQuery(file: GeocoderFileInput): string {
		const rootFolder =
			(this.plugin as { settings?: { travelRootFolder?: string } }).settings
				?.travelRootFolder || TRAVEL_ROOT_FOLDER;
		return buildQuery(file, rootFolder);
	}

	/**
	 * Возвращает закэшированный полигон города по `osm` без сетевых запросов.
	 */
	getCachedPolygon(osm: string | null | undefined): Polygon | MultiPolygon | null {
		const norm = normalizeOsmRef(osm);
		if (!norm) {
			return null;
		}
		return this.polygonCache.get(norm)?.geometry ?? null;
	}

	/**
	 * Проверяет кэш `cache.json` по названию города и коду страны без сетевых запросов.
	 */
	getCachedCityPolygonByQuery(
		query: string | null | undefined,
		countryCode?: string | null,
	): { known: boolean; osm: string | null; geometry: Polygon | MultiPolygon | null } {
		const cleanedQuery = query ? normalizeSearchQuery(query) : "";
		if (!cleanedQuery) {
			return { known: false, osm: null, geometry: null };
		}

		const iso2 = toIso2CountryCode(countryCode) ?? "";
		const queryKey = this.scopeCacheKey(`${cleanedQuery.toLowerCase()}|${iso2}`);
		if (!this.polygonQueryCache.has(queryKey)) {
			return { known: false, osm: null, geometry: null };
		}

		const cachedOsm = this.polygonQueryCache.get(queryKey) ?? null;
		if (!cachedOsm) {
			return { known: true, osm: null, geometry: null };
		}

		return {
			known: true,
			osm: cachedOsm,
			geometry: clonePolygonGeometry(this.polygonCache.get(cachedOsm)?.geometry ?? null),
		};
	}

	/**
	 * Предзагружает cache.json с диска для немедленной отрисовки полигонов городов.
	 */
	async warmupCache(): Promise<void> {
		await this.ensureCacheLoaded();
	}

	/**
	 * Ищет места в Nominatim через Obsidian requestUrl, учитывая кэш и лимит 1 запрос/сек.
	 */
	async search(query: string): Promise<GeocodeResult[]> {
		const normalizedQuery = normalizeSearchQuery(query);
		if (!normalizedQuery) {
			return [];
		}

		await this.ensureCacheLoaded();

		const key = this.scopeLocalizedCacheKey(makeCacheKey(normalizedQuery));
		const cached = this.searchCache.get(key);
		if (cached) {
			return cloneResults(cached.results);
		}

		const active = this.inFlight.get(key);
		if (active) {
			return cloneResults(await active);
		}

		const requestEpoch = this.cacheEpoch;
		const promise = this.enqueue(async () => {
			const cachedInQueue = this.searchCache.get(key);
			if (cachedInQueue) {
				return cloneResults(cachedInQueue.results);
			}

			const results = await this.fetchFromNominatim(normalizedQuery);
			if (requestEpoch === this.cacheEpoch) {
				this.searchCache.set(key, {
					query: normalizedQuery,
					updatedAt: Date.now(),
					results: cloneResults(results),
				});
				await this.persistCache();
			}
			return results;
		}).finally(() => {
			if (this.inFlight.get(key) === promise) {
				this.inFlight.delete(key);
			}
		});

		this.inFlight.set(key, promise);
		return cloneResults(await promise);
	}

	/**
	 * Определяет объект и его адрес по координатам через Nominatim `/reverse`
	 * с кэшированием в `cache.json` и лимитом не чаще 1 запроса/сек.
	 */
	async reverse(lat: number, lon: number): Promise<GeocodeResult | null> {
		if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
			return null;
		}
		await this.ensureCacheLoaded();

		const latStr = lat.toFixed(6);
		const lonStr = lon.toFixed(6);
		const key = this.scopeLocalizedCacheKey(`${latStr},${lonStr}`);

		const cached = this.reverseCache.get(key);
		if (cached) {
			return cached.result ? cloneResults([cached.result])[0] : null;
		}

		const active = this.reverseInFlight.get(key);
		if (active) {
			const res = await active;
			return res ? cloneResults([res])[0] : null;
		}

		const requestEpoch = this.cacheEpoch;
		const promise = this.enqueue(async (): Promise<GeocodeResult | null> => {
			const cachedInQueue = this.reverseCache.get(key);
			if (cachedInQueue) {
				return cachedInQueue.result ? cloneResults([cachedInQueue.result])[0] : null;
			}

			const rawData = await this.requestNominatimJson(NOMINATIM_REVERSE_ENDPOINT, {
				lat: latStr,
				lon: lonStr,
				format: "jsonv2",
				addressdetails: "1",
			});
			const parsed = normalizeGeocodeItem(rawData);
			if (requestEpoch === this.cacheEpoch) {
				this.reverseCache.set(key, {
					key,
					updatedAt: Date.now(),
					result: parsed ? cloneResults([parsed])[0] : null,
				});
				await this.persistCache();
			}
			return parsed ? cloneResults([parsed])[0] : null;
		}).finally(() => {
			if (this.reverseInFlight.get(key) === promise) {
				this.reverseInFlight.delete(key);
			}
		});

		this.reverseInFlight.set(key, promise);
		const res = await promise;
		return res ? cloneResults([res])[0] : null;
	}

	/**
	 * Однократно запрашивает упрощённый полигон города у Nominatim (`polygon_geojson=1&polygon_threshold=0.001`)
	 * и сохраняет его в cache.json. Никогда не повторяет запрос для одного и того же `osm` или запроса.
	 */
	async getOrFetchCityPolygon(input: CityPolygonLookupInput): Promise<CityPolygonResult> {
		await this.ensureCacheLoaded();

		const normOsm = normalizeOsmRef(input.osm);
		if (normOsm && this.polygonCache.has(normOsm)) {
			return {
				osm: normOsm,
				geometry: clonePolygonGeometry(this.polygonCache.get(normOsm)?.geometry ?? null),
			};
		}

		if (normOsm && (normOsm.startsWith("relation/") || normOsm.startsWith("way/"))) {
			const result = await this.fetchPolygonByOsmRef(normOsm);
			if (result.geometry || !input.query) {
				return result;
			}
		}

		const cleanedQuery = input.query ? normalizeSearchQuery(input.query) : "";
		if (!cleanedQuery) {
			return { osm: normOsm, geometry: null };
		}

		const iso2 = toIso2CountryCode(input.countryCode) ?? "";
		const queryKey = this.scopeCacheKey(`${cleanedQuery.toLowerCase()}|${iso2}`);

		if (this.polygonQueryCache.has(queryKey)) {
			const cachedOsm = this.polygonQueryCache.get(queryKey) ?? null;
			if (!cachedOsm) {
				return { osm: normOsm, geometry: null };
			}
			const cachedEntry = this.polygonCache.get(cachedOsm);
			if (cachedEntry) {
				return {
					osm: cachedOsm,
					geometry: clonePolygonGeometry(cachedEntry.geometry),
				};
			}
		}

		const inFlightKey = `q:${queryKey}`;
		const active = this.polygonInFlight.get(inFlightKey);
		if (active) {
			const res = await active;
			return { osm: res.osm, geometry: clonePolygonGeometry(res.geometry) };
		}

		const requestEpoch = this.cacheEpoch;
		const promise = this.enqueue(async (): Promise<CityPolygonResult> => {
			if (this.polygonQueryCache.has(queryKey)) {
				const cachedOsm = this.polygonQueryCache.get(queryKey) ?? null;
				const cachedPoly = cachedOsm ? this.polygonCache.get(cachedOsm)?.geometry ?? null : null;
				return { osm: cachedOsm ?? normOsm, geometry: clonePolygonGeometry(cachedPoly) };
			}

			const rawItems = await this.requestNominatimArray(NOMINATIM_SEARCH_ENDPOINT, {
				q: cleanedQuery,
				format: "jsonv2",
				addressdetails: "1",
				polygon_geojson: "1",
				polygon_threshold: POLYGON_THRESHOLD,
				limit: "5",
				...(iso2 ? { countrycodes: iso2 } : {}),
			});

			const picked = pickBestPolygonCandidate(rawItems);
			if (requestEpoch === this.cacheEpoch) {
				if (picked) {
					this.polygonQueryCache.set(queryKey, picked.osm);
					this.polygonCache.set(picked.osm, {
						osm: picked.osm,
						updatedAt: Date.now(),
						geometry: clonePolygonGeometry(picked.geometry),
					});
					await this.persistCache();
					this.trigger("polygons-updated");
				} else {
					this.polygonQueryCache.set(queryKey, null);
					await this.persistCache();
				}
			}

			return picked
				? { osm: picked.osm, geometry: clonePolygonGeometry(picked.geometry) }
				: { osm: normOsm, geometry: null };
		}).finally(() => {
			if (this.polygonInFlight.get(inFlightKey) === promise) {
				this.polygonInFlight.delete(inFlightKey);
			}
		});

		this.polygonInFlight.set(inFlightKey, promise);
		const res = await promise;
		return { osm: res.osm, geometry: clonePolygonGeometry(res.geometry) };
	}

	private async fetchPolygonByOsmRef(osmRef: string): Promise<CityPolygonResult> {
		const lookupId = toNominatimLookupId(osmRef);
		if (!lookupId) {
			return { osm: osmRef, geometry: null };
		}

		const active = this.polygonInFlight.get(osmRef);
		if (active) {
			const res = await active;
			return { osm: res.osm, geometry: clonePolygonGeometry(res.geometry) };
		}

		const requestEpoch = this.cacheEpoch;
		const promise = this.enqueue(async (): Promise<CityPolygonResult> => {
			const existing = this.polygonCache.get(osmRef);
			if (existing) {
				return { osm: osmRef, geometry: clonePolygonGeometry(existing.geometry) };
			}

			const rawItems = await this.requestNominatimArray(NOMINATIM_LOOKUP_ENDPOINT, {
				osm_ids: lookupId,
				format: "jsonv2",
				polygon_geojson: "1",
				polygon_threshold: POLYGON_THRESHOLD,
			});

			let geometry: Polygon | MultiPolygon | null = null;
			for (const item of rawItems) {
				if (item && typeof item === "object") {
					const geojson = (item as Record<string, unknown>).geojson;
					if (isPolygonGeometryRaw(geojson)) {
						geometry = simplifyPolygonGeometry(geojson);
						if (geometry) {
							break;
						}
					}
				}
			}

			if (requestEpoch === this.cacheEpoch) {
				this.polygonCache.set(osmRef, {
					osm: osmRef,
					updatedAt: Date.now(),
					geometry: clonePolygonGeometry(geometry),
				});
				await this.persistCache();
				if (geometry) {
					this.trigger("polygons-updated");
				}
			}

			return { osm: osmRef, geometry: clonePolygonGeometry(geometry) };
		}).finally(() => {
			if (this.polygonInFlight.get(osmRef) === promise) {
				this.polygonInFlight.delete(osmRef);
			}
		});

		this.polygonInFlight.set(osmRef, promise);
		const res = await promise;
		return { osm: res.osm, geometry: clonePolygonGeometry(res.geometry) };
	}

	async clearCache(): Promise<number> {
		await this.ensureCacheLoaded();
		await this.writeQueue;

		this.cacheEpoch += 1;
		const count =
			this.searchCache.size + this.reverseCache.size + this.polygonCache.size;
		this.searchCache.clear();
		this.reverseCache.clear();
		this.polygonCache.clear();
		this.polygonQueryCache.clear();

		const cachePath = this.getCacheFilePath();
		if (await this.plugin.app.vault.adapter.exists(cachePath)) {
			await this.plugin.app.vault.adapter.remove(cachePath);
		}
		this.trigger("polygons-updated");
		return count;
	}

	getCacheFilePath(): string {
		const pluginDir =
			this.plugin.manifest.dir?.trim() ||
			`${this.plugin.app.vault.configDir}/plugins/${this.plugin.manifest.id}`;
		return normalizePath(`${pluginDir}/${CACHE_FILE_NAME}`);
	}

	private async requestNominatimJson(
		endpointPath: string,
		paramsObj: Record<string, string>,
	): Promise<unknown> {
		const baseUrl = this.getBaseUrl();
		const params = new URLSearchParams(paramsObj);
		const response = await this.request({
			url: `${baseUrl}${endpointPath}?${params.toString()}`,
			method: "GET",
			headers: {
				Accept: "application/json",
				"Accept-Language": getUiLocale(),
				"User-Agent": GEOCODER_USER_AGENT,
			},
			throw: false,
		});

		if (response.status < 200 || response.status >= 300) {
			throw new Error(`Nominatim HTTP ${response.status}`);
		}

		return (
			typeof response.json !== "undefined"
				? response.json
				: JSON.parse(response.text)
		) as unknown;
	}

	private async requestNominatimArray(
		endpointPath: string,
		paramsObj: Record<string, string>,
	): Promise<unknown[]> {
		const rawData = await this.requestNominatimJson(endpointPath, paramsObj);
		if (!Array.isArray(rawData)) {
			throw new Error(tr().errors.nominatimInvalidResponse);
		}
		return rawData as unknown[];
	}

	private async fetchFromNominatim(normalizedQuery: string): Promise<GeocodeResult[]> {
		const rawData = await this.requestNominatimArray(NOMINATIM_SEARCH_ENDPOINT, {
			q: normalizedQuery,
			format: "jsonv2",
			addressdetails: "1",
			limit: "5",
		});

		const results: GeocodeResult[] = [];
		for (const item of rawData) {
			const parsed = normalizeGeocodeItem(item);
			if (parsed) {
				results.push(parsed);
			}
		}
		return results;
	}

	private enqueue<T>(task: () => Promise<T>): Promise<T> {
		const run = async (): Promise<T> => {
			while (this.lastRequestAt > 0 && this.minIntervalMs > 0) {
				const elapsed = Date.now() - this.lastRequestAt;
				const waitMs = this.minIntervalMs - elapsed;
				if (waitMs <= 0) {
					break;
				}
				await sleep(waitMs);
			}

			this.lastRequestAt = Date.now();
			try {
				return await task();
			} finally {
				this.lastRequestAt = Date.now();
			}
		};

		const next = this.queueTail.then(run, run);
		this.queueTail = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	}

	private async ensureCacheLoaded(): Promise<void> {
		if (this.cacheLoaded) {
			return;
		}
		if (!this.cacheLoadPromise) {
			this.cacheLoadPromise = this.readCacheFromDisk().finally(() => {
				this.cacheLoaded = true;
				this.cacheLoadPromise = null;
			});
		}
		await this.cacheLoadPromise;
	}

	private async readCacheFromDisk(): Promise<void> {
		const cachePath = this.getCacheFilePath();
		try {
			const { adapter } = this.plugin.app.vault;
			if (!(await adapter.exists(cachePath))) {
				return;
			}
			const rawText = await adapter.read(cachePath);
			if (!rawText.trim()) {
				return;
			}
			const parsed = JSON.parse(rawText) as Partial<GeocodeCacheFile> | null;
			if (!parsed || typeof parsed !== "object") {
				return;
			}

			if (parsed.search && typeof parsed.search === "object") {
				for (const [rawKey, entry] of Object.entries(parsed.search)) {
					if (!entry || typeof entry !== "object" || !Array.isArray(entry.results)) {
						continue;
					}
					const results: GeocodeResult[] = [];
					for (const item of entry.results) {
						const normalizedItem = normalizeGeocodeItem(item);
						if (normalizedItem) {
							results.push(normalizedItem);
						}
					}
					const key = rawKey.includes("|")
						? rawKey
						: makeCacheKey(normalizeSearchQuery(entry.query || rawKey));
					if (!key) {
						continue;
					}
					this.searchCache.set(key, {
						query: entry.query || rawKey,
						updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : Date.now(),
						results,
					});
				}
			}

			if (parsed.reverse && typeof parsed.reverse === "object") {
				for (const [rawKey, entry] of Object.entries(parsed.reverse)) {
					if (!entry || typeof entry !== "object") {
						continue;
					}
					const key = typeof entry.key === "string" && entry.key.trim() ? entry.key : rawKey;
					if (!key) {
						continue;
					}
					const normalizedResult = entry.result ? normalizeGeocodeItem(entry.result) : null;
					this.reverseCache.set(key, {
						key,
						updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : Date.now(),
						result: normalizedResult,
					});
				}
			}

			let loadedPolygonsCount = 0;
			if (parsed.polygons && typeof parsed.polygons === "object") {
				for (const [rawOsm, polyEntry] of Object.entries(parsed.polygons)) {
					if (!polyEntry || typeof polyEntry !== "object") {
						continue;
					}
					const normOsm = normalizeOsmRef(polyEntry.osm || rawOsm);
					if (!normOsm) {
						continue;
					}
					const geom = isPolygonGeometryRaw(polyEntry.geometry)
						? clonePolygonGeometry(polyEntry.geometry)
						: null;
					this.polygonCache.set(normOsm, {
						osm: normOsm,
						updatedAt: typeof polyEntry.updatedAt === "number" ? polyEntry.updatedAt : Date.now(),
						geometry: geom,
					});
					if (geom) {
						loadedPolygonsCount += 1;
					}
				}
			}

			if (parsed.polygonQueries && typeof parsed.polygonQueries === "object") {
				for (const [qKey, mappedOsm] of Object.entries(parsed.polygonQueries)) {
					const normTarget = typeof mappedOsm === "string" ? normalizeOsmRef(mappedOsm) : null;
					this.polygonQueryCache.set(qKey, normTarget);
				}
			}

			if (loadedPolygonsCount > 0) {
				this.trigger("polygons-updated");
			}
		} catch (error) {
			console.warn("Travel Atlas: не удалось прочитать cache.json", error);
		}
	}

	private persistCache(): Promise<void> {
		const task = async () => {
			const { adapter } = this.plugin.app.vault;
			const cachePath = this.getCacheFilePath();
			const dirEnd = cachePath.lastIndexOf("/");
			if (dirEnd > 0) {
				const dirPath = cachePath.slice(0, dirEnd);
				if (!(await adapter.exists(dirPath))) {
					await adapter.mkdir(dirPath);
				}
			}

			const payload: GeocodeCacheFile = {
				version: CACHE_VERSION,
				search: Object.fromEntries(this.searchCache.entries()),
				reverse: Object.fromEntries(this.reverseCache.entries()),
				polygons: Object.fromEntries(this.polygonCache.entries()),
				polygonQueries: Object.fromEntries(this.polygonQueryCache.entries()),
			};
			await adapter.write(cachePath, JSON.stringify(payload, null, 2));
		};

		const next = this.writeQueue.then(task, task);
		this.writeQueue = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	}
}

function pickBestPolygonCandidate(
	rawItems: readonly unknown[],
): { osm: string; geometry: Polygon | MultiPolygon } | null {
	let fallbackWay: { osm: string; geometry: Polygon | MultiPolygon } | null = null;

	for (const item of rawItems) {
		if (!item || typeof item !== "object") {
			continue;
		}
		const record = item as Record<string, unknown>;
		const osmTypeRaw = typeof record.osm_type === "string" ? record.osm_type.toLowerCase() : "";
		if (osmTypeRaw !== "relation" && osmTypeRaw !== "way") {
			continue;
		}
		const osmId = Number(record.osm_id);
		if (!Number.isFinite(osmId) || osmId <= 0) {
			continue;
		}
		if (!isPolygonGeometryRaw(record.geojson)) {
			continue;
		}
		const simplified = simplifyPolygonGeometry(record.geojson);
		if (!simplified) {
			continue;
		}

		const candidate = {
			osm: `${osmTypeRaw}/${osmId}`,
			geometry: simplified,
		};
		if (osmTypeRaw === "relation") {
			return candidate;
		}
		if (!fallbackWay) {
			fallbackWay = candidate;
		}
	}

	return fallbackWay;
}
