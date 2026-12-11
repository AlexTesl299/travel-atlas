import {
	type CachedMetadata,
	Events,
	type EventRef,
	type FrontMatterCache,
	Plugin,
	TAbstractFile,
	TFile,
} from "obsidian";
import { extractAnyHttpUrl, parseCoordinatesFromGoogleMapsUrl } from "./coordParser";
import { normalizeLongitude } from "./countries";
import { readFrontmatterField, resolveFrontmatterKey, YAML_FIELDS } from "./fields";
import {
	BUILTIN_STATUS_IDS,
	BUILTIN_TYPE_IDS,
	computeEffectiveStatus as computeRegistryEffectiveStatus,
	DEFAULT_REGISTRY,
	findTypeInRegistry,
	getStatusById,
	normalizeRegistryKey,
	type RegistrySource,
	resolveStatusFromYaml,
	type TypeGeometry,
} from "./registry";
import type { Settings } from "./settings";

export const TRAVEL_ROOT_FOLDER = "Travel";
export const GOOGLE_MAPS_FIELD_KEY = YAML_FIELDS.googleMaps;
export const GOOGLE_MAPS_FIELD_ALIASES: readonly string[] = YAML_FIELDS.googleMapsAliases;

export type TravelNoteType = string;
export type RawNoteStatus = string | null;
export type EffectiveStatus = string;

export interface TravelNoteEntry {
	path: string;
	basename: string;
	type: TravelNoteType;
	geometry: TypeGeometry;
	/** Координаты из YAML в формате [lat, lon]. */
	coordinates: [number, number] | null;
	countryIso: string | null;
	rawStatus: RawNoteStatus;
	effectiveStatus: EffectiveStatus;
	summary: string | null;
	osm: string | null;
	googleMapsUrl?: string | null;
	bodyLength: number;
}

interface BodyLengthCacheEntry {
	mtime: number;
	length: number;
}

interface RawInputCacheEntry {
	rawType: string | null;
	rawClass: string | null;
	rawStatus: string | null;
}

export function normalizeRootFolderPath(raw: unknown): string {
	if (typeof raw !== "string") {
		return TRAVEL_ROOT_FOLDER;
	}
	const trimmed = raw.trim().replace(/^\/+|\/+$/g, "");
	return trimmed || TRAVEL_ROOT_FOLDER;
}

export function isTravelNotePath(
	path: string,
	rootFolder: string = TRAVEL_ROOT_FOLDER,
): boolean {
	const cleanRoot = normalizeRootFolderPath(rootFolder);
	return path.startsWith(`${cleanRoot}/`);
}

export function stripOrderPrefix(name: string): string {
	const stripped = name
		.replace(/^\s*(?:\(\d+(?:\.\d+)*\)\s*|\d+(?:\.\d+)*\)\s*)+/, "")
		.trim();
	return stripped || name;
}

/**
 * Читает строковое значение или первый элемент YAML-списка (в т.ч. для поля `статус`).
 */
export function extractFirstElementString(value: unknown): string | null {
	if (typeof value === "string") {
		const trimmed = value.trim();
		return trimmed || null;
	}
	if (Array.isArray(value)) {
		if (value.length === 0) {
			return null;
		}
		const first: unknown = value[0];
		if (typeof first === "string") {
			const trimmed = first.trim();
			return trimmed || null;
		}
		return null;
	}
	return null;
}

export function parseNoteType(value: unknown): TravelNoteType | null {
	const raw = extractFirstElementString(value);
	if (!raw) {
		return null;
	}
	const normalized = normalizeRegistryKey(raw);
	return normalized || null;
}

export interface ResolvedCategory {
	type: TravelNoteType;
	geometry: TypeGeometry;
}

function resolveTypeAndGeometry(
	rawType: string | null,
	rawClass: string | null,
	registrySource: RegistrySource = DEFAULT_REGISTRY,
): ResolvedCategory | null {
	if (!rawType && !rawClass) {
		return null;
	}

	if (rawType) {
		const matchedType = findTypeInRegistry(registrySource, rawType);
		if (
			matchedType &&
			(matchedType.geometry === "country" ||
				matchedType.geometry === "city" ||
				matchedType.id !== BUILTIN_TYPE_IDS.POINT)
		) {
			return {
				type: matchedType.id,
				geometry: matchedType.geometry,
			};
		}

		if (rawClass) {
			const matchedClass = findTypeInRegistry(registrySource, rawClass);
			if (matchedClass) {
				return {
					type: matchedClass.id,
					geometry: matchedClass.geometry,
				};
			}
			const normClass = normalizeRegistryKey(rawClass);
			if (normClass) {
				return {
					type: normClass,
					geometry: "point",
				};
			}
		}

		if (matchedType) {
			return {
				type: matchedType.id,
				geometry: matchedType.geometry,
			};
		}

		const normType = normalizeRegistryKey(rawType);
		return normType
			? {
					type: normType,
					geometry: "point",
			  }
			: null;
	}

	if (rawClass) {
		const matchedClass = findTypeInRegistry(registrySource, rawClass);
		if (matchedClass) {
			return {
				type: matchedClass.id,
				geometry: matchedClass.geometry,
			};
		}
		const normClass = normalizeRegistryKey(rawClass);
		if (normClass) {
			return {
				type: normClass,
				geometry: "point",
			};
		}
	}

	return null;
}

/**
 * Определяет тип/класс и геометрию заметки по реестру; для точки («место» или неизвестного типа)
 * учитывает также поле `класс`.
 */
export function parseTravelNoteCategory(
	frontmatter: FrontMatterCache | Record<string, unknown> | undefined,
	registrySource: RegistrySource = DEFAULT_REGISTRY,
): ResolvedCategory | null {
	if (!frontmatter) {
		return null;
	}
	const rawType = extractFirstElementString(readFrontmatterField(frontmatter, "type"));
	const rawClass = extractFirstElementString(readFrontmatterField(frontmatter, "legacyClass"));
	return resolveTypeAndGeometry(rawType, rawClass, registrySource);
}

function parseCoordinateNumber(raw: unknown): number | null {
	if (typeof raw === "number") {
		return Number.isFinite(raw) ? raw : null;
	}
	if (typeof raw !== "string") {
		return null;
	}
	const cleaned = raw
		.trim()
		.replace(/^[([{\s]+|[)\]}\s,;]+$/g, "")
		.trim();
	if (!cleaned) {
		return null;
	}
	const num = Number(cleaned);
	return Number.isFinite(num) ? num : null;
}

/**
 * Терпимо читает координаты из YAML-шапки: массив (`number[]` или `string[]`),
 * строку `"[lat, lon]"`, строку `"lat, lon"` или строку с лишними пробелами.
 */
export function parseCoordinates(value: unknown): [number, number] | null {
	let lat: number | null = null;
	let lon: number | null = null;

	if (Array.isArray(value)) {
		if (value.length === 1 && typeof value[0] === "string") {
			return parseCoordinates(value[0]);
		}
		if (value.length >= 2) {
			lat = parseCoordinateNumber(value[0]);
			lon = parseCoordinateNumber(value[1]);
		}
	} else if (typeof value === "string") {
		const unwrapped = value
			.trim()
			.replace(/^[([{\s]+|[)\]}\s]+$/g, "")
			.trim();
		if (unwrapped) {
			const parts = unwrapped.split(/[\s,;]+/).filter(Boolean);
			if (parts.length === 2) {
				lat = parseCoordinateNumber(parts[0]);
				lon = parseCoordinateNumber(parts[1]);
			}
		}
	}

	if (
		lat === null ||
		lon === null ||
		!Number.isFinite(lat) ||
		!Number.isFinite(lon) ||
		lat < -90 ||
		lat > 90 ||
		lon < -180 ||
		lon > 180
	) {
		return null;
	}

	return [lat, lon];
}

function formatCoordinateNumber(value: number): string {
	const rounded = Number(value.toFixed(6));
	const clean = Object.is(rounded, -0) ? 0 : rounded;
	return String(clean);
}

/**
 * Возвращает пару координат в едином формате строкового списка `[lat, lon]`,
 * чтобы Obsidian отображал поле `координаты` в Properties как обычный список.
 */
export function formatCoordinatesForFrontmatter(
	lat: number,
	lon: number,
): [string, string] {
	const normLon = normalizeLongitude(lon);
	return [formatCoordinateNumber(lat), formatCoordinateNumber(normLon)];
}

/**
 * Единая точка записи поля `координаты` в YAML-шапку заметки.
 */
export function writeCoordinatesToFrontmatter(
	frontmatter: Record<string, unknown>,
	lat: number,
	lon: number,
): [string, string] {
	const pair = formatCoordinatesForFrontmatter(lat, lon);
	frontmatter[resolveFrontmatterKey(frontmatter, "coordinates")] = pair;
	return pair;
}

/**
 * При наличии валидного поля координат в открытой на запись YAML-шапке
 * нормализует его к единому строковому списку без массового обхода остальных заметок.
 */
export function normalizeFrontmatterCoordinates(
	frontmatter: Record<string, unknown>,
): boolean {
	const coordKey = resolveFrontmatterKey(frontmatter, "coordinates");
	if (!(coordKey in frontmatter) || frontmatter[coordKey] == null) {
		return false;
	}
	const parsed = parseCoordinates(frontmatter[coordKey]);
	if (!parsed) {
		return false;
	}
	writeCoordinatesToFrontmatter(frontmatter, parsed[0], parsed[1]);
	return true;
}

function parseCountryIso(value: unknown): string | null {
	const raw = extractFirstElementString(value);
	return raw ? raw.toUpperCase() : null;
}

function parseRawStatus(
	value: unknown,
	registrySource: RegistrySource = DEFAULT_REGISTRY,
): RawNoteStatus {
	const raw = extractFirstElementString(value);
	if (!raw) {
		return null;
	}
	const matched = resolveStatusFromYaml(registrySource, raw);
	return matched ? matched.id : null;
}

function parseOptionalString(value: unknown): string | null {
	return extractFirstElementString(value);
}

export function computeBodyLength(
	content: string,
	cache: CachedMetadata | null | undefined,
): number {
	let body: string;
	const fmEndOffset = cache?.frontmatterPosition?.end?.offset;
	if (typeof fmEndOffset === "number" && fmEndOffset >= 0) {
		body = content.slice(fmEndOffset);
	} else {
		body = content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
	}
	return body.trim().length;
}

export function computeEffectiveStatus(
	rawStatus: RawNoteStatus,
	bodyLength: number,
	settings: Pick<Settings, "describedThreshold" | "registry">,
): EffectiveStatus {
	return computeRegistryEffectiveStatus(
		rawStatus,
		bodyLength,
		settings.describedThreshold,
		settings,
	);
}

function findExistingGoogleMapsKey(
	frontmatter: FrontMatterCache | Record<string, unknown> | undefined,
): string | null {
	if (!frontmatter) {
		return null;
	}
	const record = frontmatter as Record<string, unknown>;
	const aliases = YAML_FIELDS.googleMapsAliases;
	for (const alias of aliases) {
		if (Object.prototype.hasOwnProperty.call(record, alias)) {
			return alias;
		}
	}
	const aliasLowerSet = new Set(aliases.map((a) => a.toLowerCase()));
	for (const key of Object.keys(record)) {
		if (aliasLowerSet.has(key.trim().toLowerCase())) {
			return key;
		}
	}
	return null;
}

/**
 * Извлекает ссылку Google Карт из YAML-шапки (`YAML_FIELDS.googleMaps` и алиасов).
 */
export function parseGoogleMapsUrl(
	frontmatter: FrontMatterCache | Record<string, unknown> | undefined,
): string | null {
	if (!frontmatter) {
		return null;
	}
	const record = frontmatter as Record<string, unknown>;
	const aliases = YAML_FIELDS.googleMapsAliases;
	for (const alias of aliases) {
		const raw = extractFirstElementString(record[alias]);
		if (raw) {
			const parsed = extractAnyHttpUrl(raw);
			if (parsed) {
				return parsed;
			}
		}
	}
	const aliasLowerSet = new Set(aliases.map((a) => a.toLowerCase()));
	for (const [key, val] of Object.entries(record)) {
		if (!aliasLowerSet.has(key.trim().toLowerCase())) {
			continue;
		}
		const raw = extractFirstElementString(val);
		if (raw) {
			const parsed = extractAnyHttpUrl(raw);
			if (parsed) {
				return parsed;
			}
		}
	}
	return null;
}

/**
 * Возвращает существующий ключ поля Google Карт в frontmatter или `YAML_FIELDS.googleMaps`.
 */
export function resolveGoogleMapsFieldKey(
	frontmatter: FrontMatterCache | Record<string, unknown> | undefined,
): string {
	return findExistingGoogleMapsKey(frontmatter) ?? YAML_FIELDS.googleMaps;
}

interface ParsedFrontmatter {
	type: TravelNoteType;
	geometry: TypeGeometry;
	coordinates: [number, number] | null;
	countryIso: string | null;
	rawStatus: RawNoteStatus;
	summary: string | null;
	osm: string | null;
	googleMapsUrl: string | null;
	rawTypeInput: string | null;
	rawClassInput: string | null;
	rawStatusInput: string | null;
}

export function parseTravelFrontmatter(
	frontmatter: FrontMatterCache | undefined,
	registrySource: RegistrySource = DEFAULT_REGISTRY,
): ParsedFrontmatter | null {
	if (!frontmatter) {
		return null;
	}

	const rawTypeInput = extractFirstElementString(readFrontmatterField(frontmatter, "type"));
	const rawClassInput = extractFirstElementString(readFrontmatterField(frontmatter, "legacyClass"));
	const category = resolveTypeAndGeometry(rawTypeInput, rawClassInput, registrySource);
	if (!category) {
		return null;
	}

	const googleMapsUrl = parseGoogleMapsUrl(frontmatter);
	let coordinates = parseCoordinates(readFrontmatterField(frontmatter, "coordinates"));
	if (!coordinates && googleMapsUrl) {
		const coordsFromLink = parseCoordinatesFromGoogleMapsUrl(googleMapsUrl);
		if (coordsFromLink) {
			coordinates = [
				Number(coordsFromLink.lat.toFixed(6)),
				Number(coordsFromLink.lon.toFixed(6)),
			];
		}
	}

	const rawStatusInput = extractFirstElementString(readFrontmatterField(frontmatter, "status"));

	return {
		type: category.type,
		geometry: category.geometry,
		coordinates,
		countryIso: parseCountryIso(readFrontmatterField(frontmatter, "countryIso")),
		rawStatus: parseRawStatus(readFrontmatterField(frontmatter, "status"), registrySource),
		summary: parseOptionalString(readFrontmatterField(frontmatter, "summary")),
		osm: parseOptionalString(readFrontmatterField(frontmatter, "osm")),
		googleMapsUrl,
		rawTypeInput,
		rawClassInput,
		rawStatusInput,
	};
}

/**
 * Индекс заметок путешествий из папки "Путешествия".
 * Генерирует событие "changed" при любых изменениях индекса.
 */
export class NoteIndex extends Events {
	private plugin: Plugin;
	private getSettings: () => Settings;
	private entries = new Map<string, TravelNoteEntry>();
	private bodyLengthCache = new Map<string, BodyLengthCacheEntry>();
	private rawInputCache = new Map<string, RawInputCacheEntry>();
	private initialized = false;
	private rebuildSeq = 0;

	constructor(plugin: Plugin, getSettings: () => Settings) {
		super();
		this.plugin = plugin;
		this.getSettings = getSettings;
	}

	on(name: "changed", callback: () => void, ctx?: unknown): EventRef;
	on(name: string, callback: (...data: unknown[]) => unknown, ctx?: unknown): EventRef {
		return super.on(name, callback, ctx);
	}

	/**
	 * Регистрирует подписки на события vault/metadataCache и строит начальный индекс.
	 */
	start(): void {
		const { metadataCache, vault, workspace } = this.plugin.app;

		this.plugin.registerEvent(
			metadataCache.on("changed", (file, data, cache) => {
				void this.handleFileChanged(file, data, cache);
			}),
		);

		this.plugin.registerEvent(
			metadataCache.on("deleted", (file) => {
				this.handleFileDeleted(file.path);
			}),
		);

		this.plugin.registerEvent(
			vault.on("delete", (file) => {
				this.handleAbstractDeleted(file);
			}),
		);

		this.plugin.registerEvent(
			vault.on("rename", (file, oldPath) => {
				void this.handleRenamed(file, oldPath);
			}),
		);

		workspace.onLayoutReady(() => {
			void this.rebuild();
		});
	}

	async rebuild(): Promise<void> {
		const seq = ++this.rebuildSeq;
		const { vault, metadataCache } = this.plugin.app;
		const rootFolder = this.getSettings().travelRootFolder;
		const files = vault
			.getMarkdownFiles()
			.filter((file) => isTravelNotePath(file.path, rootFolder));

		const nextEntries = new Map<string, TravelNoteEntry>();
		const activePaths = new Set<string>();

		for (const file of files) {
			activePaths.add(file.path);
			const cache = metadataCache.getFileCache(file);
			const entry = await this.buildEntry(file, cache);
			if (seq !== this.rebuildSeq) {
				return;
			}
			if (entry) {
				nextEntries.set(file.path, entry);
			}
		}

		for (const cachedPath of this.bodyLengthCache.keys()) {
			if (!activePaths.has(cachedPath)) {
				this.bodyLengthCache.delete(cachedPath);
			}
		}
		for (const cachedPath of this.rawInputCache.keys()) {
			if (!activePaths.has(cachedPath)) {
				this.rawInputCache.delete(cachedPath);
			}
		}

		this.entries = nextEntries;
		this.initialized = true;
		this.trigger("changed");
	}

	/**
	 * Пересчитывает типы, геометрию и итоговые статусы без повторного чтения файлов при изменении реестра/настроек.
	 */
	recomputeStatuses(): void {
		const settings = this.getSettings();
		let changed = false;

		for (const [path, entry] of this.entries.entries()) {
			const rawInputs = this.rawInputCache.get(path);
			let nextType = entry.type;
			let nextGeometry = entry.geometry;
			let nextRawStatus = entry.rawStatus;

			if (rawInputs) {
				const category = resolveTypeAndGeometry(
					rawInputs.rawType,
					rawInputs.rawClass,
					settings,
				);
				if (category) {
					nextType = category.type;
					nextGeometry = category.geometry;
				}
				const resolvedStatus = rawInputs.rawStatus
					? resolveStatusFromYaml(settings, rawInputs.rawStatus)
					: null;
				nextRawStatus = resolvedStatus ? resolvedStatus.id : null;
			}

			const nextEffective = computeEffectiveStatus(
				nextRawStatus,
				entry.bodyLength,
				settings,
			);

			if (
				nextType !== entry.type ||
				nextGeometry !== entry.geometry ||
				nextRawStatus !== entry.rawStatus ||
				nextEffective !== entry.effectiveStatus
			) {
				entry.type = nextType;
				entry.geometry = nextGeometry;
				entry.rawStatus = nextRawStatus;
				entry.effectiveStatus = nextEffective;
				changed = true;
			}
		}

		if (changed) {
			this.trigger("changed");
		}
	}

	/**
	 * Немедленно обновляет статус уже проиндексированной заметки без ожидания переиндексации.
	 */
	updateEntryStatus(path: string, rawStatusId: RawNoteStatus): void {
		const entry = this.entries.get(path);
		if (!entry) {
			return;
		}
		const settings = this.getSettings();
		const statusDef = rawStatusId ? getStatusById(settings, rawStatusId) : null;
		const normalizedRawId =
			statusDef &&
			statusDef.id !== BUILTIN_STATUS_IDS.NONE &&
			statusDef.id !== BUILTIN_STATUS_IDS.DESCRIBED
				? statusDef.id
				: null;

		const rawCache = this.rawInputCache.get(path);
		if (rawCache) {
			rawCache.rawStatus = normalizedRawId && statusDef ? statusDef.label : null;
		}

		const nextEffective = computeEffectiveStatus(
			normalizedRawId,
			entry.bodyLength,
			settings,
		);
		if (entry.rawStatus === normalizedRawId && entry.effectiveStatus === nextEffective) {
			return;
		}
		entry.rawStatus = normalizedRawId;
		entry.effectiveStatus = nextEffective;
		this.trigger("changed");
	}

	/**
	 * Немедленно обновляет тип и геометрию уже проиндексированной заметки без ожидания переиндексации.
	 */
	updateEntryType(path: string, typeIdOrLabel: string): void {
		const entry = this.entries.get(path);
		if (!entry) {
			return;
		}
		const settings = this.getSettings();
		const matched = findTypeInRegistry(settings, typeIdOrLabel);
		const nextType = matched
			? matched.id
			: normalizeRegistryKey(typeIdOrLabel) || BUILTIN_TYPE_IDS.POINT;
		const nextGeometry: TypeGeometry = matched ? matched.geometry : "point";

		const rawCache = this.rawInputCache.get(path);
		if (rawCache) {
			rawCache.rawType = matched ? matched.label : typeIdOrLabel.trim() || nextType;
			rawCache.rawClass = null;
		}

		if (entry.type === nextType && entry.geometry === nextGeometry) {
			return;
		}
		entry.type = nextType;
		entry.geometry = nextGeometry;
		this.trigger("changed");
	}

	getEntries(): TravelNoteEntry[] {
		return Array.from(this.entries.values());
	}

	getByPath(path: string): TravelNoteEntry | undefined {
		return this.entries.get(path);
	}

	isInitialized(): boolean {
		return this.initialized;
	}

	private async handleFileChanged(
		file: TFile,
		data: string,
		cache: CachedMetadata,
	): Promise<void> {
		const settings = this.getSettings();
		if (!isTravelNotePath(file.path, settings.travelRootFolder) || file.extension !== "md") {
			this.rawInputCache.delete(file.path);
			if (this.entries.delete(file.path)) {
				this.bodyLengthCache.delete(file.path);
				this.trigger("changed");
			}
			return;
		}

		const parsed = parseTravelFrontmatter(cache.frontmatter, settings);
		if (!parsed) {
			this.bodyLengthCache.delete(file.path);
			this.rawInputCache.delete(file.path);
			if (this.entries.delete(file.path)) {
				this.trigger("changed");
			}
			return;
		}

		const bodyLength = computeBodyLength(data, cache);
		this.bodyLengthCache.set(file.path, {
			mtime: file.stat.mtime,
			length: bodyLength,
		});
		this.rawInputCache.set(file.path, {
			rawType: parsed.rawTypeInput,
			rawClass: parsed.rawClassInput,
			rawStatus: parsed.rawStatusInput,
		});

		const entry = this.createEntry(file, parsed, bodyLength);
		this.entries.set(file.path, entry);
		this.trigger("changed");
	}

	private handleFileDeleted(path: string): void {
		this.bodyLengthCache.delete(path);
		this.rawInputCache.delete(path);
		if (this.entries.delete(path)) {
			this.trigger("changed");
		}
	}

	private handleAbstractDeleted(file: TAbstractFile): void {
		if (file instanceof TFile) {
			this.handleFileDeleted(file.path);
			return;
		}

		const prefix = `${file.path}/`;
		let removed = false;
		for (const path of Array.from(this.entries.keys())) {
			if (path.startsWith(prefix)) {
				this.entries.delete(path);
				removed = true;
			}
		}
		for (const path of Array.from(this.bodyLengthCache.keys())) {
			if (path.startsWith(prefix)) {
				this.bodyLengthCache.delete(path);
			}
		}
		for (const path of Array.from(this.rawInputCache.keys())) {
			if (path.startsWith(prefix)) {
				this.rawInputCache.delete(path);
			}
		}
		if (removed) {
			this.trigger("changed");
		}
	}

	private async handleRenamed(file: TAbstractFile, oldPath: string): Promise<void> {
		const hadOldEntry = this.entries.delete(oldPath);
		const oldBodyCache = this.bodyLengthCache.get(oldPath);
		this.bodyLengthCache.delete(oldPath);
		this.rawInputCache.delete(oldPath);

		const rootFolder = this.getSettings().travelRootFolder;
		if (
			!(file instanceof TFile) ||
			file.extension !== "md" ||
			!isTravelNotePath(file.path, rootFolder)
		) {
			if (hadOldEntry) {
				this.trigger("changed");
			}
			return;
		}

		if (oldBodyCache && oldBodyCache.mtime === file.stat.mtime) {
			this.bodyLengthCache.set(file.path, oldBodyCache);
		}

		const cache = this.plugin.app.metadataCache.getFileCache(file);
		const entry = await this.buildEntry(file, cache);
		if (entry) {
			this.entries.set(file.path, entry);
			this.trigger("changed");
		} else if (hadOldEntry) {
			this.trigger("changed");
		}
	}

	private async buildEntry(
		file: TFile,
		cache: CachedMetadata | null,
	): Promise<TravelNoteEntry | null> {
		const settings = this.getSettings();
		const parsed = parseTravelFrontmatter(cache?.frontmatter, settings);
		if (!parsed) {
			this.bodyLengthCache.delete(file.path);
			this.rawInputCache.delete(file.path);
			return null;
		}

		const cachedBody = this.bodyLengthCache.get(file.path);
		let bodyLength: number;
		if (cachedBody && cachedBody.mtime === file.stat.mtime) {
			bodyLength = cachedBody.length;
		} else {
			const content = await this.plugin.app.vault.cachedRead(file);
			bodyLength = computeBodyLength(content, cache);
			this.bodyLengthCache.set(file.path, {
				mtime: file.stat.mtime,
				length: bodyLength,
			});
		}

		this.rawInputCache.set(file.path, {
			rawType: parsed.rawTypeInput,
			rawClass: parsed.rawClassInput,
			rawStatus: parsed.rawStatusInput,
		});

		return this.createEntry(file, parsed, bodyLength);
	}

	private createEntry(
		file: TFile,
		parsed: ParsedFrontmatter,
		bodyLength: number,
	): TravelNoteEntry {
		const settings = this.getSettings();
		return {
			path: file.path,
			basename: file.basename,
			type: parsed.type,
			geometry: parsed.geometry,
			coordinates: parsed.coordinates,
			countryIso: parsed.countryIso,
			rawStatus: parsed.rawStatus,
			effectiveStatus: computeEffectiveStatus(
				parsed.rawStatus,
				bodyLength,
				settings,
			),
			summary: parsed.summary,
			osm: parsed.osm,
			googleMapsUrl: parsed.googleMapsUrl,
			bodyLength,
		};
	}
}
