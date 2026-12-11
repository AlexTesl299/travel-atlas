import type { Feature, FeatureCollection, MultiPolygon, Point, Polygon } from "geojson";
import type {
	ExpressionSpecification,
	LayerSpecification,
	StyleSpecification,
} from "maplibre-gl";
import { getCountriesGeoJSON } from "./countries";
import { resolveCountryId } from "./countryCodes";
import { getUiLocale } from "./i18n";
import { makeEmojiIconId, PLAIN_EMOJI_FRAME } from "./mapEmojiIcons";
import { type EffectiveStatus, stripOrderPrefix, type TravelNoteEntry } from "./noteIndex";
import {
	buildInverseMaskFeatureCollection,
	computeAntimeridianBounds,
	createCirclePolygon,
	getCityPlaceEntries,
	getNormalizedCoordinates,
	getSiblingPlaceEntries,
	simplifyPolygonGeometry,
	splitGeometryAtAntimeridian,
} from "./noteMapMask";
import {
	BUILTIN_STATUS_IDS,
	BUILTIN_TYPE_IDS,
	findTypeInRegistry,
	getAllStatuses,
	getAllTypes,
	getCustomTypes,
	getPriorityStatuses,
	getStatusColor,
	getStatusEmoji,
	getTypeColor,
	getTypeEmoji,
	isNoneStatusId,
	type RegistrySource,
} from "./registry";
import {
	clampMarkerSizeOffset,
	DEFAULT_SETTINGS,
	MARKER_SIZE_ALL_FILTER,
	markerSizeOffsetToScale,
	OPENFREEMAP_PLANET_SOURCE_URL,
	type Settings,
} from "./settings";

export { OPENFREEMAP_PLANET_SOURCE_URL };
export const OPENFREEMAP_GLYPHS_URL = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";

export interface MapThemeColors {
	backgroundPrimary: string;
	backgroundSecondary: string;
	textMuted: string;
	textNormal: string;
	border: string;
}

const DEFAULT_THEME_COLORS: MapThemeColors = {
	backgroundPrimary: "#1e1e1e",
	backgroundSecondary: "#262626",
	textMuted: "#999999",
	textNormal: "#dadada",
	border: "#363636",
};

type RgbaTuple = [number, number, number, number];

function parseColorWithCanvas(color: string): RgbaTuple | null {
	if (typeof document === "undefined") {
		return null;
	}
	const canvas = document.createElement("canvas");
	canvas.width = 1;
	canvas.height = 1;
	const ctx = canvas.getContext("2d");
	if (!ctx) {
		return null;
	}
	ctx.clearRect(0, 0, 1, 1);
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, 1, 1);
	const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
	return [r, g, b, a / 255];
}

function parseColorToRgba(color: string, fallback: RgbaTuple): RgbaTuple {
	const trimmed = color.trim();
	const rgbMatch = trimmed.match(
		/^rgba?\(\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d+(?:\.\d+)?))?\s*\)$/i,
	);
	if (rgbMatch) {
		return [
			Math.round(Number(rgbMatch[1])),
			Math.round(Number(rgbMatch[2])),
			Math.round(Number(rgbMatch[3])),
			rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1,
		];
	}

	const hexMatch = trimmed.match(/^#([0-9a-f]{3,8})$/i);
	if (hexMatch) {
		const hex = hexMatch[1];
		if (hex.length === 3 || hex.length === 4) {
			const r = parseInt(hex[0] + hex[0], 16);
			const g = parseInt(hex[1] + hex[1], 16);
			const b = parseInt(hex[2] + hex[2], 16);
			const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
			return [r, g, b, a];
		}
		if (hex.length === 6 || hex.length === 8) {
			const r = parseInt(hex.slice(0, 2), 16);
			const g = parseInt(hex.slice(2, 4), 16);
			const b = parseInt(hex.slice(4, 6), 16);
			const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
			return [r, g, b, a];
		}
	}

	return parseColorWithCanvas(trimmed) ?? fallback;
}

function formatRgba([r, g, b, a]: RgbaTuple): string {
	const clampByte = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
	const clampAlpha = Math.max(0, Math.min(1, a));
	if (clampAlpha >= 0.999) {
		return `rgb(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)})`;
	}
	return `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, ${Number(clampAlpha.toFixed(3))})`;
}

function mixColors(baseColor: string, targetColor: string, weight: number): string {
	const [r1, g1, b1, a1] = parseColorToRgba(baseColor, [30, 30, 30, 1]);
	const [r2, g2, b2, a2] = parseColorToRgba(targetColor, [30, 30, 30, 1]);
	const t = Math.max(0, Math.min(1, weight));
	return formatRgba([
		r1 + (r2 - r1) * t,
		g1 + (g2 - g1) * t,
		b1 + (b2 - b1) * t,
		a1 + (a2 - a1) * t,
	]);
}

function withAlpha(color: string, alpha: number): string {
	const [r, g, b] = parseColorToRgba(color, [200, 200, 200, 1]);
	return formatRgba([r, g, b, alpha]);
}

function resolveCssVariableColor(
	targetEl: HTMLElement,
	varName: string,
	fallback: string,
): string {
	const raw = getComputedStyle(targetEl).getPropertyValue(varName).trim();
	if (!raw) {
		return fallback;
	}

	const probe = targetEl.createSpan({ cls: "travel-atlas-css-probe" });
	probe.style.color = `var(${varName})`;
	try {
		const computed = getComputedStyle(probe).color;
		const parsed = parseColorToRgba(computed, [0, 0, 0, 0]);
		if (parsed[3] === 0) {
			return fallback;
		}
		return formatRgba(parsed);
	} finally {
		probe.remove();
	}
}

/**
 * Читает цвета текущей темы Obsidian из CSS-переменных через getComputedStyle.
 */
export function readObsidianMapColors(targetEl?: HTMLElement): MapThemeColors {
	if (typeof activeDocument === "undefined" || typeof getComputedStyle === "undefined") {
		return { ...DEFAULT_THEME_COLORS };
	}

	const host = targetEl ?? activeDocument.body;
	return {
		backgroundPrimary: resolveCssVariableColor(
			host,
			"--background-primary",
			DEFAULT_THEME_COLORS.backgroundPrimary,
		),
		backgroundSecondary: resolveCssVariableColor(
			host,
			"--background-secondary",
			DEFAULT_THEME_COLORS.backgroundSecondary,
		),
		textMuted: resolveCssVariableColor(
			host,
			"--text-muted",
			DEFAULT_THEME_COLORS.textMuted,
		),
		textNormal: resolveCssVariableColor(
			host,
			"--text-normal",
			DEFAULT_THEME_COLORS.textNormal,
		),
		border: resolveCssVariableColor(
			host,
			"--background-modifier-border",
			DEFAULT_THEME_COLORS.border,
		),
	};
}

/**
 * Подписи карты на языке плагина: сначала название на этом языке, затем английское/латиница/местное.
 */
function getLocalizedNameExpression(): ExpressionSpecification {
	const preferred: ExpressionSpecification[] =
		getUiLocale() === "ru" ? [["get", "name:ru"], ["get", "name:en"]] : [["get", "name:en"]];
	return ["coalesce", ...preferred, ["get", "name:latin"], ["get", "name"]];
}

const IS_POLYGON: ExpressionSpecification = [
	"match",
	["geometry-type"],
	["Polygon", "MultiPolygon"],
	true,
	false,
];

const IS_LINE: ExpressionSpecification = [
	"match",
	["geometry-type"],
	["LineString", "MultiLineString"],
	true,
	false,
];

const IS_POINT: ExpressionSpecification = [
	"match",
	["geometry-type"],
	["Point", "MultiPoint"],
	true,
	false,
];

const MARKER_SIZE_SCALE_EXPR: ExpressionSpecification = [
	"coalesce",
	["get", "sizeScale"],
	1,
];

export interface MarkerSizeDraft {
	typeId: string;
	statusId: string;
	sizeOffset: number;
}

/**
 * Вычисляет итоговый сдвиг размера значка для конкретной пары `(typeId, statusId)`
 * с учётом специфичности правил и активного черновика предпросмотра.
 */
export function resolveMarkerSizeOffset(
	settings: Pick<Settings, "markerSizeRules"> = DEFAULT_SETTINGS,
	typeId: string,
	statusId: string,
	previewDraft: MarkerSizeDraft | null = null,
): number {
	if (previewDraft) {
		const matchesType =
			previewDraft.typeId === MARKER_SIZE_ALL_FILTER || previewDraft.typeId === typeId;
		const matchesStatus =
			previewDraft.statusId === MARKER_SIZE_ALL_FILTER ||
			previewDraft.statusId === statusId;
		if (matchesType && matchesStatus) {
			return clampMarkerSizeOffset(previewDraft.sizeOffset);
		}
	}

	const rules = settings.markerSizeRules ?? [];
	let bestSpecificity = -1;
	let bestOffset = 0;

	for (const rule of rules) {
		const matchesType =
			rule.typeId === MARKER_SIZE_ALL_FILTER || rule.typeId === typeId;
		const matchesStatus =
			rule.statusId === MARKER_SIZE_ALL_FILTER || rule.statusId === statusId;
		if (!matchesType || !matchesStatus) {
			continue;
		}
		const specificity =
			(rule.typeId !== MARKER_SIZE_ALL_FILTER ? 2 : 0) +
			(rule.statusId !== MARKER_SIZE_ALL_FILTER ? 1 : 0);
		if (specificity >= bestSpecificity) {
			bestSpecificity = specificity;
			bestOffset = rule.sizeOffset;
		}
	}

	return clampMarkerSizeOffset(bestOffset);
}

/**
 * Возвращает числовой множитель размера для значка/зоны без привязки к границе.
 */
export function resolveMarkerSizeScale(
	settings: Pick<Settings, "markerSizeRules"> = DEFAULT_SETTINGS,
	typeId: string,
	statusId: string,
	previewDraft: MarkerSizeDraft | null = null,
): number {
	return markerSizeOffsetToScale(
		resolveMarkerSizeOffset(settings, typeId, statusId, previewDraft),
	);
}

export function statusToColor(status: EffectiveStatus, settings: RegistrySource): string {
	return getStatusColor(status, settings);
}

function getStatusRank(status: EffectiveStatus, source: RegistrySource): number {
	if (isNoneStatusId(status)) {
		return Number.MAX_SAFE_INTEGER;
	}
	const ordered = getPriorityStatuses(source);
	const idx = ordered.findIndex((item) => item.id === status);
	return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
}

function hasHigherPriorityStatus(
	candidate: TravelNoteEntry,
	current: TravelNoteEntry | undefined,
	source: RegistrySource,
): boolean {
	if (!current) {
		return true;
	}
	return (
		getStatusRank(candidate.effectiveStatus, source) <
		getStatusRank(current.effectiveStatus, source)
	);
}

export function buildCountryEntryMap(
	entries: readonly TravelNoteEntry[],
	settings: RegistrySource = DEFAULT_SETTINGS,
): Record<string, TravelNoteEntry> {
	const result: Record<string, TravelNoteEntry> = {};

	for (const entry of entries) {
		if (entry.geometry !== "country" || !entry.countryIso) {
			continue;
		}
		const countryId = resolveCountryId(entry.countryIso);
		if (!countryId) {
			continue;
		}
		if (hasHigherPriorityStatus(entry, result[countryId], settings)) {
			result[countryId] = entry;
		}
	}

	return result;
}

export function buildCountryStatusMap(
	entries: readonly TravelNoteEntry[],
	settings: RegistrySource = DEFAULT_SETTINGS,
): Record<string, EffectiveStatus> {
	const entryMap = buildCountryEntryMap(entries, settings);
	const result: Record<string, EffectiveStatus> = {};
	for (const [countryId, entry] of Object.entries(entryMap)) {
		result[countryId] = entry.effectiveStatus;
	}
	return result;
}

export interface MapFilters {
	showCountries: boolean;
	showCities: boolean;
	showPlaces: boolean;
	placeTypes: Record<string, boolean>;
	statuses: Record<EffectiveStatus, boolean>;
}

export function createDefaultMapFilters(
	settings?: RegistrySource,
): MapFilters {
	const placeTypes: Record<string, boolean> = {};
	for (const typeCfg of getCustomTypes(settings)) {
		placeTypes[typeCfg.id] = true;
	}
	const statuses: Record<EffectiveStatus, boolean> = {};
	for (const statusDef of getAllStatuses(settings)) {
		statuses[statusDef.id] = true;
	}
	return {
		showCountries: true,
		showCities: true,
		showPlaces: true,
		placeTypes,
		statuses,
	};
}

export const DEFAULT_MAP_FILTERS: MapFilters = createDefaultMapFilters();

export function isStatusFilterEnabled(
	filters: MapFilters,
	status: EffectiveStatus,
): boolean {
	return filters.statuses[status] !== false;
}

export function isPlaceTypeFilterEnabled(
	filters: MapFilters,
	typeId: string,
): boolean {
	return filters.placeTypes?.[typeId] !== false;
}

function getAllowedFilterStatuses(
	filters: MapFilters,
	settings: RegistrySource = DEFAULT_SETTINGS,
): EffectiveStatus[] {
	return getAllStatuses(settings)
		.map((item) => item.id)
		.filter((status) => isStatusFilterEnabled(filters, status));
}

export function darkenColor(color: string, weight = 0.48): string {
	return mixColors(color, "#000000", weight);
}

export function buildStatusMatchExpression(
	settings: RegistrySource = DEFAULT_SETTINGS,
): ExpressionSpecification | string {
	const defaultColor = getStatusColor(BUILTIN_STATUS_IDS.NONE, settings);
	const pairs: string[] = [];
	for (const item of getPriorityStatuses(settings)) {
		pairs.push(item.id, item.color);
	}
	if (pairs.length === 0) {
		return defaultColor;
	}
	return [
		"match",
		["get", "status"],
		...pairs,
		defaultColor,
	] as unknown as ExpressionSpecification;
}

function getColoredPointTypes(settings: RegistrySource): Array<{ id: string; color: string }> {
	const result: Array<{ id: string; color: string }> = [];
	for (const typeEntry of getAllTypes(settings)) {
		if (typeEntry.geometry !== "point") {
			continue;
		}
		if (getTypeEmoji(settings, typeEntry.id)) {
			continue;
		}
		const typeColor = getTypeColor(settings, typeEntry.id);
		if (typeColor) {
			result.push({ id: typeEntry.id, color: typeColor });
		}
	}
	return result;
}

export function buildPointCircleColorExpression(
	settings: RegistrySource = DEFAULT_SETTINGS,
): ExpressionSpecification | string {
	const statusColorExpr = buildStatusMatchExpression(settings);
	const colored = getColoredPointTypes(settings);
	if (colored.length === 0) {
		return statusColorExpr;
	}
	const pairs: unknown[] = [];
	for (const item of colored) {
		pairs.push(item.id, item.color);
	}
	return [
		"match",
		["get", "filterType"],
		...pairs,
		statusColorExpr,
	] as unknown as ExpressionSpecification;
}

export function buildPointCircleStrokeColorExpression(
	settings: RegistrySource = DEFAULT_SETTINGS,
	backgroundColor: string,
): ExpressionSpecification | string {
	const colored = getColoredPointTypes(settings);
	if (colored.length === 0) {
		return backgroundColor;
	}
	const coloredIds = colored.map((item) => item.id);
	return [
		"case",
		[
			"all",
			["in", ["get", "filterType"], ["literal", coloredIds]],
			["!=", ["get", "status"], BUILTIN_STATUS_IDS.NONE],
		],
		buildStatusMatchExpression(settings),
		backgroundColor,
	] as unknown as ExpressionSpecification;
}

export function buildPointCircleStrokeWidthExpression(
	settings: RegistrySource = DEFAULT_SETTINGS,
): ExpressionSpecification {
	const strokeScaleExpr: unknown = [
		"min",
		1.4,
		["max", 0.65, MARKER_SIZE_SCALE_EXPR],
	];
	const colored = getColoredPointTypes(settings);
	if (colored.length === 0) {
		return [
			"interpolate",
			["linear"],
			["zoom"],
			2,
			["*", 0.6, strokeScaleExpr],
			8,
			["*", 1, strokeScaleExpr],
			14,
			["*", 1.4, strokeScaleExpr],
		] as unknown as ExpressionSpecification;
	}
	const coloredIds = colored.map((item) => item.id);
	const hasStatusRing: unknown = [
		"all",
		["in", ["get", "filterType"], ["literal", coloredIds]],
		["!=", ["get", "status"], BUILTIN_STATUS_IDS.NONE],
	];
	return [
		"interpolate",
		["linear"],
		["zoom"],
		2,
		["*", ["case", hasStatusRing, 1.3, 0.6], strokeScaleExpr],
		8,
		["*", ["case", hasStatusRing, 2, 1], strokeScaleExpr],
		14,
		["*", ["case", hasStatusRing, 2.6, 1.4], strokeScaleExpr],
	] as unknown as ExpressionSpecification;
}

export function buildCityFillColorExpression(
	settings: RegistrySource = DEFAULT_SETTINGS,
): ExpressionSpecification | string {
	const defaultColor = getStatusColor(BUILTIN_STATUS_IDS.NONE, settings);
	const pairs: string[] = [];
	for (const item of getPriorityStatuses(settings)) {
		const fillWeight = item.id === BUILTIN_STATUS_IDS.VISITED ? 0.7 : 0.28;
		pairs.push(item.id, darkenColor(item.color, fillWeight));
	}
	const defaultFill = darkenColor(defaultColor, 0.28);
	if (pairs.length === 0) {
		return defaultFill;
	}
	return [
		"match",
		["get", "status"],
		...pairs,
		defaultFill,
	] as unknown as ExpressionSpecification;
}

export function buildCityBorderColorExpression(
	settings: RegistrySource = DEFAULT_SETTINGS,
): ExpressionSpecification | string {
	const defaultColor = getStatusColor(BUILTIN_STATUS_IDS.NONE, settings);
	const pairs: string[] = [];
	for (const item of getPriorityStatuses(settings)) {
		const borderWeight = item.id === BUILTIN_STATUS_IDS.VISITED ? 0.86 : 0.58;
		pairs.push(item.id, darkenColor(item.color, borderWeight));
	}
	const defaultBorder = darkenColor(defaultColor, 0.58);
	if (pairs.length === 0) {
		return defaultBorder;
	}
	return [
		"match",
		["get", "status"],
		...pairs,
		defaultBorder,
	] as unknown as ExpressionSpecification;
}

export function isCountryEntryVisible(
	entry: TravelNoteEntry,
	settings: RegistrySource,
	filters: MapFilters,
): boolean {
	if (entry.geometry !== "country") {
		return false;
	}
	const matched = findTypeInRegistry(settings, entry.type);
	return !matched || matched.builtin || isPlaceTypeFilterEnabled(filters, matched.id);
}

export function buildCountryFillColorExpression(
	settings: Settings,
	entries: readonly TravelNoteEntry[],
	filters: MapFilters = DEFAULT_MAP_FILTERS,
): ExpressionSpecification | string {
	const fallbackColor = isStatusFilterEnabled(filters, BUILTIN_STATUS_IDS.NONE)
		? getStatusColor(BUILTIN_STATUS_IDS.NONE, settings)
		: "rgba(0, 0, 0, 0)";
	const visibleEntries = entries.filter((entry) =>
		isCountryEntryVisible(entry, settings, filters),
	);
	const statusMap = buildCountryStatusMap(visibleEntries, settings);
	const pairs: string[] = [];

	for (const [countryId, status] of Object.entries(statusMap)) {
		if (isNoneStatusId(status)) {
			continue;
		}
		const color = isStatusFilterEnabled(filters, status)
			? statusToColor(status, settings)
			: "rgba(0, 0, 0, 0)";
		pairs.push(countryId, color);
	}

	if (pairs.length === 0) {
		return fallbackColor;
	}

	return [
		"match",
		["get", "id"],
		...pairs,
		fallbackColor,
	] as unknown as ExpressionSpecification;
}

function hasAnyVisiblePointCategory(
	filters: MapFilters,
	settings: RegistrySource = DEFAULT_SETTINGS,
): boolean {
	if (filters.showPlaces) {
		return true;
	}
	return getCustomTypes(settings).some(
		(item) => item.geometry === "point" && isPlaceTypeFilterEnabled(filters, item.id),
	);
}

export function buildPlacesLayerFilter(
	filters: MapFilters,
	settings: RegistrySource = DEFAULT_SETTINGS,
): ExpressionSpecification | null {
	const allowedTypes: string[] = [];
	if (filters.showCities) {
		allowedTypes.push(BUILTIN_TYPE_IDS.CITY);
		for (const customType of getCustomTypes(settings)) {
			if (customType.geometry === "city" && isPlaceTypeFilterEnabled(filters, customType.id)) {
				allowedTypes.push(customType.id);
			}
		}
	}
	if (filters.showPlaces) {
		allowedTypes.push(BUILTIN_TYPE_IDS.POINT);
	}
	for (const customType of getCustomTypes(settings)) {
		if (customType.geometry === "point" && isPlaceTypeFilterEnabled(filters, customType.id)) {
			allowedTypes.push(customType.id);
		}
	}

	const allowedStatuses = getAllowedFilterStatuses(filters, settings);
	if (allowedTypes.length === 0 || allowedStatuses.length === 0) {
		return null;
	}

	return [
		"all",
		[
			"match",
			["coalesce", ["get", "filterType"], ["get", "markerKind"]],
			allowedTypes,
			true,
			false,
		],
		["match", ["get", "status"], allowedStatuses, true, false],
	] as unknown as ExpressionSpecification;
}

export function buildPlacesCircleFilter(
	placesFilter: ExpressionSpecification | null,
	filters: MapFilters = DEFAULT_MAP_FILTERS,
	settings: RegistrySource = DEFAULT_SETTINGS,
): ExpressionSpecification | null {
	if (!placesFilter || !hasAnyVisiblePointCategory(filters, settings)) {
		return null;
	}
	return [
		"all",
		placesFilter,
		["!=", ["get", "markerKind"], "city"],
		["==", ["coalesce", ["get", "iconId"], ""], ""],
	] as unknown as ExpressionSpecification;
}

export function buildPlacesEmojiFilter(
	placesFilter: ExpressionSpecification | null,
	filters: MapFilters = DEFAULT_MAP_FILTERS,
	settings: RegistrySource = DEFAULT_SETTINGS,
): ExpressionSpecification | null {
	if (!placesFilter || !hasAnyVisiblePointCategory(filters, settings)) {
		return null;
	}
	return [
		"all",
		placesFilter,
		["!=", ["get", "markerKind"], "city"],
		["!=", ["coalesce", ["get", "iconId"], ""], ""],
	] as unknown as ExpressionSpecification;
}

export function buildCitiesLayerFilter(
	filters: MapFilters,
	settings: RegistrySource = DEFAULT_SETTINGS,
): ExpressionSpecification | null {
	if (!filters.showCities) {
		return null;
	}
	const allowedStatuses = getAllowedFilterStatuses(filters, settings);
	if (allowedStatuses.length === 0) {
		return null;
	}
	const allowedCityTypes: string[] = [BUILTIN_TYPE_IDS.CITY];
	for (const customType of getCustomTypes(settings)) {
		if (customType.geometry === "city" && isPlaceTypeFilterEnabled(filters, customType.id)) {
			allowedCityTypes.push(customType.id);
		}
	}

	return [
		"all",
		[
			"match",
			["coalesce", ["get", "filterType"], BUILTIN_TYPE_IDS.CITY],
			allowedCityTypes,
			true,
			false,
		],
		["match", ["get", "status"], allowedStatuses, true, false],
	] as unknown as ExpressionSpecification;
}

export type CityPolygonProvider = (osm: string | null | undefined) => Polygon | MultiPolygon | null;

export function buildCitiesGeoJSON(
	entries: readonly TravelNoteEntry[],
	getCityPolygon?: CityPolygonProvider,
	settings: Settings = DEFAULT_SETTINGS,
	previewDraft: MarkerSizeDraft | null = null,
): FeatureCollection<Polygon | MultiPolygon> {
	const features: Array<Feature<Polygon | MultiPolygon>> = [];

	for (const entry of entries) {
		if (entry.geometry !== "city") {
			continue;
		}
		const matchedType = findTypeInRegistry(settings, entry.type);
		const resolvedTypeId = matchedType ? matchedType.id : entry.type;
		const filterType =
			matchedType && !matchedType.builtin ? matchedType.id : BUILTIN_TYPE_IDS.CITY;
		const realPolygon = entry.osm ? getCityPolygon?.(entry.osm) ?? null : null;
		if (realPolygon) {
			features.push({
				type: "Feature",
				id: entry.path,
				properties: {
					path: entry.path,
					name: stripOrderPrefix(entry.basename),
					filterType,
					status: entry.effectiveStatus,
					countryIso: entry.countryIso ?? "",
				},
				geometry: splitGeometryAtAntimeridian(realPolygon),
			});
			continue;
		}

		if (!entry.coordinates) {
			continue;
		}
		const [lat, lon] = entry.coordinates;
		const zoneScale = resolveMarkerSizeScale(
			settings,
			resolvedTypeId,
			entry.effectiveStatus,
			previewDraft,
		);
		features.push({
			type: "Feature",
			id: entry.path,
			properties: {
				path: entry.path,
				name: stripOrderPrefix(entry.basename),
				filterType,
				status: entry.effectiveStatus,
				countryIso: entry.countryIso ?? "",
			},
			geometry: {
				type: "Polygon",
				coordinates: createCirclePolygon(lat, lon, 3 * zoneScale),
			},
		});
	}

	return {
		type: "FeatureCollection",
		features,
	};
}

export function buildPlacesGeoJSON(
	entries: readonly TravelNoteEntry[],
	settings: Settings = DEFAULT_SETTINGS,
	previewDraft: MarkerSizeDraft | null = null,
): FeatureCollection<Point> {
	const features: Array<Feature<Point>> = [];

	for (const entry of entries) {
		if (entry.geometry === "country" || !entry.coordinates) {
			continue;
		}
		const [lat, lon] = entry.coordinates;
		const markerKind = entry.geometry === "city" ? "city" : "point";
		const matchedType = findTypeInRegistry(settings, entry.type);
		const resolvedTypeId = matchedType ? matchedType.id : entry.type;
		const filterType =
			matchedType && !matchedType.builtin
				? matchedType.id
				: entry.geometry === "city"
					? BUILTIN_TYPE_IDS.CITY
					: BUILTIN_TYPE_IDS.POINT;
		const sizeScale =
			entry.geometry === "point"
				? resolveMarkerSizeScale(
						settings,
						resolvedTypeId,
						entry.effectiveStatus,
						previewDraft,
					)
				: 1;
		const typeEmoji =
			entry.geometry === "city" ? "" : getTypeEmoji(settings, entry.type);
		const typeColor =
			entry.geometry === "city" || typeEmoji ? "" : getTypeColor(settings, entry.type);
		const statusEmoji =
			entry.geometry === "city" || typeEmoji || typeColor
				? ""
				: getStatusEmoji(entry.effectiveStatus, settings, true);
		const emoji = typeEmoji || statusEmoji;
		const iconId = typeEmoji
			? makeEmojiIconId(typeEmoji, getStatusColor(entry.effectiveStatus, settings))
			: statusEmoji
				? makeEmojiIconId(statusEmoji, PLAIN_EMOJI_FRAME)
				: "";

		features.push({
			type: "Feature",
			id: entry.path,
			properties: {
				path: entry.path,
				name: stripOrderPrefix(entry.basename),
				type: entry.type,
				markerKind,
				filterType,
				typeColor,
				status: entry.effectiveStatus,
				countryIso: entry.countryIso ?? "",
				emoji,
				iconId,
				sizeScale,
			},
			geometry: {
				type: "Point",
				coordinates: [lon, lat],
			},
		});
	}

	return {
		type: "FeatureCollection",
		features,
	};
}

const COMMON_COUNTRY_NAME_ALIASES: Record<string, readonly string[]> = {
	RU: ["россия", "российская федерация"],
	US: ["сша", "соединенные штаты", "соединенные штаты америки", "соединённые штаты"],
	GB: ["великобритания", "соединенное королевство"],
	CZ: ["чехия", "чешская республика"],
	AE: ["оаэ", "объединенные арабские эмираты"],
	KR: ["южная корея", "республика корея"],
	KP: ["северная корея", "кндр"],
	NL: ["нидерланды", "голландия"],
	BY: ["беларусь", "белоруссия"],
	MD: ["молдова", "молдавия"],
	MK: ["северная македония", "македония"],
	VA: ["ватикан"],
};

function createRegionDisplayNames(locale: string): Intl.DisplayNames | null {
	try {
		if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
			return new Intl.DisplayNames([locale], { type: "region" });
		}
	} catch {
		// Игнорируем отсутствие ICU-локали в тестовой среде.
	}
	return null;
}

const REGION_DISPLAY_RU = createRegionDisplayNames("ru");
const REGION_DISPLAY_EN = createRegionDisplayNames("en");

function addLowerNameVariant(target: Set<string>, raw: string | null | undefined): void {
	if (!raw) {
		return;
	}
	const trimmed = raw.trim().toLowerCase();
	if (!trimmed) {
		return;
	}
	target.add(trimmed);
	const noYo = trimmed.replace(/ё/g, "е");
	if (noYo !== trimmed) {
		target.add(noYo);
	}
}

export interface LabelHighlightPaint {
	textColor: ExpressionSpecification | string;
	textHaloColor: ExpressionSpecification | string;
}

function buildTextHaloExpression(
	highlightCondition: ExpressionSpecification,
	backgroundColor: string,
): ExpressionSpecification | string {
	const [r, g, b] = parseColorToRgba(backgroundColor, [30, 30, 30, 1]);
	const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
	if (luminance <= 140) {
		return backgroundColor;
	}
	return [
		"case",
		highlightCondition,
		"rgba(20, 24, 30, 0.78)",
		backgroundColor,
	] as unknown as ExpressionSpecification;
}

export function buildCountryLabelPaintProps(
	colors: MapThemeColors,
	settings: Settings,
	entries: readonly TravelNoteEntry[],
	filters: MapFilters,
	baseLabelColor: string,
	backgroundColor: string,
): LabelHighlightPaint {
	if (!settings.highlightColoredLabels || !filters.showCountries) {
		return {
			textColor: baseLabelColor,
			textHaloColor: backgroundColor,
		};
	}

	const visibleCountryEntries = entries.filter((entry) =>
		isCountryEntryVisible(entry, settings, filters),
	);
	const entryMap = buildCountryEntryMap(visibleCountryEntries, settings);
	const coloredIds: string[] = [];
	for (const [countryId, entry] of Object.entries(entryMap)) {
		if (
			!isNoneStatusId(entry.effectiveStatus) &&
			isStatusFilterEnabled(filters, entry.effectiveStatus)
		) {
			coloredIds.push(countryId);
		}
	}

	if (coloredIds.length === 0) {
		return {
			textColor: baseLabelColor,
			textHaloColor: backgroundColor,
		};
	}

	const coloredSet = new Set(coloredIds);
	const polygonFeatures: Array<Feature<Polygon | MultiPolygon>> = [];
	const iso2Set = new Set<string>();
	const nameSet = new Set<string>();

	for (const countryId of coloredIds) {
		const entry = entryMap[countryId];
		if (entry) {
			addLowerNameVariant(nameSet, stripOrderPrefix(entry.basename));
		}
	}

	for (const feat of getCountriesGeoJSON().features) {
		const countryId = feat.properties.id;
		if (!coloredSet.has(countryId)) {
			continue;
		}
		if (
			feat.geometry.type === "Polygon" ||
			feat.geometry.type === "MultiPolygon"
		) {
			const split = splitGeometryAtAntimeridian(feat.geometry);
			const simplified = simplifyPolygonGeometry(split, 0.05) ?? split;
			if (simplified.coordinates.length > 0) {
				polygonFeatures.push({
					type: "Feature",
					properties: {},
					geometry: simplified,
				});
			}
		}

		addLowerNameVariant(nameSet, feat.properties.name);
		if (feat.properties.name) {
			addLowerNameVariant(
				nameSet,
				feat.properties.name
					.replace(/\bRep\./gi, "Republic")
					.replace(/\bHerz\./gi, "Herzegovina")
					.replace(/\bIs\./gi, "Islands"),
			);
		}

		const iso2 = feat.properties.iso_a2_eh;
		if (iso2 && iso2 !== "-99") {
			iso2Set.add(iso2.toUpperCase());
			for (const alias of COMMON_COUNTRY_NAME_ALIASES[iso2.toUpperCase()] ?? []) {
				addLowerNameVariant(nameSet, alias);
			}
			try {
				addLowerNameVariant(nameSet, REGION_DISPLAY_RU?.of(iso2));
				addLowerNameVariant(nameSet, REGION_DISPLAY_EN?.of(iso2));
			} catch {
				// Игнорируем неподдерживаемый регион.
			}
		}
	}

	const clauses: unknown[] = [];
	if (polygonFeatures.length > 0) {
		clauses.push([
			"within",
			{
				type: "FeatureCollection",
				features: polygonFeatures,
			},
		]);
	}
	if (iso2Set.size > 0) {
		clauses.push([
			"in",
			["upcase", ["coalesce", ["get", "iso_a2"], ["get", "country_code"], ""]],
			["literal", Array.from(iso2Set)],
		]);
	}
	if (nameSet.size > 0) {
		const names = Array.from(nameSet);
		clauses.push(["in", ["downcase", ["coalesce", ["get", "name:ru"], ""]], ["literal", names]]);
		clauses.push(["in", ["downcase", ["coalesce", ["get", "name:en"], ""]], ["literal", names]]);
		clauses.push(["in", ["downcase", ["coalesce", ["get", "name:latin"], ""]], ["literal", names]]);
		clauses.push(["in", ["downcase", ["coalesce", ["get", "name"], ""]], ["literal", names]]);
	}

	if (clauses.length === 0) {
		return {
			textColor: baseLabelColor,
			textHaloColor: backgroundColor,
		};
	}

	const condition = (
		clauses.length === 1 ? clauses[0] : ["any", ...clauses]
	) as ExpressionSpecification;
	const mutedFallback = withAlpha(colors.textNormal, 0.44);
	return {
		textColor: ["case", condition, "#ffffff", mutedFallback] as unknown as ExpressionSpecification,
		textHaloColor: buildTextHaloExpression(condition, backgroundColor),
	};
}

export function buildCityLabelPaintProps(
	colors: MapThemeColors,
	settings: Settings,
	entries: readonly TravelNoteEntry[],
	filters: MapFilters,
	baseLabelColor: string,
	backgroundColor: string,
	getCityPolygon?: CityPolygonProvider,
): LabelHighlightPaint {
	if (!settings.highlightColoredLabels || !filters.showCities) {
		return {
			textColor: baseLabelColor,
			textHaloColor: backgroundColor,
		};
	}

	const cityFeatures: Array<Feature<Polygon | MultiPolygon>> = [];
	for (const entry of entries) {
		if (
			entry.geometry !== "city" ||
			isNoneStatusId(entry.effectiveStatus) ||
			!isStatusFilterEnabled(filters, entry.effectiveStatus)
		) {
			continue;
		}
		const realPolygon = entry.osm ? getCityPolygon?.(entry.osm) ?? null : null;
		if (realPolygon) {
			const split = splitGeometryAtAntimeridian(realPolygon);
			if (split.coordinates.length > 0) {
				cityFeatures.push({
					type: "Feature",
					properties: {},
					geometry: split,
				});
				continue;
			}
		}
		const coords = getNormalizedCoordinates(entry);
		if (coords) {
			cityFeatures.push({
				type: "Feature",
				properties: {},
				geometry: {
					type: "Polygon",
					coordinates: createCirclePolygon(coords[0], coords[1], 5),
				},
			});
		}
	}

	if (cityFeatures.length === 0) {
		return {
			textColor: baseLabelColor,
			textHaloColor: backgroundColor,
		};
	}

	const condition = [
		"within",
		{
			type: "FeatureCollection",
			features: cityFeatures,
		},
	] as unknown as ExpressionSpecification;
	const mutedFallback = withAlpha(colors.textMuted, 0.65);
	return {
		textColor: ["case", condition, "#ffffff", mutedFallback] as unknown as ExpressionSpecification,
		textHaloColor: buildTextHaloExpression(condition, backgroundColor),
	};
}

export function buildNotePlaceLabelPaintProps(
	colors: MapThemeColors,
	settings: Settings,
	backgroundColor: string,
): LabelHighlightPaint {
	if (!settings.highlightColoredLabels) {
		return {
			textColor: colors.textNormal,
			textHaloColor: backgroundColor,
		};
	}
	const condition = [
		"all",
		["==", ["get", "markerKind"], "city"],
		["!=", ["get", "status"], BUILTIN_STATUS_IDS.NONE],
	] as unknown as ExpressionSpecification;
	return {
		textColor: [
			"case",
			condition,
			"#ffffff",
			colors.textNormal,
		] as unknown as ExpressionSpecification,
		textHaloColor: buildTextHaloExpression(condition, backgroundColor),
	};
}

interface AllLabelHighlightPaints {
	country: LabelHighlightPaint;
	majorCity: LabelHighlightPaint;
	city: LabelHighlightPaint;
	town: LabelHighlightPaint;
	notePlace: LabelHighlightPaint;
}

function resolveAllLabelHighlightPaints(
	colors: MapThemeColors,
	settings: Settings,
	entries: readonly TravelNoteEntry[],
	filters: MapFilters,
	backgroundColor: string,
	getCityPolygon?: CityPolygonProvider,
): AllLabelHighlightPaints {
	const countryLabelColor = withAlpha(colors.textNormal, 0.78);
	const majorCityLabelColor = withAlpha(colors.textNormal, 0.9);
	const cityLabelColor = withAlpha(colors.textNormal, 0.78);
	const townLabelColor = withAlpha(colors.textMuted, 0.9);

	const country = buildCountryLabelPaintProps(
		colors,
		settings,
		entries,
		filters,
		countryLabelColor,
		backgroundColor,
	);
	const town = buildCityLabelPaintProps(
		colors,
		settings,
		entries,
		filters,
		townLabelColor,
		backgroundColor,
		getCityPolygon,
	);
	const isCityHighlighted = Array.isArray(town.textColor);
	const majorCity: LabelHighlightPaint = isCityHighlighted
		? town
		: { textColor: majorCityLabelColor, textHaloColor: backgroundColor };
	const city: LabelHighlightPaint = isCityHighlighted
		? town
		: { textColor: cityLabelColor, textHaloColor: backgroundColor };

	return {
		country,
		majorCity,
		city,
		town,
		notePlace: buildNotePlaceLabelPaintProps(colors, settings, backgroundColor),
	};
}

export function applyColoredLabelPaintsToMap(
	map: {
		getLayer(id: string): unknown;
		setPaintProperty(id: string, name: string, value: unknown): unknown;
	},
	colors: MapThemeColors,
	settings: Settings,
	entries: readonly TravelNoteEntry[],
	filters: MapFilters,
	getCityPolygon?: CityPolygonProvider,
): void {
	const backgroundColor = formatRgba(
		parseColorToRgba(colors.backgroundPrimary, [30, 30, 30, 1]),
	);
	const paints = resolveAllLabelHighlightPaints(
		colors,
		settings,
		entries,
		filters,
		backgroundColor,
		getCityPolygon,
	);

	const applyPair = (layerId: string, paint: LabelHighlightPaint) => {
		if (!map.getLayer(layerId)) {
			return;
		}
		map.setPaintProperty(layerId, "text-color", paint.textColor);
		map.setPaintProperty(layerId, "text-halo-color", paint.textHaloColor);
	};

	applyPair("place_country_major", paints.country);
	applyPair("place_country_minor", paints.country);
	applyPair("place_city_major", paints.majorCity);
	applyPair("place_city", paints.city);
	applyPair("place_town", paints.town);
	applyPair("places-label", paints.notePlace);
}

/**
 * Собирает тёмный стиль MapLibre для векторных тайлов OpenFreeMap на основе цветов Obsidian,
 * настроек пользователя, фильтров и индекса заметок.
 */
export function buildStyle(
	colors: MapThemeColors = DEFAULT_THEME_COLORS,
	settings: Settings = DEFAULT_SETTINGS,
	entries: readonly TravelNoteEntry[] = [],
	filters: MapFilters = DEFAULT_MAP_FILTERS,
	getCityPolygon?: CityPolygonProvider,
): StyleSpecification {
	const backgroundColor = formatRgba(
		parseColorToRgba(colors.backgroundPrimary, [30, 30, 30, 1]),
	);
	const waterColor = mixColors(backgroundColor, "#070c14", 0.72);
	const parkColor = mixColors(colors.backgroundSecondary, "#1c2d22", 0.42);
	const buildingColor = mixColors(colors.backgroundSecondary, colors.backgroundPrimary, 0.25);
	const buildingOutlineColor = withAlpha(colors.border, 0.55);

	const roadMinorColor = withAlpha(mixColors(colors.border, colors.textMuted, 0.35), 0.65);
	const roadSecondaryColor = withAlpha(mixColors(colors.border, colors.textMuted, 0.5), 0.72);
	const roadPrimaryColor = withAlpha(mixColors(colors.border, colors.textMuted, 0.65), 0.8);
	const roadMotorwayColor = withAlpha(mixColors(colors.textMuted, colors.textNormal, 0.25), 0.85);

	const countryFillColor = buildCountryFillColorExpression(settings, entries, filters);
	const countryBorderCasingColor = withAlpha(backgroundColor, 0.54);
	const countryBorderColor = withAlpha(
		mixColors(colors.textMuted, colors.textNormal, 0.48),
		0.58,
	);
	const stateBorderColor = withAlpha(colors.border, 0.55);

	const cityFillExpr = buildCityFillColorExpression(settings);
	const cityBorderExpr = buildCityBorderColorExpression(settings);

	const citiesFilter = buildCitiesLayerFilter(filters, settings);
	const placesFilter = buildPlacesLayerFilter(filters, settings);
	const placesCircleFilter = buildPlacesCircleFilter(placesFilter, filters, settings);
	const placesEmojiFilter = buildPlacesEmojiFilter(placesFilter, filters, settings);

	const minorPlaceLabelColor = withAlpha(colors.textMuted, 0.75);
	const roadLabelColor = withAlpha(colors.textMuted, 0.82);

	const {
		country: countryLabelPaint,
		majorCity: majorCityLabelPaint,
		city: cityLabelPaint,
		town: townLabelPaint,
		notePlace: notePlaceLabelPaint,
	} = resolveAllLabelHighlightPaints(
		colors,
		settings,
		entries,
		filters,
		backgroundColor,
		getCityPolygon,
	);

	return {
		version: 8,
		glyphs: OPENFREEMAP_GLYPHS_URL,
		sources: {
			openmaptiles: {
				type: "vector",
				url: settings.tileUrl || OPENFREEMAP_PLANET_SOURCE_URL,
			},
			countries: {
				type: "geojson",
				data: getCountriesGeoJSON(),
				promoteId: "id",
			},
			cities: {
				type: "geojson",
				data: buildCitiesGeoJSON(entries, getCityPolygon, settings),
			},
			"hover-unbound-city": {
				type: "geojson",
				data: EMPTY_POLYGON_FC,
			},
			places: {
				type: "geojson",
				data: buildPlacesGeoJSON(entries, settings),
			},
		},
		layers: [
			{
				id: "background",
				type: "background",
				paint: {
					"background-color": backgroundColor,
				},
			},
			{
				id: "countries-fill",
				type: "fill",
				source: "countries",
				layout: {
					visibility: filters.showCountries ? "visible" : "none",
				},
				paint: {
					"fill-color": countryFillColor,
					"fill-opacity": [
						"interpolate",
						["linear"],
						["zoom"],
						0,
						0.55,
						6,
						0.42,
						10,
						0.16,
						13,
						0.05,
					],
				},
			},
			{
				id: "park",
				type: "fill",
				source: "openmaptiles",
				"source-layer": "park",
				filter: IS_POLYGON,
				paint: {
					"fill-color": parkColor,
					"fill-opacity": 0.35,
				},
			},
			{
				id: "landuse_park",
				type: "fill",
				source: "openmaptiles",
				"source-layer": "landuse",
				filter: [
					"all",
					IS_POLYGON,
					["match", ["get", "class"], ["park", "cemetery", "recreation_ground", "village_green"], true, false],
				],
				paint: {
					"fill-color": parkColor,
					"fill-opacity": 0.35,
				},
			},
			{
				id: "landcover_wood",
				type: "fill",
				source: "openmaptiles",
				"source-layer": "landcover",
				minzoom: 6,
				filter: [
					"all",
					IS_POLYGON,
					["match", ["get", "class"], ["wood", "grass"], true, false],
				],
				paint: {
					"fill-color": parkColor,
					"fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.12, 12, 0.28],
				},
			},
			{
				id: "water",
				type: "fill",
				source: "openmaptiles",
				"source-layer": "water",
				filter: [
					"all",
					IS_POLYGON,
					["!=", ["get", "brunnel"], "tunnel"],
				],
				paint: {
					"fill-color": waterColor,
					"fill-antialias": true,
				},
			},
			{
				id: "waterway",
				type: "line",
				source: "openmaptiles",
				"source-layer": "waterway",
				minzoom: 6,
				filter: [
					"all",
					IS_LINE,
					["!=", ["get", "brunnel"], "tunnel"],
				],
				layout: {
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": waterColor,
					"line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 12, 1.5, 16, 4],
				},
			},
			{
				id: "building",
				type: "fill",
				source: "openmaptiles",
				"source-layer": "building",
				minzoom: 14,
				filter: IS_POLYGON,
				paint: {
					"fill-color": buildingColor,
					"fill-outline-color": buildingOutlineColor,
					"fill-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0.5, 16, 0.8],
				},
			},
			{
				id: "road_path",
				type: "line",
				source: "openmaptiles",
				"source-layer": "transportation",
				minzoom: 14,
				filter: [
					"all",
					IS_LINE,
					["match", ["get", "class"], ["path", "pedestrian"], true, false],
				],
				layout: {
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": withAlpha(roadMinorColor, 0.5),
					"line-width": ["interpolate", ["linear"], ["zoom"], 14, 0.5, 18, 1.5],
				},
			},
			{
				id: "road_minor",
				type: "line",
				source: "openmaptiles",
				"source-layer": "transportation",
				minzoom: 12,
				filter: [
					"all",
					IS_LINE,
					["match", ["get", "class"], ["minor", "service", "track"], true, false],
				],
				layout: {
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": roadMinorColor,
					"line-width": ["interpolate", ["exponential", 1.4], ["zoom"], 12, 0.4, 14, 0.9, 18, 3.2],
				},
			},
			{
				id: "road_secondary",
				type: "line",
				source: "openmaptiles",
				"source-layer": "transportation",
				minzoom: 9,
				filter: [
					"all",
					IS_LINE,
					["match", ["get", "class"], ["secondary", "tertiary"], true, false],
				],
				layout: {
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": roadSecondaryColor,
					"line-width": ["interpolate", ["exponential", 1.4], ["zoom"], 9, 0.4, 14, 1.3, 18, 4.5],
				},
			},
			{
				id: "road_primary",
				type: "line",
				source: "openmaptiles",
				"source-layer": "transportation",
				minzoom: 7,
				filter: [
					"all",
					IS_LINE,
					["match", ["get", "class"], ["primary", "trunk"], true, false],
				],
				layout: {
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": roadPrimaryColor,
					"line-width": ["interpolate", ["exponential", 1.4], ["zoom"], 7, 0.45, 14, 1.8, 18, 6],
				},
			},
			{
				id: "road_motorway",
				type: "line",
				source: "openmaptiles",
				"source-layer": "transportation",
				minzoom: 5,
				filter: [
					"all",
					IS_LINE,
					["==", ["get", "class"], "motorway"],
				],
				layout: {
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": roadMotorwayColor,
					"line-width": ["interpolate", ["exponential", 1.4], ["zoom"], 5, 0.5, 14, 2.2, 18, 7],
				},
			},
			{
				id: "rail",
				type: "line",
				source: "openmaptiles",
				"source-layer": "transportation",
				minzoom: 12,
				filter: [
					"all",
					IS_LINE,
					["match", ["get", "class"], ["rail", "transit"], true, false],
				],
				layout: {
					"line-join": "round",
				},
				paint: {
					"line-color": withAlpha(colors.border, 0.7),
					"line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.5, 16, 1.2],
					"line-dasharray": [3, 2],
				},
			},
			{
				id: "boundary_state",
				type: "line",
				source: "openmaptiles",
				"source-layer": "boundary",
				minzoom: 4,
				filter: [
					"all",
					IS_LINE,
					["==", ["get", "admin_level"], 4],
					["!=", ["get", "maritime"], 1],
				],
				layout: {
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": stateBorderColor,
					"line-width": 0.6,
					"line-dasharray": [2, 2],
				},
			},
			{
				id: "countries-line-casing",
				type: "line",
				source: "countries",
				layout: {
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": countryBorderCasingColor,
					"line-width": ["interpolate", ["linear"], ["zoom"], 1, 1.8, 4, 2.5, 8, 3.3, 12, 4.0],
				},
			},
			{
				id: "countries-line",
				type: "line",
				source: "countries",
				layout: {
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": countryBorderColor,
					"line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.9, 4, 1.35, 7, 1.7, 11, 2.1],
				},
			},
			{
				id: "cities-fill",
				type: "fill",
				source: "cities",
				...(citiesFilter ? { filter: citiesFilter } : {}),
				layout: {
					visibility: citiesFilter ? "visible" : "none",
				},
				paint: {
					"fill-color": cityFillExpr,
					"fill-opacity": [
						"interpolate",
						["linear"],
						["zoom"],
						2,
						0.88,
						4,
						0.84,
						9,
						0.72,
						12,
						0.48,
						14,
						0.28,
						16,
						0.18,
					],
				},
			},
			{
				id: "cities-line",
				type: "line",
				source: "cities",
				...(citiesFilter ? { filter: citiesFilter } : {}),
				layout: {
					visibility: citiesFilter ? "visible" : "none",
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": cityBorderExpr,
					"line-width": ["interpolate", ["linear"], ["zoom"], 2, 1.1, 4, 1.6, 7, 2.2, 10, 3.0, 14, 3.8],
					"line-opacity": 0.98,
				},
			},
			{
				id: "hover-country-line",
				type: "line",
				source: "countries",
				layout: {
					visibility: "none",
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": "#ffffff",
					"line-width": ["interpolate", ["linear"], ["zoom"], 1, 1.5, 5, 2.2, 10, 2.8, 14, 3.4],
					"line-opacity": 0.92,
				},
			},
			{
				id: "hover-city-line",
				type: "line",
				source: "cities",
				layout: {
					visibility: "none",
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": "#ffffff",
					"line-width": ["interpolate", ["linear"], ["zoom"], 2, 1.8, 6, 2.6, 10, 3.4, 14, 4.4],
					"line-opacity": 0.96,
				},
			},
			{
				id: "hover-unbound-city-line",
				type: "line",
				source: "hover-unbound-city",
				layout: {
					visibility: "none",
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": "#ffffff",
					"line-width": ["interpolate", ["linear"], ["zoom"], 2, 1.8, 6, 2.5, 10, 3.2, 14, 4.2],
					"line-opacity": 0.94,
				},
			},
			{
				id: "road_label",
				type: "symbol",
				source: "openmaptiles",
				"source-layer": "transportation_name",
				minzoom: 14,
				filter: [
					"all",
					IS_LINE,
					["!=", ["get", "class"], "motorway"],
				],
				layout: {
					"symbol-placement": "line",
					"symbol-spacing": 350,
					"text-field": getLocalizedNameExpression(),
					"text-font": ["Noto Sans Regular"],
					"text-max-angle": 30,
					"text-size": 10.5,
				},
				paint: {
					"text-color": roadLabelColor,
					"text-halo-color": backgroundColor,
					"text-halo-width": 1.2,
				},
			},
			{
				id: "place_village",
				type: "symbol",
				source: "openmaptiles",
				"source-layer": "place",
				minzoom: 11,
				maxzoom: 16,
				filter: [
					"all",
					IS_POINT,
					["match", ["get", "class"], ["village", "suburb", "neighbourhood"], true, false],
				],
				layout: {
					"text-field": getLocalizedNameExpression(),
					"text-font": ["Noto Sans Regular"],
					"text-size": ["interpolate", ["linear"], ["zoom"], 11, 10, 15, 12],
				},
				paint: {
					"text-color": minorPlaceLabelColor,
					"text-halo-color": backgroundColor,
					"text-halo-width": 1.2,
				},
			},
			{
				id: "place_town",
				type: "symbol",
				source: "openmaptiles",
				"source-layer": "place",
				minzoom: 7,
				maxzoom: 15,
				filter: [
					"all",
					IS_POINT,
					["==", ["get", "class"], "town"],
				],
				layout: {
					"text-field": getLocalizedNameExpression(),
					"text-font": ["Noto Sans Regular"],
					"text-letter-spacing": 0,
					"text-size": ["interpolate", ["linear"], ["zoom"], 7, 9.2, 13, 11.5],
				},
				paint: {
					"text-color": townLabelPaint.textColor,
					"text-halo-color": townLabelPaint.textHaloColor,
					"text-halo-width": 1.8,
				},
			},
			{
				id: "place_city",
				type: "symbol",
				source: "openmaptiles",
				"source-layer": "place",
				minzoom: 5,
				maxzoom: 14,
				filter: [
					"all",
					IS_POINT,
					["==", ["get", "class"], "city"],
					["any", ["!", ["has", "rank"]], [">", ["get", "rank"], 3]],
				],
				layout: {
					"text-field": getLocalizedNameExpression(),
					"text-font": ["Noto Sans Regular"],
					"text-letter-spacing": 0,
					"text-size": ["interpolate", ["linear"], ["zoom"], 5, 9.5, 10, 11.5, 14, 13],
				},
				paint: {
					"text-color": cityLabelPaint.textColor,
					"text-halo-color": cityLabelPaint.textHaloColor,
					"text-halo-width": 2,
				},
			},
			{
				id: "place_city_major",
				type: "symbol",
				source: "openmaptiles",
				"source-layer": "place",
				minzoom: 3,
				maxzoom: 14,
				filter: [
					"all",
					IS_POINT,
					["==", ["get", "class"], "city"],
					["has", "rank"],
					["<=", ["get", "rank"], 3],
				],
				layout: {
					"text-field": getLocalizedNameExpression(),
					"text-font": ["Noto Sans Bold"],
					"text-letter-spacing": 0,
					"text-size": ["interpolate", ["linear"], ["zoom"], 3, 9.5, 7, 11.5, 12, 14],
				},
				paint: {
					"text-color": majorCityLabelPaint.textColor,
					"text-halo-color": majorCityLabelPaint.textHaloColor,
					"text-halo-width": 2,
				},
			},
			{
				id: "place_country_minor",
				type: "symbol",
				source: "openmaptiles",
				"source-layer": "place",
				minzoom: 2,
				maxzoom: 8,
				filter: [
					"all",
					IS_POINT,
					["==", ["get", "class"], "country"],
					["any", ["!", ["has", "rank"]], [">", ["get", "rank"], 1]],
				],
				layout: {
					"text-field": getLocalizedNameExpression(),
					"text-font": ["Noto Sans Bold"],
					"text-transform": "uppercase",
					"text-letter-spacing": 0.22,
					"text-size": ["interpolate", ["linear"], ["zoom"], 2, 10.5, 6, 13.5, 8, 15],
				},
				paint: {
					"text-color": countryLabelPaint.textColor,
					"text-halo-color": countryLabelPaint.textHaloColor,
					"text-halo-width": 1.8,
					"text-opacity": 0.84,
				},
			},
			{
				id: "place_country_major",
				type: "symbol",
				source: "openmaptiles",
				"source-layer": "place",
				minzoom: 0,
				maxzoom: 7,
				filter: [
					"all",
					IS_POINT,
					["==", ["get", "class"], "country"],
					["has", "rank"],
					["<=", ["get", "rank"], 1],
				],
				layout: {
					"text-field": getLocalizedNameExpression(),
					"text-font": ["Noto Sans Bold"],
					"text-transform": "uppercase",
					"text-letter-spacing": 0.28,
					"text-size": ["interpolate", ["linear"], ["zoom"], 1, 11, 4, 14.5, 7, 17],
				},
				paint: {
					"text-color": countryLabelPaint.textColor,
					"text-halo-color": countryLabelPaint.textHaloColor,
					"text-halo-width": 1.9,
					"text-opacity": 0.84,
				},
			},
			{
				id: "places-circle",
				type: "circle",
				source: "places",
				...(placesCircleFilter ? { filter: placesCircleFilter } : {}),
				layout: {
					visibility: placesCircleFilter ? "visible" : "none",
				},
				paint: {
					"circle-color": buildPointCircleColorExpression(settings),
					"circle-radius": [
						"interpolate",
						["linear"],
						["zoom"],
						1,
						["*", 1.4, MARKER_SIZE_SCALE_EXPR],
						4,
						["*", 2.2, MARKER_SIZE_SCALE_EXPR],
						7,
						["*", 3.4, MARKER_SIZE_SCALE_EXPR],
						11,
						["*", 5, MARKER_SIZE_SCALE_EXPR],
						15,
						["*", 7, MARKER_SIZE_SCALE_EXPR],
					],
					"circle-stroke-color": buildPointCircleStrokeColorExpression(
						settings,
						backgroundColor,
					),
					"circle-stroke-width": buildPointCircleStrokeWidthExpression(settings),
					"circle-opacity": 0.94,
				},
			},
			{
				id: "places-emoji",
				type: "symbol",
				source: "places",
				...(placesEmojiFilter ? { filter: placesEmojiFilter } : {}),
				layout: {
					visibility: placesEmojiFilter ? "visible" : "none",
					"icon-image": ["get", "iconId"],
					"icon-size": [
						"interpolate",
						["linear"],
						["zoom"],
						1,
						["*", 0.24, MARKER_SIZE_SCALE_EXPR],
						4,
						["*", 0.36, MARKER_SIZE_SCALE_EXPR],
						7,
						["*", 0.54, MARKER_SIZE_SCALE_EXPR],
						11,
						["*", 0.82, MARKER_SIZE_SCALE_EXPR],
						15,
						["*", 1.15, MARKER_SIZE_SCALE_EXPR],
					],
					"icon-allow-overlap": true,
					"icon-ignore-placement": true,
				},
			},
			{
				id: "places-label",
				type: "symbol",
				source: "places",
				minzoom: 12,
				...(placesFilter ? { filter: placesFilter } : {}),
				layout: {
					visibility:
						placesFilter && settings.showPlaceLabels ? "visible" : "none",
					"text-field": ["get", "name"],
					"text-font": ["Noto Sans Regular"],
					"text-size": ["case", ["==", ["get", "markerKind"], "city"], 12.5, 11.5],
					"text-offset": [
						"case",
						["!=", ["coalesce", ["get", "iconId"], ""], ""],
						["literal", [0, 1.45]],
						["literal", [0, 1.15]],
					],
					"text-anchor": "top",
					"text-optional": true,
				},
				paint: {
					"text-color": notePlaceLabelPaint.textColor,
					"text-halo-color": notePlaceLabelPaint.textHaloColor,
					"text-halo-width": 1.8,
				},
			},
		],
	};
}

export type NoteMapMode = "empty" | "country" | "city" | "place";

export interface NoteMapRenderState {
	mode: NoteMapMode;
	targetEntry: TravelNoteEntry | null;
	targetCountryId: string | null;
	maskGeoJSON: FeatureCollection<MultiPolygon>;
	targetOutlineGeoJSON: FeatureCollection<MultiPolygon>;
	cityPolygonGeoJSON: FeatureCollection<Polygon | MultiPolygon>;
	primaryPlacesGeoJSON: FeatureCollection<Point>;
	siblingPlacesGeoJSON: FeatureCollection<Point>;
	bounds: [[number, number], [number, number]] | null;
	center: [number, number];
	zoom: number;
}

const EMPTY_POLYGON_FC: FeatureCollection<Polygon | MultiPolygon> = {
	type: "FeatureCollection",
	features: [],
};
const EMPTY_MULTIPOLYGON_FC: FeatureCollection<MultiPolygon> = {
	type: "FeatureCollection",
	features: [],
};
const EMPTY_POINT_FC: FeatureCollection<Point> = {
	type: "FeatureCollection",
	features: [],
};

export function buildEmptyNoteMapRenderState(): NoteMapRenderState {
	return {
		mode: "empty",
		targetEntry: null,
		targetCountryId: null,
		maskGeoJSON: EMPTY_MULTIPOLYGON_FC,
		targetOutlineGeoJSON: EMPTY_MULTIPOLYGON_FC,
		cityPolygonGeoJSON: EMPTY_POLYGON_FC,
		primaryPlacesGeoJSON: EMPTY_POINT_FC,
		siblingPlacesGeoJSON: EMPTY_POINT_FC,
		bounds: null,
		center: [10, 30],
		zoom: 2,
	};
}

/**
 * Вычисляет геометрию, инверсную маску, границы и связанные точки для панели «Карта заметки».
 */
export function buildNoteMapRenderState(
	entry: TravelNoteEntry | null,
	allEntries: readonly TravelNoteEntry[],
	getCityPolygon?: CityPolygonProvider,
	settings: Settings = DEFAULT_SETTINGS,
): NoteMapRenderState {
	if (!entry) {
		return buildEmptyNoteMapRenderState();
	}

	if (entry.geometry === "country") {
		const countryId = resolveCountryId(entry.countryIso);
		if (!countryId) {
			return buildEmptyNoteMapRenderState();
		}

		const countryFeature = getCountriesGeoJSON().features.find(
			(feat) =>
				feat.properties.id === countryId &&
				(feat.geometry.type === "Polygon" || feat.geometry.type === "MultiPolygon"),
		);
		if (
			!countryFeature ||
			(countryFeature.geometry.type !== "Polygon" &&
				countryFeature.geometry.type !== "MultiPolygon")
		) {
			return buildEmptyNoteMapRenderState();
		}

		const countryGeom = countryFeature.geometry;
		const bounds = computeAntimeridianBounds(countryGeom);
		const maskGeoJSON = buildInverseMaskFeatureCollection(countryGeom);
		const splitOutline = splitGeometryAtAntimeridian(countryGeom);

		return {
			mode: "country",
			targetEntry: entry,
			targetCountryId: countryId,
			maskGeoJSON,
			targetOutlineGeoJSON: {
				type: "FeatureCollection",
				features: [
					{
						type: "Feature",
						properties: { id: countryId },
						geometry: splitOutline,
					},
				],
			},
			cityPolygonGeoJSON: EMPTY_POLYGON_FC,
			primaryPlacesGeoJSON: EMPTY_POINT_FC,
			siblingPlacesGeoJSON: EMPTY_POINT_FC,
			bounds,
			center: bounds
				? [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2]
				: [10, 30],
			zoom: 4,
		};
	}

	const coords = getNormalizedCoordinates(entry);

	if (entry.geometry === "city") {
		const realPolygon = entry.osm ? getCityPolygon?.(entry.osm) ?? null : null;
		const matchedCityType = findTypeInRegistry(settings, entry.type);
		const cityTypeId = matchedCityType ? matchedCityType.id : entry.type;
		const zoneScale = resolveMarkerSizeScale(settings, cityTypeId, entry.effectiveStatus);
		const cityGeometry: Polygon | MultiPolygon | null =
			realPolygon ??
			(coords
				? {
						type: "Polygon",
						coordinates: createCirclePolygon(coords[0], coords[1], 3 * zoneScale),
					}
				: null);

		if (!cityGeometry) {
			return buildEmptyNoteMapRenderState();
		}

		const bounds = computeAntimeridianBounds(cityGeometry);
		const maskGeoJSON = buildInverseMaskFeatureCollection(cityGeometry);
		const splitCity = splitGeometryAtAntimeridian(cityGeometry);
		const cityPlaces = getCityPlaceEntries(entry, allEntries);
		const center: [number, number] = coords
			? [coords[1], coords[0]]
			: bounds
				? [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2]
				: [10, 30];

		return {
			mode: "city",
			targetEntry: entry,
			targetCountryId: null,
			maskGeoJSON,
			targetOutlineGeoJSON: EMPTY_MULTIPOLYGON_FC,
			cityPolygonGeoJSON: {
				type: "FeatureCollection",
				features: [
					{
						type: "Feature",
						id: entry.path,
						properties: {
							path: entry.path,
							name: stripOrderPrefix(entry.basename),
							status: entry.effectiveStatus,
							countryIso: entry.countryIso ?? "",
						},
						geometry: splitCity,
					},
				],
			},
			primaryPlacesGeoJSON: buildPlacesGeoJSON(cityPlaces, settings),
			siblingPlacesGeoJSON: EMPTY_POINT_FC,
			bounds,
			center,
			zoom: 12,
		};
	}

	if (!coords) {
		return buildEmptyNoteMapRenderState();
	}
	const [lat, lon] = coords;

	// Точечный объект («место» или пользовательский тип/класс вроде «кафе», «парковка»)
	const siblings = getSiblingPlaceEntries(
		entry,
		allEntries,
		settings.travelRootFolder,
	);
	return {
		mode: "place",
		targetEntry: entry,
		targetCountryId: null,
		maskGeoJSON: EMPTY_MULTIPOLYGON_FC,
		targetOutlineGeoJSON: EMPTY_MULTIPOLYGON_FC,
		cityPolygonGeoJSON: EMPTY_POLYGON_FC,
		primaryPlacesGeoJSON: buildPlacesGeoJSON([entry], settings),
		siblingPlacesGeoJSON: buildPlacesGeoJSON(siblings, settings),
		bounds: null,
		center: [lon, lat],
		zoom: 15.5,
	};
}

/**
 * Собирает стиль для панели «Карта заметки» на базе общего тёмного стиля + инверсная маска и приглушённые соседи.
 */
export function buildNoteMapStyle(
	colors: MapThemeColors = DEFAULT_THEME_COLORS,
	settings: Settings = DEFAULT_SETTINGS,
	state: NoteMapRenderState = buildEmptyNoteMapRenderState(),
): StyleSpecification {
	const labelEntries =
		state.targetEntry && (state.mode === "country" || state.mode === "city")
			? [state.targetEntry]
			: [];
	const noteCityPolygonProvider: CityPolygonProvider | undefined =
		state.mode === "city" && state.cityPolygonGeoJSON.features[0]?.geometry
			? () => state.cityPolygonGeoJSON.features[0].geometry
			: undefined;
	const base = buildStyle(
		colors,
		settings,
		labelEntries,
		createDefaultMapFilters(settings),
		noteCityPolygonProvider,
	);
	const backgroundColor = formatRgba(
		parseColorToRgba(colors.backgroundPrimary, [30, 30, 30, 1]),
	);

	const cityOverlayIds = new Set(["cities-fill", "cities-line"]);
	const hoverBorderIds = new Set([
		"hover-country-line",
		"hover-city-line",
		"hover-unbound-city-line",
	]);
	const placeOverlayIds = new Set(["places-circle", "places-emoji", "places-label"]);

	const basemapLayers = base.layers.filter(
		(layer) =>
			!cityOverlayIds.has(layer.id) &&
			!hoverBorderIds.has(layer.id) &&
			!placeOverlayIds.has(layer.id),
	);
	const rawCityLayers = base.layers.filter((layer) => cityOverlayIds.has(layer.id));
	const rawPlaceLayers = base.layers.filter((layer) => placeOverlayIds.has(layer.id));
	const rawOverlayLayers = [...rawCityLayers, ...rawPlaceLayers];

	const patchedBasemapLayers: LayerSpecification[] = basemapLayers.map((layer): LayerSpecification => {
		if (layer.id !== "countries-fill" || layer.type !== "fill") {
			return layer;
		}
		if (state.mode === "country" && state.targetCountryId && state.targetEntry) {
			return {
				...layer,
				filter: ["==", ["get", "id"], state.targetCountryId] as unknown as ExpressionSpecification,
				layout: { ...(layer.layout ?? {}), visibility: "visible" },
				paint: {
					...(layer.paint ?? {}),
					"fill-color": statusToColor(state.targetEntry.effectiveStatus, settings),
				},
			};
		}
		return {
			...layer,
			layout: { ...(layer.layout ?? {}), visibility: "none" },
		};
	});

	const patchedOverlayLayers: LayerSpecification[] = rawOverlayLayers.map((layer): LayerSpecification => {
			if (layer.id === "cities-fill" && layer.type === "fill") {
				return {
					...layer,
					minzoom: 0,
					layout: { ...(layer.layout ?? {}), visibility: "visible" },
				};
			}
			if (layer.id === "cities-line" && layer.type === "line") {
				return {
					...layer,
					minzoom: 0,
					layout: { ...(layer.layout ?? {}), visibility: "visible" },
				};
			}
			if (layer.id === "places-label" && layer.type === "symbol") {
				const { filter: _ignoredFilter, ...layerWithoutFilter } = layer;
				return {
					...layerWithoutFilter,
					minzoom: 0,
					layout: {
						...(layer.layout ?? {}),
						visibility: settings.showPlaceLabels ? "visible" : "none",
					},
				};
			}
			if (layer.id === "places-circle" && layer.type === "circle") {
				return {
					...layer,
					filter: [
						"all",
						["!=", ["get", "markerKind"], "city"],
						["==", ["coalesce", ["get", "iconId"], ""], ""],
					] as unknown as ExpressionSpecification,
					layout: { ...(layer.layout ?? {}), visibility: "visible" },
				};
			}
			if (layer.id === "places-emoji" && layer.type === "symbol") {
				return {
					...layer,
					filter: [
						"all",
						["!=", ["get", "markerKind"], "city"],
						["!=", ["coalesce", ["get", "iconId"], ""], ""],
					] as unknown as ExpressionSpecification,
					layout: { ...(layer.layout ?? {}), visibility: "visible" },
				};
			}
			return layer;
		});

	const targetOutlineColor =
		state.targetEntry && !isNoneStatusId(state.targetEntry.effectiveStatus)
			? mixColors(statusToColor(state.targetEntry.effectiveStatus, settings), colors.textNormal, 0.3)
			: colors.textNormal;

	const { "hover-unbound-city": _unusedHoverSource, ...noteBaseSources } = base.sources;

	return {
		...base,
		sources: {
			...noteBaseSources,
			cities: {
				type: "geojson",
				data: state.cityPolygonGeoJSON,
			},
			places: {
				type: "geojson",
				data: state.primaryPlacesGeoJSON,
			},
			"note-mask": {
				type: "geojson",
				data: state.maskGeoJSON,
			},
			"note-target": {
				type: "geojson",
				data: state.targetOutlineGeoJSON,
			},
			"note-siblings": {
				type: "geojson",
				data: state.siblingPlacesGeoJSON,
			},
		},
		layers: [
			...patchedBasemapLayers,
			{
				id: "note-mask-fill",
				type: "fill",
				source: "note-mask",
				paint: {
					"fill-color": backgroundColor,
					"fill-opacity": settings.maskOpacity,
				},
			},
			{
				id: "note-target-line",
				type: "line",
				source: "note-target",
				layout: {
					visibility: state.targetOutlineGeoJSON.features.length > 0 ? "visible" : "none",
					"line-cap": "round",
					"line-join": "round",
				},
				paint: {
					"line-color": targetOutlineColor,
					"line-width": ["interpolate", ["linear"], ["zoom"], 1, 1.2, 6, 1.8, 12, 2.4],
				},
			},
			{
				id: "note-siblings-circle",
				type: "circle",
				source: "note-siblings",
				filter: ["==", ["coalesce", ["get", "iconId"], ""], ""],
				paint: {
					"circle-color": buildPointCircleColorExpression(settings),
					"circle-radius": [
						"interpolate",
						["linear"],
						["zoom"],
						8,
						["*", 2.4, MARKER_SIZE_SCALE_EXPR],
						12,
						["*", 3.8, MARKER_SIZE_SCALE_EXPR],
						16,
						["*", 5.4, MARKER_SIZE_SCALE_EXPR],
					],
					"circle-stroke-color": buildPointCircleStrokeColorExpression(
						settings,
						backgroundColor,
					),
					"circle-stroke-width": 1.4,
					"circle-opacity": 0.34,
					"circle-stroke-opacity": 0.35,
				},
			},
			{
				id: "note-siblings-emoji",
				type: "symbol",
				source: "note-siblings",
				filter: ["!=", ["coalesce", ["get", "iconId"], ""], ""],
				layout: {
					"icon-image": ["get", "iconId"],
					"icon-size": [
						"interpolate",
						["linear"],
						["zoom"],
						8,
						["*", 0.48, MARKER_SIZE_SCALE_EXPR],
						12,
						["*", 0.72, MARKER_SIZE_SCALE_EXPR],
						16,
						["*", 1, MARKER_SIZE_SCALE_EXPR],
					],
					"icon-allow-overlap": true,
					"icon-ignore-placement": true,
				},
				paint: {
					"icon-opacity": 0.52,
				},
			},
			{
				id: "note-siblings-label",
				type: "symbol",
				source: "note-siblings",
				minzoom: 13,
				layout: {
					visibility: settings.showPlaceLabels ? "visible" : "none",
					"text-field": ["get", "name"],
					"text-font": ["Noto Sans Regular"],
					"text-size": 10.5,
					"text-offset": [0, 1.05],
					"text-anchor": "top",
					"text-optional": true,
				},
				paint: {
					"text-color": colors.textMuted,
					"text-halo-color": backgroundColor,
					"text-halo-width": 1.2,
					"text-opacity": 0.6,
				},
			},
			...patchedOverlayLayers,
		],
	};
}
