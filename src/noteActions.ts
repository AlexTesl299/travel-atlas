import {
	type App,
	FuzzySuggestModal,
	type Menu,
	normalizePath,
	Notice,
	TFile,
	TFolder,
} from "obsidian";
import { extractAnyHttpUrl, openExternalUrl } from "./coordParser";
import { findCountryIdByCoordinates, normalizeLongitude } from "./countries";
import { getLocalizedCountryName, resolveCountryId } from "./countryCodes";
import { resolveFrontmatterKey, YAML_FIELDS } from "./fields";
import { getCompareLocale, tr } from "./i18n";
import { type Geocoder, normalizeOsmRef } from "./geocoder";
import type TravelAtlasPlugin from "./main";
import { createMetadataMenuClassFile } from "./metadataMenuSync";
import {
	normalizeFrontmatterCoordinates,
	type RawNoteStatus,
	stripOrderPrefix,
	TRAVEL_ROOT_FOLDER,
	writeCoordinatesToFrontmatter,
} from "./noteIndex";
import {
	BUILTIN_TYPE_IDS,
	findTypeInRegistry,
	getAllTypes,
	getAssignableStatuses,
	getStatusDisplayLabel,
	getStatusMenuIcon,
	getStatusYamlValue,
	getTypeDisplayLabel,
	getTypeEntryByGeometry,
	getTypeMenuIcon,
	getTypeYamlValue,
	normalizeRegistryKey,
} from "./registry";
import {
	DEFAULT_SETTINGS,
	findVaultFileByPathCaseInsensitive,
	getDefaultTemplateFilename,
	getDefaultTemplateFilenameCandidates,
	normalizeTemplateFolder,
	normalizeTemplatePath,
	type NoteTemplateEntry,
	type Settings,
} from "./settings";

export type UnboundMapTarget =
	| {
			kind: "country";
			countryId: string;
			label: string;
	  }
	| {
			kind: "city";
			label: string;
			lat: number;
			lon: number;
			countryId: string | null;
			osm?: string | null;
	  };

/**
 * Записывает или очищает поле YAML-шапки, сохраняя исходный формат (строка или список).
 */
export function writeFrontmatterFieldPreservingFormat(
	record: Record<string, unknown>,
	key: string,
	value: string | null,
): void {
	const existing = record[key];
	const existingList = Array.isArray(existing) ? (existing as unknown[]) : null;

	if (value === null) {
		if (existingList) {
			record[key] = [];
		} else {
			delete record[key];
		}
	} else if (existingList) {
		record[key] = [value, ...existingList.slice(1)];
	} else {
		record[key] = value;
	}
}

/**
 * Записывает `label` статуса или очищает поле `статус` в YAML-шапке заметки,
 * сохраняя исходный формат поля (строка или список), и сразу обновляет индекс.
 */
export async function setNoteStatus(
	plugin: Pick<TravelAtlasPlugin, "app" | "noteIndex"> & { settings?: Settings },
	file: TFile,
	statusId: RawNoteStatus,
): Promise<void> {
	const settings = plugin.settings ?? DEFAULT_SETTINGS;
	const yamlValue = statusId ? getStatusYamlValue(statusId, settings) : null;

	await plugin.app.fileManager.processFrontMatter(file, (frontmatter) => {
		const record = frontmatter as Record<string, unknown>;
		writeFrontmatterFieldPreservingFormat(record, resolveFrontmatterKey(record, "status"), yamlValue);
		normalizeFrontmatterCoordinates(record);
	});
	plugin.noteIndex.updateEntryStatus(file.path, yamlValue ? statusId : null);
}

/**
 * Записывает `label` выбранного типа из реестра в поле `YAML_FIELDS.type` шапки заметки
 * (сохраняя формат строка/список) и сразу обновляет индекс.
 */
export async function setNoteType(
	plugin: Pick<TravelAtlasPlugin, "app" | "noteIndex"> & { settings?: Settings },
	file: TFile,
	typeIdOrLabel: string,
): Promise<void> {
	const settings = plugin.settings ?? DEFAULT_SETTINGS;
	const matched = findTypeInRegistry(settings, typeIdOrLabel);
	const yamlValue = getTypeYamlValue(settings, typeIdOrLabel);

	await plugin.app.fileManager.processFrontMatter(file, (frontmatter) => {
		const record = frontmatter as Record<string, unknown>;
		writeFrontmatterFieldPreservingFormat(record, resolveFrontmatterKey(record, "type"), yamlValue);
		if (
			matched?.id === BUILTIN_TYPE_IDS.POINT &&
			resolveFrontmatterKey(record, "legacyClass") in record
		) {
			delete record[resolveFrontmatterKey(record, "legacyClass")];
		}
		normalizeFrontmatterCoordinates(record);
	});
	plugin.noteIndex?.updateEntryType?.(file.path, matched?.id ?? typeIdOrLabel);
}

export interface StatusMenuOptions {
	showSuccessNotice?: boolean;
	onUpdated?: () => void;
}

/**
 * Добавляет в контекстное меню пункты переключения статуса из единого реестра и пункт «Снять статус».
 */
export function addStatusMenuItems(
	menu: Menu,
	plugin: Pick<TravelAtlasPlugin, "app" | "noteIndex"> & { settings?: Settings },
	file: TFile,
	rawStatus: RawNoteStatus,
	options: StatusMenuOptions = {},
): void {
	const settings = plugin.settings ?? DEFAULT_SETTINGS;

	const applyStatus = (statusId: RawNoteStatus, notice: string) => {
		void setNoteStatus(plugin, file, statusId)
			.then(() => {
				if (options.showSuccessNotice) {
					new Notice(notice);
				}
				options.onUpdated?.();
			})
			.catch((error) => {
				const msg = error instanceof Error ? error.message : String(error);
				new Notice(tr().notices.statusUpdateFailed(msg));
			});
	};

	menu.addItem((item) => item.setTitle(tr().common.statusLabel).setIsLabel(true));

	const assignableStatuses = getAssignableStatuses(settings);
	for (const statusDef of assignableStatuses) {
		const icon = getStatusMenuIcon(statusDef.id);
		const displayLabel = getStatusDisplayLabel(statusDef.id, settings);
		const title = statusDef.emoji
			? `${statusDef.emoji} ${displayLabel}`
			: displayLabel;
		menu.addItem((item) =>
			item
				.setTitle(title)
				.setIcon(icon)
				.setChecked(rawStatus === statusDef.id)
				.onClick(() => {
					applyStatus(statusDef.id, tr().notices.statusSet(statusDef.label));
				}),
		);
	}
	menu.addItem((item) =>
		item
			.setTitle(tr().menu.clearStatus)
			.setIcon("x")
			.setDisabled(rawStatus === null)
			.onClick(() => {
				applyStatus(null, tr().notices.statusCleared);
			}),
	);
}

/**
 * Добавляет в контекстное меню список всех типов из единого реестра (включая пользовательские).
 */
export function addTypeMenuItems(
	menu: Menu,
	plugin: Pick<TravelAtlasPlugin, "app" | "noteIndex"> & { settings?: Settings },
	file: TFile,
	currentTypeId: string | null | undefined,
	options: StatusMenuOptions = {},
): void {
	const settings = plugin.settings ?? DEFAULT_SETTINGS;
	const matchedCurrent = currentTypeId
		? findTypeInRegistry(settings, currentTypeId)
		: null;
	const normalizedCurrentId = matchedCurrent
		? matchedCurrent.id
		: normalizeRegistryKey(currentTypeId);

	const applyType = (typeId: string, label: string) => {
		void setNoteType(plugin, file, typeId)
			.then(() => {
				if (options.showSuccessNotice) {
					new Notice(tr().notices.typeSet(label));
				}
				options.onUpdated?.();
			})
			.catch((error) => {
				const msg = error instanceof Error ? error.message : String(error);
				new Notice(tr().notices.typeUpdateFailed(msg));
			});
	};

	menu.addItem((item) => item.setTitle(tr().common.typeLabel).setIsLabel(true));

	for (const typeDef of getAllTypes(settings)) {
		const displayLabel = getTypeDisplayLabel(settings, typeDef.id);
		const title = typeDef.emoji
			? `${typeDef.emoji} ${displayLabel}`
			: displayLabel;
		menu.addItem((item) =>
			item
				.setTitle(title)
				.setIcon(getTypeMenuIcon(typeDef.geometry))
				.setChecked(Boolean(normalizedCurrentId && normalizedCurrentId === typeDef.id))
				.onClick(() => {
					applyType(typeDef.id, typeDef.label);
				}),
		);
	}
}

export { openExternalUrl };

/**
 * Добавляет в меню пункт «Открыть в Google Картах», если у заметки указана ссылка Google Карт.
 */
export function addGoogleMapsMenuItem(
	menu: Menu,
	googleMapsUrl: string | null | undefined,
): void {
	const clean = googleMapsUrl ? extractAnyHttpUrl(googleMapsUrl) : null;
	if (!clean) {
		return;
	}
	menu.addItem((item) =>
		item
			.setTitle(tr().menu.openGoogleMaps)
			.setIcon("external-link")
			.onClick(() => {
				openExternalUrl(clean);
			}),
	);
}

/**
 * Записывает тип (из реестра) и геопривязку (`страна_iso`, `координаты` и `osm`) объекта карты в выбранную заметку.
 */
export async function bindMapTargetToNote(
	app: App,
	file: TFile,
	target: UnboundMapTarget,
	geocoder?: Pick<Geocoder, "getOrFetchCityPolygon">,
	settings?: Settings,
): Promise<void> {
	let resolvedOsm: string | null = target.kind === "city" ? normalizeOsmRef(target.osm) : null;
	if (target.kind === "city" && geocoder) {
		try {
			const polyResult = await geocoder.getOrFetchCityPolygon({
				osm: resolvedOsm,
				query: target.label,
				countryCode: target.countryId,
			});
			if (polyResult.osm) {
				resolvedOsm = polyResult.osm;
			}
		} catch (error) {
			console.warn("Travel Atlas: не удалось загрузить полигон города", error);
		}
	}

	const typeEntry = getTypeEntryByGeometry(settings ?? DEFAULT_SETTINGS, target.kind);
	await applyTemplateToEmptyNote({ app, settings }, file, typeEntry.id);

	await app.fileManager.processFrontMatter(file, (frontmatter) => {
		const record = frontmatter as Record<string, unknown>;
		writeFrontmatterFieldPreservingFormat(record, resolveFrontmatterKey(record, "type"), typeEntry.label);

		if (target.kind === "country") {
			record[resolveFrontmatterKey(record, "countryIso")] = target.countryId;
			normalizeFrontmatterCoordinates(record);
		} else {
			writeCoordinatesToFrontmatter(record, target.lat, target.lon);
			if (target.countryId) {
				record[resolveFrontmatterKey(record, "countryIso")] = target.countryId;
			}
			if (resolvedOsm) {
				record[resolveFrontmatterKey(record, "osm")] = resolvedOsm;
			}
		}
	});
}

const INVALID_PATH_CHARS_RE = /[\\/:*?"<>|]+/g;

export function sanitizePathSegment(raw: string): string {
	return raw
		.replace(INVALID_PATH_CHARS_RE, "-")
		.replace(/\s+/g, " ")
		.replace(/^\.+|\.+$/g, "")
		.trim();
}

function resolveTravelRootFolder(
	source?: Pick<Settings, "travelRootFolder"> | null,
): string {
	return (
		source?.travelRootFolder?.trim().replace(/^\/+|\/+$/g, "") ||
		TRAVEL_ROOT_FOLDER
	);
}

function extractRelativeSegments(
	notePath: string,
	rootFolder: string = TRAVEL_ROOT_FOLDER,
): string[] | null {
	const cleanRoot =
		rootFolder.trim().replace(/^\/+|\/+$/g, "") || TRAVEL_ROOT_FOLDER;
	const travelPrefix = `${cleanRoot}/`;
	if (!notePath.startsWith(travelPrefix)) {
		return null;
	}
	return notePath.slice(travelPrefix.length).split("/").filter(Boolean);
}

export interface ResolvedCountryTargetInfo {
	countryId: string | null;
	folderName: string | null;
	displayName: string | null;
}

/**
 * Определяет папку страны внутри корневой папки путешествий и отображаемое название страны:
 * сначала ищет существующую заметку/папку для этого ISO в индексе, затем использует
 * русскую локализацию ISO, затем запасное название с карты.
 */
export function resolveCountryFolderAndLabel(
	plugin: Pick<TravelAtlasPlugin, "noteIndex"> & { settings?: Settings },
	rawCountryId: string | null | undefined,
	fallbackLabel?: string | null,
): ResolvedCountryTargetInfo {
	const rootFolder = resolveTravelRootFolder(plugin.settings);
	const countryId = resolveCountryId(rawCountryId);
	const entries = plugin.noteIndex?.getEntries?.() ?? [];

	let folderName: string | null = null;
	let indexedCountryName: string | null = null;

	if (countryId) {
		for (const entry of entries) {
			if (entry.geometry !== "country") {
				continue;
			}
			if (resolveCountryId(entry.countryIso) !== countryId) {
				continue;
			}
			const segments = extractRelativeSegments(entry.path, rootFolder);
			if (segments && segments.length >= 2) {
				folderName = segments[0];
			}
			const strippedTitle = stripOrderPrefix(entry.basename).trim();
			if (strippedTitle) {
				indexedCountryName = strippedTitle;
			}
			if (folderName) {
				break;
			}
		}

		if (!folderName) {
			for (const entry of entries) {
				if (resolveCountryId(entry.countryIso) !== countryId) {
					continue;
				}
				const segments = extractRelativeSegments(entry.path, rootFolder);
				if (segments && segments.length >= 3) {
					folderName = segments[0];
					break;
				}
			}
		}
	}

	const localizedRu = getLocalizedCountryName(countryId ?? rawCountryId);
	const fallbackClean = fallbackLabel?.trim() || null;
	const displayName =
		indexedCountryName ?? localizedRu ?? folderName ?? fallbackClean ?? countryId ?? null;
	const resolvedFolder = folderName ?? displayName;

	return {
		countryId,
		folderName: resolvedFolder,
		displayName,
	};
}

/**
 * Формирует понятный заголовок пункта меню создания заметки для города или страны без заметки.
 */
export function formatCreateMapNoteTitle(
	plugin: Pick<TravelAtlasPlugin, "noteIndex">,
	target: UnboundMapTarget,
): string {
	if (target.kind === "country") {
		const info = resolveCountryFolderAndLabel(plugin, target.countryId, target.label);
		const countryName = info.displayName || target.label || target.countryId;
		return tr().menu.createTargetNoteCountry(countryName);
	}

	const cityName = target.label.trim() || tr().common.city;
	const info = resolveCountryFolderAndLabel(plugin, target.countryId, null);
	return tr().menu.createTargetNoteCity(cityName, info.displayName);
}

async function ensureFolderExists(app: App, folderPath: string): Promise<void> {
	const segments = folderPath.split("/").filter(Boolean);
	let current = "";
	for (const segment of segments) {
		current = current ? `${current}/${segment}` : segment;
		if (!app.vault.getAbstractFileByPath(current)) {
			try {
				await app.vault.createFolder(current);
			} catch (error) {
				if (!app.vault.getAbstractFileByPath(current)) {
					throw error;
				}
			}
		}
	}
}

type TemplateSettings = Pick<Settings, "templateFolder"> &
	Partial<Pick<Settings, "language" | "registry">>;

/**
 * Формирует встроенное содержимое шаблона по умолчанию на языке плагина:
 * ключи YAML из `src/fields.ts`, тип «место/place» из реестра и разделы для фото и истории.
 */
export function buildDefaultTemplateContent(
	settings?: Partial<Pick<Settings, "registry">> | null,
): string {
	const registrySource = settings?.registry ? { registry: settings.registry } : DEFAULT_SETTINGS;
	const pointLabel = getTypeEntryByGeometry(registrySource, "point").label;
	const headings = tr().noteTemplate;
	return [
		"---",
		`${YAML_FIELDS.type}: ${pointLabel}`,
		`${YAML_FIELDS.coordinates}:`,
		`${YAML_FIELDS.countryIso}:`,
		`${YAML_FIELDS.status}:`,
		`${YAML_FIELDS.summary}:`,
		`${YAML_FIELDS.googleMaps}:`,
		"---",
		`## ${headings.photosHeading}`,
		"",
		"> [!gallery]",
		"> ![[ ]] ![[ ]] ![[ ]] ![[ ]]",
		"",
		`## ${headings.storyHeading}`,
		"",
	].join("\n");
}

export interface EnsureDefaultTemplateResult {
	created: boolean;
	path: string;
	file: TFile;
}

function resolveTemplateFolderAndLanguage(
	settingsOrFolder?: TemplateSettings | string,
): { folderPath: string; language: Settings["language"] | undefined } {
	if (typeof settingsOrFolder === "string") {
		return { folderPath: normalizeTemplateFolder(settingsOrFolder), language: undefined };
	}
	return {
		folderPath: normalizeTemplateFolder(settingsOrFolder?.templateFolder),
		language: settingsOrFolder?.language,
	};
}

/**
 * Возвращает путь к файлу шаблона по умолчанию для языка плагина
 * (`<папка шаблонов>/Travel template.md` или `Путешествие - шаблон.md`).
 */
export function getDefaultTemplatePath(settingsOrFolder?: TemplateSettings | string): string {
	const { folderPath, language } = resolveTemplateFolderAndLanguage(settingsOrFolder);
	return normalizePath(`${folderPath}/${getDefaultTemplateFilename(language)}`);
}

/**
 * Ищет существующий файл шаблона по умолчанию под именем любого языка (сначала текущего).
 */
export function findDefaultTemplateFile(
	app: App,
	settingsOrFolder?: TemplateSettings | string,
): TFile | null {
	const { folderPath, language } = resolveTemplateFolderAndLanguage(settingsOrFolder);
	for (const filename of getDefaultTemplateFilenameCandidates(language)) {
		const file = findVaultFileByPathCaseInsensitive(
			app,
			normalizePath(`${folderPath}/${filename}`),
		);
		if (file) {
			return file;
		}
	}
	return null;
}

/**
 * Создаёт файл шаблона по умолчанию на языке плагина, если шаблона по умолчанию ещё нет
 * (ни под русским, ни под английским именем). Существующий файл никогда не перезаписывается.
 */
export async function ensureDefaultTemplate(
	app: App,
	settingsOrFolder?: TemplateSettings | string,
): Promise<EnsureDefaultTemplateResult> {
	const { folderPath } = resolveTemplateFolderAndLanguage(settingsOrFolder);
	const templatePath = getDefaultTemplatePath(settingsOrFolder);

	const existing = findDefaultTemplateFile(app, settingsOrFolder);
	if (existing) {
		return { created: false, path: existing.path, file: existing };
	}
	if (app.vault.getAbstractFileByPath(templatePath)) {
		throw new Error(tr().errors.templatePathOccupied(templatePath));
	}

	await ensureFolderExists(app, folderPath);
	const createdFile = await app.vault.create(
		templatePath,
		buildDefaultTemplateContent(typeof settingsOrFolder === "string" ? null : settingsOrFolder),
	);
	return {
		created: true,
		path: templatePath,
		file: createdFile,
	};
}

/**
 * Первая настройка при создании или привязке заметки: создаёт шаблон по умолчанию, если его нет,
 * а вместе с ним — класс Metadata Menu с выпадающими списками (если Metadata Menu включён).
 * Ошибки не прерывают создание заметки.
 */
export async function ensureTravelNoteSetup(
	plugin: Pick<TravelAtlasPlugin, "app"> &
		Partial<Pick<TravelAtlasPlugin, "settings" | "saveSettings">>,
): Promise<void> {
	const settings = plugin.settings;
	if (!settings) {
		return;
	}
	try {
		const result = await ensureDefaultTemplate(plugin.app, settings);
		if (!result.created) {
			return;
		}
		new Notice(tr().notices.templateCreated(result.path));
		const classResult = await createMetadataMenuClassFile({
			app: plugin.app,
			settings,
			saveSettings:
				typeof plugin.saveSettings === "function"
					? () => plugin.saveSettings?.() ?? Promise.resolve()
					: undefined,
		});
		if (classResult?.created) {
			new Notice(tr().notices.metadataMenuClassCreated(classResult.path));
		}
	} catch (error) {
		console.warn("Travel Atlas: failed to prepare the default template", error);
	}
}

/**
 * Если заметка пустая, заполняет её шаблоном для указанного типа перед привязкой к карте,
 * чтобы у вручную созданных заметок тоже были все поля (статус, описание, фото).
 */
export async function applyTemplateToEmptyNote(
	plugin: Pick<TravelAtlasPlugin, "app"> &
		Partial<Pick<TravelAtlasPlugin, "settings" | "saveSettings">>,
	file: TFile,
	typeIdOrLabel: string | null | undefined,
): Promise<boolean> {
	const current = await plugin.app.vault.read(file);
	if (current.trim().length > 0) {
		return false;
	}
	await ensureTravelNoteSetup(plugin);
	const template = await resolveNoteTemplate(
		plugin.app,
		plugin.settings ?? DEFAULT_SETTINGS,
		typeIdOrLabel,
	);
	await plugin.app.vault.modify(file, applyTemplatePlaceholders(template.content, file.basename));
	return true;
}

export interface ResolvedNoteTemplate {
	source: "template-default" | "template-match" | "default-file" | "builtin";
	path: string | null;
	entry: NoteTemplateEntry | null;
	file: TFile | null;
	content: string;
}

export interface MatchingTemplatesResult {
	targetTypeId: string;
	defaultEntry: NoteTemplateEntry | null;
	matchingEntries: NoteTemplateEntry[];
}

/**
 * Возвращает список существующих в хранилище шаблонов, подходящих для указанного типа,
 * и шаблон «по умолчанию» для этого типа.
 */
export function getMatchingTemplatesForType(
	app: App,
	settings: Settings,
	typeIdOrLabel: string | null | undefined,
): MatchingTemplatesResult {
	const matchedType = typeIdOrLabel
		? findTypeInRegistry(settings, typeIdOrLabel)
		: null;
	const targetTypeId = matchedType
		? matchedType.id
		: normalizeRegistryKey(typeIdOrLabel);
	if (!targetTypeId) {
		return { targetTypeId: "", defaultEntry: null, matchingEntries: [] };
	}

	const matchingEntries = (settings.noteTemplates ?? []).filter(
		(tpl) =>
			(tpl.typeIds.includes(targetTypeId) ||
				tpl.defaultForTypes.includes(targetTypeId)) &&
			Boolean(findVaultFileByPathCaseInsensitive(app, tpl.path)),
	);
	const defaultEntry =
		matchingEntries.find((tpl) => tpl.defaultForTypes.includes(targetTypeId)) ??
		null;

	return {
		targetTypeId,
		defaultEntry,
		matchingEntries,
	};
}

/**
 * Подбирает содержимое шаблона для указанного типа:
 * 1) пользовательский шаблон по умолчанию для типа (если файл найден),
 * 2) первый подходящий пользовательский шаблон для типа (если файл найден),
 * 3) шаблон по умолчанию `<папка шаблонов>/Путешествие - шаблон.md` из C1,
 * 4) встроенная строка `DEFAULT_TEMPLATE_CONTENT`.
 */
export async function resolveNoteTemplate(
	app: App,
	settings: Settings,
	typeIdOrLabel: string | null | undefined,
): Promise<ResolvedNoteTemplate> {
	const { defaultEntry, matchingEntries } = getMatchingTemplatesForType(
		app,
		settings,
		typeIdOrLabel,
	);
	const chosen = defaultEntry ?? matchingEntries[0] ?? null;
	if (chosen) {
		const file = findVaultFileByPathCaseInsensitive(app, chosen.path);
		if (file) {
			return {
				source: chosen === defaultEntry ? "template-default" : "template-match",
				path: file.path,
				entry: chosen,
				file,
				content: await app.vault.cachedRead(file),
			};
		}
	}

	const defaultFile = findDefaultTemplateFile(app, settings);
	if (defaultFile) {
		return {
			source: "default-file",
			path: defaultFile.path,
			entry: null,
			file: defaultFile,
			content: await app.vault.cachedRead(defaultFile),
		};
	}

	return {
		source: "builtin",
		path: null,
		entry: null,
		file: null,
		content: buildDefaultTemplateContent(settings),
	};
}

/**
 * Подставляет в содержимое шаблона только `{{title}}` и `{{date}}` (`YYYY-MM-DD`).
 */
export function applyTemplatePlaceholders(
	templateContent: string,
	title: string,
	now: Date = new Date(),
): string {
	const year = now.getFullYear();
	const month = String(now.getMonth() + 1).padStart(2, "0");
	const day = String(now.getDate()).padStart(2, "0");
	const dateStr = `${year}-${month}-${day}`;
	return templateContent
		.replace(/\{\{title\}\}/g, title)
		.replace(/\{\{date\}\}/g, dateStr);
}

/**
 * Разбирает пользовательский путь заметки вида `<папка>/<имя>.md` с санитизацией сегментов.
 */
export function normalizeNoteFilePathInput(rawPath: string): {
	folderPath: string;
	fileBase: string;
	notePath: string;
} | null {
	const cleaned = normalizeTemplatePath(rawPath);
	if (!cleaned) {
		return null;
	}
	const rawSegments = cleaned.split("/").filter(Boolean);
	const segments = rawSegments
		.map((seg, idx) =>
			idx === rawSegments.length - 1
				? sanitizePathSegment(seg.replace(/\.md$/i, ""))
				: sanitizePathSegment(seg),
		)
		.filter(Boolean);
	if (segments.length === 0) {
		return null;
	}
	const fileBase = segments[segments.length - 1];
	if (!fileBase) {
		return null;
	}
	const folderPath = segments.slice(0, -1).join("/");
	const notePath = folderPath ? `${folderPath}/${fileBase}.md` : `${fileBase}.md`;
	return { folderPath, fileBase, notePath };
}

/**
 * Возвращает список отсутствующих папок (сверху вниз) для указанного пути папки в Vault.
 */
export function getMissingFolderPaths(app: App, folderPath: string): string[] {
	const cleanFolder = normalizeTemplatePath(folderPath);
	if (!cleanFolder) {
		return [];
	}
	const segments = cleanFolder.split("/").filter(Boolean);
	const missing: string[] = [];
	let current = "";
	for (const segment of segments) {
		current = current ? `${current}/${segment}` : segment;
		const existing = app.vault.getAbstractFileByPath(current);
		if (!existing) {
			missing.push(current);
		} else if (!(existing instanceof TFolder)) {
			throw new Error(tr().errors.pathOccupiedByFile(current));
		}
	}
	return missing;
}

/**
 * Открывает созданную заметку и передаёт ей фокус в активном окне Obsidian.
 */
async function openAndFocusNoteFile(app: App, file: TFile): Promise<void> {
	const workspace = app.workspace;
	if (!workspace) {
		return;
	}
	if (typeof workspace.getLeaf === "function") {
		const leaf = workspace.getLeaf("tab");
		await leaf.openFile(file, { active: true });
		workspace.setActiveLeaf?.(leaf, { focus: true });
		return;
	}
	await workspace.openLinkText?.(file.path, "", true);
}

export interface CreateMapNoteOptions {
	title?: string;
	filePath?: string;
	typeId: string;
	folderPath?: string;
	/** `'__auto__'`, `'__default_file__'`, `'__builtin__'`, или `id` шаблона из `settings.noteTemplates`. */
	templateChoice?: string;
	lat?: number | null;
	lon?: number | null;
	countryId?: string | null;
	osm?: string | null;
	/** Явное подтверждение создания отсутствующих папок; если вернёт `false`, папки и заметка не создаются. */
	confirmCreateFolders?: (
		folderPath: string,
		missingFolders: readonly string[],
	) => Promise<boolean>;
	/** Разрешить создание недостающих папок без интерактивного диалога (например, для программных вызовов). */
	allowCreateFolders?: boolean;
}

/**
 * Подбирает содержимое шаблона с учётом явного выбора пользователя или автоподбора для типа.
 */
export async function resolveSelectedTemplateContent(
	app: App,
	settings: Settings,
	typeId: string,
	templateChoice = "__auto__",
): Promise<ResolvedNoteTemplate> {
	if (templateChoice === "__builtin__") {
		return {
			source: "builtin",
			path: null,
			entry: null,
			file: null,
			content: buildDefaultTemplateContent(settings),
		};
	}

	if (templateChoice === "__default_file__") {
		const defaultFile = findDefaultTemplateFile(app, settings);
		if (defaultFile) {
			return {
				source: "default-file",
				path: defaultFile.path,
				entry: null,
				file: defaultFile,
				content: await app.vault.cachedRead(defaultFile),
			};
		}
		return {
			source: "builtin",
			path: null,
			entry: null,
			file: null,
			content: buildDefaultTemplateContent(settings),
		};
	}

	if (templateChoice && templateChoice !== "__auto__") {
		const entry = (settings.noteTemplates ?? []).find((t) => t.id === templateChoice);
		if (entry) {
			const file = findVaultFileByPathCaseInsensitive(app, entry.path);
			if (file) {
				return {
					source: "template-match",
					path: file.path,
					entry,
					file,
					content: await app.vault.cachedRead(file),
				};
			}
		}
	}

	return resolveNoteTemplate(app, settings, typeId);
}

/**
 * Создаёт новую заметку с карты по выбранному шаблону:
 * 1) при отсутствии папки запрашивает подтверждение (без подтверждения папки не создаёт),
 * 2) читает шаблон и заменяет `{{title}}` и `{{date}}`,
 * 3) создаёт файл и через `processFrontMatter` вписывает только `тип`, `координаты`, `страна_iso` (и `osm` для города),
 * 4) обновляет индекс, открывает и фокусирует созданную заметку.
 */
export async function createNoteWithTemplate(
	plugin: Pick<TravelAtlasPlugin, "app" | "noteIndex"> &
		Partial<Pick<TravelAtlasPlugin, "settings" | "geocoder" | "saveSettings">>,
	options: CreateMapNoteOptions,
): Promise<TFile | null> {
	const settings = plugin.settings ?? DEFAULT_SETTINGS;

	let cleanFolder: string;
	let fileBase: string;
	let notePath: string;

	if (options.filePath && options.filePath.trim()) {
		const parsedPath = normalizeNoteFilePathInput(options.filePath);
		if (!parsedPath) {
			throw new Error(tr().errors.enterValidFilePath);
		}
		cleanFolder = parsedPath.folderPath;
		fileBase = parsedPath.fileBase;
		notePath = parsedPath.notePath;
	} else {
		const safeTitle = sanitizePathSegment(options.title ?? "");
		if (!safeTitle) {
			throw new Error(tr().errors.enterNoteTitle);
		}
		cleanFolder =
			normalizeTemplatePath(options.folderPath) || resolveTravelRootFolder(settings);
		fileBase = safeTitle;
		notePath = normalizePath(`${cleanFolder}/${safeTitle}.md`);
	}

	const existing = plugin.app.vault.getAbstractFileByPath(notePath);
	if (existing) {
		throw new Error(tr().errors.pathAlreadyExists(notePath));
	}
	const existingCaseInsensitive = findVaultFileByPathCaseInsensitive(plugin.app, notePath);
	if (existingCaseInsensitive) {
		throw new Error(tr().errors.fileAlreadyExists(existingCaseInsensitive.path));
	}

	const missingFolders = getMissingFolderPaths(plugin.app, cleanFolder);
	if (missingFolders.length > 0) {
		let confirmed = Boolean(options.allowCreateFolders);
		if (options.confirmCreateFolders) {
			confirmed = await options.confirmCreateFolders(cleanFolder, missingFolders);
		} else if (!confirmed) {
			throw new Error(tr().errors.folderNotConfirmed(cleanFolder));
		}
		if (!confirmed) {
			return null;
		}
	}

	const matchedType = findTypeInRegistry(settings, options.typeId);
	const resolvedTypeId = matchedType ? matchedType.id : BUILTIN_TYPE_IDS.POINT;
	const geometry = matchedType ? matchedType.geometry : "point";

	const hasCoords =
		typeof options.lat === "number" &&
		Number.isFinite(options.lat) &&
		typeof options.lon === "number" &&
		Number.isFinite(options.lon);
	const normLon = hasCoords ? normalizeLongitude(options.lon as number) : null;

	const resolvedCountryId =
		resolveCountryId(options.countryId) ??
		(hasCoords && normLon !== null
			? findCountryIdByCoordinates(options.lat as number, normLon)
			: null);

	let resolvedOsm = geometry === "city" ? normalizeOsmRef(options.osm) : null;
	if (geometry === "city" && plugin.geocoder && !resolvedOsm) {
		try {
			const polyResult = await plugin.geocoder.getOrFetchCityPolygon({
				osm: resolvedOsm,
				query: fileBase,
				countryCode: resolvedCountryId,
			});
			if (polyResult.osm) {
				resolvedOsm = polyResult.osm;
			}
		} catch (error) {
			console.warn("Travel Atlas: не удалось загрузить полигон города", error);
		}
	}

	await ensureTravelNoteSetup(plugin);
	const resolvedTemplate = await resolveSelectedTemplateContent(
		plugin.app,
		settings,
		resolvedTypeId,
		options.templateChoice ?? "__auto__",
	);
	const preparedContent = applyTemplatePlaceholders(
		resolvedTemplate.content,
		fileBase,
	);

	if (cleanFolder) {
		await ensureFolderExists(plugin.app, cleanFolder);
	}
	const file = await plugin.app.vault.create(notePath, preparedContent);

	const typeYaml = getTypeYamlValue(settings, resolvedTypeId);

	await plugin.app.fileManager.processFrontMatter(file, (frontmatter) => {
		const record = frontmatter as Record<string, unknown>;
		writeFrontmatterFieldPreservingFormat(record, resolveFrontmatterKey(record, "type"), typeYaml);
		if (resolvedCountryId) {
			record[resolveFrontmatterKey(record, "countryIso")] = resolvedCountryId;
		}
		if (geometry !== "country" && hasCoords && normLon !== null) {
			writeCoordinatesToFrontmatter(
				record,
				options.lat as number,
				normLon,
			);
		}
		if (geometry === "city" && resolvedOsm) {
			record[resolveFrontmatterKey(record, "osm")] = resolvedOsm;
		}
	});

	await plugin.noteIndex?.rebuild?.();
	new Notice(tr().notices.noteCreated(file.basename));
	await openAndFocusNoteFile(plugin.app, file);
	return file;
}

/**
 * Создаёт заметку страны или города в структуре `<корень>/<Страна>/...`,
 * заполняет frontmatter (включая кэшированный полигон OSM для города), пересобирает индекс
 * и открывает заметку в новой вкладке.
 */
export async function createNoteFromMapTarget(
	plugin: TravelAtlasPlugin,
	target: UnboundMapTarget,
): Promise<TFile | null> {
	const rootFolder = resolveTravelRootFolder(plugin.settings);
	let folderPath: string;
	let notePath: string;
	let bindTarget: UnboundMapTarget = target;

	if (target.kind === "country") {
		const info = resolveCountryFolderAndLabel(plugin, target.countryId, target.label);
		const countryName =
			sanitizePathSegment(
				info.folderName || info.displayName || target.label || target.countryId,
			) ||
			sanitizePathSegment(target.countryId) ||
			tr().common.country;
		const fileBase = sanitizePathSegment(info.displayName || countryName) || countryName;
		folderPath = `${rootFolder}/${countryName}`;
		notePath = `${folderPath}/${fileBase}.md`;
	} else {
		const cityName = sanitizePathSegment(target.label) || tr().common.city;
		const info = resolveCountryFolderAndLabel(plugin, target.countryId, null);
		const countryFolder = info.folderName ? sanitizePathSegment(info.folderName) : "";
		folderPath = countryFolder
			? `${rootFolder}/${countryFolder}/${cityName}`
			: `${rootFolder}/${cityName}`;
		notePath = `${folderPath}/${cityName}.md`;

		let resolvedOsm = normalizeOsmRef(target.osm);
		if (!resolvedOsm) {
			const cached = plugin.geocoder?.getCachedCityPolygonByQuery?.(
				target.label,
				target.countryId,
			);
			if (cached?.osm) {
				resolvedOsm = cached.osm;
			}
		}
		bindTarget = {
			...target,
			osm: resolvedOsm,
		};
	}

	await ensureFolderExists(plugin.app, folderPath);

	let file: TFile;
	const existing = plugin.app.vault.getAbstractFileByPath(notePath);
	if (existing instanceof TFile) {
		file = existing;
	} else if (existing) {
		new Notice(tr().notices.notePathOccupiedByFolder(notePath));
		return null;
	} else {
		const settings = plugin.settings ?? DEFAULT_SETTINGS;
		const defaultType = getTypeEntryByGeometry(settings, target.kind);
		await ensureTravelNoteSetup(plugin);
		const resolvedTemplate = await resolveNoteTemplate(
			plugin.app,
			settings,
			defaultType.id,
		);
		file = await plugin.app.vault.create(
			notePath,
			applyTemplatePlaceholders(resolvedTemplate.content, notePath.split("/").pop()?.replace(/\.md$/i, "") ?? ""),
		);
	}

	await bindMapTargetToNote(plugin.app, file, bindTarget, plugin.geocoder, plugin.settings);
	await plugin.noteIndex.rebuild?.();
	new Notice(tr().notices.noteCreated(file.basename));
	await plugin.app.workspace?.openLinkText?.(file.path, "", true);
	return file;
}

/**
 * Возвращает список Markdown-заметок, сортируя заметки из корневой папки путешествий первыми.
 */
export function getPrioritizedMarkdownFiles(
	app: App,
	rootFolder: string = TRAVEL_ROOT_FOLDER,
): TFile[] {
	const cleanRoot =
		rootFolder.trim().replace(/^\/+|\/+$/g, "") || TRAVEL_ROOT_FOLDER;
	const travelPrefix = `${cleanRoot}/`;
	const files = [...app.vault.getMarkdownFiles()];
	files.sort((a, b) => {
		const aTravel = a.path.startsWith(travelPrefix) ? 0 : 1;
		const bTravel = b.path.startsWith(travelPrefix) ? 0 : 1;
		if (aTravel !== bTravel) {
			return aTravel - bTravel;
		}
		return a.path.localeCompare(b.path, getCompareLocale());
	});
	return files;
}

/**
 * Fuzzy-выбор заметки в Obsidian для привязки страны или города без заметки.
 */
export class BindNoteFuzzyModal extends FuzzySuggestModal<TFile> {
	private target: UnboundMapTarget;
	private geocoder?: Pick<Geocoder, "getOrFetchCityPolygon">;
	private settings?: Settings;
	private onBound?: (file: TFile) => void;

	constructor(
		app: App,
		target: UnboundMapTarget,
		geocoder?: Pick<Geocoder, "getOrFetchCityPolygon">,
		onBound?: (file: TFile) => void,
		settings?: Settings,
	) {
		super(app);
		this.target = target;
		this.geocoder = geocoder;
		this.settings = settings;
		this.onBound = onBound;
		this.setPlaceholder(tr().menu.chooseNotePlaceholder(target.label));
	}

	override getItems(): TFile[] {
		return getPrioritizedMarkdownFiles(
			this.app,
			resolveTravelRootFolder(this.settings),
		);
	}

	override getItemText(item: TFile): string {
		return item.path;
	}

	override onChooseItem(item: TFile): void {
		void this.handlePick(item);
	}

	private async handlePick(file: TFile): Promise<void> {
		try {
			await bindMapTargetToNote(
				this.app,
				file,
				this.target,
				this.geocoder,
				this.settings,
			);
			new Notice(tr().notices.noteBound(this.target.label, file.basename));
			this.onBound?.(file);
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(tr().notices.noteBindFailed(msg));
		}
	}
}
