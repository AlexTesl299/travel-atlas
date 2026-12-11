import { tr } from "./i18n";

export type TypeGeometry = "country" | "city" | "point";

export interface TypeRegistryEntry {
	id: string;
	label: string;
	emoji: string;
	color?: string;
	geometry: TypeGeometry;
	builtin: boolean;
}

export interface StatusRegistryEntry {
	id: string;
	label: string;
	emoji: string;
	color: string;
	priority: number;
	builtin: boolean;
}

export interface TravelRegistry {
	types: TypeRegistryEntry[];
	statuses: StatusRegistryEntry[];
}

export type RegistrySource = TravelRegistry | { registry?: TravelRegistry | null } | null | undefined;

export interface LegacyCustomStatusInput {
	id?: unknown;
	label?: unknown;
	color?: unknown;
	emoji?: unknown;
}

export interface LegacyPlaceTypeInput {
	id?: unknown;
	label?: unknown;
	emoji?: unknown;
	color?: unknown;
	geometry?: unknown;
}

export interface LegacyRegistrySource {
	colorVisited?: unknown;
	colorDescribed?: unknown;
	colorWishlist?: unknown;
	colorDefault?: unknown;
	labelVisited?: unknown;
	labelDescribed?: unknown;
	labelWishlist?: unknown;
	emojiVisited?: unknown;
	emojiDescribed?: unknown;
	emojiWishlist?: unknown;
	statusPriority?: unknown;
	customStatuses?: unknown;
	placeTypes?: unknown;
}

export const BUILTIN_TYPE_IDS = {
	COUNTRY: "страна",
	CITY: "город",
	POINT: "место",
} as const;

export const BUILTIN_STATUS_IDS = {
	VISITED: "посетил",
	WISHLIST: "хочу",
	DESCRIBED: "описал",
	NONE: "нет",
} as const;

export const DEFAULT_CUSTOM_STATUS_COLOR = "#e67e22";

export const STATUS_COLOR_PALETTE: readonly string[] = [
	"#e67e22",
	"#e74c3c",
	"#f1c40f",
	"#9b59b6",
	"#1abc9c",
	"#2ecc71",
	"#e84393",
	"#00cec9",
];

export function pickRandomStatusColor(randomFn: () => number = Math.random): string {
	const index = Math.floor(randomFn() * STATUS_COLOR_PALETTE.length);
	return STATUS_COLOR_PALETTE[Math.max(0, Math.min(STATUS_COLOR_PALETTE.length - 1, index))];
}

const BUILTIN_TYPE_ID_SET = new Set<string>([
	BUILTIN_TYPE_IDS.COUNTRY,
	BUILTIN_TYPE_IDS.CITY,
	BUILTIN_TYPE_IDS.POINT,
]);

const BUILTIN_STATUS_ID_SET = new Set<string>([
	BUILTIN_STATUS_IDS.VISITED,
	BUILTIN_STATUS_IDS.WISHLIST,
	BUILTIN_STATUS_IDS.DESCRIBED,
	BUILTIN_STATUS_IDS.NONE,
]);

export const DEFAULT_TYPES: readonly TypeRegistryEntry[] = [
	{
		id: BUILTIN_TYPE_IDS.COUNTRY,
		label: "country",
		emoji: "",
		color: "",
		geometry: "country",
		builtin: true,
	},
	{
		id: BUILTIN_TYPE_IDS.CITY,
		label: "city",
		emoji: "",
		color: "",
		geometry: "city",
		builtin: true,
	},
	{
		id: BUILTIN_TYPE_IDS.POINT,
		label: "place",
		emoji: "",
		color: "",
		geometry: "point",
		builtin: true,
	},
];

export const DEFAULT_STATUSES: readonly StatusRegistryEntry[] = [
	{
		id: BUILTIN_STATUS_IDS.VISITED,
		label: "visited",
		emoji: "",
		color: "#3fb950",
		priority: 0,
		builtin: true,
	},
	{
		id: BUILTIN_STATUS_IDS.WISHLIST,
		label: "wishlist",
		emoji: "",
		color: "#4a90e2",
		priority: 1,
		builtin: true,
	},
	{
		id: BUILTIN_STATUS_IDS.DESCRIBED,
		label: "described",
		emoji: "",
		color: "#d4b106",
		priority: 2,
		builtin: true,
	},
	{
		id: BUILTIN_STATUS_IDS.NONE,
		label: "none",
		emoji: "",
		color: "#4a4a4a",
		priority: 3,
		builtin: true,
	},
];

const LEGACY_TYPE_DEFAULTS: Record<string, string> = {
	[BUILTIN_TYPE_IDS.COUNTRY]: "страна",
	[BUILTIN_TYPE_IDS.CITY]: "город",
	[BUILTIN_TYPE_IDS.POINT]: "место",
};

const LEGACY_STATUS_DEFAULTS: Record<string, string> = {
	[BUILTIN_STATUS_IDS.VISITED]: "посетил",
	[BUILTIN_STATUS_IDS.WISHLIST]: "хочу",
	[BUILTIN_STATUS_IDS.DESCRIBED]: "описал",
	[BUILTIN_STATUS_IDS.NONE]: "нет",
};

function hasLegacyRegistryInput(legacy: LegacyRegistrySource | null | undefined): boolean {
	if (!legacy || typeof legacy !== "object") {
		return false;
	}
	const keys: Array<keyof LegacyRegistrySource> = [
		"colorVisited",
		"colorDescribed",
		"colorWishlist",
		"colorDefault",
		"labelVisited",
		"labelDescribed",
		"labelWishlist",
		"emojiVisited",
		"emojiDescribed",
		"emojiWishlist",
		"statusPriority",
		"customStatuses",
		"placeTypes",
	];
	return keys.some((key) => legacy[key] !== undefined);
}

export function normalizeRegistryKey(raw: unknown): string {
	return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function isValidHexColor(value: unknown): value is string {
	return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim());
}

function isValidGeometry(value: unknown): value is TypeGeometry {
	return value === "country" || value === "city" || value === "point";
}

function formatFallbackLabel(id: string): string {
	const trimmed = id.trim();
	if (!trimmed) {
		return "";
	}
	return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function cleanString(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

/**
 * Создаёт реестр по умолчанию. Для русского языка подписи встроенных типов и статусов
 * совпадают с их русскими id (`страна`, `посетил`…), для английского — английские (`country`, `visited`…).
 */
export function createDefaultRegistry(language: "en" | "ru" = "en"): TravelRegistry {
	const localize = <T extends { id: string; label: string }>(item: T): T =>
		language === "ru" ? { ...item, label: item.id } : { ...item };
	return {
		types: DEFAULT_TYPES.map(localize),
		statuses: DEFAULT_STATUSES.map(localize),
	};
}

export function cloneRegistry(registry: TravelRegistry): TravelRegistry {
	return {
		types: registry.types.map((item) => ({ ...item })),
		statuses: registry.statuses.map((item) => ({ ...item })),
	};
}

export const DEFAULT_REGISTRY: TravelRegistry = createDefaultRegistry();

function unwrapRegistry(source: RegistrySource): TravelRegistry {
	if (!source) {
		return DEFAULT_REGISTRY;
	}
	if ("types" in source && "statuses" in source && Array.isArray(source.types) && Array.isArray(source.statuses)) {
		return source;
	}
	if ("registry" in source && source.registry) {
		return source.registry;
	}
	return DEFAULT_REGISTRY;
}

export function isBuiltinTypeId(id: string): boolean {
	return BUILTIN_TYPE_ID_SET.has(normalizeRegistryKey(id));
}

export function isBuiltinStatusId(id: string): boolean {
	return BUILTIN_STATUS_ID_SET.has(normalizeRegistryKey(id));
}

export function isAutomaticStatusId(id: string): boolean {
	return normalizeRegistryKey(id) === BUILTIN_STATUS_IDS.DESCRIBED;
}

export function isNoneStatusId(id: string): boolean {
	return normalizeRegistryKey(id) === BUILTIN_STATUS_IDS.NONE;
}

export function makeUniqueRegistryId(rawBase: string, existingIds: ReadonlySet<string>): string {
	const base = normalizeRegistryKey(rawBase) || "item";
	if (!existingIds.has(base)) {
		return base;
	}
	let suffix = 2;
	while (existingIds.has(`${base}-${suffix}`)) {
		suffix += 1;
	}
	return `${base}-${suffix}`;
}

function getBuiltinTypeDefault(id: string): TypeRegistryEntry {
	return DEFAULT_TYPES.find((item) => item.id === id) ?? DEFAULT_TYPES[2];
}

function getBuiltinStatusDefault(id: string): StatusRegistryEntry {
	return DEFAULT_STATUSES.find((item) => item.id === id) ?? DEFAULT_STATUSES[3];
}

/**
 * Нормализует реестр типов и статусов из готового `registry` или мигрирует из старых настроек.
 */
export function normalizeRegistry(
	rawRegistry: Partial<TravelRegistry> | null | undefined,
	legacy?: LegacyRegistrySource | null,
): TravelRegistry {
	if (
		rawRegistry &&
		typeof rawRegistry === "object" &&
		Array.isArray(rawRegistry.types) &&
		Array.isArray(rawRegistry.statuses)
	) {
		return normalizeExistingRegistry(rawRegistry);
	}
	return migrateLegacyToRegistry(legacy ?? {});
}

function normalizeExistingRegistry(rawRegistry: Partial<TravelRegistry>): TravelRegistry {
	const rawTypes = Array.isArray(rawRegistry.types) ? rawRegistry.types : [];
	const rawStatuses = Array.isArray(rawRegistry.statuses) ? rawRegistry.statuses : [];

	const types: TypeRegistryEntry[] = [];
	const usedTypeIds = new Set<string>();
	const usedTypeLabels = new Set<string>();

	// Сначала резервируем label встроенных типов на случай конфликта, затем расставляем в порядке rawTypes.
	const rawBuiltinTypeMap = new Map<string, Partial<TypeRegistryEntry>>();
	for (const item of rawTypes) {
		if (!item || typeof item !== "object") {
			continue;
		}
		const id = normalizeRegistryKey(item.id || item.label);
		if (id && BUILTIN_TYPE_ID_SET.has(id) && !rawBuiltinTypeMap.has(id)) {
			rawBuiltinTypeMap.set(id, item);
		}
	}

	const resolvedBuiltinTypes = new Map<string, TypeRegistryEntry>();
	for (const builtinDefault of DEFAULT_TYPES) {
		const rawBuiltin = rawBuiltinTypeMap.get(builtinDefault.id);
		const candidateLabel = cleanString(rawBuiltin?.label) || builtinDefault.label;
		const normLabel = normalizeRegistryKey(candidateLabel);
		const label =
			normLabel && !usedTypeLabels.has(normLabel)
				? candidateLabel
				: builtinDefault.label;
		usedTypeLabels.add(normalizeRegistryKey(label));
		resolvedBuiltinTypes.set(builtinDefault.id, {
			id: builtinDefault.id,
			label,
			emoji: cleanString(rawBuiltin?.emoji),
			color:
				builtinDefault.geometry === "point" && isValidHexColor(rawBuiltin?.color)
					? rawBuiltin.color.trim()
					: "",
			geometry: builtinDefault.geometry,
			builtin: true,
		});
	}

	for (const item of rawTypes) {
		if (!item || typeof item !== "object") {
			continue;
		}
		const rawLabel = cleanString(item.label);
		const id = normalizeRegistryKey(item.id || rawLabel);
		if (!id || usedTypeIds.has(id)) {
			continue;
		}
		if (BUILTIN_TYPE_ID_SET.has(id)) {
			const builtinEntry = resolvedBuiltinTypes.get(id);
			if (builtinEntry) {
				usedTypeIds.add(id);
				types.push(builtinEntry);
			}
			continue;
		}
		const label = rawLabel || formatFallbackLabel(id);
		const normLabel = normalizeRegistryKey(label);
		if (!normLabel || usedTypeLabels.has(normLabel)) {
			continue;
		}
		usedTypeIds.add(id);
		usedTypeLabels.add(normLabel);
		const geometry: TypeGeometry = isValidGeometry(item.geometry) ? item.geometry : "point";
		types.push({
			id,
			label,
			emoji: cleanString(item.emoji),
			color:
				geometry === "point" && isValidHexColor(item.color)
					? item.color.trim()
					: "",
			geometry,
			builtin: false,
		});
	}

	for (const builtinDefault of DEFAULT_TYPES) {
		if (!usedTypeIds.has(builtinDefault.id)) {
			const builtinEntry = resolvedBuiltinTypes.get(builtinDefault.id);
			if (builtinEntry) {
				usedTypeIds.add(builtinDefault.id);
				types.push(builtinEntry);
			}
		}
	}

	const rawStatusById = new Map<string, Partial<StatusRegistryEntry>>();
	for (const item of rawStatuses) {
		if (!item || typeof item !== "object") {
			continue;
		}
		const id = normalizeRegistryKey(item.id || item.label);
		if (!id || rawStatusById.has(id)) {
			continue;
		}
		rawStatusById.set(id, item);
	}

	const statusesWithoutNone: Array<StatusRegistryEntry & { orderHint: number }> = [];
	const usedStatusIds = new Set<string>();
	const usedStatusLabels = new Set<string>();
	let nextOrderHint = 0;

	const registerStatusEntry = (entry: StatusRegistryEntry) => {
		const priorityVal =
			typeof entry.priority === "number" && Number.isFinite(entry.priority)
				? entry.priority
				: Number.MAX_SAFE_INTEGER;
		statusesWithoutNone.push({
			...entry,
			priority: priorityVal,
			orderHint: nextOrderHint++,
		});
	};

	const reserveStatusLabel = (
		preferredLabel: string,
		fallbackLabel: string,
	): string => {
		const candidate = cleanString(preferredLabel) || fallbackLabel;
		const norm = normalizeRegistryKey(candidate);
		if (norm && !usedStatusLabels.has(norm)) {
			usedStatusLabels.add(norm);
			return candidate;
		}
		usedStatusLabels.add(normalizeRegistryKey(fallbackLabel));
		return fallbackLabel;
	};

	// Сначала резервируем обязательные автоматические статусы, чтобы их нельзя было занять чужим label.
	const noneDefault = getBuiltinStatusDefault(BUILTIN_STATUS_IDS.NONE);
	const rawNone = rawStatusById.get(BUILTIN_STATUS_IDS.NONE);
	usedStatusIds.add(BUILTIN_STATUS_IDS.NONE);
	const noneLabel = cleanString(rawNone?.label) || noneDefault.label;
	usedStatusLabels.add(normalizeRegistryKey(noneLabel));
	const noneEntry: StatusRegistryEntry = {
		id: BUILTIN_STATUS_IDS.NONE,
		label: noneLabel,
		emoji: cleanString(rawNone?.emoji),
		color: isValidHexColor(rawNone?.color) ? rawNone.color.trim() : noneDefault.color,
		priority: 0,
		builtin: true,
	};

	const describedDefault = getBuiltinStatusDefault(BUILTIN_STATUS_IDS.DESCRIBED);
	const rawDescribed = rawStatusById.get(BUILTIN_STATUS_IDS.DESCRIBED);
	usedStatusIds.add(BUILTIN_STATUS_IDS.DESCRIBED);
	const describedLabel = cleanString(rawDescribed?.label) || describedDefault.label;
	usedStatusLabels.add(normalizeRegistryKey(describedLabel));
	registerStatusEntry({
		id: BUILTIN_STATUS_IDS.DESCRIBED,
		label: describedLabel,
		emoji: cleanString(rawDescribed?.emoji),
		color: isValidHexColor(rawDescribed?.color)
			? rawDescribed.color.trim()
			: describedDefault.color,
		priority:
			typeof rawDescribed?.priority === "number" && Number.isFinite(rawDescribed.priority)
				? rawDescribed.priority
				: describedDefault.priority,
		builtin: true,
	});

	for (const builtinId of [BUILTIN_STATUS_IDS.VISITED, BUILTIN_STATUS_IDS.WISHLIST] as const) {
		const def = getBuiltinStatusDefault(builtinId);
		const raw = rawStatusById.get(builtinId);
		usedStatusIds.add(builtinId);
		const label = reserveStatusLabel(cleanString(raw?.label), def.label);
		registerStatusEntry({
			id: builtinId,
			label,
			emoji: cleanString(raw?.emoji),
			color: isValidHexColor(raw?.color) ? raw.color.trim() : def.color,
			priority:
				typeof raw?.priority === "number" && Number.isFinite(raw.priority)
					? raw.priority
					: def.priority,
			builtin: true,
		});
	}

	for (const item of rawStatuses) {
		if (!item || typeof item !== "object") {
			continue;
		}
		const rawLabel = cleanString(item.label);
		const id = normalizeRegistryKey(item.id || rawLabel);
		if (!id || BUILTIN_STATUS_ID_SET.has(id) || usedStatusIds.has(id)) {
			continue;
		}
		const label = rawLabel || formatFallbackLabel(id);
		const normLabel = normalizeRegistryKey(label);
		if (!normLabel || usedStatusLabels.has(normLabel)) {
			continue;
		}
		usedStatusIds.add(id);
		usedStatusLabels.add(normLabel);
		registerStatusEntry({
			id,
			label,
			emoji: cleanString(item.emoji),
			color: isValidHexColor(item.color) ? item.color.trim() : DEFAULT_CUSTOM_STATUS_COLOR,
			priority:
				typeof item.priority === "number" && Number.isFinite(item.priority)
					? item.priority
					: Number.MAX_SAFE_INTEGER,
			builtin: false,
		});
	}

	statusesWithoutNone.sort((a, b) => {
		if (a.priority !== b.priority) {
			return a.priority - b.priority;
		}
		return a.orderHint - b.orderHint;
	});

	const statuses: StatusRegistryEntry[] = statusesWithoutNone.map((item, index) => ({
		id: item.id,
		label: item.label,
		emoji: item.emoji,
		color: item.color,
		priority: index,
		builtin: item.builtin,
	}));
	statuses.push({
		...noneEntry,
		priority: statuses.length,
	});

	return { types, statuses };
}

/**
 * Автоматически собирает стартовый реестр из старых настроек плагина (цвета, смайлики, приоритеты, типы).
 */
export function migrateLegacyToRegistry(legacy: LegacyRegistrySource): TravelRegistry {
	if (!hasLegacyRegistryInput(legacy)) {
		return createDefaultRegistry();
	}

	const types: TypeRegistryEntry[] = DEFAULT_TYPES.map((item) => ({
		...item,
		label: LEGACY_TYPE_DEFAULTS[item.id] ?? item.label,
	}));
	const usedTypeIds = new Set(types.map((item) => item.id));
	const usedTypeLabels = new Set(types.map((item) => normalizeRegistryKey(item.label)));

	if (Array.isArray(legacy.placeTypes)) {
		for (const rawItem of legacy.placeTypes) {
			if (!rawItem || typeof rawItem !== "object") {
				continue;
			}
			const item = rawItem as LegacyPlaceTypeInput;
			const rawLabel = cleanString(item.label);
			const id = normalizeRegistryKey(item.id || rawLabel);
			if (!id || BUILTIN_TYPE_ID_SET.has(id) || usedTypeIds.has(id)) {
				continue;
			}
			const label = rawLabel || formatFallbackLabel(id);
			const normLabel = normalizeRegistryKey(label);
			if (!normLabel || usedTypeLabels.has(normLabel)) {
				continue;
			}
			usedTypeIds.add(id);
			usedTypeLabels.add(normLabel);
			const geometry: TypeGeometry = isValidGeometry(item.geometry) ? item.geometry : "point";
			types.push({
				id,
				label,
				emoji: cleanString(item.emoji),
				color:
					geometry === "point" && isValidHexColor(item.color)
						? item.color.trim()
						: "",
				geometry,
				builtin: false,
			});
		}
	}

	const customStatusList: StatusRegistryEntry[] = [];
	const customById = new Map<string, StatusRegistryEntry>();
	const legacyDescribedLabel =
		LEGACY_STATUS_DEFAULTS[BUILTIN_STATUS_IDS.DESCRIBED];
	const legacyNoneLabel = LEGACY_STATUS_DEFAULTS[BUILTIN_STATUS_IDS.NONE];
	const reservedLabels = new Set<string>([
		BUILTIN_STATUS_IDS.NONE,
		BUILTIN_STATUS_IDS.DESCRIBED,
		legacyNoneLabel,
		legacyDescribedLabel,
	]);

	const visitedDef = getBuiltinStatusDefault(BUILTIN_STATUS_IDS.VISITED);
	const wishlistDef = getBuiltinStatusDefault(BUILTIN_STATUS_IDS.WISHLIST);
	const describedDef = getBuiltinStatusDefault(BUILTIN_STATUS_IDS.DESCRIBED);
	const noneDef = getBuiltinStatusDefault(BUILTIN_STATUS_IDS.NONE);

	const legacyVisitedFallback =
		LEGACY_STATUS_DEFAULTS[BUILTIN_STATUS_IDS.VISITED] ?? visitedDef.label;
	const legacyWishlistFallback =
		LEGACY_STATUS_DEFAULTS[BUILTIN_STATUS_IDS.WISHLIST] ?? wishlistDef.label;

	const visitedLabelRaw = cleanString(legacy.labelVisited);
	const visitedLabel =
		visitedLabelRaw && !reservedLabels.has(normalizeRegistryKey(visitedLabelRaw))
			? visitedLabelRaw
			: legacyVisitedFallback;
	reservedLabels.add(normalizeRegistryKey(visitedLabel));

	const wishlistLabelRaw = cleanString(legacy.labelWishlist);
	const wishlistLabel =
		wishlistLabelRaw && !reservedLabels.has(normalizeRegistryKey(wishlistLabelRaw))
			? wishlistLabelRaw
			: legacyWishlistFallback;
	reservedLabels.add(normalizeRegistryKey(wishlistLabel));

	const builtinMap = new Map<string, StatusRegistryEntry>([
		[
			BUILTIN_STATUS_IDS.VISITED,
			{
				id: BUILTIN_STATUS_IDS.VISITED,
				label: visitedLabel,
				emoji: cleanString(legacy.emojiVisited),
				color: isValidHexColor(legacy.colorVisited)
					? legacy.colorVisited.trim()
					: visitedDef.color,
				priority: 0,
				builtin: true,
			},
		],
		[
			BUILTIN_STATUS_IDS.WISHLIST,
			{
				id: BUILTIN_STATUS_IDS.WISHLIST,
				label: wishlistLabel,
				emoji: cleanString(legacy.emojiWishlist),
				color: isValidHexColor(legacy.colorWishlist)
					? legacy.colorWishlist.trim()
					: wishlistDef.color,
				priority: 1,
				builtin: true,
			},
		],
		[
			BUILTIN_STATUS_IDS.DESCRIBED,
			{
				id: BUILTIN_STATUS_IDS.DESCRIBED,
				label: legacyDescribedLabel,
				emoji: cleanString(legacy.emojiDescribed),
				color: isValidHexColor(legacy.colorDescribed)
					? legacy.colorDescribed.trim()
					: describedDef.color,
				priority: 2,
				builtin: true,
			},
		],
	]);

	const usedCustomIds = new Set<string>(BUILTIN_STATUS_ID_SET);
	if (Array.isArray(legacy.customStatuses)) {
		for (const rawItem of legacy.customStatuses) {
			if (!rawItem || typeof rawItem !== "object") {
				continue;
			}
			const item = rawItem as LegacyCustomStatusInput;
			const rawLabel = cleanString(item.label);
			const id = normalizeRegistryKey(item.id || rawLabel);
			if (!id || usedCustomIds.has(id)) {
				continue;
			}
			const label = rawLabel || formatFallbackLabel(id);
			const normLabel = normalizeRegistryKey(label);
			if (!normLabel || reservedLabels.has(normLabel)) {
				continue;
			}
			usedCustomIds.add(id);
			reservedLabels.add(normLabel);
			const entry: StatusRegistryEntry = {
				id,
				label,
				emoji: cleanString(item.emoji),
				color: isValidHexColor(item.color) ? item.color.trim() : DEFAULT_CUSTOM_STATUS_COLOR,
				priority: 0,
				builtin: false,
			};
			customStatusList.push(entry);
			customById.set(id, entry);
		}
	}

	const orderedWithoutNone: StatusRegistryEntry[] = [];
	const seenPriorityIds = new Set<string>();

	const pushStatusById = (id: string) => {
		if (seenPriorityIds.has(id) || id === BUILTIN_STATUS_IDS.NONE) {
			return;
		}
		const entry = builtinMap.get(id) ?? customById.get(id);
		if (!entry) {
			return;
		}
		seenPriorityIds.add(id);
		orderedWithoutNone.push(entry);
	};

	if (Array.isArray(legacy.statusPriority)) {
		for (const rawId of legacy.statusPriority) {
			const norm = normalizeRegistryKey(rawId);
			if (norm) {
				pushStatusById(norm);
			}
		}
	}

	for (const id of [
		BUILTIN_STATUS_IDS.VISITED,
		BUILTIN_STATUS_IDS.WISHLIST,
		BUILTIN_STATUS_IDS.DESCRIBED,
	]) {
		pushStatusById(id);
	}
	for (const custom of customStatusList) {
		pushStatusById(custom.id);
	}

	const statuses: StatusRegistryEntry[] = orderedWithoutNone.map((item, index) => ({
		...item,
		priority: index,
	}));

	statuses.push({
		id: BUILTIN_STATUS_IDS.NONE,
		label: legacyNoneLabel,
		emoji: "",
		color: isValidHexColor(legacy.colorDefault)
			? legacy.colorDefault.trim()
			: noneDef.color,
		priority: statuses.length,
		builtin: true,
	});

	return { types, statuses };
}

// --- Методы чтения типов ---

export function getAllTypes(source?: RegistrySource): TypeRegistryEntry[] {
	return [...unwrapRegistry(source).types];
}

export function getCustomTypes(source?: RegistrySource): TypeRegistryEntry[] {
	return unwrapRegistry(source).types.filter((item) => !item.builtin);
}

export function getTypeById(source: RegistrySource, id: string | null | undefined): TypeRegistryEntry | null {
	const norm = normalizeRegistryKey(id);
	if (!norm) {
		return null;
	}
	return unwrapRegistry(source).types.find((item) => item.id === norm) ?? null;
}

export function findTypeInRegistry(
	source: RegistrySource,
	rawValue: string | null | undefined,
): TypeRegistryEntry | null {
	const norm = normalizeRegistryKey(rawValue);
	if (!norm) {
		return null;
	}
	const types = unwrapRegistry(source).types;
	return (
		types.find((item) => normalizeRegistryKey(item.label) === norm) ??
		types.find((item) => item.id === norm) ??
		null
	);
}

/**
 * Разрешает значение типа из YAML по `label` (или `id`).
 * Неизвестные типы не вызывают ошибок и отображаются как точка (`geometry = "point"`).
 */
export function resolveTypeFromYaml(
	source: RegistrySource,
	rawValue: string | null | undefined,
): { typeId: string; geometry: TypeGeometry; entry: TypeRegistryEntry | null } {
	const matched = findTypeInRegistry(source, rawValue);
	if (matched) {
		return {
			typeId: matched.id,
			geometry: matched.geometry,
			entry: matched,
		};
	}
	const norm = normalizeRegistryKey(rawValue);
	return {
		typeId: norm || BUILTIN_TYPE_IDS.POINT,
		geometry: "point",
		entry: null,
	};
}

export function getTypeGeometry(
	source: RegistrySource,
	rawTypeOrId: string | null | undefined,
): TypeGeometry {
	return findTypeInRegistry(source, rawTypeOrId)?.geometry ?? "point";
}

export function getTypeEntryByGeometry(
	source: RegistrySource,
	geometry: TypeGeometry,
): TypeRegistryEntry {
	const types = unwrapRegistry(source).types;
	const builtinId =
		geometry === "country"
			? BUILTIN_TYPE_IDS.COUNTRY
			: geometry === "city"
				? BUILTIN_TYPE_IDS.CITY
				: BUILTIN_TYPE_IDS.POINT;
	return (
		types.find((item) => item.id === builtinId) ??
		types.find((item) => item.geometry === geometry) ??
		getBuiltinTypeDefault(builtinId)
	);
}

export function getTypeYamlValue(
	source: RegistrySource,
	typeIdOrLabel: string | null | undefined,
): string {
	const matched = findTypeInRegistry(source, typeIdOrLabel);
	if (matched) {
		return matched.label;
	}
	const norm = normalizeRegistryKey(typeIdOrLabel);
	return norm || BUILTIN_TYPE_IDS.POINT;
}

export function getTypeEmoji(
	source: RegistrySource,
	typeIdOrLabel: string | null | undefined,
	useEmojiMarkers?: boolean,
): string {
	const toggleEnabled =
		useEmojiMarkers !== undefined
			? useEmojiMarkers
			: (source as { useEmojiMarkers?: boolean } | null | undefined)?.useEmojiMarkers !== false;
	if (!toggleEnabled || !typeIdOrLabel) {
		return "";
	}
	const matched = findTypeInRegistry(source, typeIdOrLabel);
	if (!matched || matched.geometry !== "point") {
		return "";
	}
	return matched.emoji.trim();
}

export function getTypeColor(
	source: RegistrySource,
	typeIdOrLabel: string | null | undefined,
): string {
	if (!typeIdOrLabel) {
		return "";
	}
	const matched = findTypeInRegistry(source, typeIdOrLabel);
	if (!matched || matched.geometry !== "point" || !isValidHexColor(matched.color)) {
		return "";
	}
	return matched.color.trim();
}

export function getTypeDisplayLabel(
	source: RegistrySource,
	typeIdOrLabel: string | null | undefined,
): string {
	const matched = findTypeInRegistry(source, typeIdOrLabel);
	if (!matched) {
		const trimmed = typeof typeIdOrLabel === "string" ? typeIdOrLabel.trim() : "";
		return trimmed || tr().common.place;
	}
	const normMatched = normalizeRegistryKey(matched.label);
	const defaultLabelNorm = normalizeRegistryKey(getBuiltinTypeDefault(matched.id).label);
	if (
		matched.builtin &&
		BUILTIN_TYPE_ID_SET.has(matched.id) &&
		(normMatched === matched.id || normMatched === defaultLabelNorm)
	) {
		return formatFallbackLabel(matched.label);
	}
	return matched.label;
}

// --- Методы чтения статусов ---

export function getAllStatuses(source?: RegistrySource): StatusRegistryEntry[] {
	const list = [...unwrapRegistry(source).statuses];
	list.sort((a, b) => {
		if (a.id === BUILTIN_STATUS_IDS.NONE && b.id !== BUILTIN_STATUS_IDS.NONE) {
			return 1;
		}
		if (b.id === BUILTIN_STATUS_IDS.NONE && a.id !== BUILTIN_STATUS_IDS.NONE) {
			return -1;
		}
		return a.priority - b.priority;
	});
	return list;
}

export function getPriorityStatuses(source?: RegistrySource): StatusRegistryEntry[] {
	return getAllStatuses(source).filter((item) => item.id !== BUILTIN_STATUS_IDS.NONE);
}

export function getAssignableStatuses(source?: RegistrySource): StatusRegistryEntry[] {
	return getAllStatuses(source).filter(
		(item) =>
			item.id !== BUILTIN_STATUS_IDS.NONE &&
			item.id !== BUILTIN_STATUS_IDS.DESCRIBED,
	);
}

export function getStatusById(
	source: RegistrySource,
	statusIdOrLabel: string | null | undefined,
): StatusRegistryEntry {
	const statuses = unwrapRegistry(source).statuses;
	const noneFallback =
		statuses.find((item) => item.id === BUILTIN_STATUS_IDS.NONE) ??
		getBuiltinStatusDefault(BUILTIN_STATUS_IDS.NONE);

	const norm = normalizeRegistryKey(statusIdOrLabel);
	if (!norm) {
		return noneFallback;
	}
	return (
		statuses.find((item) => item.id === norm) ??
		statuses.find((item) => normalizeRegistryKey(item.label) === norm) ??
		noneFallback
	);
}

/**
 * Ищет статус в реестре по значению `label` из YAML.
 * Автоматические статусы («описал», «нет») и отсутствующие в реестре значения возвращают `null`.
 */
export function resolveStatusFromYaml(
	source: RegistrySource,
	rawValue: string | null | undefined,
): StatusRegistryEntry | null {
	const norm = normalizeRegistryKey(rawValue);
	if (!norm) {
		return null;
	}
	const matched = unwrapRegistry(source).statuses.find(
		(item) => normalizeRegistryKey(item.label) === norm,
	);
	if (
		!matched ||
		matched.id === BUILTIN_STATUS_IDS.NONE ||
		matched.id === BUILTIN_STATUS_IDS.DESCRIBED
	) {
		return null;
	}
	return matched;
}

export function computeEffectiveStatus(
	rawStatusId: string | null,
	bodyLength: number,
	describedThreshold: number,
	source?: RegistrySource,
): string {
	const isDescribed = bodyLength >= describedThreshold;
	const ordered = getPriorityStatuses(source);

	for (const candidate of ordered) {
		if (candidate.id === BUILTIN_STATUS_IDS.DESCRIBED) {
			if (isDescribed) {
				return candidate.id;
			}
			continue;
		}
		if (rawStatusId && candidate.id === rawStatusId) {
			return candidate.id;
		}
	}

	return BUILTIN_STATUS_IDS.NONE;
}

export function getStatusColor(
	statusIdOrLabel: string | null | undefined,
	source?: RegistrySource,
): string {
	return getStatusById(source, statusIdOrLabel).color;
}

export function getStatusEmoji(
	statusIdOrLabel: string | null | undefined,
	source?: RegistrySource,
	respectMarkerToggle = false,
	useEmojiMarkers?: boolean,
): string {
	if (respectMarkerToggle) {
		const toggleEnabled =
			useEmojiMarkers !== undefined
				? useEmojiMarkers
				: (source as { useEmojiMarkers?: boolean } | null | undefined)?.useEmojiMarkers !== false;
		if (!toggleEnabled) {
			return "";
		}
	}
	return getStatusById(source, statusIdOrLabel).emoji.trim();
}

export function getStatusDisplayLabel(
	statusIdOrLabel: string | null | undefined,
	source?: RegistrySource,
	variant: "badge" | "filter" = "badge",
): string {
	const matched = getStatusById(source, statusIdOrLabel);
	if (matched.id === BUILTIN_STATUS_IDS.NONE) {
		return variant === "filter" ? tr().common.other : tr().common.noStatus;
	}
	const normMatched = normalizeRegistryKey(matched.label);
	const defaultLabelNorm = normalizeRegistryKey(getBuiltinStatusDefault(matched.id).label);
	if (
		matched.builtin &&
		BUILTIN_STATUS_ID_SET.has(matched.id) &&
		(normMatched === matched.id || normMatched === defaultLabelNorm)
	) {
		return formatFallbackLabel(matched.label);
	}
	return matched.label;
}

export function getStatusYamlValue(
	statusId: string | null | undefined,
	source?: RegistrySource,
): string | null {
	const norm = normalizeRegistryKey(statusId);
	if (
		!norm ||
		norm === BUILTIN_STATUS_IDS.NONE ||
		norm === BUILTIN_STATUS_IDS.DESCRIBED
	) {
		return null;
	}
	const matched = getStatusById(source, norm);
	if (
		matched.id === BUILTIN_STATUS_IDS.NONE ||
		matched.id === BUILTIN_STATUS_IDS.DESCRIBED
	) {
		return null;
	}
	return matched.label;
}

export function getStatusMenuIcon(statusId: string): string {
	const norm = normalizeRegistryKey(statusId);
	if (norm === BUILTIN_STATUS_IDS.VISITED) {
		return "check";
	}
	if (norm === BUILTIN_STATUS_IDS.WISHLIST) {
		return "bookmark";
	}
	return "tag";
}

export function getTypeMenuIcon(geometry: TypeGeometry): string {
	if (geometry === "country") {
		return "map";
	}
	if (geometry === "city") {
		return "compass";
	}
	return "map-pin";
}

export type AddRegistryTypeResult =
	| { ok: true; entry: TypeRegistryEntry; registry: TravelRegistry }
	| { ok: false; error: string };

export type AddRegistryStatusResult =
	| { ok: true; entry: StatusRegistryEntry; registry: TravelRegistry }
	| { ok: false; error: string };

/**
 * Добавляет новый пользовательский тип в копию реестра с проверкой обязательности и уникальности названия.
 */
export function addCustomTypeToRegistry(
	source: RegistrySource,
	input: {
		label: string;
		emoji?: string;
		color?: string;
		geometry?: TypeGeometry;
	},
): AddRegistryTypeResult {
	const current = normalizeRegistry(unwrapRegistry(source));
	const label = cleanString(input.label);
	const key = normalizeRegistryKey(label);
	if (!key) {
		return { ok: false, error: tr().errors.enterTypeName };
	}

	const collision = current.types.find(
		(item) =>
			normalizeRegistryKey(item.label) === key ||
			(item.builtin && item.id === key),
	);
	if (collision) {
		return {
			ok: false,
			error: collision.builtin
				? tr().errors.typeIsBuiltin(collision.label)
				: tr().errors.typeDuplicate(label),
		};
	}

	const existingIds = new Set(current.types.map((item) => item.id));
	const id = makeUniqueRegistryId(label, existingIds);
	const geometry: TypeGeometry = isValidGeometry(input.geometry) ? input.geometry : "point";
	const emoji = geometry === "point" ? cleanString(input.emoji) : "";
	const color =
		geometry === "point" && !emoji && isValidHexColor(input.color)
			? input.color.trim()
			: "";
	const entry: TypeRegistryEntry = {
		id,
		label,
		emoji,
		color,
		geometry,
		builtin: false,
	};

	const nextRegistry = normalizeRegistry({
		types: [...current.types, entry],
		statuses: current.statuses,
	});
	const normalizedEntry = nextRegistry.types.find((item) => item.id === id) ?? entry;
	return { ok: true, entry: normalizedEntry, registry: nextRegistry };
}

/**
 * Добавляет новый пользовательский статус в копию реестра с проверкой обязательности и уникальности названия.
 */
export function addCustomStatusToRegistry(
	source: RegistrySource,
	input: {
		label: string;
		emoji?: string;
		color?: string;
	},
): AddRegistryStatusResult {
	const current = normalizeRegistry(unwrapRegistry(source));
	const label = cleanString(input.label);
	const key = normalizeRegistryKey(label);
	if (!key) {
		return { ok: false, error: tr().errors.enterStatusName };
	}

	if (
		key === BUILTIN_STATUS_IDS.NONE ||
		key === BUILTIN_STATUS_IDS.DESCRIBED ||
		current.statuses.some((item) => normalizeRegistryKey(item.label) === key)
	) {
		return {
			ok: false,
			error: tr().errors.statusDuplicateOrReserved(label),
		};
	}

	const existingIds = new Set(current.statuses.map((item) => item.id));
	const id = makeUniqueRegistryId(label, existingIds);
	const nextPriority = getPriorityStatuses(current).length;
	const color = isValidHexColor(input.color)
		? input.color.trim()
		: DEFAULT_CUSTOM_STATUS_COLOR;

	const entry: StatusRegistryEntry = {
		id,
		label,
		emoji: cleanString(input.emoji),
		color,
		priority: nextPriority,
		builtin: false,
	};

	const nextRegistry = normalizeRegistry({
		types: current.types,
		statuses: [...current.statuses, entry],
	});
	const normalizedEntry = nextRegistry.statuses.find((item) => item.id === id) ?? entry;
	return { ok: true, entry: normalizedEntry, registry: nextRegistry };
}
