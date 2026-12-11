import { type App, Modal, normalizePath, Notice, requestUrl, Setting, TFile } from "obsidian";
import {
	CoordinateParseError,
	extractAnyHttpUrl,
	extractGoogleMapsUrl,
	openExternalUrl,
	resolveCoordinateInput,
} from "./coordParser";
import { findCountryIdByCoordinates, normalizeLongitude } from "./countries";
import { resolveCountryId } from "./countryCodes";
import { readFrontmatterField, resolveFrontmatterKey, YAML_FIELDS } from "./fields";
import { tr } from "./i18n";
import {
	cleanQuerySegment,
	type GeocodeResult,
	normalizeOsmRef,
	type RequestUrlFn,
} from "./geocoder";
import type TravelAtlasPlugin from "./main";
import { applyTemplateToEmptyNote, writeFrontmatterFieldPreservingFormat } from "./noteActions";
import {
	extractFirstElementString,
	normalizeFrontmatterCoordinates,
	parseCoordinates,
	parseGoogleMapsUrl,
	parseTravelNoteCategory,
	type RawNoteStatus,
	resolveGoogleMapsFieldKey,
	TRAVEL_ROOT_FOLDER,
	type TravelNoteType,
	writeCoordinatesToFrontmatter,
} from "./noteIndex";
import {
	BUILTIN_STATUS_IDS,
	BUILTIN_TYPE_IDS,
	DEFAULT_REGISTRY,
	findTypeInRegistry,
	getAllTypes,
	getAssignableStatuses,
	getStatusById,
	getStatusDisplayLabel,
	getStatusYamlValue,
	getTypeDisplayLabel,
	getTypeEntryByGeometry,
	getTypeGeometry,
	getTypeYamlValue,
	type RegistrySource,
	resolveStatusFromYaml,
} from "./registry";

const MAX_CANDIDATES = 5;

export interface NoteTypeContext {
	existingType: TravelNoteType | null;
	askType: boolean;
	defaultType: TravelNoteType;
}

export interface CoordinateBindingTarget {
	lat: number;
	lon: number;
	countryCode?: string | null;
	fallbackType?: TravelNoteType | null;
	overwriteType?: boolean;
	statusUpdate?: { nextStatus: RawNoteStatus };
	osm?: string | null;
	googleMapsUrl?: string | null;
}

/**
 * Определяет, нужно ли спрашивать `тип` в модалке:
 * 2+ уровня папок внутри «Путешествия» (кроме заметки-папки) -> автоматически «место».
 */
export function resolveNoteTypeContext(
	filePath: string,
	frontmatter: Record<string, unknown> | undefined,
	registrySource: RegistrySource = DEFAULT_REGISTRY,
	travelRootFolder?: string,
): NoteTypeContext {
	const existingCategory = parseTravelNoteCategory(frontmatter, registrySource);
	if (existingCategory) {
		return {
			existingType: existingCategory.type,
			askType: false,
			defaultType: existingCategory.type,
		};
	}

	const defaultPointId = getTypeEntryByGeometry(registrySource, "point").id;
	const defaultCityId = getTypeEntryByGeometry(registrySource, "city").id;
	const defaultCountryId = getTypeEntryByGeometry(registrySource, "country").id;

	const rawRoot =
		travelRootFolder ??
		(registrySource as { travelRootFolder?: string } | undefined)?.travelRootFolder ??
		TRAVEL_ROOT_FOLDER;
	const parsedRootSegments = normalizePath(rawRoot.trim())
		.replace(/^\/+|\/+$/g, "")
		.split("/")
		.filter(Boolean);
	const rootSegments =
		parsedRootSegments.length > 0 ? parsedRootSegments : [TRAVEL_ROOT_FOLDER];

	const normalizedPath = normalizePath(filePath);
	const segments = normalizedPath.split("/").filter(Boolean);

	let relativeStartIdx = -1;
	if (
		segments.length > rootSegments.length &&
		rootSegments.every(
			(seg, idx) => segments[idx].trim().toLowerCase() === seg.toLowerCase(),
		)
	) {
		relativeStartIdx = rootSegments.length;
	} else if (rootSegments.length === 1) {
		const idx = segments.findIndex(
			(segment) => segment.trim().toLowerCase() === rootSegments[0].toLowerCase(),
		);
		if (idx >= 0) {
			relativeStartIdx = idx + 1;
		}
	}

	if (relativeStartIdx < 0 || segments.length <= relativeStartIdx) {
		return {
			existingType: null,
			askType: true,
			defaultType: defaultPointId,
		};
	}

	const relativeFolders = segments.slice(relativeStartIdx, -1);
	const fileBase = segments[segments.length - 1].replace(/\.md$/i, "");
	const cleanedBase = cleanQuerySegment(fileBase).toLowerCase();
	const lastFolder = relativeFolders[relativeFolders.length - 1];
	const cleanedLastFolder = lastFolder ? cleanQuerySegment(lastFolder).toLowerCase() : "";
	const isFolderNote = Boolean(
		cleanedBase && cleanedLastFolder && cleanedBase === cleanedLastFolder,
	);

	if (relativeFolders.length >= 2 && !isFolderNote) {
		return {
			existingType: null,
			askType: false,
			defaultType: defaultPointId,
		};
	}

	let defaultType: TravelNoteType = defaultPointId;
	if (relativeFolders.length === 0 || (relativeFolders.length === 1 && isFolderNote)) {
		defaultType = defaultCountryId;
	} else if (relativeFolders.length === 1 || isFolderNote) {
		defaultType = defaultCityId;
	}

	return {
		existingType: null,
		askType: true,
		defaultType,
	};
}

/**
 * Единая запись координат, кода страны и типа (по `label` из реестра, если его ещё нет) в frontmatter.
 */
export function applyCoordinateBinding(
	frontmatter: Record<string, unknown>,
	filePath: string,
	target: CoordinateBindingTarget,
	registrySource: RegistrySource = DEFAULT_REGISTRY,
): void {
	const ctx = resolveNoteTypeContext(filePath, frontmatter, registrySource);
	const resolvedType = target.overwriteType
		? (target.fallbackType ?? ctx.existingType ?? ctx.defaultType)
		: (ctx.existingType ?? target.fallbackType ?? ctx.defaultType);
	const resolvedGeometry = getTypeGeometry(registrySource, resolvedType);

	const normLon = normalizeLongitude(target.lon);
	writeCoordinatesToFrontmatter(frontmatter, target.lat, normLon);

	const countryKey = resolveFrontmatterKey(frontmatter, "countryIso");
	const rawCountryField = frontmatter[countryKey];
	const hasExistingCountryIso =
		typeof rawCountryField === "string"
			? rawCountryField.trim().length > 0
			: Array.isArray(rawCountryField) && rawCountryField.length > 0;

	if (target.countryCode) {
		const adm0A3 =
			resolveCountryId(target.countryCode) ??
			findCountryIdByCoordinates(target.lat, normLon);
		frontmatter[countryKey] = adm0A3 ?? target.countryCode;
	} else if (!hasExistingCountryIso) {
		const detectedIso = findCountryIdByCoordinates(target.lat, normLon);
		if (detectedIso) {
			frontmatter[countryKey] = detectedIso;
		}
	}

	const shouldWriteType =
		Boolean(target.overwriteType) || !parseTravelNoteCategory(frontmatter, registrySource);
	if (shouldWriteType && resolvedType) {
		const matchedType = findTypeInRegistry(registrySource, resolvedType);
		writeFrontmatterFieldPreservingFormat(
			frontmatter,
			resolveFrontmatterKey(frontmatter, "type"),
			getTypeYamlValue(registrySource, resolvedType),
		);
		if (
			target.overwriteType &&
			matchedType?.id === BUILTIN_TYPE_IDS.POINT &&
			resolveFrontmatterKey(frontmatter, "legacyClass") in frontmatter
		) {
			delete frontmatter[resolveFrontmatterKey(frontmatter, "legacyClass")];
		}
	}

	if (target.statusUpdate) {
		const nextStatus = target.statusUpdate.nextStatus;
		const yamlStatus = nextStatus ? getStatusYamlValue(nextStatus, registrySource) : null;
		writeFrontmatterFieldPreservingFormat(frontmatter, resolveFrontmatterKey(frontmatter, "status"), yamlStatus);
	}

	const normOsm = normalizeOsmRef(target.osm);
	if (
		normOsm &&
		resolvedGeometry === "city" &&
		(normOsm.startsWith("relation/") || normOsm.startsWith("way/"))
	) {
		frontmatter[resolveFrontmatterKey(frontmatter, "osm")] = normOsm;
	}

	if (target.googleMapsUrl !== undefined) {
		const gmapsKey = resolveGoogleMapsFieldKey(frontmatter);
		const cleanUrl = target.googleMapsUrl ? extractAnyHttpUrl(target.googleMapsUrl) : null;
		if (cleanUrl) {
			frontmatter[gmapsKey] = cleanUrl;
		} else {
			delete frontmatter[gmapsKey];
		}
	}
}

/**
 * Сохраняет или удаляет ссылку Google Карт в YAML-шапке заметки.
 */
export async function saveGoogleMapsUrlToNote(
	app: App,
	file: TFile,
	googleMapsUrl: string | null,
): Promise<void> {
	await app.fileManager.processFrontMatter(file, (frontmatter) => {
		const record = frontmatter as Record<string, unknown>;
		const gmapsKey = resolveGoogleMapsFieldKey(record);
		const cleanUrl = googleMapsUrl ? extractAnyHttpUrl(googleMapsUrl) : null;
		if (cleanUrl) {
			record[gmapsKey] = cleanUrl;
		} else {
			delete record[gmapsKey];
		}
		normalizeFrontmatterCoordinates(record);
	});
}

/**
 * Сохраняет выбранные координаты в YAML-шапку заметки через `fileManager.processFrontMatter`.
 */
export async function saveCoordinatesToNote(
	app: App,
	file: TFile,
	target: CoordinateBindingTarget,
	registrySource: RegistrySource = DEFAULT_REGISTRY,
): Promise<void> {
	await app.fileManager.processFrontMatter(file, (frontmatter) => {
		applyCoordinateBinding(
			frontmatter as Record<string, unknown>,
			file.path,
			target,
			registrySource,
		);
	});
}

/**
 * Привязывает координаты заметки, а для геометрии «city» один раз загружает, упрощает и кэширует полигон + пишет `osm`.
 */
export async function saveCoordinatesWithCityPolygon(
	plugin: Pick<TravelAtlasPlugin, "app" | "geocoder"> &
		Partial<Pick<TravelAtlasPlugin, "settings" | "noteIndex">>,
	file: TFile,
	target: CoordinateBindingTarget,
): Promise<string | null> {
	const registrySource = plugin.settings ?? DEFAULT_REGISTRY;
	const cache = plugin.app.metadataCache.getFileCache(file);
	const ctx = resolveNoteTypeContext(file.path, cache?.frontmatter, registrySource);
	const effectiveType = target.overwriteType
		? (target.fallbackType ?? ctx.existingType ?? ctx.defaultType)
		: (ctx.existingType ?? target.fallbackType ?? ctx.defaultType);
	const effectiveGeometry = getTypeGeometry(registrySource, effectiveType);

	let resolvedOsm = normalizeOsmRef(target.osm);
	if (
		effectiveGeometry === "city" &&
		typeof plugin.geocoder?.getOrFetchCityPolygon === "function"
	) {
		try {
			const fallbackCountry =
				target.countryCode ??
				findCountryIdByCoordinates(target.lat, normalizeLongitude(target.lon));
			const polyResult = await plugin.geocoder.getOrFetchCityPolygon({
				osm: resolvedOsm,
				query: plugin.geocoder.buildQuery(file),
				countryCode: fallbackCountry,
			});
			if (polyResult.osm) {
				resolvedOsm = polyResult.osm;
			}
		} catch (error) {
			console.warn("Travel Atlas: не удалось загрузить полигон города", error);
		}
	}

	await applyTemplateToEmptyNote(plugin, file, effectiveType);
	await saveCoordinatesToNote(
		plugin.app,
		file,
		{
			...target,
			osm: resolvedOsm,
		},
		registrySource,
	);
	if (effectiveType && (target.overwriteType || !ctx.existingType)) {
		plugin.noteIndex?.updateEntryType?.(file.path, effectiveType);
	}
	if (target.statusUpdate) {
		plugin.noteIndex?.updateEntryStatus?.(file.path, target.statusUpdate.nextStatus);
	}
	return resolvedOsm;
}

/**
 * Модальное окно привязки активной заметки: поиск Nominatim, вставка координат/ссылки и выбор на карте.
 */
export class BindToMapModal extends Modal {
	private plugin: TravelAtlasPlugin;
	private file: TFile;
	private requestFn: RequestUrlFn;
	private selectedType: TravelNoteType;
	private hasChangedType = false;
	private selectedStatus: RawNoteStatus;
	private hasChangedStatus = false;
	private queryInputEl: HTMLInputElement | null = null;
	private pasteInputEl: HTMLInputElement | null = null;
	private pasteMessageEl: HTMLElement | null = null;
	private gmapsInputEl: HTMLInputElement | null = null;
	private gmapsOpenBtnEl: HTMLButtonElement | null = null;
	private gmapsMessageEl: HTMLElement | null = null;
	private resultsEl: HTMLElement | null = null;
	private searchSeq = 0;
	private pasteSeq = 0;
	private isSaving = false;
	private isResolvingPaste = false;
	private isClosed = false;

	constructor(plugin: TravelAtlasPlugin, file: TFile, requestFn: RequestUrlFn = requestUrl) {
		super(plugin.app);
		this.plugin = plugin;
		this.file = file;
		this.requestFn = requestFn;

		const cache = plugin.app.metadataCache.getFileCache(file);
		const ctx = resolveNoteTypeContext(file.path, cache?.frontmatter, plugin.settings);
		this.selectedType = ctx.existingType ?? ctx.defaultType;
		const rawStatusInput = extractFirstElementString(
			readFrontmatterField(cache?.frontmatter, "status"),
		);
		const matchedStatus = rawStatusInput
			? resolveStatusFromYaml(plugin.settings, rawStatusInput)
			: null;
		this.selectedStatus = matchedStatus ? matchedStatus.id : null;
	}

	onOpen(): void {
		this.isClosed = false;
		this.isSaving = false;
		this.isResolvingPaste = false;

		this.setTitle(tr().bindModal.title);
		this.modalEl.addClass("travel-atlas-bind-modal");

		const { contentEl } = this;
		contentEl.empty();

		contentEl.createDiv({
			cls: "travel-atlas-bind-file",
			text: this.file.path,
		});

		const searchRow = contentEl.createDiv({ cls: "travel-atlas-bind-search-row" });
		const inputEl = searchRow.createEl("input", {
			cls: "travel-atlas-bind-input",
			attr: {
				type: "text",
				placeholder: tr().bindModal.searchPlaceholder,
			},
		});
		inputEl.value = this.plugin.geocoder.buildQuery(this.file);
		inputEl.addEventListener("keydown", (event) => {
			if (event.key === "Enter") {
				event.preventDefault();
				void this.runSearch();
			}
		});
		this.queryInputEl = inputEl;

		const searchBtn = searchRow.createEl("button", {
			cls: "mod-cta travel-atlas-bind-search-btn",
			text: tr().common.search,
			attr: { type: "button" },
		});
		searchBtn.addEventListener("click", () => {
			void this.runSearch();
		});

		const pasteBlock = contentEl.createDiv({ cls: "travel-atlas-bind-paste-block" });
		const pasteRow = pasteBlock.createDiv({ cls: "travel-atlas-bind-paste-row" });
		const pasteInput = pasteRow.createEl("input", {
			cls: "travel-atlas-bind-paste-input",
			attr: {
				type: "text",
				placeholder: tr().bindModal.pastePlaceholder,
			},
		});
		pasteInput.addEventListener("keydown", (event) => {
			if (event.key === "Enter") {
				event.preventDefault();
				void this.applyPastedInput();
			}
		});
		pasteInput.addEventListener("input", () => {
			this.setPasteMessage("", false);
		});
		this.pasteInputEl = pasteInput;

		const applyPasteBtn = pasteRow.createEl("button", {
			cls: "travel-atlas-bind-paste-btn",
			text: tr().common.paste,
			attr: { type: "button" },
		});
		applyPasteBtn.addEventListener("click", () => {
			void this.applyPastedInput();
		});

		const pickOnMapBtn = pasteRow.createEl("button", {
			cls: "travel-atlas-bind-pick-btn",
			text: tr().bindModal.pickOnMap,
			attr: { type: "button" },
		});
		pickOnMapBtn.addEventListener("click", () => {
			void this.startPickOnMap();
		});

		this.pasteMessageEl = pasteBlock.createDiv({ cls: "travel-atlas-bind-paste-msg" });

		const cache = this.plugin.app.metadataCache.getFileCache(this.file);
		const existingGmapsUrl = parseGoogleMapsUrl(cache?.frontmatter) ?? "";

		const gmapsBlock = contentEl.createDiv({ cls: "travel-atlas-bind-gmaps-block" });
		gmapsBlock.createDiv({
			cls: "travel-atlas-bind-gmaps-label",
			text: tr().bindModal.gmapsFieldLabel(YAML_FIELDS.googleMaps),
		});
		const gmapsRow = gmapsBlock.createDiv({ cls: "travel-atlas-bind-gmaps-row" });
		const gmapsInput = gmapsRow.createEl("input", {
			cls: "travel-atlas-bind-gmaps-input",
			attr: {
				type: "url",
				placeholder: tr().bindModal.gmapsPlaceholder,
			},
		});
		gmapsInput.value = existingGmapsUrl;
		gmapsInput.addEventListener("keydown", (event) => {
			if (event.key === "Enter") {
				event.preventDefault();
				void this.applyGoogleMapsUrl();
			}
		});
		gmapsInput.addEventListener("input", () => {
			this.setGmapsMessage("", false);
			if (this.gmapsOpenBtnEl) {
				this.gmapsOpenBtnEl.disabled = !extractAnyHttpUrl(gmapsInput.value);
			}
		});
		this.gmapsInputEl = gmapsInput;

		const gmapsSaveBtn = gmapsRow.createEl("button", {
			cls: "travel-atlas-bind-gmaps-save-btn",
			text: tr().bindModal.saveLink,
			attr: { type: "button" },
		});
		gmapsSaveBtn.addEventListener("click", () => {
			void this.applyGoogleMapsUrl();
		});

		const gmapsOpenBtn = gmapsRow.createEl("button", {
			cls: "travel-atlas-bind-gmaps-open-btn",
			text: tr().common.open,
			attr: { type: "button" },
		});
		gmapsOpenBtn.disabled = !extractAnyHttpUrl(existingGmapsUrl);
		gmapsOpenBtn.addEventListener("click", () => {
			openExternalUrl(this.gmapsInputEl?.value);
		});
		this.gmapsOpenBtnEl = gmapsOpenBtn;

		this.gmapsMessageEl = gmapsBlock.createDiv({ cls: "travel-atlas-bind-gmaps-msg" });

		const typeContext = resolveNoteTypeContext(
			this.file.path,
			cache?.frontmatter,
			this.plugin.settings,
		);
		this.selectedType = typeContext.existingType ?? typeContext.defaultType;
		this.hasChangedType = false;

		const typeOptions: Record<string, string> = {};
		for (const typeDef of getAllTypes(this.plugin.settings)) {
			const displayLabel = getTypeDisplayLabel(this.plugin.settings, typeDef.id);
			typeOptions[typeDef.id] = typeDef.emoji
				? `${typeDef.emoji} ${displayLabel}`
				: displayLabel;
		}

		new Setting(contentEl)
			.setName(tr().bindModal.typeName)
			.setDesc(tr().bindModal.typeDesc(YAML_FIELDS.type))
			.addDropdown((dropdown) =>
				dropdown
					.addOptions(typeOptions)
					.setValue(this.selectedType)
					.onChange((value) => {
						const matched = findTypeInRegistry(this.plugin.settings, value);
						if (matched) {
							this.selectedType = matched.id;
							this.hasChangedType = true;
						}
					}),
			);

		const rawStatusInput = extractFirstElementString(
			readFrontmatterField(cache?.frontmatter, "status"),
		);
		const matchedStatus = rawStatusInput
			? resolveStatusFromYaml(this.plugin.settings, rawStatusInput)
			: null;
		this.selectedStatus = matchedStatus ? matchedStatus.id : null;
		this.hasChangedStatus = false;

		const statusOptions: Record<string, string> = {
			"": getStatusDisplayLabel(BUILTIN_STATUS_IDS.NONE, this.plugin.settings),
		};
		for (const statusDef of getAssignableStatuses(this.plugin.settings)) {
			const displayLabel = getStatusDisplayLabel(statusDef.id, this.plugin.settings);
			statusOptions[statusDef.id] = statusDef.emoji
				? `${statusDef.emoji} ${displayLabel}`
				: displayLabel;
		}

		new Setting(contentEl)
			.setName(tr().bindModal.statusName)
			.setDesc(tr().bindModal.statusDesc(YAML_FIELDS.status))
			.addDropdown((dropdown) =>
				dropdown
					.addOptions(statusOptions)
					.setValue(this.selectedStatus ?? "")
					.onChange((value) => {
						const next = value ? getStatusById(this.plugin.settings, value) : null;
						this.selectedStatus = next ? next.id : null;
						this.hasChangedStatus = true;
					}),
			);

		this.resultsEl = contentEl.createDiv({ cls: "travel-atlas-bind-results" });

		if (inputEl.value.trim()) {
			void this.runSearch();
		} else {
			this.renderStatus(tr().bindModal.enterSearchPrompt);
		}
	}

	onClose(): void {
		this.isClosed = true;
		this.searchSeq += 1;
		this.pasteSeq += 1;
		this.queryInputEl = null;
		this.pasteInputEl = null;
		this.pasteMessageEl = null;
		this.gmapsInputEl = null;
		this.gmapsOpenBtnEl = null;
		this.gmapsMessageEl = null;
		this.resultsEl = null;
		this.modalEl.removeClass("travel-atlas-bind-modal");
		this.contentEl.empty();
	}

	private toggleMessageEl(
		el: HTMLElement | null,
		message: string,
		isError: boolean,
	): void {
		if (!el) {
			return;
		}
		el.setText(message);
		el.toggleClass("is-visible", message.length > 0);
		el.toggleClass("is-error", isError && message.length > 0);
	}

	private setPasteMessage(message: string, isError: boolean): void {
		this.toggleMessageEl(this.pasteMessageEl, message, isError);
	}

	private setGmapsMessage(message: string, isError: boolean): void {
		this.toggleMessageEl(this.gmapsMessageEl, message, isError);
	}

	private getResolvedFallbackType(): TravelNoteType {
		return this.selectedType;
	}

	private getStatusUpdateOption(): { nextStatus: RawNoteStatus } | undefined {
		return this.hasChangedStatus ? { nextStatus: this.selectedStatus } : undefined;
	}

	private async applyGoogleMapsUrl(): Promise<void> {
		if (!this.gmapsInputEl || this.isSaving || this.isResolvingPaste || this.isClosed) {
			return;
		}

		const raw = this.gmapsInputEl.value.trim();
		if (!raw) {
			this.isSaving = true;
			try {
				await saveGoogleMapsUrlToNote(this.plugin.app, this.file, null);
				if (this.isClosed) {
					return;
				}
				if (this.gmapsOpenBtnEl) {
					this.gmapsOpenBtnEl.disabled = true;
				}
				this.setGmapsMessage(tr().bindModal.linkRemovedMsg, false);
				new Notice(tr().bindModal.linkRemovedNotice);
			} catch (error) {
				const msg = error instanceof Error ? error.message : String(error);
				this.setGmapsMessage(tr().bindModal.linkSaveFailed(msg), true);
			} finally {
				this.isSaving = false;
			}
			return;
		}

		const validUrl = extractAnyHttpUrl(raw);
		if (!validUrl) {
			this.setGmapsMessage(tr().bindModal.invalidHttpUrl, true);
			return;
		}

		const cache = this.plugin.app.metadataCache.getFileCache(this.file);
		const hasExistingCoords = Boolean(
			parseCoordinates(readFrontmatterField(cache?.frontmatter, "coordinates")),
		);

		if (!hasExistingCoords) {
			this.isResolvingPaste = true;
			this.setGmapsMessage(tr().bindModal.savingLinkExtracting, false);
			try {
				let coords = null;
				try {
					coords = await resolveCoordinateInput(validUrl, this.requestFn);
				} catch {
					coords = null;
				}
				if (this.isClosed) {
					return;
				}
				this.isSaving = true;
				if (coords) {
					await saveCoordinatesWithCityPolygon(this.plugin, this.file, {
						lat: coords.lat,
						lon: coords.lon,
						fallbackType: this.getResolvedFallbackType(),
						overwriteType: this.hasChangedType,
						statusUpdate: this.getStatusUpdateOption(),
						googleMapsUrl: validUrl,
					});
					new Notice(tr().bindModal.linkAndCoordsSavedNotice);
					this.close();
					return;
				}
				await saveGoogleMapsUrlToNote(this.plugin.app, this.file, validUrl);
				if (this.isClosed) {
					return;
				}
				this.gmapsInputEl.value = validUrl;
				if (this.gmapsOpenBtnEl) {
					this.gmapsOpenBtnEl.disabled = false;
				}
				this.setGmapsMessage(tr().bindModal.linkSavedNoCoordsMsg, false);
				new Notice(tr().bindModal.linkSavedNotice);
			} catch (error) {
				const msg = error instanceof Error ? error.message : String(error);
				this.setGmapsMessage(tr().bindModal.linkSaveFailed(msg), true);
			} finally {
				this.isSaving = false;
				this.isResolvingPaste = false;
			}
			return;
		}

		this.isSaving = true;
		try {
			await saveGoogleMapsUrlToNote(this.plugin.app, this.file, validUrl);
			if (this.isClosed) {
				return;
			}
			this.gmapsInputEl.value = validUrl;
			if (this.gmapsOpenBtnEl) {
				this.gmapsOpenBtnEl.disabled = false;
			}
			this.setGmapsMessage(tr().bindModal.linkSavedMsg, false);
			new Notice(tr().bindModal.linkSavedNotice);
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			this.setGmapsMessage(tr().bindModal.linkSaveFailed(msg), true);
		} finally {
			this.isSaving = false;
		}
	}

	private async applyPastedInput(): Promise<void> {
		if (!this.pasteInputEl || this.isSaving || this.isResolvingPaste || this.isClosed) {
			return;
		}

		const raw = this.pasteInputEl.value.trim();
		const seq = ++this.pasteSeq;
		this.isResolvingPaste = true;
		this.setPasteMessage(tr().bindModal.parsingInput, false);

		try {
			const coords = await resolveCoordinateInput(raw, this.requestFn);
			if (this.isClosed || seq !== this.pasteSeq) {
				return;
			}

			this.isSaving = true;
			const resolvedType = this.getResolvedFallbackType();
			const pastedGmapsUrl = extractGoogleMapsUrl(raw);
			if (getTypeGeometry(this.plugin.settings, resolvedType) === "city") {
				this.setPasteMessage(tr().bindModal.loadingCityOutline, false);
			}
			await saveCoordinatesWithCityPolygon(this.plugin, this.file, {
				lat: coords.lat,
				lon: coords.lon,
				fallbackType: resolvedType,
				overwriteType: this.hasChangedType,
				statusUpdate: this.getStatusUpdateOption(),
				googleMapsUrl: pastedGmapsUrl ?? undefined,
			});

			new Notice(
				tr().bindModal.coordsWrittenMsg(
					coords.lat,
					normalizeLongitude(coords.lon),
				),
			);
			this.close();
		} catch (error) {
			this.isSaving = false;
			if (this.isClosed || seq !== this.pasteSeq) {
				return;
			}
			const msg =
				error instanceof CoordinateParseError
					? error.message
					: error instanceof Error
						? error.message
						: String(error);
			this.setPasteMessage(msg, true);
		} finally {
			this.isResolvingPaste = false;
		}
	}

	private async startPickOnMap(): Promise<void> {
		if (this.isSaving || this.isClosed) {
			return;
		}
		const fallbackType = this.getResolvedFallbackType();
		const overwriteType = this.hasChangedType;
		const statusUpdate = this.getStatusUpdateOption();
		const targetFile = this.file;
		this.close();
		await this.plugin.startPickPointOnMap(targetFile, fallbackType, {
			overwriteType,
			statusUpdate,
		});
	}

	private renderStatus(message: string, isError = false): void {
		if (!this.resultsEl) {
			return;
		}
		this.resultsEl.empty();
		const statusEl = this.resultsEl.createDiv({
			cls: "travel-atlas-bind-status",
			text: message,
		});
		if (isError) {
			statusEl.addClass("is-error");
		}
	}

	private async runSearch(): Promise<void> {
		if (!this.queryInputEl || !this.resultsEl || this.isClosed) {
			return;
		}

		const query = this.queryInputEl.value.trim();
		if (!query) {
			this.searchSeq += 1;
			this.renderStatus(tr().bindModal.enterSearchPrompt);
			return;
		}

		const seq = ++this.searchSeq;
		this.renderStatus(tr().bindModal.searchingNominatim);

		try {
			const results = await this.plugin.geocoder.search(query);
			if (this.isClosed || seq !== this.searchSeq) {
				return;
			}
			this.renderResults(results.slice(0, MAX_CANDIDATES));
		} catch (error) {
			if (this.isClosed || seq !== this.searchSeq) {
				return;
			}
			const msg = error instanceof Error ? error.message : String(error);
			this.renderStatus(tr().bindModal.searchError(msg), true);
		}
	}

	private renderResults(results: readonly GeocodeResult[]): void {
		if (!this.resultsEl) {
			return;
		}
		this.resultsEl.empty();

		if (results.length === 0) {
			this.renderStatus(tr().bindModal.noCandidatesFound);
			return;
		}

		for (const candidate of results) {
			const itemBtn = this.resultsEl.createEl("button", {
				cls: "travel-atlas-bind-item",
				attr: { type: "button" },
			});

			const topRow = itemBtn.createDiv({ cls: "travel-atlas-bind-item-top" });
			topRow.createDiv({
				cls: "travel-atlas-bind-item-title",
				text: candidate.name || candidate.displayName,
			});

			const countryBadge = resolveCountryId(candidate.countryCode) ?? candidate.countryCode;
			if (countryBadge) {
				topRow.createSpan({
					cls: "travel-atlas-bind-item-iso",
					text: countryBadge,
				});
			}

			if (candidate.displayName) {
				itemBtn.createDiv({
					cls: "travel-atlas-bind-item-address",
					text: candidate.displayName,
				});
			}

			itemBtn.createDiv({
				cls: "travel-atlas-bind-item-coords",
				text: `${candidate.lat.toFixed(5)}, ${candidate.lon.toFixed(5)}`,
			});

			itemBtn.addEventListener("click", () => {
				void this.chooseCandidate(candidate);
			});
		}
	}

	private async chooseCandidate(candidate: GeocodeResult): Promise<void> {
		if (this.isSaving || this.isClosed) {
			return;
		}
		this.isSaving = true;

		const resolvedType = this.getResolvedFallbackType();
		if (getTypeGeometry(this.plugin.settings, resolvedType) === "city") {
			this.renderStatus(tr().bindModal.loadingCityOutline);
		}

		try {
			await saveCoordinatesWithCityPolygon(this.plugin, this.file, {
				lat: candidate.lat,
				lon: candidate.lon,
				countryCode: candidate.countryCode,
				fallbackType: resolvedType,
				overwriteType: this.hasChangedType,
				statusUpdate: this.getStatusUpdateOption(),
				osm: candidate.osm,
			});

			new Notice(tr().bindModal.boundToMapNotice(candidate.name || this.file.basename));
			this.close();
		} catch (error) {
			this.isSaving = false;
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(tr().bindModal.frontmatterUpdateFailed(msg));
		}
	}
}
