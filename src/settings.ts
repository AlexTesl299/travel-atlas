import {
	App,
	ButtonComponent,
	ColorComponent,
	DropdownComponent,
	ExtraButtonComponent,
	FuzzySuggestModal,
	Modal,
	normalizePath,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TextComponent,
	TFile,
} from "obsidian";
import {
	addCustomStatusToRegistry,
	addCustomTypeToRegistry,
	BUILTIN_STATUS_IDS,
	cloneRegistry,
	createDefaultRegistry,
	DEFAULT_CUSTOM_STATUS_COLOR,
	findTypeInRegistry,
	getAllStatuses,
	getAllTypes,
	getPriorityStatuses,
	getTypeDisplayLabel,
	isValidHexColor,
	type LegacyRegistrySource,
	makeUniqueRegistryId,
	normalizeRegistry,
	normalizeRegistryKey,
	pickRandomStatusColor,
	type TravelRegistry,
	type TypeGeometry,
} from "./registry";
import type {
	MetadataMenuClassInspection,
	MetadataMenuFieldKind,
} from "./metadataMenuSync";
import { YAML_FIELDS } from "./fields";
import {
	applyPluginLanguage,
	getCompareLocale,
	getLocalizedGeometryOptions,
	tr,
	type UiLocale,
} from "./i18n";

export const OPENFREEMAP_PLANET_SOURCE_URL = "https://tiles.openfreemap.org/planet";
export const DEFAULT_GEOCODER_URL = "https://nominatim.openstreetmap.org";
export type PluginLanguage = UiLocale;
export const DEFAULT_LANGUAGE: PluginLanguage = "en";

/**
 * Значения по умолчанию, зависящие от языка плагина (папки, имя шаблона, класс Metadata Menu).
 */
export const LANGUAGE_DEFAULTS: Record<
	PluginLanguage,
	{ travelRootFolder: string; templateFilename: string; metadataMenuClassName: string }
> = {
	en: {
		travelRootFolder: "Travel",
		templateFilename: "Travel template.md",
		metadataMenuClassName: "Travel",
	},
	ru: {
		travelRootFolder: "Путешествия",
		templateFilename: "Путешествие - шаблон.md",
		metadataMenuClassName: "Путешествие",
	},
};

export function isPluginLanguage(value: unknown): value is PluginLanguage {
	return value === "en" || value === "ru";
}

export const DEFAULT_TRAVEL_ROOT_FOLDER = LANGUAGE_DEFAULTS.en.travelRootFolder;
export const DEFAULT_TEMPLATE_FOLDER = "_templates";
export const DEFAULT_TEMPLATE_FILENAME = LANGUAGE_DEFAULTS.en.templateFilename;

/**
 * Имя файла шаблона по умолчанию для языка плагина.
 */
export function getDefaultTemplateFilename(language?: PluginLanguage): string {
	return LANGUAGE_DEFAULTS[language ?? DEFAULT_LANGUAGE].templateFilename;
}

/**
 * Все известные имена файла шаблона по умолчанию: сначала для текущего языка.
 */
export function getDefaultTemplateFilenameCandidates(language?: PluginLanguage): string[] {
	const primary = getDefaultTemplateFilename(language);
	const all = Object.values(LANGUAGE_DEFAULTS).map((item) => item.templateFilename);
	return [primary, ...all.filter((name) => name !== primary)];
}
export const DEFAULT_PHOTO_FOLDER = "_resources";
export const MARKER_SIZE_ALL_FILTER = "all";
export const MIN_MARKER_SIZE_OFFSET = -5;
export const MAX_MARKER_SIZE_OFFSET = 5;

export interface MarkerSizeRule {
	id: string;
	typeId: string;
	statusId: string;
	sizeOffset: number;
}

/**
 * Ограничивает сдвиг размера значка на карте допустимым целым диапазоном `[-5, 5]`.
 */
export function clampMarkerSizeOffset(raw: unknown): number {
	if (typeof raw !== "number" || !Number.isFinite(raw)) {
		return 0;
	}
	return Math.max(MIN_MARKER_SIZE_OFFSET, Math.min(MAX_MARKER_SIZE_OFFSET, Math.round(raw)));
}

/**
 * Преобразует сдвиг размера `[-5, 5]` в числовой коэффициент масштабирования (`1` при `0`).
 */
export function markerSizeOffsetToScale(rawOffset: unknown): number {
	const offset = clampMarkerSizeOffset(rawOffset);
	if (offset === 0) {
		return 1;
	}
	if (offset < 0) {
		return Math.max(0.35, Number((1 + offset * 0.13).toFixed(3)));
	}
	return Number((1 + offset * 0.3).toFixed(3));
}

function normalizeMarkerSizeRuleKey(raw: unknown): string {
	if (typeof raw !== "string") {
		return MARKER_SIZE_ALL_FILTER;
	}
	const trimmed = raw.trim();
	if (!trimmed || trimmed.toLowerCase() === MARKER_SIZE_ALL_FILTER) {
		return MARKER_SIZE_ALL_FILTER;
	}
	return normalizeRegistryKey(trimmed) || MARKER_SIZE_ALL_FILTER;
}

/**
 * Нормализует список правил изменения размера значков на карте.
 */
export function normalizeMarkerSizeRules(raw: unknown): MarkerSizeRule[] {
	if (!Array.isArray(raw)) {
		return [];
	}
	const usedIds = new Set<string>();
	const byPair = new Map<string, MarkerSizeRule>();

	for (const item of raw) {
		if (!item || typeof item !== "object") {
			continue;
		}
		const candidate = item as Partial<MarkerSizeRule>;
		const typeId = normalizeMarkerSizeRuleKey(candidate.typeId);
		const statusId = normalizeMarkerSizeRuleKey(candidate.statusId);
		const sizeOffset = clampMarkerSizeOffset(candidate.sizeOffset);
		if (
			typeId === MARKER_SIZE_ALL_FILTER &&
			statusId === MARKER_SIZE_ALL_FILTER &&
			sizeOffset === 0
		) {
			continue;
		}
		const pairKey = `${typeId}\u0000${statusId}`;
		const rawId =
			typeof candidate.id === "string" && candidate.id.trim()
				? candidate.id.trim()
				: `${typeId}-${statusId}`;
		const existing = byPair.get(pairKey);
		const id = existing
			? existing.id
			: makeUniqueRegistryId(rawId, usedIds);
		usedIds.add(id);
		byPair.set(pairKey, {
			id,
			typeId,
			statusId,
			sizeOffset,
		});
	}

	return Array.from(byPair.values());
}

/**
 * Добавляет или обновляет правило размера значков с уникальной парой `(typeId, statusId)`.
 */
export function upsertMarkerSizeRule(
	rules: readonly MarkerSizeRule[],
	input: {
		typeId: string;
		statusId: string;
		sizeOffset: number;
	},
): MarkerSizeRule[] {
	const typeId = normalizeMarkerSizeRuleKey(input.typeId);
	const statusId = normalizeMarkerSizeRuleKey(input.statusId);
	const sizeOffset = clampMarkerSizeOffset(input.sizeOffset);
	const next = normalizeMarkerSizeRules(rules);

	if (
		typeId === MARKER_SIZE_ALL_FILTER &&
		statusId === MARKER_SIZE_ALL_FILTER &&
		sizeOffset === 0
	) {
		return next;
	}

	const existingIndex = next.findIndex(
		(item) => item.typeId === typeId && item.statusId === statusId,
	);
	if (existingIndex >= 0) {
		const updated = {
			...next[existingIndex],
			sizeOffset,
		};
		return [...next.slice(0, existingIndex), ...next.slice(existingIndex + 1), updated];
	}

	const usedIds = new Set(next.map((item) => item.id));
	const id = makeUniqueRegistryId(`${typeId}-${statusId}`, usedIds);
	return [
		...next,
		{
			id,
			typeId,
			statusId,
			sizeOffset,
		},
	];
}

/**
 * Удаляет правило размера значков по его `id`.
 */
export function removeMarkerSizeRule(
	rules: readonly MarkerSizeRule[],
	ruleId: string,
): MarkerSizeRule[] {
	return rules.filter((item) => item.id !== ruleId);
}

/**
 * Нормализует базовый URL геокодера Nominatim (поддерживает http/https, удаляет завершающий `/search`, `/lookup` или `/reverse`).
 */
export function normalizeGeocoderUrl(raw: unknown): string {
	if (typeof raw !== "string") {
		return DEFAULT_GEOCODER_URL;
	}
	const trimmed = raw.trim().replace(/\/+$/, "");
	if (!trimmed) {
		return DEFAULT_GEOCODER_URL;
	}
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
			return DEFAULT_GEOCODER_URL;
		}
		const cleanPath = parsed.pathname
			.replace(/\/+(?:search|lookup|reverse)\/?$/i, "")
			.replace(/\/+$/, "");
		return `${parsed.origin}${cleanPath}`;
	} catch {
		return DEFAULT_GEOCODER_URL;
	}
}

export interface NoteTemplateEntry {
	id: string;
	name: string;
	path: string;
	/** Идентификаторы типов (`typeId`) из реестра, к которым подходит шаблон. */
	typeIds: string[];
	/** Идентификаторы типов (`typeId`), для которых этот шаблон выбран по умолчанию (по одному на тип). */
	defaultForTypes: string[];
}

/**
 * Общая нормализация пути папки хранилища с подстановкой значения по умолчанию.
 */
export function normalizeVaultFolder(raw: unknown, fallback: string): string {
	if (typeof raw !== "string") {
		return fallback;
	}
	const trimmed = raw.trim();
	if (!trimmed) {
		return fallback;
	}
	const normalized = normalizePath(trimmed).replace(/^\/+|\/+$/g, "");
	return normalized || fallback;
}

/**
 * Нормализует путь корневой папки путешествий и подставляет `Путешествия` по умолчанию.
 */
export function normalizeTravelRootFolder(
	raw: unknown,
	fallback: string = DEFAULT_TRAVEL_ROOT_FOLDER,
): string {
	return normalizeVaultFolder(raw, fallback);
}

/**
 * Нормализует путь папки шаблонов и подставляет `_templates` по умолчанию.
 */
export function normalizeTemplateFolder(raw: unknown): string {
	return normalizeVaultFolder(raw, DEFAULT_TEMPLATE_FOLDER);
}

/**
 * Нормализует путь папки с фото и подставляет `_resources` по умолчанию.
 */
export function normalizePhotoFolder(raw: unknown): string {
	return normalizeVaultFolder(raw, DEFAULT_PHOTO_FOLDER);
}

/**
 * Нормализует путь к файлу шаблона внутри хранилища.
 */
export const DEFAULT_METADATA_MENU_CLASS_NAME = LANGUAGE_DEFAULTS.en.metadataMenuClassName;

/**
 * Нормализует имя класса файла Metadata Menu (удаляет крайние слэши и суффикс `.md`).
 */
export function normalizeMetadataMenuClassName(
	raw: unknown,
	fallback: string = DEFAULT_METADATA_MENU_CLASS_NAME,
): string {
	if (typeof raw !== "string") {
		return fallback;
	}
	const trimmed = raw.trim().replace(/^[\\/]+|[\\/]+$/g, "");
	const withoutExt = trimmed.replace(/\.md$/i, "").trim();
	return withoutExt || fallback;
}

export function normalizeTemplatePath(raw: unknown): string {
	if (typeof raw !== "string") {
		return "";
	}
	const trimmed = raw.trim();
	if (!trimmed) {
		return "";
	}
	return normalizePath(trimmed).replace(/^\/+|\/+$/g, "");
}

/**
 * Ищет Markdown-файл в хранилище по пути (с резервным поиском без учёта регистра).
 */
export function findVaultFileByPathCaseInsensitive(
	app: App | null | undefined,
	rawPath: string,
): TFile | null {
	if (!app?.vault) {
		return null;
	}
	const normalized = normalizeTemplatePath(rawPath);
	if (!normalized) {
		return null;
	}
	const direct = app.vault.getAbstractFileByPath?.(normalized);
	if (direct instanceof TFile) {
		return direct;
	}
	if (direct) {
		return null;
	}
	const lowerTarget = normalized.toLowerCase();
	const files = app.vault.getMarkdownFiles?.() ?? [];
	return files.find((item) => item.path.toLowerCase() === lowerTarget) ?? null;
}

function normalizeTemplateTypeList(
	rawList: unknown,
	registry: TravelRegistry,
): string[] {
	if (!Array.isArray(rawList)) {
		return [];
	}
	const seen = new Set<string>();
	const result: string[] = [];
	for (const rawItem of rawList) {
		if (typeof rawItem !== "string") {
			continue;
		}
		const matched = findTypeInRegistry(registry, rawItem);
		const key = matched ? matched.id : normalizeRegistryKey(rawItem);
		if (!key || seen.has(key)) {
			continue;
		}
		seen.add(key);
		result.push(key);
	}
	return result;
}

/**
 * Нормализует список шаблонов заметок: уникальные `id`, нормализованные пути и не более одного шаблона по умолчанию на каждый тип.
 */
export function normalizeNoteTemplates(
	rawTemplates: unknown,
	registry: TravelRegistry,
): NoteTemplateEntry[] {
	if (!Array.isArray(rawTemplates)) {
		return [];
	}
	const usedIds = new Set<string>();
	const claimedDefaultTypes = new Set<string>();
	const result: NoteTemplateEntry[] = [];

	for (const rawEntry of rawTemplates) {
		if (!rawEntry || typeof rawEntry !== "object") {
			continue;
		}
		const candidate = rawEntry as Partial<NoteTemplateEntry>;
		const path = normalizeTemplatePath(candidate.path);
		const fallbackName = path
			? (path.split("/").pop() ?? "").replace(/\.md$/i, "")
			: "";
		const name =
			typeof candidate.name === "string" && candidate.name.trim()
				? candidate.name.trim()
				: fallbackName || tr().createModal.templateLabel;
		const id = makeUniqueRegistryId(
			typeof candidate.id === "string" && candidate.id.trim()
				? candidate.id
				: name || path || "template",
			usedIds,
		);
		usedIds.add(id);

		const typeIds = normalizeTemplateTypeList(candidate.typeIds, registry);
		const typeSet = new Set(typeIds);
		const defaultForTypes: string[] = [];
		for (const defType of normalizeTemplateTypeList(candidate.defaultForTypes, registry)) {
			if (claimedDefaultTypes.has(defType)) {
				continue;
			}
			claimedDefaultTypes.add(defType);
			defaultForTypes.push(defType);
			if (!typeSet.has(defType)) {
				typeSet.add(defType);
				typeIds.push(defType);
			}
		}

		result.push({
			id,
			name,
			path,
			typeIds,
			defaultForTypes,
		});
	}

	return result;
}

/**
 * Добавляет или обновляет запись шаблона и снимает пересекающиеся флаги «по умолчанию» у других шаблонов.
 */
export function upsertNoteTemplateEntry(
	templates: readonly NoteTemplateEntry[],
	input: {
		id?: string;
		name: string;
		path: string;
		typeIds: readonly string[];
		defaultForTypes: readonly string[];
	},
	registry: TravelRegistry,
): NoteTemplateEntry[] {
	const name = input.name.trim();
	const path = normalizeTemplatePath(input.path);
	const cleanDefaults = normalizeTemplateTypeList(input.defaultForTypes, registry);
	const cleanTypes = normalizeTemplateTypeList(
		[...input.typeIds, ...cleanDefaults],
		registry,
	);
	const claimedByTarget = new Set(cleanDefaults);

	const usedIds = new Set(
		templates.filter((item) => item.id !== input.id).map((item) => item.id),
	);
	const entryId =
		input.id && templates.some((item) => item.id === input.id)
			? input.id
			: makeUniqueRegistryId(name || path || "template", usedIds);

	const updatedEntry: NoteTemplateEntry = {
		id: entryId,
		name,
		path,
		typeIds: cleanTypes,
		defaultForTypes: cleanDefaults,
	};

	const replaced = templates.some((item) => item.id === entryId);
	const nextList = templates.map((item) => {
		if (item.id === entryId) {
			return updatedEntry;
		}
		return {
			...item,
			typeIds: [...item.typeIds],
			defaultForTypes: item.defaultForTypes.filter(
				(t) => !claimedByTarget.has(t),
			),
		};
	});

	if (!replaced) {
		nextList.push(updatedEntry);
	}

	return normalizeNoteTemplates(nextList, registry);
}

export interface Settings {
	language: PluginLanguage;
	registry: TravelRegistry;
	describedThreshold: number;
	maskOpacity: number;
	useEmojiMarkers: boolean;
	tileUrl: string;
	geocoderUrl: string;
	showPlaceLabels: boolean;
	highlightColoredLabels: boolean;
	travelRootFolder: string;
	templateFolder: string;
	photoFolder: string;
	noteTemplates: NoteTemplateEntry[];
	metadataMenuSyncEnabled: boolean;
	metadataMenuClassName: string;
	markerSizeRules: MarkerSizeRule[];
}

export type RawSettingsInput = Partial<Settings> & LegacyRegistrySource;

export const DEFAULT_SETTINGS: Settings = {
	language: DEFAULT_LANGUAGE,
	registry: createDefaultRegistry(),
	describedThreshold: 300,
	maskOpacity: 0.95,
	useEmojiMarkers: true,
	tileUrl: OPENFREEMAP_PLANET_SOURCE_URL,
	geocoderUrl: DEFAULT_GEOCODER_URL,
	showPlaceLabels: true,
	highlightColoredLabels: true,
	travelRootFolder: DEFAULT_TRAVEL_ROOT_FOLDER,
	templateFolder: DEFAULT_TEMPLATE_FOLDER,
	photoFolder: DEFAULT_PHOTO_FOLDER,
	noteTemplates: [],
	metadataMenuSyncEnabled: false,
	metadataMenuClassName: DEFAULT_METADATA_MENU_CLASS_NAME,
	markerSizeRules: [],
};

export interface SettingsPluginHost extends Plugin {
	settings: Settings;
	saveSettings(): Promise<void>;
	clearCache?(): Promise<number>;
	ensureDefaultTemplate?(): Promise<{ created: boolean; path: string }>;
	syncMetadataMenuOption?(kind: MetadataMenuFieldKind, label: string): Promise<void>;
	inspectMetadataMenuClass?(): Promise<MetadataMenuClassInspection>;
	createMetadataMenuClass?(): Promise<{ created: boolean; path: string } | null>;
	noteIndex?: { rebuild(): Promise<void> };
}

async function safeSyncMetadataMenuOption(
	plugin: SettingsPluginHost,
	kind: MetadataMenuFieldKind,
	label: string,
): Promise<void> {
	if (!plugin.syncMetadataMenuOption) {
		return;
	}
	try {
		await plugin.syncMetadataMenuOption(kind, label);
	} catch {
		// Синхронизация с Metadata Menu не должна срывать добавление типа или статуса.
	}
}

/**
 * Определяет, нужно ли мигрировать старый формат настроек (цвета/типы/статусы без `registry`).
 */
export function needsRegistryMigration(
	raw: RawSettingsInput | null | undefined,
): boolean {
	if (!raw || typeof raw !== "object") {
		return false;
	}
	const hasRegistry =
		Boolean(raw.registry) &&
		typeof raw.registry === "object" &&
		Array.isArray(raw.registry?.types) &&
		Array.isArray(raw.registry?.statuses);
	if (hasRegistry) {
		return false;
	}

	const legacyKeys: Array<keyof LegacyRegistrySource> = [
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
	return legacyKeys.some((key) => raw[key] !== undefined);
}

/**
 * Язык плагина: сохранённое значение; для установок, сохранивших настройки до появления
 * переключателя (тогда всё было на русском), — русский; для новых установок — английский.
 */
function resolveSettingsLanguage(raw: RawSettingsInput | null | undefined): PluginLanguage {
	if (isPluginLanguage(raw?.language)) {
		return raw.language;
	}
	const isPreLanguageInstall =
		raw !== null && typeof raw === "object" && Object.keys(raw).length > 0;
	return isPreLanguageInstall ? "ru" : DEFAULT_LANGUAGE;
}

/**
 * Безопасно объединяет сохранённые настройки с дефолтными и мигрирует старые поля в единый реестр.
 */
export function mergeSettings(raw: RawSettingsInput | null | undefined): Settings {
	const language = resolveSettingsLanguage(raw);
	const languageDefaults = LANGUAGE_DEFAULTS[language];
	const hasStoredRegistry =
		Boolean(raw?.registry) || needsRegistryMigration(raw);
	const registry = hasStoredRegistry
		? normalizeRegistry(raw?.registry, raw)
		: createDefaultRegistry(language);

	const rawThreshold = raw?.describedThreshold;
	const describedThreshold =
		typeof rawThreshold === "number" && Number.isFinite(rawThreshold)
			? Math.max(0, Math.round(rawThreshold))
			: DEFAULT_SETTINGS.describedThreshold;

	const rawOpacity = raw?.maskOpacity;
	const maskOpacity =
		typeof rawOpacity === "number" && Number.isFinite(rawOpacity)
			? Math.max(0, Math.min(1, rawOpacity))
			: DEFAULT_SETTINGS.maskOpacity;

	const tileUrl =
		typeof raw?.tileUrl === "string" && raw.tileUrl.trim()
			? raw.tileUrl.trim()
			: DEFAULT_SETTINGS.tileUrl;

	return {
		language,
		registry: cloneRegistry(registry),
		describedThreshold,
		maskOpacity,
		useEmojiMarkers: raw?.useEmojiMarkers !== false,
		tileUrl,
		geocoderUrl: normalizeGeocoderUrl(raw?.geocoderUrl),
		showPlaceLabels: raw?.showPlaceLabels !== false,
		highlightColoredLabels: raw?.highlightColoredLabels !== false,
		travelRootFolder: normalizeTravelRootFolder(
			raw?.travelRootFolder,
			languageDefaults.travelRootFolder,
		),
		templateFolder: normalizeTemplateFolder(raw?.templateFolder),
		photoFolder: normalizePhotoFolder(raw?.photoFolder),
		noteTemplates: normalizeNoteTemplates(raw?.noteTemplates, registry),
		metadataMenuSyncEnabled: raw?.metadataMenuSyncEnabled === true,
		metadataMenuClassName: normalizeMetadataMenuClassName(
			raw?.metadataMenuClassName,
			languageDefaults.metadataMenuClassName,
		),
		markerSizeRules: normalizeMarkerSizeRules(raw?.markerSizeRules),
	};
}

export class ConfirmActionModal extends Modal {
	private titleText: string;
	private messageText: string;
	private confirmText: string;
	private confirmClass: string;
	private onConfirm: () => Promise<void> | void;
	private onCancel?: () => void;
	private didConfirm = false;
	private isSubmitting = false;

	constructor(
		app: App,
		options: {
			title: string;
			message: string;
			confirmText?: string;
			confirmClass?: string;
			onConfirm: () => Promise<void> | void;
			onCancel?: () => void;
		},
	) {
		super(app);
		this.titleText = options.title;
		this.messageText = options.message;
		this.confirmText = options.confirmText ?? tr().common.delete;
		this.confirmClass = options.confirmClass ?? "mod-warning";
		this.onConfirm = options.onConfirm;
		this.onCancel = options.onCancel;
	}

	onOpen(): void {
		this.didConfirm = false;
		this.setTitle(this.titleText);
		this.modalEl.addClass("travel-atlas-confirm-modal");

		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl("p", {
			cls: "travel-atlas-confirm-message",
			text: this.messageText,
		});

		const actionsEl = contentEl.createDiv({ cls: "travel-atlas-confirm-actions" });

		const cancelBtn = actionsEl.createEl("button", {
			text: tr().common.cancel,
			attr: { type: "button" },
		});
		cancelBtn.addEventListener("click", () => {
			this.close();
		});

		const confirmBtn = actionsEl.createEl("button", {
			cls: this.confirmClass,
			text: this.confirmText,
			attr: { type: "button" },
		});
		confirmBtn.addEventListener("click", () => {
			if (this.isSubmitting) {
				return;
			}
			this.isSubmitting = true;
			this.didConfirm = true;
			void Promise.resolve(this.onConfirm()).finally(() => {
				this.close();
			});
		});
	}

	onClose(): void {
		this.modalEl.removeClass("travel-atlas-confirm-modal");
		this.contentEl.empty();
		if (!this.didConfirm) {
			this.onCancel?.();
		}
	}
}

/**
 * Показывает модальное окно подтверждения действия и возвращает `true` только при явном подтверждении.
 */
export function confirmActionModal(
	app: App,
	options: {
		title: string;
		message: string;
		confirmText?: string;
		confirmClass?: string;
	},
): Promise<boolean> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (accepted: boolean) => {
			if (!settled) {
				settled = true;
				resolve(accepted);
			}
		};
		new ConfirmActionModal(app, {
			title: options.title,
			message: options.message,
			confirmText: options.confirmText ?? tr().common.confirm,
			confirmClass: options.confirmClass ?? "mod-cta",
			onConfirm: () => finish(true),
			onCancel: () => finish(false),
		}).open();
	});
}

export type QuickCreateMode = "type" | "status";

/**
 * Модальное окно быстрого создания типа или статуса с карты.
 * Добавляет элемент только в реестр настроек (заметки не изменяются).
 */
export class QuickCreateRegistryModal extends Modal {
	private plugin: SettingsPluginHost;
	private mode: QuickCreateMode;
	private onCreated?: (createdId: string) => void;
	private isSaving = false;

	constructor(
		plugin: SettingsPluginHost,
		mode: QuickCreateMode,
		onCreated?: (createdId: string) => void,
	) {
		super(plugin.app);
		this.plugin = plugin;
		this.mode = mode;
		this.onCreated = onCreated;
	}

	onOpen(): void {
		const isType = this.mode === "type";
		const s = tr();
		this.setTitle(
			isType ? s.settings.quickCreate.titleType : s.settings.quickCreate.titleStatus,
		);
		this.modalEl.addClass("travel-atlas-quick-create-modal");

		const { contentEl } = this;
		contentEl.empty();

		let draftLabel = "";
		let draftEmoji = "";
		let draftGeometry: TypeGeometry = "point";
		let draftTypeColor = pickRandomStatusColor();
		let draftStatusColor = pickRandomStatusColor();

		let errorEl: HTMLElement | null = null;
		const setError = (msg: string) => {
			if (!errorEl) {
				return;
			}
			errorEl.setText(msg);
			errorEl.toggleClass("is-visible", msg.length > 0);
		};

		const handleSubmit = async () => {
			if (this.isSaving) {
				return;
			}
			setError("");

			if (isType) {
				const trimmedEmoji = draftEmoji.trim();
				const resolvedEmoji = draftGeometry === "point" ? trimmedEmoji : "";
				const resolvedColor =
					draftGeometry === "point" && !trimmedEmoji ? draftTypeColor : "";
				const res = addCustomTypeToRegistry(this.plugin.settings.registry, {
					label: draftLabel,
					emoji: resolvedEmoji,
					color: resolvedColor,
					geometry: draftGeometry,
				});
				if (!res.ok) {
					setError(res.error);
					return;
				}
				this.isSaving = true;
				try {
					this.plugin.settings.registry = res.registry;
					await this.plugin.saveSettings();
					await safeSyncMetadataMenuOption(
						this.plugin,
						"тип",
						res.entry.label,
					);
					this.onCreated?.(res.entry.id);
					new Notice(tr().notices.typeCreated(res.entry.label));
					this.close();
				} finally {
					this.isSaving = false;
				}
				return;
			}

			const res = addCustomStatusToRegistry(this.plugin.settings.registry, {
				label: draftLabel,
				emoji: draftEmoji,
				color: draftStatusColor,
			});
			if (!res.ok) {
				setError(res.error);
				return;
			}
			this.isSaving = true;
			try {
				this.plugin.settings.registry = res.registry;
				await this.plugin.saveSettings();
				await safeSyncMetadataMenuOption(
					this.plugin,
					"статус",
					res.entry.label,
				);
				this.onCreated?.(res.entry.id);
				new Notice(tr().notices.statusCreated(res.entry.label));
				this.close();
			} finally {
				this.isSaving = false;
			}
		};

		new Setting(contentEl)
			.setName(s.settings.quickCreate.nameLabel)
			.setDesc(s.settings.quickCreate.nameDesc)
			.addText((text) => {
				text
					.setPlaceholder(
						isType
							? s.settings.quickCreate.placeholderType
							: s.settings.quickCreate.placeholderStatus,
					)
					.onChange((value) => {
						draftLabel = value;
						setError("");
					});
				text.inputEl.addEventListener("keydown", (evt) => {
					if (evt.key === "Enter") {
						evt.preventDefault();
						void handleSubmit();
					}
				});
				if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
					window.requestAnimationFrame(() => text.inputEl.focus?.());
				} else {
					text.inputEl.focus?.();
				}
			});

		let emojiCompRef: TextComponent | null = null;
		let appearanceSetting!: Setting;
		const syncTypeColorMuted = () => {
			if (isType && appearanceSetting !== undefined) {
				appearanceSetting.controlEl.toggleClass(
					"is-color-muted",
					draftEmoji.trim().length > 0,
				);
			}
		};

		appearanceSetting = new Setting(contentEl)
			.setName(s.settings.quickCreate.markerLabel)
			.setDesc(
				isType
					? s.settings.quickCreate.markerDescType
					: s.settings.quickCreate.markerDescStatus,
			)
			.addText((text) => {
				emojiCompRef = text;
				text.inputEl.addClass("travel-atlas-emoji-input");
				text.setPlaceholder(s.settings.quickCreate.markerEmojiPlaceholder).onChange(
					(value) => {
						draftEmoji = value;
						syncTypeColorMuted();
					},
				);
				text.inputEl.addEventListener("keydown", (evt) => {
					if (evt.key === "Enter") {
						evt.preventDefault();
						void handleSubmit();
					}
				});
			})
			.addColorPicker((picker) => {
				picker
					.setValue(isType ? draftTypeColor : draftStatusColor)
					.onChange((value) => {
						if (isType) {
							draftTypeColor = value;
							if (draftEmoji.trim()) {
								draftEmoji = "";
								emojiCompRef?.setValue("");
							}
							syncTypeColorMuted();
						} else {
							draftStatusColor = value;
						}
					});
			});

		if (isType) {
			const refreshMarkerVisibility = () => {
				appearanceSetting.settingEl.toggleClass(
					"is-hidden",
					draftGeometry !== "point",
				);
			};
			refreshMarkerVisibility();

			new Setting(contentEl)
				.setName(s.settings.quickCreate.geometryLabel)
				.setDesc(s.settings.quickCreate.geometryDesc)
				.addDropdown((dropdown) =>
					dropdown
						.addOptions(s.settings.geometryShort)
						.setValue(draftGeometry)
						.onChange((value) => {
							if (value === "point" || value === "city" || value === "country") {
								draftGeometry = value;
								refreshMarkerVisibility();
							}
						}),
				);
		}

		errorEl = contentEl.createDiv({ cls: "travel-atlas-quick-create-error" });

		const actionsEl = contentEl.createDiv({ cls: "travel-atlas-confirm-actions" });
		const cancelBtn = actionsEl.createEl("button", {
			text: s.common.cancel,
			attr: { type: "button" },
		});
		cancelBtn.addEventListener("click", () => {
			this.close();
		});

		const createBtn = actionsEl.createEl("button", {
			cls: "mod-cta",
			text: s.common.create,
			attr: { type: "button" },
		});
		createBtn.addEventListener("click", () => {
			void handleSubmit();
		});
	}

	onClose(): void {
		this.modalEl.removeClass("travel-atlas-quick-create-modal");
		this.contentEl.empty();
	}
}

function renderTypeChipVisual(
	hostEl: HTMLElement,
	typeId: string,
	registry: TravelRegistry,
	prefix = "",
	suffix = "",
): void {
	const matched = findTypeInRegistry(registry, typeId);
	if (prefix) {
		hostEl.createSpan({ text: prefix });
	}
	if (matched?.emoji) {
		hostEl.createSpan({ text: matched.emoji });
	} else if (matched?.geometry === "point" && matched.color && isValidHexColor(matched.color)) {
		const dotEl = hostEl.createSpan({ cls: "travel-atlas-template-type-dot" });
		dotEl.setCssProps({ "--travel-atlas-dot-color": matched.color });
	}
	const label = matched ? getTypeDisplayLabel(registry, matched.id) : typeId;
	hostEl.createSpan({ text: suffix ? `${label} ${suffix}` : label });
}

/**
 * Выбор файла шаблона из хранилища через FuzzySuggestModal (файлы папки шаблонов — первыми).
 */
export class TemplateFileSuggestModal extends FuzzySuggestModal<TFile> {
	private templateFolder: string;
	private onChooseFile: (file: TFile) => void;

	constructor(
		app: App,
		templateFolder: string,
		onChooseFile: (file: TFile) => void,
	) {
		super(app);
		this.templateFolder = normalizeTemplateFolder(templateFolder);
		this.onChooseFile = onChooseFile;
		this.setPlaceholder(tr().settings.templatesModal.suggestPlaceholder);
	}

	override getItems(): TFile[] {
		const files = [...(this.app.vault?.getMarkdownFiles?.() ?? [])];
		const prefix = `${this.templateFolder}/`.toLowerCase();
		files.sort((a, b) => {
			const aInFolder = a.path.toLowerCase().startsWith(prefix) ? 0 : 1;
			const bInFolder = b.path.toLowerCase().startsWith(prefix) ? 0 : 1;
			if (aInFolder !== bInFolder) {
				return aInFolder - bInFolder;
			}
			return a.path.localeCompare(b.path, getCompareLocale());
		});
		return files;
	}

	override getItemText(item: TFile): string {
		return item.path;
	}

	override onChooseItem(item: TFile): void {
		this.onChooseFile(item);
	}
}

/**
 * Модальное окно добавления и редактирования («исправить») записи шаблона заметки.
 */
export class NoteTemplateModal extends Modal {
	private plugin: SettingsPluginHost;
	private existingEntry?: NoteTemplateEntry;
	private onSaved?: () => void;
	private isSaving = false;

	constructor(
		plugin: SettingsPluginHost,
		options: {
			entry?: NoteTemplateEntry;
			onSaved?: () => void;
		} = {},
	) {
		super(plugin.app);
		this.plugin = plugin;
		this.existingEntry = options.entry;
		this.onSaved = options.onSaved;
	}

	onOpen(): void {
		const isEdit = Boolean(this.existingEntry);
		const tm = tr().settings.templatesModal;
		this.setTitle(isEdit ? tm.titleEdit : tm.titleNew);
		this.modalEl.addClass("travel-atlas-template-modal");

		const { contentEl } = this;
		contentEl.empty();

		const registry = this.plugin.settings.registry;
		let draftName = this.existingEntry?.name ?? "";
		let draftPath = this.existingEntry?.path ?? "";
		const selectedTypeIds = new Set<string>(this.existingEntry?.typeIds ?? []);
		const selectedDefaultTypes = new Set<string>(this.existingEntry?.defaultForTypes ?? []);

		for (const defType of selectedDefaultTypes) {
			selectedTypeIds.add(defType);
		}

		const otherDefaultOwners = new Map<string, string>();
		for (const tpl of this.plugin.settings.noteTemplates) {
			if (this.existingEntry && tpl.id === this.existingEntry.id) {
				continue;
			}
			for (const defType of tpl.defaultForTypes) {
				if (!otherDefaultOwners.has(defType)) {
					otherDefaultOwners.set(defType, tpl.name);
				}
			}
		}

		let nameComp!: TextComponent;
		let pathComp!: TextComponent;
		let pathMissingEl: HTMLElement | null = null;
		let errorEl: HTMLElement | null = null;

		const setError = (msg: string) => {
			if (!errorEl) {
				return;
			}
			errorEl.setText(msg);
			errorEl.toggleClass("is-visible", msg.length > 0);
		};

		const syncPathMissingHint = () => {
			if (!pathMissingEl) {
				return;
			}
			const cleanPath = normalizeTemplatePath(draftPath);
			const isMissing =
				cleanPath.length > 0 &&
				!findVaultFileByPathCaseInsensitive(this.app, cleanPath);
			pathMissingEl.setText(isMissing ? tm.fileMissingWarning : "");
			pathMissingEl.toggleClass("is-visible", isMissing);
		};

		const handleSubmit = async () => {
			if (this.isSaving) {
				return;
			}
			setError("");
			const cleanName = draftName.trim();
			const cleanPath = normalizeTemplatePath(draftPath);
			if (!cleanName) {
				setError(tm.errEnterName);
				return;
			}
			if (!cleanPath) {
				setError(tm.errEnterPath);
				return;
			}

			this.isSaving = true;
			try {
				this.plugin.settings.noteTemplates = upsertNoteTemplateEntry(
					this.plugin.settings.noteTemplates,
					{
						id: this.existingEntry?.id,
						name: cleanName,
						path: cleanPath,
						typeIds: Array.from(selectedTypeIds),
						defaultForTypes: Array.from(selectedDefaultTypes),
					},
					this.plugin.settings.registry,
				);
				await this.plugin.saveSettings();
				this.onSaved?.();
				this.close();
			} finally {
				this.isSaving = false;
			}
		};

		new Setting(contentEl)
			.setName(tm.nameLabel)
			.setDesc(tm.nameDesc)
			.addText((text) => {
				nameComp = text;
				text
					.setPlaceholder(tm.namePlaceholder)
					.setValue(draftName)
					.onChange((value) => {
						draftName = value;
						setError("");
					});
				text.inputEl.addEventListener("keydown", (evt) => {
					if (evt.key === "Enter") {
						evt.preventDefault();
						void handleSubmit();
					}
				});
				if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
					window.requestAnimationFrame(() => text.inputEl.focus?.());
				} else {
					text.inputEl.focus?.();
				}
			});

		new Setting(contentEl)
			.setName(tm.fileLabel)
			.setDesc(tm.fileDesc)
			.addText((text) => {
				pathComp = text;
				text.inputEl.addClass("travel-atlas-template-path-input");
				text
					.setPlaceholder(tm.filePlaceholder(this.plugin.settings.templateFolder))
					.setValue(draftPath)
					.onChange((value) => {
						draftPath = value;
						setError("");
						syncPathMissingHint();
					});
			})
			.addButton((btn) =>
				btn.setButtonText(tm.chooseFileBtn).onClick(() => {
					new TemplateFileSuggestModal(
						this.app,
						this.plugin.settings.templateFolder,
						(pickedFile) => {
							draftPath = pickedFile.path;
							pathComp.setValue(pickedFile.path);
							if (!draftName.trim()) {
								draftName = pickedFile.basename;
								nameComp.setValue(pickedFile.basename);
							}
							setError("");
							syncPathMissingHint();
						},
					).open();
				}),
			);

		pathMissingEl = contentEl.createDiv({ cls: "travel-atlas-template-path-warning" });
		syncPathMissingHint();

		const allTypes = getAllTypes(this.plugin.settings);

		let renderSuitabilityPills: () => void = () => {};
		let renderDefaultPills: () => void = () => {};

		const suitSetting = new Setting(contentEl)
			.setName(tm.suitableForLabel)
			.setDesc(tm.suitableForDesc);
		const suitGrid = suitSetting.controlEl.createDiv({
			cls: "travel-atlas-template-type-grid",
		});

		const defaultSetting = new Setting(contentEl)
			.setName(tm.defaultForLabel)
			.setDesc(tm.defaultForDesc);
		const defaultGrid = defaultSetting.controlEl.createDiv({
			cls: "travel-atlas-template-type-grid",
		});

		renderSuitabilityPills = () => {
			suitGrid.empty();
			for (const typeDef of allTypes) {
				const isSelected = selectedTypeIds.has(typeDef.id);
				const pillBtn = suitGrid.createEl("button", {
					cls: "travel-atlas-template-type-pill",
					attr: { type: "button" },
				});
				pillBtn.toggleClass("is-selected", isSelected);
				renderTypeChipVisual(pillBtn, typeDef.id, registry);
				pillBtn.addEventListener("click", () => {
					if (selectedTypeIds.has(typeDef.id)) {
						selectedTypeIds.delete(typeDef.id);
						selectedDefaultTypes.delete(typeDef.id);
					} else {
						selectedTypeIds.add(typeDef.id);
					}
					renderSuitabilityPills();
					renderDefaultPills();
				});
			}
		};

		renderDefaultPills = () => {
			defaultGrid.empty();
			for (const typeDef of allTypes) {
				const isSelected = selectedDefaultTypes.has(typeDef.id);
				const otherOwner = otherDefaultOwners.get(typeDef.id);
				const pillBtn = defaultGrid.createEl("button", {
					cls: "travel-atlas-template-type-pill",
					attr: {
						type: "button",
						...(otherOwner && !isSelected
							? { title: tm.defaultOwnerTooltip(otherOwner) }
							: {}),
					},
				});
				pillBtn.toggleClass("is-selected", isSelected);
				pillBtn.toggleClass("is-default-pill", isSelected);
				renderTypeChipVisual(
					pillBtn,
					typeDef.id,
					registry,
					isSelected ? "★ " : "",
					otherOwner && !isSelected ? `(${otherOwner})` : "",
				);
				pillBtn.addEventListener("click", () => {
					if (selectedDefaultTypes.has(typeDef.id)) {
						selectedDefaultTypes.delete(typeDef.id);
					} else {
						selectedDefaultTypes.add(typeDef.id);
						selectedTypeIds.add(typeDef.id);
					}
					renderSuitabilityPills();
					renderDefaultPills();
				});
			}
		};

		renderSuitabilityPills();
		renderDefaultPills();

		errorEl = contentEl.createDiv({ cls: "travel-atlas-quick-create-error" });

		const actionsEl = contentEl.createDiv({ cls: "travel-atlas-confirm-actions" });
		new ButtonComponent(actionsEl).setButtonText(tr().common.cancel).onClick(() => {
			this.close();
		});
		new ButtonComponent(actionsEl)
			.setButtonText(isEdit ? tr().common.save : tr().common.add)
			.setCta()
			.onClick(() => {
				void handleSubmit();
			});
	}

	onClose(): void {
		this.modalEl.removeClass("travel-atlas-template-modal");
		this.contentEl.empty();
	}
}

/**
 * Вкладка настроек плагина Travel Atlas в Obsidian.
 */
export class TravelAtlasSettingTab extends PluginSettingTab {
	private plugin: SettingsPluginHost;

	constructor(app: App, plugin: SettingsPluginHost) {
		super(app, plugin);
		this.plugin = plugin;
	}

	private normalizeAndSyncRegistry(): void {
		this.plugin.settings.registry = normalizeRegistry(this.plugin.settings.registry);
	}

	private bindLabelCommitInput(
		text: TextComponent,
		currentLabel: () => string,
		onCommit: (nextLabel: string) => Promise<boolean>,
	): void {
		text.inputEl.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter") {
				evt.preventDefault();
				text.inputEl.blur();
			} else if (evt.key === "Escape") {
				text.inputEl.value = currentLabel();
				text.inputEl.blur();
			}
		});
		text.inputEl.addEventListener("change", () => {
			const nextVal = text.inputEl.value.trim();
			if (nextVal === currentLabel()) {
				text.inputEl.value = currentLabel();
				return;
			}
			void onCommit(nextVal).then((ok) => {
				if (!ok) {
					text.inputEl.value = currentLabel();
				} else {
					text.inputEl.value = currentLabel();
				}
			});
		});
	}

	private renderTypeColorControl(
		hostEl: HTMLElement,
		options: {
			isEnabled: () => boolean;
			getColor: () => string;
			onSetColor: (color: string, pickedExplicitly: boolean) => Promise<void> | void;
		},
	): () => void {
		const render = () => {
			hostEl.empty();
			if (!options.isEnabled()) {
				hostEl.createSpan({ cls: "travel-atlas-type-color-spacer" });
				return;
			}
			const current = options.getColor();
			if (isValidHexColor(current)) {
				const picker = new ColorComponent(hostEl);
				picker.setValue(current).onChange(async (value) => {
					await options.onSetColor(value, false);
				});
				new ExtraButtonComponent(hostEl)
					.setIcon("x")
					.setTooltip(tr().settings.typesSection.resetColorTooltip)
					.onClick(async () => {
						await options.onSetColor("", true);
						render();
					});
			} else {
				const btn = hostEl.createEl("button", {
					cls: "travel-atlas-type-color-btn",
					text: tr().settings.typesSection.colorBtnText,
					attr: {
						type: "button",
						title: tr().settings.typesSection.setColorTooltip,
					},
				});
				btn.addEventListener("click", () => {
					const maybePromise = options.onSetColor(pickRandomStatusColor(), true);
					if (maybePromise && typeof maybePromise.then === "function") {
						void maybePromise.then(() => {
							render();
						});
					} else {
						render();
					}
				});
			}
		};
		render();
		return render;
	}

	private renderTypesSection(containerEl: HTMLElement): void {
		const ts = tr().settings.typesSection;
		new Setting(containerEl).setName(ts.heading).setHeading();

		const descEl = containerEl.createDiv({
			cls: "setting-item-description travel-atlas-section-desc",
		});
		descEl.setText(ts.desc(YAML_FIELDS.type, YAML_FIELDS.legacyClass));

		const listEl = containerEl.createDiv({ cls: "travel-atlas-registry-list" });
		const types = this.plugin.settings.registry.types;

		types.forEach((typeEntry, index) => {
			const rowEl = listEl.createDiv({ cls: "travel-atlas-registry-row" });

			const emojiComp = new TextComponent(rowEl);
			emojiComp.inputEl.addClass("travel-atlas-emoji-input");
			let refreshColorControl: () => void = () => {};
			emojiComp
				.setPlaceholder(tr().common.emoji)
				.setValue(typeEntry.emoji)
				.onChange(async (value) => {
					const trimmed = value.trim();
					typeEntry.emoji = trimmed;
					if (trimmed && typeEntry.color) {
						typeEntry.color = "";
						refreshColorControl();
					}
					await this.plugin.saveSettings();
				});

			const colorWrapEl = rowEl.createDiv({ cls: "travel-atlas-type-color-wrap" });
			refreshColorControl = this.renderTypeColorControl(colorWrapEl, {
				isEnabled: () => typeEntry.geometry === "point",
				getColor: () => typeEntry.color ?? "",
				onSetColor: async (color, pickedExplicitly) => {
					typeEntry.color = color;
					if (color && pickedExplicitly && typeEntry.emoji) {
						typeEntry.emoji = "";
						emojiComp.setValue("");
					}
					await this.plugin.saveSettings();
				},
			});

			const nameComp = new TextComponent(rowEl);
			nameComp.inputEl.addClass("travel-atlas-name-input");
			nameComp.setPlaceholder(ts.namePlaceholder).setValue(typeEntry.label);
			this.bindLabelCommitInput(
				nameComp,
				() => typeEntry.label,
				async (nextLabel) => {
					const nextKey = normalizeRegistryKey(nextLabel);
					if (!nextKey) {
						new Notice(tr().notices.typeNameEmpty);
						return false;
					}
					const collision = this.plugin.settings.registry.types.find(
						(item) =>
							item.id !== typeEntry.id &&
							(normalizeRegistryKey(item.label) === nextKey ||
								(item.builtin && item.id === nextKey)),
					);
					if (collision) {
						new Notice(tr().notices.typeAlreadyExists(nextLabel));
						return false;
					}
					typeEntry.label = nextLabel;
					this.normalizeAndSyncRegistry();
					await this.plugin.saveSettings();
					return true;
				},
			);

			const geometryComp = new DropdownComponent(rowEl);
			geometryComp.selectEl.addClass("travel-atlas-geometry-select");
			geometryComp
				.addOptions(getLocalizedGeometryOptions())
				.setValue(typeEntry.geometry)
				.setDisabled(typeEntry.builtin)
				.onChange(async (value) => {
					if (typeEntry.builtin) {
						return;
					}
					if (value === "country" || value === "city" || value === "point") {
						typeEntry.geometry = value;
						if (value !== "point") {
							typeEntry.color = "";
						}
						this.normalizeAndSyncRegistry();
						await this.plugin.saveSettings();
						this.display();
					}
				});
			if (typeEntry.builtin) {
				geometryComp.selectEl.title = ts.builtinGeometryTooltip;
			}

			const metaEl = rowEl.createSpan({
				cls: "travel-atlas-registry-badge",
				text: typeEntry.builtin ? tr().common.builtIn : "",
			});
			if (!typeEntry.builtin) {
				metaEl.addClass("is-empty");
			}

			const actionsEl = rowEl.createDiv({ cls: "travel-atlas-registry-actions" });

			new ExtraButtonComponent(actionsEl)
				.setIcon("arrow-up")
				.setTooltip(ts.moveUpTooltip)
				.setDisabled(index === 0)
				.onClick(async () => {
					if (index === 0) return;
					const list = [...this.plugin.settings.registry.types];
					[list[index - 1], list[index]] = [list[index], list[index - 1]];
					this.plugin.settings.registry.types = list;
					this.normalizeAndSyncRegistry();
					await this.plugin.saveSettings();
					this.display();
				});

			new ExtraButtonComponent(actionsEl)
				.setIcon("arrow-down")
				.setTooltip(ts.moveDownTooltip)
				.setDisabled(index === types.length - 1)
				.onClick(async () => {
					const list = [...this.plugin.settings.registry.types];
					if (index >= list.length - 1) return;
					[list[index], list[index + 1]] = [list[index + 1], list[index]];
					this.plugin.settings.registry.types = list;
					this.normalizeAndSyncRegistry();
					await this.plugin.saveSettings();
					this.display();
				});

			if (!typeEntry.builtin) {
				new ExtraButtonComponent(actionsEl)
					.setIcon("trash")
					.setTooltip(ts.deleteTooltip)
					.onClick(() => {
						new ConfirmActionModal(this.app, {
							title: ts.deleteConfirmTitle(typeEntry.label),
							message: ts.deleteConfirmMessage(typeEntry.label),
							onConfirm: async () => {
								this.plugin.settings.registry.types =
									this.plugin.settings.registry.types.filter(
										(item) => item.id !== typeEntry.id,
									);
								this.normalizeAndSyncRegistry();
								await this.plugin.saveSettings();
								this.display();
							},
						}).open();
					});
			} else {
				actionsEl.createSpan({ cls: "travel-atlas-row-action-spacer" });
			}
		});

		let newTypeEmoji = "";
		let newTypeColor = "";
		let newTypeLabel = "";
		let newTypeGeometry: TypeGeometry = "point";

		const addRowEl = listEl.createDiv({
			cls: "travel-atlas-registry-row travel-atlas-registry-add-row",
		});

		const addEmojiComp = new TextComponent(addRowEl);
		addEmojiComp.inputEl.addClass("travel-atlas-emoji-input");
		let refreshAddColorControl: () => void = () => {};
		addEmojiComp.setPlaceholder(tr().common.emoji).onChange((value) => {
			newTypeEmoji = value;
			if (value.trim() && newTypeColor) {
				newTypeColor = "";
				refreshAddColorControl();
			}
		});

		const addColorWrapEl = addRowEl.createDiv({ cls: "travel-atlas-type-color-wrap" });
		refreshAddColorControl = this.renderTypeColorControl(addColorWrapEl, {
			isEnabled: () => newTypeGeometry === "point",
			getColor: () => newTypeColor,
			onSetColor: (color, pickedExplicitly) => {
				newTypeColor = color;
				if (color && pickedExplicitly && newTypeEmoji.trim()) {
					newTypeEmoji = "";
					addEmojiComp.setValue("");
				}
			},
		});

		const addNameComp = new TextComponent(addRowEl);
		addNameComp.inputEl.addClass("travel-atlas-name-input");
		addNameComp.setPlaceholder(ts.addNamePlaceholder).onChange((value) => {
			newTypeLabel = value;
		});

		const addGeomComp = new DropdownComponent(addRowEl);
		addGeomComp.selectEl.addClass("travel-atlas-geometry-select");
		addGeomComp
			.addOptions(getLocalizedGeometryOptions())
			.setValue(newTypeGeometry)
			.onChange((value) => {
				if (value === "country" || value === "city" || value === "point") {
					newTypeGeometry = value;
					if (value !== "point") {
						newTypeColor = "";
					}
					refreshAddColorControl();
				}
			});

		const submitNewType = async () => {
			const res = addCustomTypeToRegistry(this.plugin.settings.registry, {
				label: newTypeLabel,
				emoji: newTypeEmoji,
				color: newTypeColor,
				geometry: newTypeGeometry,
			});
			if (!res.ok) {
				new Notice(res.error);
				return;
			}
			this.plugin.settings.registry = res.registry;
			await this.plugin.saveSettings();
			await safeSyncMetadataMenuOption(this.plugin, "тип", res.entry.label);
			this.display();
		};

		for (const inputEl of [addEmojiComp.inputEl, addNameComp.inputEl]) {
			inputEl.addEventListener("keydown", (evt) => {
				if (evt.key === "Enter") {
					evt.preventDefault();
					void submitNewType();
				}
			});
		}

		const addBtn = new ButtonComponent(addRowEl)
			.setButtonText(tr().common.add)
			.setCta()
			.onClick(async () => {
				await submitNewType();
			});
		addBtn.buttonEl.addClass("travel-atlas-registry-add-btn");
	}

	private renderStatusesSection(containerEl: HTMLElement): void {
		const ss = tr().settings.statusesSection;
		new Setting(containerEl).setName(ss.heading).setHeading();

		const descEl = containerEl.createDiv({
			cls: "setting-item-description travel-atlas-section-desc",
		});
		descEl.setText(ss.desc);

		const listEl = containerEl.createDiv({ cls: "travel-atlas-registry-list" });
		const allStatuses = getAllStatuses(this.plugin.settings);
		const priorityStatuses = getPriorityStatuses(this.plugin.settings);

		for (const statusEntry of allStatuses) {
			const isAutomatic = statusEntry.id === BUILTIN_STATUS_IDS.DESCRIBED;
			const isNone = statusEntry.id === BUILTIN_STATUS_IDS.NONE;
			const priorityIdx = priorityStatuses.findIndex(
				(item) => item.id === statusEntry.id,
			);

			const rowEl = listEl.createDiv({ cls: "travel-atlas-registry-row" });

			const emojiComp = new TextComponent(rowEl);
			emojiComp.inputEl.addClass("travel-atlas-emoji-input");
			emojiComp
				.setPlaceholder(tr().common.emoji)
				.setValue(statusEntry.emoji)
				.onChange(async (value) => {
					statusEntry.emoji = value.trim();
					await this.plugin.saveSettings();
				});

			const nameComp = new TextComponent(rowEl);
			nameComp.inputEl.addClass("travel-atlas-name-input");
			nameComp.setPlaceholder(ss.namePlaceholder).setValue(statusEntry.label);
			if (isAutomatic || isNone) {
				nameComp.setDisabled(true);
				nameComp.inputEl.title = isAutomatic
					? ss.automaticTooltip
					: ss.defaultBuiltinTooltip;
			} else {
				this.bindLabelCommitInput(
					nameComp,
					() => statusEntry.label,
					async (nextLabel) => {
						const nextKey = normalizeRegistryKey(nextLabel);
						if (!nextKey) {
							new Notice(tr().notices.statusNameEmpty);
							return false;
						}
						if (
							nextKey === BUILTIN_STATUS_IDS.NONE ||
							nextKey === BUILTIN_STATUS_IDS.DESCRIBED
						) {
							new Notice(tr().notices.statusReserved(nextLabel));
							return false;
						}
						const collision = this.plugin.settings.registry.statuses.some(
							(item) =>
								item.id !== statusEntry.id &&
								normalizeRegistryKey(item.label) === nextKey,
						);
						if (collision) {
							new Notice(tr().notices.statusAlreadyExists(nextLabel));
							return false;
						}
						statusEntry.label = nextLabel;
						this.normalizeAndSyncRegistry();
						await this.plugin.saveSettings();
						return true;
					},
				);
			}

			const colorComp = new ColorComponent(rowEl);
			colorComp.setValue(statusEntry.color).onChange(async (value) => {
				statusEntry.color = value;
				await this.plugin.saveSettings();
			});

			const badgeText = isAutomatic
				? ss.autoBadge
				: statusEntry.builtin
					? tr().common.builtIn
					: "";
			const metaEl = rowEl.createSpan({
				cls: "travel-atlas-registry-badge",
				text: badgeText,
			});
			if (!badgeText) {
				metaEl.addClass("is-empty");
			}

			const actionsEl = rowEl.createDiv({ cls: "travel-atlas-registry-actions" });

			new ExtraButtonComponent(actionsEl)
				.setIcon("arrow-up")
				.setTooltip(ss.moveUpTooltip)
				.setDisabled(isNone || priorityIdx <= 0)
				.onClick(async () => {
					if (isNone || priorityIdx <= 0) return;
					const list = [...priorityStatuses];
					[list[priorityIdx - 1], list[priorityIdx]] = [
						list[priorityIdx],
						list[priorityIdx - 1],
					];
					list.forEach((item, idx) => {
						item.priority = idx;
					});
					this.normalizeAndSyncRegistry();
					await this.plugin.saveSettings();
					this.display();
				});

			new ExtraButtonComponent(actionsEl)
				.setIcon("arrow-down")
				.setTooltip(ss.moveDownTooltip)
				.setDisabled(
					isNone || priorityIdx === -1 || priorityIdx >= priorityStatuses.length - 1,
				)
				.onClick(async () => {
					if (
						isNone ||
						priorityIdx === -1 ||
						priorityIdx >= priorityStatuses.length - 1
					) {
						return;
					}
					const list = [...priorityStatuses];
					[list[priorityIdx], list[priorityIdx + 1]] = [
						list[priorityIdx + 1],
						list[priorityIdx],
					];
					list.forEach((item, idx) => {
						item.priority = idx;
					});
					this.normalizeAndSyncRegistry();
					await this.plugin.saveSettings();
					this.display();
				});

			if (!statusEntry.builtin) {
				new ExtraButtonComponent(actionsEl)
					.setIcon("trash")
					.setTooltip(ss.deleteTooltip)
					.onClick(() => {
						new ConfirmActionModal(this.app, {
							title: ss.deleteConfirmTitle(statusEntry.label),
							message: ss.deleteConfirmMessage(statusEntry.label),
							onConfirm: async () => {
								this.plugin.settings.registry.statuses =
									this.plugin.settings.registry.statuses.filter(
										(item) => item.id !== statusEntry.id,
									);
								this.normalizeAndSyncRegistry();
								await this.plugin.saveSettings();
								this.display();
							},
						}).open();
					});
			} else {
				actionsEl.createSpan({ cls: "travel-atlas-row-action-spacer" });
			}
		}

		let newStatusEmoji = "";
		let newStatusLabel = "";
		let newStatusColor = DEFAULT_CUSTOM_STATUS_COLOR;

		const addRowEl = listEl.createDiv({
			cls: "travel-atlas-registry-row travel-atlas-registry-add-row",
		});

		const addEmojiComp = new TextComponent(addRowEl);
		addEmojiComp.inputEl.addClass("travel-atlas-emoji-input");
		addEmojiComp.setPlaceholder(tr().common.emoji).onChange((value) => {
			newStatusEmoji = value;
		});

		const addNameComp = new TextComponent(addRowEl);
		addNameComp.inputEl.addClass("travel-atlas-name-input");
		addNameComp.setPlaceholder(ss.addNamePlaceholder).onChange((value) => {
			newStatusLabel = value;
		});

		const addColorComp = new ColorComponent(addRowEl);
		addColorComp.setValue(newStatusColor).onChange((value) => {
			newStatusColor = value;
		});

		const submitNewStatus = async () => {
			const res = addCustomStatusToRegistry(this.plugin.settings.registry, {
				label: newStatusLabel,
				emoji: newStatusEmoji,
				color: newStatusColor,
			});
			if (!res.ok) {
				new Notice(res.error);
				return;
			}
			this.plugin.settings.registry = res.registry;
			await this.plugin.saveSettings();
			await safeSyncMetadataMenuOption(this.plugin, "статус", res.entry.label);
			this.display();
		};

		for (const inputEl of [addEmojiComp.inputEl, addNameComp.inputEl]) {
			inputEl.addEventListener("keydown", (evt) => {
				if (evt.key === "Enter") {
					evt.preventDefault();
					void submitNewStatus();
				}
			});
		}

		const addBtn = new ButtonComponent(addRowEl)
			.setButtonText(tr().common.add)
			.setCta()
			.onClick(async () => {
				await submitNewStatus();
			});
		addBtn.buttonEl.addClass("travel-atlas-registry-add-btn");

		new Setting(containerEl)
			.setName(ss.describedThresholdName)
			.setDesc(ss.describedThresholdDesc)
			.addText((text) => {
				text.inputEl.type = "number";
				text.inputEl.min = "0";
				text
					.setPlaceholder(String(DEFAULT_SETTINGS.describedThreshold))
					.setValue(String(this.plugin.settings.describedThreshold))
					.onChange(async (value) => {
						const parsed = Number(value);
						if (!Number.isFinite(parsed) || value.trim() === "") {
							return;
						}
						this.plugin.settings.describedThreshold = Math.max(0, Math.round(parsed));
						await this.plugin.saveSettings();
					});
			});
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		this.normalizeAndSyncRegistry();

		const s = tr().settings;
		const languageDefaults = LANGUAGE_DEFAULTS[this.plugin.settings.language];

		new Setting(containerEl)
			.setName(s.language.name)
			.setDesc(s.language.desc)
			.addDropdown((dropdown) =>
				dropdown
					.addOption("en", "English")
					.addOption("ru", "Русский")
					.setValue(this.plugin.settings.language)
					.onChange(async (value) => {
						if (!isPluginLanguage(value) || value === this.plugin.settings.language) {
							return;
						}
						this.plugin.settings.language = value;
						applyPluginLanguage(value);
						await this.plugin.saveSettings();
						new Notice(tr().notices.languageChanged);
						this.display();
					}),
			);

		this.renderTypesSection(containerEl);
		this.renderStatusesSection(containerEl);

		new Setting(containerEl).setName(s.mapSection.heading).setHeading();

		new Setting(containerEl)
			.setName(s.mapSection.emojiMarkersName)
			.setDesc(s.mapSection.emojiMarkersDesc)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.useEmojiMarkers)
					.onChange(async (value) => {
						this.plugin.settings.useEmojiMarkers = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(s.mapSection.maskOpacityName)
			.setDesc(s.mapSection.maskOpacityDesc)
			.addSlider((slider) =>
				slider
					.setLimits(0, 1, 0.01)
					.setValue(this.plugin.settings.maskOpacity)
					.onChange(async (value) => {
						this.plugin.settings.maskOpacity = Number(value.toFixed(2));
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(s.mapSection.tileUrlName)
			.setDesc(s.mapSection.tileUrlDesc)
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_SETTINGS.tileUrl)
					.setValue(this.plugin.settings.tileUrl)
					.onChange(async (value) => {
						this.plugin.settings.tileUrl = value.trim() || DEFAULT_SETTINGS.tileUrl;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(s.mapSection.geocoderUrlName)
			.setDesc(s.mapSection.geocoderUrlDesc)
			.addText((text) => {
				text
					.setPlaceholder(DEFAULT_GEOCODER_URL)
					.setValue(this.plugin.settings.geocoderUrl)
					.onChange(async (value) => {
						const trimmed = value.trim();
						if (!trimmed) {
							this.plugin.settings.geocoderUrl = DEFAULT_GEOCODER_URL;
							await this.plugin.saveSettings();
							return;
						}
						if (/^https?:\/\//i.test(trimmed)) {
							const normalized = normalizeGeocoderUrl(trimmed);
							if (normalized !== this.plugin.settings.geocoderUrl) {
								this.plugin.settings.geocoderUrl = normalized;
								await this.plugin.saveSettings();
							}
						}
					});
				text.inputEl.addEventListener("blur", () => {
					const normalized = normalizeGeocoderUrl(text.inputEl.value);
					if (text.inputEl.value !== normalized) {
						text.setValue(normalized);
					}
					if (normalized !== this.plugin.settings.geocoderUrl) {
						this.plugin.settings.geocoderUrl = normalized;
						void this.plugin.saveSettings();
					}
				});
			});

		new Setting(containerEl)
			.setName(s.mapSection.placeLabelsName)
			.setDesc(s.mapSection.placeLabelsDesc)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showPlaceLabels)
					.onChange(async (value) => {
						this.plugin.settings.showPlaceLabels = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(s.mapSection.highlightLabelsName)
			.setDesc(s.mapSection.highlightLabelsDesc)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.highlightColoredLabels)
					.onChange(async (value) => {
						this.plugin.settings.highlightColoredLabels = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(s.mapSection.cacheName)
			.setDesc(s.mapSection.cacheDesc)
			.addButton((btn) =>
				btn
					.setButtonText(s.mapSection.clearCacheBtn)
					.onClick(async () => {
						if (!this.plugin.clearCache) {
							new Notice(tr().notices.cacheAlreadyEmpty);
							return;
						}
						const removedCount = await this.plugin.clearCache();
						new Notice(
							removedCount > 0
								? tr().notices.cacheCleared(removedCount)
								: tr().notices.cacheAlreadyEmpty,
						);
					}),
			);

		new Setting(containerEl).setName(s.foldersSection.heading).setHeading();

		this.renderFolderSetting({
			containerEl,
			name: s.foldersSection.travelRootName,
			desc: s.foldersSection.travelRootDesc(languageDefaults.travelRootFolder),
			placeholder: languageDefaults.travelRootFolder,
			getValue: () => this.plugin.settings.travelRootFolder,
			normalize: (raw) => normalizeTravelRootFolder(raw, languageDefaults.travelRootFolder),
			onApply: async (nextValue, changed) => {
				this.plugin.settings.travelRootFolder = nextValue;
				await this.plugin.saveSettings();
				if (changed) {
					await this.plugin.noteIndex?.rebuild();
				}
			},
		});

		this.renderFolderSetting({
			containerEl,
			name: s.foldersSection.photoFolderName,
			desc: s.foldersSection.photoFolderDesc(DEFAULT_PHOTO_FOLDER),
			placeholder: DEFAULT_PHOTO_FOLDER,
			getValue: () => this.plugin.settings.photoFolder,
			normalize: normalizePhotoFolder,
			onApply: async (nextValue) => {
				this.plugin.settings.photoFolder = nextValue;
				await this.plugin.saveSettings();
			},
		});

		new Setting(containerEl).setName(s.templatesSection.heading).setHeading();

		this.renderFolderSetting({
			containerEl,
			name: s.templatesSection.folderName,
			desc: s.templatesSection.folderDesc(languageDefaults.templateFilename),
			placeholder: DEFAULT_TEMPLATE_FOLDER,
			getValue: () => this.plugin.settings.templateFolder,
			normalize: normalizeTemplateFolder,
			onApply: async (nextValue) => {
				this.plugin.settings.templateFolder = nextValue;
				await this.plugin.saveSettings();
			},
		});

		new Setting(containerEl)
			.setName(s.templatesSection.defaultTemplateName)
			.setDesc(s.templatesSection.defaultTemplateDesc(languageDefaults.templateFilename))
			.addButton((btn) =>
				btn
					.setButtonText(s.templatesSection.createDefaultTemplateBtn)
					.onClick(async () => {
						if (!this.plugin.ensureDefaultTemplate) {
							new Notice(tr().notices.templateCreateFailedNoop);
							return;
						}
						try {
							const result = await this.plugin.ensureDefaultTemplate();
							new Notice(
								result.created
									? tr().notices.templateCreated(result.path)
									: tr().notices.templateAlreadyExists(result.path),
							);
						} catch (error) {
							const msg = error instanceof Error ? error.message : String(error);
							new Notice(tr().notices.templateCreateFailed(msg));
						}
					}),
			);

		this.renderNoteTemplatesSection(containerEl);
		this.renderMetadataMenuSyncSection(containerEl);
	}

	private renderNoteTemplatesSection(containerEl: HTMLElement): void {
		const ts = tr().settings.templatesSection;
		new Setting(containerEl).setName(ts.noteTemplatesHeading).setHeading();

		const descEl = containerEl.createDiv({
			cls: "setting-item-description travel-atlas-section-desc",
		});
		descEl.setText(
			ts.noteTemplatesDesc(
				this.plugin.settings.templateFolder,
				getDefaultTemplateFilename(this.plugin.settings.language),
			),
		);

		const listEl = containerEl.createDiv({ cls: "travel-atlas-templates-list" });
		const templates = this.plugin.settings.noteTemplates;
		const registry = this.plugin.settings.registry;

		if (templates.length === 0) {
			listEl.createDiv({
				cls: "travel-atlas-template-empty",
				text: ts.emptyList,
			});
		} else {
			for (const tpl of templates) {
				const fileExists = Boolean(findVaultFileByPathCaseInsensitive(this.app, tpl.path));
				const rowEl = listEl.createDiv({ cls: "travel-atlas-template-row" });
				rowEl.toggleClass("is-missing", !fileExists);

				const headerEl = rowEl.createDiv({ cls: "travel-atlas-template-header" });
				const titleWrapEl = headerEl.createDiv({
					cls: "travel-atlas-template-title-wrap",
				});
				titleWrapEl.createSpan({
					cls: "travel-atlas-template-name",
					text: tpl.name,
				});
				if (!fileExists) {
					titleWrapEl.createSpan({
						cls: "travel-atlas-template-missing-badge",
						text: ts.missingBadge,
					});
				}

				const actionsEl = headerEl.createDiv({ cls: "travel-atlas-template-actions" });
				new ButtonComponent(actionsEl)
					.setButtonText(tr().common.edit)
					.onClick(() => {
						new NoteTemplateModal(this.plugin, {
							entry: tpl,
							onSaved: () => this.display(),
						}).open();
					});
				new ButtonComponent(actionsEl)
					.setButtonText(tr().common.delete)
					.onClick(async () => {
						this.plugin.settings.noteTemplates = normalizeNoteTemplates(
							this.plugin.settings.noteTemplates.filter(
								(item) => item.id !== tpl.id,
							),
							this.plugin.settings.registry,
						);
						await this.plugin.saveSettings();
						this.display();
					});

				rowEl.createDiv({
					cls: "travel-atlas-template-path",
					text: tpl.path || ts.missingPathFallback,
				});

				const tagsEl = rowEl.createDiv({ cls: "travel-atlas-template-tags" });
				const defaultSet = new Set(tpl.defaultForTypes);
				const combinedTypes = Array.from(
					new Set([...tpl.defaultForTypes, ...tpl.typeIds]),
				);
				if (combinedTypes.length === 0) {
					tagsEl.createSpan({
						cls: "travel-atlas-template-empty-tags",
						text: ts.noTypesSelected,
					});
				} else {
					for (const typeId of combinedTypes) {
						const isDefault = defaultSet.has(typeId);
						const tagEl = tagsEl.createSpan({
							cls: "travel-atlas-template-tag",
						});
						tagEl.toggleClass("is-default", isDefault);
						renderTypeChipVisual(
							tagEl,
							typeId,
							registry,
							isDefault ? "★ " : "",
							isDefault ? ts.defaultTagSuffix : "",
						);
					}
				}
			}
		}

		const footerEl = containerEl.createDiv({ cls: "travel-atlas-template-footer" });
		new ButtonComponent(footerEl)
			.setButtonText(tr().common.add)
			.setCta()
			.onClick(() => {
				new NoteTemplateModal(this.plugin, {
					onSaved: () => this.display(),
				}).open();
			});
	}

	private renderFolderSetting(options: {
		containerEl: HTMLElement;
		name: string;
		desc: string;
		placeholder: string;
		getValue: () => string;
		normalize: (raw: unknown) => string;
		onApply: (nextValue: string, changed: boolean) => Promise<void>;
	}): void {
		new Setting(options.containerEl)
			.setName(options.name)
			.setDesc(options.desc)
			.addText((text) => {
				const applyValue = async (rawValue: string) => {
					const nextValue = options.normalize(rawValue);
					const changed = nextValue !== options.getValue();
					await options.onApply(nextValue, changed);
				};
				text
					.setPlaceholder(options.placeholder)
					.setValue(options.getValue())
					.onChange(async (value) => {
						await applyValue(value);
					});
				text.inputEl.addEventListener("blur", () => {
					const normalized = options.normalize(text.inputEl.value);
					if (text.inputEl.value !== normalized) {
						text.setValue(normalized);
					}
					if (normalized !== options.getValue()) {
						void applyValue(normalized);
					}
				});
			});
	}

	private renderMetadataMenuSyncSection(containerEl: HTMLElement): void {
		const mm = tr().settings.metadataMenuSection;
		new Setting(containerEl).setName(mm.heading).setHeading();

		let statusEl: HTMLElement | null = null;
		let inspectSeq = 0;
		const refreshStatusHint = async () => {
			const targetEl = statusEl;
			if (!targetEl) {
				return;
			}
			const seq = ++inspectSeq;
			targetEl.empty();
			targetEl.removeClass("is-ok", "is-warning", "is-hint");

			if (typeof this.plugin.inspectMetadataMenuClass !== "function") {
				return;
			}
			try {
				const info = await this.plugin.inspectMetadataMenuClass();
				if (seq !== inspectSeq) {
					return;
				}
				this.renderMetadataMenuStatusContent(targetEl, info);
			} catch {
				// Игнорируем ошибку диагностики в настройках.
			}
		};

		new Setting(containerEl)
			.setName(mm.enableName)
			.setDesc(mm.enableDesc(YAML_FIELDS.type, YAML_FIELDS.status))
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.metadataMenuSyncEnabled)
					.onChange(async (value) => {
						this.plugin.settings.metadataMenuSyncEnabled = value;
						await this.plugin.saveSettings();
						void refreshStatusHint();
					}),
			);

		const defaultClassName =
			LANGUAGE_DEFAULTS[this.plugin.settings.language].metadataMenuClassName;
		new Setting(containerEl)
			.setName(mm.classNameLabel)
			.setDesc(mm.classNameDesc(defaultClassName))
			.addText((text) => {
				text
					.setPlaceholder(defaultClassName)
					.setValue(this.plugin.settings.metadataMenuClassName)
					.onChange(async (value) => {
						this.plugin.settings.metadataMenuClassName =
							normalizeMetadataMenuClassName(value, defaultClassName);
						await this.plugin.saveSettings();
						void refreshStatusHint();
					});
				text.inputEl.addEventListener("blur", () => {
					const normalized = normalizeMetadataMenuClassName(
						text.inputEl.value,
						defaultClassName,
					);
					if (text.inputEl.value !== normalized) {
						text.setValue(normalized);
					}
				});
			});

		new Setting(containerEl)
			.setName(mm.createClassName)
			.setDesc(mm.createClassDesc(YAML_FIELDS.type, YAML_FIELDS.status))
			.addButton((btn) =>
				btn.setButtonText(mm.createClassBtn).onClick(async () => {
					if (!this.plugin.createMetadataMenuClass) {
						return;
					}
					try {
						const result = await this.plugin.createMetadataMenuClass();
						if (!result) {
							new Notice(tr().notices.metadataMenuNotEnabled);
							return;
						}
						new Notice(
							result.created
								? tr().notices.metadataMenuClassCreated(result.path)
								: tr().notices.metadataMenuClassExists(result.path),
						);
						this.display();
					} catch (error) {
						const msg = error instanceof Error ? error.message : String(error);
						new Notice(msg);
					}
				}),
			);

		// Показываем подсказку/состояние класса сразу под настройками синхронизации.
		statusEl = containerEl.createDiv({
			cls: "travel-atlas-mm-status",
		});
		void refreshStatusHint();
	}

	private renderMetadataMenuStatusContent(
		statusEl: HTMLElement,
		info: MetadataMenuClassInspection,
	): void {
		const mm = tr().settings.metadataMenuSection;
		const addLine = (text: string) => {
			statusEl.createDiv({
				cls: "travel-atlas-mm-status-line",
				text,
			});
		};

		if (!info.classFile) {
			statusEl.addClass("is-hint");
			addLine(mm.missingFileLine(info.expectedPath));
			if (!info.pluginEnabled) {
				addLine(mm.pluginDisabledLine);
			}
			addLine(
				mm.manualCreateLine(
					info.expectedPath,
					info.classFolder,
					YAML_FIELDS.type,
					YAML_FIELDS.status,
				),
			);
			return;
		}

		if (!info.hasValidFormat) {
			statusEl.addClass("is-warning");
			addLine(
				mm.unrecognizedFormatLine(
					info.classFile.path,
					YAML_FIELDS.type,
					YAML_FIELDS.status,
				),
			);
			addLine(mm.noWritesNoticeLine);
			return;
		}

		const bothValid = info.validFields.type && info.validFields.status;
		statusEl.addClass(bothValid ? "is-ok" : "is-warning");
		addLine(mm.fileFoundLine(info.classFile.path));

		if (bothValid) {
			addLine(mm.fieldsReadyLine(YAML_FIELDS.type, YAML_FIELDS.status));
		} else {
			const present = info.validFields.type
				? YAML_FIELDS.type
				: YAML_FIELDS.status;
			const missing = info.validFields.type
				? YAML_FIELDS.status
				: YAML_FIELDS.type;
			addLine(mm.partialFieldsLine(present, missing));
		}

		if (!info.pluginEnabled) {
			addLine(mm.pluginDisabledSyncSkipped);
		} else if (!this.plugin.settings.metadataMenuSyncEnabled) {
			addLine(mm.syncDisabledHint);
		}
	}
}
