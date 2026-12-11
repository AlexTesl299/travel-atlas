import { type App, Notice, TFile, normalizePath, parseYaml } from "obsidian";
import { getFrontmatterKeyCandidates, YAML_FIELDS } from "./fields";
import { tr } from "./i18n";
import { getAssignableStatuses, normalizeRegistryKey } from "./registry";
import {
	DEFAULT_METADATA_MENU_CLASS_NAME,
	findVaultFileByPathCaseInsensitive,
	normalizeMetadataMenuClassName,
	type SettingsPluginHost,
} from "./settings";

export const METADATA_MENU_PLUGIN_ID = "metadata-menu";
export const DEFAULT_METADATA_MENU_CLASS_FOLDER = "_FileClasses";
export const METADATA_MENU_UNRECOGNIZED_NOTICE =
	"Не удалось обновить класс Metadata Menu, добавьте значение вручную";

export type MetadataMenuFieldKind = "type" | "status" | "тип" | "статус";

function resolveMetadataMenuFieldNames(kind: MetadataMenuFieldKind): string[] {
	return getFrontmatterKeyCandidates(kind === "type" || kind === "тип" ? "type" : "status").map(
		(name) => name.trim().toLowerCase(),
	);
}

export type MetadataMenuSyncStatus =
	| "updated"
	| "duplicate"
	| "skipped"
	| "unrecognized"
	| "error";

export interface MetadataMenuSyncResult {
	status: MetadataMenuSyncStatus;
	reason?:
		| "sync-disabled"
		| "plugin-disabled"
		| "file-missing"
		| "empty-label"
		| "already-exists"
		| "invalid-format"
		| "write-failed";
	path?: string;
	key?: string;
	backupCreated?: boolean;
}

export interface MetadataMenuClassInspection {
	pluginEnabled: boolean;
	classFolder: string;
	className: string;
	expectedPath: string;
	classFile: TFile | null;
	hasValidFormat: boolean;
	validFields: {
		type: boolean;
		status: boolean;
	};
}

interface MetadataMenuPluginLike {
	settings?: {
		classFilesPath?: unknown;
	};
}

interface AppPluginsManagerLike {
	enabledPlugins?: Set<string> | string[];
	plugins?: Record<string, MetadataMenuPluginLike | undefined>;
	getPlugin?: (id: string) => MetadataMenuPluginLike | undefined | null;
}

interface AppWithPlugins extends App {
	plugins?: AppPluginsManagerLike;
}

interface ParsedValuesListField {
	field: Record<string, unknown>;
	valuesList: Record<string, unknown>;
}

const FRONTMATTER_BLOCK_RE =
	/^(?:\uFEFF)?---[ \t]*\r?\n([\s\S]*?)\r?\n---(?=[ \t]*(?:\r?\n|$))/;

class UnrecognizedMetadataMenuFormatError extends Error {
	constructor() {
		super("Unrecognized Metadata Menu fileClass format");
	}
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeClassFolderPath(raw: unknown): string {
	if (typeof raw !== "string") {
		return "";
	}
	const trimmed = raw.trim();
	if (!trimmed) {
		return "";
	}
	return normalizePath(trimmed).replace(/^\/+|\/+$/g, "");
}

function extractFrontmatterYaml(rawContent: string): string | null {
	const match = FRONTMATTER_BLOCK_RE.exec(rawContent);
	return match ? match[1] : null;
}

function findValidSelectField(
	frontmatter: unknown,
	fieldKind: MetadataMenuFieldKind,
): ParsedValuesListField | null {
	if (!isPlainRecord(frontmatter) || !Array.isArray(frontmatter.fields)) {
		return null;
	}

	const targetNames = resolveMetadataMenuFieldNames(fieldKind);
	const rawFields: unknown[] = frontmatter.fields;
	const matchedField = rawFields.find(
		(item) =>
			isPlainRecord(item) &&
			typeof item.name === "string" &&
			targetNames.includes(item.name.trim().toLowerCase()),
	);
	if (!matchedField || !isPlainRecord(matchedField)) {
		return null;
	}

	if (matchedField.type !== "Select") {
		return null;
	}

	const options = matchedField.options;
	if (!isPlainRecord(options)) {
		return null;
	}

	const sourceType = options.sourceType;
	if (sourceType !== undefined && sourceType !== "ValuesList") {
		return null;
	}

	const valuesList = options.valuesList;
	if (!isPlainRecord(valuesList)) {
		return null;
	}

	for (const val of Object.values(valuesList)) {
		if (val === null || typeof val === "object") {
			return null;
		}
	}

	return {
		field: matchedField,
		valuesList,
	};
}

function valuesListContainsLabel(
	valuesList: Record<string, unknown>,
	normalizedTarget: string,
): boolean {
	for (const val of Object.values(valuesList)) {
		if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
			if (normalizeRegistryKey(String(val)) === normalizedTarget) {
				return true;
			}
		}
	}
	return false;
}

function computeNextValuesListKey(valuesList: Record<string, unknown>): string {
	let maxNumeric = 0;
	for (const key of Object.keys(valuesList)) {
		const trimmed = key.trim();
		if (/^\d+$/.test(trimmed)) {
			const parsed = Number.parseInt(trimmed, 10);
			if (Number.isSafeInteger(parsed) && parsed > maxNumeric) {
				maxNumeric = parsed;
			}
		}
	}

	let next = maxNumeric + 1;
	while (Object.prototype.hasOwnProperty.call(valuesList, String(next))) {
		next += 1;
	}
	return String(next);
}

function parseFrontmatterRecord(rawContent: string): Record<string, unknown> | null {
	const yamlText = extractFrontmatterYaml(rawContent);
	if (yamlText === null) {
		return null;
	}
	try {
		const parsed: unknown = parseYaml(yamlText);
		return isPlainRecord(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

function resolvePluginBackupsDir(app: App, plugin: SettingsPluginHost): string {
	const manifestDir = plugin.manifest?.dir?.trim();
	const configDir = normalizePath(app.vault.configDir).replace(/\/+$/, "");
	const pluginId = plugin.manifest?.id?.trim() || "travel-atlas";
	const baseDir =
		manifestDir && manifestDir.length > 0
			? normalizePath(manifestDir).replace(/\/+$/, "")
			: normalizePath(`${configDir}/plugins/${pluginId}`);
	return normalizePath(`${baseDir}/backups`);
}

async function ensureFirstWriteBackup(
	app: App,
	plugin: SettingsPluginHost,
	classFile: TFile,
	originalContent: string,
): Promise<boolean> {
	const adapter = app.vault.adapter;
	if (!adapter) {
		throw new Error("Vault adapter unavailable");
	}
	const backupsDir = resolvePluginBackupsDir(app, plugin);
	if (!(await adapter.exists(backupsDir))) {
		await adapter.mkdir(backupsDir);
	}
	const backupPath = normalizePath(`${backupsDir}/${classFile.name}`);
	if (await adapter.exists(backupPath)) {
		return false;
	}
	await adapter.write(backupPath, originalContent);
	return true;
}

/**
 * Проверяет, включён ли плагин Metadata Menu в текущем хранилище Obsidian.
 */
export function isMetadataMenuEnabled(app: App | null | undefined): boolean {
	if (!app) {
		return false;
	}
	const manager = (app as AppWithPlugins).plugins;
	if (!manager || typeof manager !== "object") {
		return false;
	}
	if (manager.enabledPlugins instanceof Set) {
		return manager.enabledPlugins.has(METADATA_MENU_PLUGIN_ID);
	}
	if (Array.isArray(manager.enabledPlugins)) {
		return manager.enabledPlugins.includes(METADATA_MENU_PLUGIN_ID);
	}
	if (typeof manager.getPlugin === "function") {
		return Boolean(manager.getPlugin(METADATA_MENU_PLUGIN_ID));
	}
	if (manager.plugins && typeof manager.plugins === "object") {
		return Boolean(manager.plugins[METADATA_MENU_PLUGIN_ID]);
	}
	return false;
}

/**
 * Определяет папку классов Metadata Menu из настроек плагина (по умолчанию `_FileClasses`).
 */
export async function resolveMetadataMenuClassFolder(
	app: App | null | undefined,
): Promise<string> {
	if (!app?.vault) {
		return DEFAULT_METADATA_MENU_CLASS_FOLDER;
	}

	const manager = (app as AppWithPlugins).plugins;
	const livePlugin =
		manager?.getPlugin?.(METADATA_MENU_PLUGIN_ID) ??
		manager?.plugins?.[METADATA_MENU_PLUGIN_ID];
	const liveFolder = normalizeClassFolderPath(livePlugin?.settings?.classFilesPath);
	if (liveFolder) {
		return liveFolder;
	}

	const configDir = normalizePath(app.vault.configDir).replace(/\/+$/, "");
	const dataJsonPath = normalizePath(
		`${configDir}/plugins/${METADATA_MENU_PLUGIN_ID}/data.json`,
	);
	const adapter = app.vault.adapter;
	if (adapter && typeof adapter.exists === "function" && typeof adapter.read === "function") {
		try {
			if (await adapter.exists(dataJsonPath)) {
				const raw = await adapter.read(dataJsonPath);
				const parsed: unknown = JSON.parse(raw);
				if (isPlainRecord(parsed)) {
					const configuredFolder = normalizeClassFolderPath(parsed.classFilesPath);
					if (configuredFolder) {
						return configuredFolder;
					}
				}
			}
		} catch {
			// Используем папку по умолчанию, если конфигурацию Metadata Menu прочитать не удалось.
		}
	}

	return DEFAULT_METADATA_MENU_CLASS_FOLDER;
}

/**
 * Строит ожидаемый путь к файлу класса Metadata Menu по имени папки и класса.
 */
export function buildMetadataMenuClassPath(
	classFolder: string,
	rawClassName: unknown,
): string {
	const className = normalizeMetadataMenuClassName(rawClassName);
	const cleanFolder = normalizeClassFolderPath(classFolder);
	const fileName = `${className || DEFAULT_METADATA_MENU_CLASS_NAME}.md`;
	return cleanFolder ? normalizePath(`${cleanFolder}/${fileName}`) : normalizePath(fileName);
}

/**
 * Оценивает текущее состояние файла класса Metadata Menu для блока настроек.
 */
export async function inspectMetadataMenuClassStatus(
	app: App,
	rawClassName: unknown,
): Promise<MetadataMenuClassInspection> {
	const pluginEnabled = isMetadataMenuEnabled(app);
	const classFolder = await resolveMetadataMenuClassFolder(app);
	const className = normalizeMetadataMenuClassName(rawClassName);
	const expectedPath = buildMetadataMenuClassPath(classFolder, className);
	const classFile = findVaultFileByPathCaseInsensitive(app, expectedPath);

	if (!classFile) {
		return {
			pluginEnabled,
			classFolder,
			className,
			expectedPath,
			classFile: null,
			hasValidFormat: false,
			validFields: {
				type: false,
				status: false,
			},
		};
	}

	try {
		const rawContent = await app.vault.read(classFile);
		const parsed = parseFrontmatterRecord(rawContent);
		const hasType = Boolean(parsed && findValidSelectField(parsed, "тип"));
		const hasStatus = Boolean(parsed && findValidSelectField(parsed, "статус"));
		return {
			pluginEnabled,
			classFolder,
			className,
			expectedPath,
			classFile,
			hasValidFormat: hasType || hasStatus,
			validFields: {
				type: hasType,
				status: hasStatus,
			},
		};
	} catch {
		return {
			pluginEnabled,
			classFolder,
			className,
			expectedPath,
			classFile,
			hasValidFormat: false,
			validFields: {
				type: false,
				status: false,
			},
		};
	}
}

/**
 * Добавляет новый вариант типа или статуса в файл класса Metadata Menu.
 * Тихо выходит, если синхронизация/плагин отключены или файл класса отсутствует.
 * Перед первой записью сохраняет резервную копию в `<папка плагина>/backups/`.
 */
export async function syncValueToMetadataMenuClass(
	plugin: SettingsPluginHost,
	fieldKind: MetadataMenuFieldKind,
	label: string,
): Promise<MetadataMenuSyncResult> {
	const { app, settings } = plugin;
	if (!settings.metadataMenuSyncEnabled) {
		return { status: "skipped", reason: "sync-disabled" };
	}
	if (!isMetadataMenuEnabled(app)) {
		return { status: "skipped", reason: "plugin-disabled" };
	}

	const trimmedLabel = typeof label === "string" ? label.trim() : "";
	const normalizedTarget = normalizeRegistryKey(trimmedLabel);
	if (!trimmedLabel || !normalizedTarget) {
		return { status: "skipped", reason: "empty-label" };
	}

	const classFolder = await resolveMetadataMenuClassFolder(app);
	const expectedPath = buildMetadataMenuClassPath(
		classFolder,
		settings.metadataMenuClassName,
	);
	const classFile = findVaultFileByPathCaseInsensitive(app, expectedPath);
	if (!classFile) {
		return { status: "skipped", reason: "file-missing", path: expectedPath };
	}

	let rawContent = "";
	try {
		rawContent = await app.vault.read(classFile);
	} catch {
		new Notice(tr().notices.metadataMenuUnrecognized);
		return { status: "error", reason: "write-failed", path: classFile.path };
	}

	const parsedFrontmatter = parseFrontmatterRecord(rawContent);
	const parsedField = parsedFrontmatter
		? findValidSelectField(parsedFrontmatter, fieldKind)
		: null;
	if (!parsedField) {
		new Notice(tr().notices.metadataMenuUnrecognized);
		return { status: "unrecognized", reason: "invalid-format", path: classFile.path };
	}

	if (valuesListContainsLabel(parsedField.valuesList, normalizedTarget)) {
		return { status: "duplicate", reason: "already-exists", path: classFile.path };
	}

	let backupCreated = false;
	try {
		backupCreated = await ensureFirstWriteBackup(app, plugin, classFile, rawContent);
	} catch {
		new Notice(tr().notices.metadataMenuUnrecognized);
		return { status: "error", reason: "write-failed", path: classFile.path };
	}

	let writtenKey: string | undefined;
	let skippedDuplicate = false;

	try {
		await app.fileManager.processFrontMatter(classFile, (frontmatter: unknown) => {
			const liveField = findValidSelectField(frontmatter, fieldKind);
			if (!liveField) {
				throw new UnrecognizedMetadataMenuFormatError();
			}
			if (valuesListContainsLabel(liveField.valuesList, normalizedTarget)) {
				skippedDuplicate = true;
				return;
			}
			const nextKey = computeNextValuesListKey(liveField.valuesList);
			liveField.valuesList[nextKey] = trimmedLabel;
			writtenKey = nextKey;
		});
	} catch (error) {
		new Notice(tr().notices.metadataMenuUnrecognized);
		if (error instanceof UnrecognizedMetadataMenuFormatError) {
			return { status: "unrecognized", reason: "invalid-format", path: classFile.path };
		}
		return { status: "error", reason: "write-failed", path: classFile.path };
	}

	if (skippedDuplicate) {
		return {
			status: "duplicate",
			reason: "already-exists",
			path: classFile.path,
			backupCreated,
		};
	}

	return {
		status: "updated",
		path: classFile.path,
		key: writtenKey,
		backupCreated,
	};
}

function randomFieldId(): string {
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
	let id = "";
	for (let i = 0; i < 6; i++) {
		id += alphabet[Math.floor(Math.random() * alphabet.length)];
	}
	return id;
}

function buildSelectFieldYaml(name: string, id: string, values: readonly string[]): string[] {
	const lines = [
		`  - name: ${JSON.stringify(name)}`,
		"    type: Select",
		"    options:",
		"      sourceType: ValuesList",
		"      valuesList:",
	];
	values.forEach((value, index) => {
		lines.push(`        "${index + 1}": ${JSON.stringify(value)}`);
	});
	lines.push('    path: ""', `    id: ${id}`);
	return lines;
}

/**
 * Собирает содержимое файла класса Metadata Menu с полями-списками типа и статуса,
 * привязанного к папке путешествий (формат fileClass Metadata Menu 0.8).
 */
export function buildMetadataMenuClassContent(
	typeValues: readonly string[],
	statusValues: readonly string[],
	travelRootFolder: string,
): string {
	const typeId = randomFieldId();
	const statusId = randomFieldId();
	return [
		"---",
		"fields:",
		...buildSelectFieldYaml(YAML_FIELDS.type, typeId, typeValues),
		...buildSelectFieldYaml(YAML_FIELDS.status, statusId, statusValues),
		'version: "2.3"',
		"limit: 20",
		"mapWithTag: false",
		"icon: map-pin",
		"tagNames:",
		"filesPaths:",
		`  - ${JSON.stringify(travelRootFolder)}`,
		"bookmarksGroups:",
		"excludes:",
		"extends:",
		"savedViews: []",
		"favoriteView:",
		"fieldsOrder:",
		`  - ${typeId}`,
		`  - ${statusId}`,
		"---",
		"",
	].join("\n");
}

/**
 * Создаёт файл класса Metadata Menu, если плагин Metadata Menu включён и файла ещё нет.
 * Возвращает `null`, если Metadata Menu не включён. Существующий файл не перезаписывается.
 */
export async function createMetadataMenuClassFile(
	plugin: Pick<SettingsPluginHost, "app" | "settings"> &
		Partial<Pick<SettingsPluginHost, "saveSettings">>,
): Promise<{ created: boolean; path: string } | null> {
	const { app, settings } = plugin;
	if (!isMetadataMenuEnabled(app)) {
		return null;
	}

	const classFolder = await resolveMetadataMenuClassFolder(app);
	const expectedPath = buildMetadataMenuClassPath(classFolder, settings.metadataMenuClassName);
	const existing = findVaultFileByPathCaseInsensitive(app, expectedPath);
	if (existing) {
		return { created: false, path: existing.path };
	}

	if (classFolder && !app.vault.getAbstractFileByPath(classFolder)) {
		await app.vault.createFolder(classFolder);
	}

	const typeValues = settings.registry.types.map((item) => item.label);
	const statusValues = getAssignableStatuses(settings).map((item) => item.label);
	await app.vault.create(
		expectedPath,
		buildMetadataMenuClassContent(typeValues, statusValues, settings.travelRootFolder),
	);

	if (!settings.metadataMenuSyncEnabled) {
		// Новые типы и статусы будут дописываться в созданный класс автоматически.
		settings.metadataMenuSyncEnabled = true;
		await plugin.saveSettings?.();
	}
	return { created: true, path: expectedPath };
}
