import { moment } from "obsidian";
import type { TypeGeometry } from "./registry";
import { setYamlFieldsLocale, YAML_FIELDS } from "./fields";

export type UiLocale = "ru" | "en";

let uiLocaleOverride: UiLocale | null = null;

function readObsidianMomentLocale(): string {
	try {
		const m = moment as unknown as { locale?: () => string } | undefined;
		if (m && typeof m.locale === "function") {
			const val = m.locale();
			if (typeof val === "string") {
				return val;
			}
		}
	} catch {
		// Ignore and fall back to global moment or default English locale.
	}
	if (typeof window !== "undefined") {
		const winMoment = (
			window as { moment?: { locale?: () => string } }
		).moment;
		if (winMoment && typeof winMoment.locale === "function") {
			const val = winMoment.locale();
			if (typeof val === "string") {
				return val;
			}
		}
	}
	return "";
}

/**
 * Определяет язык интерфейса плагина по `moment.locale()` Obsidian (`ru` или `en`, по умолчанию `en`).
 */
export function getUiLocale(): UiLocale {
	if (uiLocaleOverride) {
		return uiLocaleOverride;
	}
	const raw = readObsidianMomentLocale().trim().toLowerCase();
	if (raw.startsWith("ru")) {
		return "ru";
	}
	return "en";
}

/**
 * Позволяет временно переопределить локаль интерфейса (например, в тестах).
 */
export function setUiLocaleOverride(locale: UiLocale | null): void {
	uiLocaleOverride = locale;
}

/**
 * Применяет язык плагина из настроек: интерфейс и имена YAML-полей для записи.
 */
export function applyPluginLanguage(language: UiLocale): void {
	uiLocaleOverride = language;
	setYamlFieldsLocale(language);
}

/**
 * Возвращает локаль для `Intl` / `localeCompare` согласно текущему языку интерфейса.
 */
export function getCompareLocale(): string {
	return getUiLocale() === "ru" ? "ru" : "en";
}

export interface TranslationTable {
	common: {
		cancel: string;
		confirm: string;
		create: string;
		save: string;
		add: string;
		delete: string;
		edit: string;
		open: string;
		search: string;
		paste: string;
		reset: string;
		country: string;
		city: string;
		place: string;
		newNote: string;
		typeLabel: string;
		statusLabel: string;
		other: string;
		noStatus: string;
		builtIn: string;
		emoji: string;
		color: string;
	};
	commands: {
		openWorldMap: string;
		openNoteMap: string;
		bindToMap: string;
		bindActiveToMap: string;
		markVisited: string;
		addToWishlist: string;
		clearStatus: string;
	};
	statusBar: {
		ariaLabel: string;
		unbound: string;
		onMap: string;
		withStatus: (statusLower: string) => string;
		bindNote: (fileName: string) => string;
		pickPointOnMap: string;
	};
	views: {
		worldMapTitle: string;
		noteMapTitle: string;
		filtersCollapsed: string;
		filtersExpanded: string;
		layerCountries: string;
		layerCities: string;
		layerPlaces: string;
		addTypeTooltip: string;
		addStatusTooltip: string;
		pickBannerText: (fileName: string) => string;
		hoverGoogleMaps: string;
		stubTitle: string;
		stubDesc: string;
		stubBindBtn: string;
		stubGmapsBtn: string;
		actionNoteStatus: string;
		markerSizeLabel: string;
		markerSizeAllOption: string;
		markerSizeTypeAria: string;
		markerSizeStatusAria: string;
		markerSizeSliderAria: string;
		markerSizeAdd: string;
		markerSizeDeleteTooltip: string;
	};
	menu: {
		openNote: string;
		openNoteMap: string;
		openWorldMap: string;
		bindToMap: string;
		openGoogleMaps: string;
		clearStatus: string;
		goToCity: (name: string) => string;
		goToCountry: (name: string) => string;
		createNoteNamed: (title: string) => string;
		createPlaceHere: string;
		createCityNote: (name: string) => string;
		bindCityNote: (name: string) => string;
		createCityHere: string;
		createCountryNote: (name: string) => string;
		bindCountryNote: (name: string) => string;
		createTargetNoteCountry: (name: string) => string;
		createTargetNoteCity: (city: string, country: string | null) => string;
		chooseNotePlaceholder: (label: string) => string;
	};
	notices: {
		statusSet: (label: string) => string;
		statusCleared: string;
		statusUpdateFailed: (msg: string) => string;
		typeSet: (label: string) => string;
		typeUpdateFailed: (msg: string) => string;
		openNoteToBind: string;
		openMarkdownFirst: string;
		worldMapOpenFailed: string;
		pickCancelled: string;
		coordsSaved: (fileName: string, lat: number, lon: number) => string;
		coordsSaveFailed: (msg: string) => string;
		coordsFromGmapsSuccess: string;
		noteCreated: (title: string) => string;
		notePathOccupiedByFolder: (path: string) => string;
		noteBound: (target: string, file: string) => string;
		noteBindFailed: (msg: string) => string;
		metadataMenuUnrecognized: string;
		osmNoTitle: string;
		osmLookupFailed: (msg: string) => string;
		typeCreated: (label: string) => string;
		statusCreated: (label: string) => string;
		cacheAlreadyEmpty: string;
		cacheCleared: (removedCount: number) => string;
		templateCreateFailedNoop: string;
		templateCreated: (path: string) => string;
		templateAlreadyExists: (path: string) => string;
		templateCreateFailed: (msg: string) => string;
		languageChanged: string;
		metadataMenuClassCreated: (path: string) => string;
		metadataMenuClassExists: (path: string) => string;
		metadataMenuNotEnabled: string;
		typeNameEmpty: string;
		typeAlreadyExists: (label: string) => string;
		statusNameEmpty: string;
		statusReserved: (label: string) => string;
		statusAlreadyExists: (label: string) => string;
	};
	bindModal: {
		title: string;
		searchPlaceholder: string;
		pastePlaceholder: string;
		pickOnMap: string;
		gmapsFieldLabel: (fieldKey: string) => string;
		gmapsPlaceholder: string;
		saveLink: string;
		typeName: string;
		typeDesc: (fieldKey: string) => string;
		statusName: string;
		statusDesc: (fieldKey: string) => string;
		enterSearchPrompt: string;
		linkRemovedMsg: string;
		linkRemovedNotice: string;
		linkSaveFailed: (msg: string) => string;
		invalidHttpUrl: string;
		savingLinkExtracting: string;
		linkAndCoordsSavedNotice: string;
		linkSavedNoCoordsMsg: string;
		linkSavedNotice: string;
		linkSavedMsg: string;
		parsingInput: string;
		loadingCityOutline: string;
		coordsWrittenMsg: (lat: number, lon: number) => string;
		searchingNominatim: string;
		searchError: (msg: string) => string;
		noCandidatesFound: string;
		boundToMapNotice: (name: string) => string;
		frontmatterUpdateFailed: (msg: string) => string;
	};
	createModal: {
		titleCountry: string;
		titleCity: string;
		titlePlace: string;
		countryMeta: (name: string, iso: string | null) => string;
		coordsMeta: (lat: number, lon: number) => string;
		templateDefaultSuffix: (name: string) => string;
		templateSingleInfo: (name: string, path: string) => string;
		templateC1Info: (path: string) => string;
		templateBuiltinInfo: string;
		invalidFilePathShort: string;
		fileAlreadyExists: (path: string) => string;
		folderMissingWillConfirm: (folder: string) => string;
		folderExists: (folder: string) => string;
		vaultRootFolder: string;
		confirmCreateFolderTitle: string;
		confirmCreateFolderMsg: (folder: string, notePath: string) => string;
		confirmCreateFolderBtn: string;
		nameLabel: string;
		nameDesc: string;
		namePlaceholderCity: string;
		namePlaceholderCountry: string;
		namePlaceholderPoint: string;
		fromOsmBtn: string;
		fromOsmTooltip: string;
		searchingShort: string;
		typeLabel: string;
		typeDesc: (fieldKey: string) => string;
		templateLabel: string;
		templateDesc: string;
		pathLabel: string;
		pathDesc: string;
	};
	errors: {
		templatePathOccupied: (path: string) => string;
		pathOccupiedByFile: (path: string) => string;
		enterValidFilePath: string;
		enterNoteTitle: string;
		pathAlreadyExists: (path: string) => string;
		fileAlreadyExists: (path: string) => string;
		folderNotConfirmed: (folder: string) => string;
		shortUrlExpandFailed: (reason: string) => string;
		shortUrlHttpError: (status: number) => string;
		shortUrlNoCoords: string;
		pasteCoordsOrLink: string;
		noCoordsInLink: string;
		unrecognizedCoords: string;
		enterTypeName: string;
		typeIsBuiltin: (label: string) => string;
		typeDuplicate: (label: string) => string;
		enterStatusName: string;
		statusDuplicateOrReserved: (label: string) => string;
		nominatimInvalidResponse: string;
	};
	noteTemplate: {
		photosHeading: string;
		storyHeading: string;
	};
	settings: {
		title: string;
		language: {
			name: string;
			desc: string;
		};
		geometryOptions: Record<TypeGeometry, string>;
		geometryShort: Record<TypeGeometry, string>;
		quickCreate: {
			titleType: string;
			titleStatus: string;
			nameLabel: string;
			nameDesc: string;
			placeholderType: string;
			placeholderStatus: string;
			markerLabel: string;
			markerDescType: string;
			markerDescStatus: string;
			markerEmojiPlaceholder: string;
			geometryLabel: string;
			geometryDesc: string;
		};
		templatesModal: {
			suggestPlaceholder: string;
			titleEdit: string;
			titleNew: string;
			errEnterName: string;
			errEnterPath: string;
			nameLabel: string;
			nameDesc: string;
			namePlaceholder: string;
			fileLabel: string;
			fileDesc: string;
			filePlaceholder: (folder: string) => string;
			chooseFileBtn: string;
			fileMissingWarning: string;
			suitableForLabel: string;
			suitableForDesc: string;
			defaultForLabel: string;
			defaultForDesc: string;
			defaultOwnerTooltip: (ownerName: string) => string;
		};
		typesSection: {
			heading: string;
			desc: (typeField: string, classField: string) => string;
			resetColorTooltip: string;
			setColorTooltip: string;
			colorBtnText: string;
			namePlaceholder: string;
			builtinGeometryTooltip: string;
			moveUpTooltip: string;
			moveDownTooltip: string;
			deleteTooltip: string;
			deleteConfirmTitle: (label: string) => string;
			deleteConfirmMessage: (label: string) => string;
			addNamePlaceholder: string;
		};
		statusesSection: {
			heading: string;
			desc: string;
			automaticTooltip: string;
			defaultBuiltinTooltip: string;
			autoBadge: string;
			namePlaceholder: string;
			moveUpTooltip: string;
			moveDownTooltip: string;
			deleteTooltip: string;
			deleteConfirmTitle: (label: string) => string;
			deleteConfirmMessage: (label: string) => string;
			addNamePlaceholder: string;
			describedThresholdName: string;
			describedThresholdDesc: string;
		};
		mapSection: {
			heading: string;
			emojiMarkersName: string;
			emojiMarkersDesc: string;
			maskOpacityName: string;
			maskOpacityDesc: string;
			tileUrlName: string;
			tileUrlDesc: string;
			geocoderUrlName: string;
			geocoderUrlDesc: string;
			placeLabelsName: string;
			placeLabelsDesc: string;
			highlightLabelsName: string;
			highlightLabelsDesc: string;
			cacheName: string;
			cacheDesc: string;
			clearCacheBtn: string;
		};
		foldersSection: {
			heading: string;
			travelRootName: string;
			travelRootDesc: (defaultFolder: string) => string;
			photoFolderName: string;
			photoFolderDesc: (defaultFolder: string) => string;
		};
		templatesSection: {
			heading: string;
			folderName: string;
			folderDesc: (filename: string) => string;
			defaultTemplateName: string;
			defaultTemplateDesc: (filename: string) => string;
			createDefaultTemplateBtn: string;
			noteTemplatesHeading: string;
			noteTemplatesDesc: (templateFolder: string, filename: string) => string;
			emptyList: string;
			missingBadge: string;
			missingPathFallback: string;
			noTypesSelected: string;
			defaultTagSuffix: string;
		};
		metadataMenuSection: {
			heading: string;
			enableName: string;
			enableDesc: (typeField: string, statusField: string) => string;
			classNameLabel: string;
			classNameDesc: (defaultName: string) => string;
			createClassName: string;
			createClassDesc: (typeField: string, statusField: string) => string;
			createClassBtn: string;
			missingFileLine: (expectedPath: string) => string;
			pluginDisabledLine: string;
			manualCreateLine: (
				expectedPath: string,
				classFolder: string,
				typeField: string,
				statusField: string,
			) => string;
			unrecognizedFormatLine: (
				filePath: string,
				typeField: string,
				statusField: string,
			) => string;
			noWritesNoticeLine: string;
			fileFoundLine: (filePath: string) => string;
			fieldsReadyLine: (typeField: string, statusField: string) => string;
			partialFieldsLine: (presentField: string, missingField: string) => string;
			pluginDisabledSyncSkipped: string;
			syncDisabledHint: string;
		};
	};
}

const EN_MESSAGES: TranslationTable = {
	common: {
		cancel: "Cancel",
		confirm: "Confirm",
		create: "Create",
		save: "Save",
		add: "Add",
		delete: "Delete",
		edit: "Edit",
		open: "Open",
		search: "Search",
		paste: "Paste",
		reset: "Reset",
		country: "Country",
		city: "City",
		place: "Place",
		newNote: "New note",
		typeLabel: "Type",
		statusLabel: "Status",
		other: "Other",
		noStatus: "No status",
		builtIn: "built-in",
		emoji: "Emoji",
		color: "Color",
	},
	commands: {
		openWorldMap: "Open world map",
		openNoteMap: "Open note map",
		bindToMap: "Bind to map",
		bindActiveToMap: "Bind active note to map",
		markVisited: "Mark as visited",
		addToWishlist: "Add to wishlist",
		clearStatus: "Clear status",
	},
	statusBar: {
		ariaLabel: "Travel Atlas: quick actions",
		unbound: "Atlas: unbound",
		onMap: "Atlas: on map",
		withStatus: (statusLower) => `Atlas: ${statusLower}`,
		bindNote: (fileName) => `Bind "${fileName}" to map...`,
		pickPointOnMap: "Pick point on map",
	},
	views: {
		worldMapTitle: "World map",
		noteMapTitle: "Note map",
		filtersCollapsed: "Filters ▸",
		filtersExpanded: "Filters ▾",
		layerCountries: "Countries",
		layerCities: "Cities",
		layerPlaces: "Places",
		addTypeTooltip: "Add type",
		addStatusTooltip: "Add status",
		pickBannerText: (fileName) =>
			`Pick a point on the map for "${fileName}" (click on the map)`,
		hoverGoogleMaps: "Google Maps (right-click to open)",
		stubTitle: "Note is not bound",
		stubDesc: "The active note has no type or coordinates in frontmatter.",
		stubBindBtn: "Bind to map",
		stubGmapsBtn: "Get coordinates from Google Maps",
		actionNoteStatus: "Note status",
		markerSizeLabel: "Marker size",
		markerSizeAllOption: "All",
		markerSizeTypeAria: "Marker type",
		markerSizeStatusAria: "Marker status",
		markerSizeSliderAria: "Marker size scale",
		markerSizeAdd: "Add",
		markerSizeDeleteTooltip: "Delete size rule",
	},
	menu: {
		openNote: "Open note",
		openNoteMap: "Open note map",
		openWorldMap: "Open world map",
		bindToMap: "Bind to map...",
		openGoogleMaps: "Open in Google Maps",
		clearStatus: "Clear status",
		goToCity: (name) => `Go to city "${name}"`,
		goToCountry: (name) => `Go to country "${name}"`,
		createNoteNamed: (title) => `Create note "${title}"...`,
		createPlaceHere: "Create place note at coordinates...",
		createCityNote: (name) => `Create city note "${name}"...`,
		bindCityNote: (name) => `Bind note to city "${name}"...`,
		createCityHere: "Create city note here...",
		createCountryNote: (name) => `Create country note "${name}"...`,
		bindCountryNote: (name) => `Bind note to country "${name}"...`,
		createTargetNoteCountry: (name) => `Create note "${name}"`,
		createTargetNoteCity: (city, country) =>
			country ? `Create note "${city}" (${country})` : `Create note "${city}"`,
		chooseNotePlaceholder: (label) => `Choose note for "${label}"…`,
	},
	notices: {
		statusSet: (label) => `Status: ${label}`,
		statusCleared: "Status cleared",
		statusUpdateFailed: (msg) => `Failed to update status: ${msg}`,
		typeSet: (label) => `Type: ${label}`,
		typeUpdateFailed: (msg) => `Failed to update type: ${msg}`,
		openNoteToBind: "Open a note to bind to the map first",
		openMarkdownFirst: "Open a Markdown note first",
		worldMapOpenFailed: "Failed to open world map tab",
		pickCancelled: "Map point selection cancelled",
		coordsSaved: (fileName, lat, lon) =>
			`Coordinates saved for "${fileName}": ${lat.toFixed(5)}, ${lon.toFixed(5)}`,
		coordsSaveFailed: (msg) => `Failed to save coordinates: ${msg}`,
		coordsFromGmapsSuccess: "Coordinates extracted from Google Maps link",
		noteCreated: (title) => `Created note "${title}"`,
		notePathOccupiedByFolder: (path) =>
			`Failed to create note: path "${path}" is occupied by a folder`,
		noteBound: (target, file) => `"${target}" bound to "${file}"`,
		noteBindFailed: (msg) => `Failed to bind note: ${msg}`,
		metadataMenuUnrecognized:
			"Failed to update Metadata Menu class, please add the value manually",
		osmNoTitle: "OpenStreetMap returned no name for this point",
		osmLookupFailed: (msg) => `Failed to look up on OSM: ${msg}`,
		typeCreated: (label) => `Created type "${label}"`,
		statusCreated: (label) => `Created status "${label}"`,
		cacheAlreadyEmpty: "Cache is already empty",
		cacheCleared: (removedCount) => `Cache cleared (entries removed: ${removedCount})`,
		templateCreateFailedNoop: "Failed to create template",
		templateCreated: (path) => `Template created: ${path}`,
		templateAlreadyExists: (path) => `Template already exists: ${path}`,
		templateCreateFailed: (msg) => `Failed to create template: ${msg}`,
		languageChanged:
			"Language changed. Reload Obsidian (or turn Travel Atlas off and on) to update commands and open maps.",
		metadataMenuClassCreated: (path) => `Metadata Menu fileClass created: ${path}`,
		metadataMenuClassExists: (path) => `Metadata Menu fileClass already exists: ${path}`,
		metadataMenuNotEnabled: "Install and enable the Metadata Menu plugin first.",
		typeNameEmpty: "Type name cannot be empty",
		typeAlreadyExists: (label) => `Type "${label}" already exists in registry`,
		statusNameEmpty: "Status name cannot be empty",
		statusReserved: (label) => `Name "${label}" is reserved`,
		statusAlreadyExists: (label) => `Status "${label}" already exists in registry`,
	},
	bindModal: {
		title: "Bind to map",
		searchPlaceholder: "Place, city or country name",
		pastePlaceholder: "Paste \"48.2085, 16.3731\" or Google Maps link",
		pickOnMap: "Pick on map",
		gmapsFieldLabel: (fieldKey) => `Google Maps link (${fieldKey} field)`,
		gmapsPlaceholder: "https://maps.app.goo.gl/... or Google Maps link",
		saveLink: "Save link",
		typeName: "Object type",
		typeDesc: (fieldKey) =>
			`Written to frontmatter "${fieldKey}" field (label from registry).`,
		statusName: "Status",
		statusDesc: (fieldKey) =>
			`Written to frontmatter "${fieldKey}" field (label from registry).`,
		enterSearchPrompt: "Enter a search query and click \"Search\".",
		linkRemovedMsg: "Link removed from frontmatter",
		linkRemovedNotice: "Google Maps link removed",
		linkSaveFailed: (msg) => `Failed to save link: ${msg}`,
		invalidHttpUrl: "Enter a valid link starting with http:// or https://",
		savingLinkExtracting: "Saving link and extracting coordinates…",
		linkAndCoordsSavedNotice: "Google Maps link and coordinates saved",
		linkSavedNoCoordsMsg: "Link saved (coordinates not recognized — set point separately)",
		linkSavedNotice: "Google Maps link saved",
		linkSavedMsg: "Google Maps link saved",
		parsingInput: "Parsing coordinates or link…",
		loadingCityOutline: "Loading city outline…",
		coordsWrittenMsg: (lat, lon) =>
			`Coordinates saved: ${lat.toFixed(5)}, ${lon.toFixed(5)}`,
		searchingNominatim: "Searching Nominatim…",
		searchError: (msg) => `Search error: ${msg}`,
		noCandidatesFound: "No candidates found. Try changing the query.",
		boundToMapNotice: (name) => `Bound to map: ${name}`,
		frontmatterUpdateFailed: (msg) => `Failed to update note frontmatter: ${msg}`,
	},
	createModal: {
		titleCountry: "Create country note",
		titleCity: "Create city note",
		titlePlace: "Create note",
		countryMeta: (name, iso) => `Country: ${name}${iso ? ` (${iso})` : ""}`,
		coordsMeta: (lat, lon) => `Coordinates: ${lat.toFixed(5)}, ${lon.toFixed(5)}`,
		templateDefaultSuffix: (name) => `${name} (default)`,
		templateSingleInfo: (name, path) => `Template: ${name} (${path})`,
		templateC1Info: (path) => `Default template: ${path}`,
		templateBuiltinInfo: "Template: built-in (default)",
		invalidFilePathShort: "Specify a valid file path (.md)",
		fileAlreadyExists: (path) => `File "${path}" already exists`,
		folderMissingWillConfirm: (folder) =>
			`Folder "${folder}" does not exist — confirmation will be asked`,
		folderExists: (folder) => `Folder "${folder}" exists`,
		vaultRootFolder: "Vault root folder",
		confirmCreateFolderTitle: "Create folder?",
		confirmCreateFolderMsg: (folder, notePath) =>
			`Folder "${folder}" does not exist in the vault. Create it for note "${notePath}"?`,
		confirmCreateFolderBtn: "Create folder",
		nameLabel: "Title",
		nameDesc: "Substituted into file path and template {{title}} variable.",
		namePlaceholderCity: "e.g. Graz",
		namePlaceholderCountry: "e.g. Croatia",
		namePlaceholderPoint: "e.g. Passo Sella",
		fromOsmBtn: "From OSM",
		fromOsmTooltip: "Detect object name by coordinates via OpenStreetMap",
		searchingShort: "Searching…",
		typeLabel: "Type (theme)",
		typeDesc: (fieldKey) =>
			`Written to "${fieldKey}" field and selects matching templates.`,
		templateLabel: "Template",
		templateDesc: "Matching templates for the selected type.",
		pathLabel: "File path",
		pathDesc: "Preview of the new note path (editable).",
	},
	errors: {
		templatePathOccupied: (path) =>
			`Failed to create template: path "${path}" is occupied by a folder`,
		pathOccupiedByFile: (path) => `Path "${path}" is occupied by a file`,
		enterValidFilePath: "Specify a valid file path",
		enterNoteTitle: "Enter a note title",
		pathAlreadyExists: (path) => `File or folder "${path}" already exists`,
		fileAlreadyExists: (path) => `File "${path}" already exists`,
		folderNotConfirmed: (folder) =>
			`Folder "${folder}" does not exist (creation not confirmed)`,
		shortUrlExpandFailed: (reason) =>
			`Failed to expand short link (${reason}). Open the link in browser and paste the full Google Maps URL or coordinates.`,
		shortUrlHttpError: (status) =>
			`Short link returned HTTP ${status}. Open it in browser and paste the full Google Maps link or coordinates.`,
		shortUrlNoCoords:
			"Failed to extract coordinates from short maps.app.goo.gl link. Open in browser and paste full Google Maps link or coordinates \"48.2085, 16.3731\".",
		pasteCoordsOrLink:
			"Paste coordinates (e.g. \"48.2085, 16.3731\") or a Google Maps link.",
		noCoordsInLink:
			"No coordinates found in this link (@lat,lng or !3dLAT!4dLON). Copy full place URL or coordinates.",
		unrecognizedCoords:
			"Failed to recognize coordinates. Enter \"48.2085, 16.3731\" or a Google Maps link.",
		enterTypeName: "Enter a type name",
		typeIsBuiltin: (label) => `Type "${label}" is built-in`,
		typeDuplicate: (label) => `Type "${label}" already exists`,
		enterStatusName: "Enter a status name",
		statusDuplicateOrReserved: (label) =>
			`Status "${label}" already exists or is reserved`,
		nominatimInvalidResponse: "Invalid Nominatim response: expected an array",
	},
	noteTemplate: {
		photosHeading: "Photos",
		storyHeading: "Story",
	},
	settings: {
		title: "Travel Atlas",
		language: {
			name: "Language",
			desc: "Language of the plugin interface, default template and frontmatter fields (type, status…). Notes with fields in either language keep working.",
		},
		geometryOptions: {
			point: "Point (point)",
			city: "City (city)",
			country: "Country (country)",
		},
		geometryShort: {
			point: "Point",
			city: "City",
			country: "Country",
		},
		quickCreate: {
			titleType: "New type",
			titleStatus: "New status",
			nameLabel: "Name",
			nameDesc: "Required unique value (written to YAML frontmatter).",
			placeholderType: "e.g. cafe",
			placeholderStatus: "e.g. BOOKED",
			markerLabel: "Emoji or color",
			markerDescType:
				"Choose a color (random from default palette) or specify an emoji.",
			markerDescStatus:
				"Choose a color (random from default palette) and/or specify an emoji.",
			markerEmojiPlaceholder: "Emoji",
			geometryLabel: "Geometry",
			geometryDesc:
				"Determines how the type is displayed on the map and in the note panel.",
		},
		templatesModal: {
			suggestPlaceholder: "Choose a template file...",
			titleEdit: "Edit template",
			titleNew: "New note template",
			errEnterName: "Enter template name",
			errEnterPath: "Specify path to template file",
			nameLabel: "Name",
			nameDesc: "Friendly display name (e.g. Travel - cafe).",
			namePlaceholder: "Travel - cafe",
			fileLabel: "Template file",
			fileDesc: "Path to Markdown file in the vault.",
			filePlaceholder: (folder) => `${folder}/Travel - cafe.md`,
			chooseFileBtn: "Choose file",
			fileMissingWarning: "File not found in vault",
			suitableForLabel: "Applicable types",
			suitableForDesc:
				"Select one or more place, city, or country types from registry.",
			defaultForLabel: "Default for type",
			defaultForDesc:
				"One template per type. Selecting replaces previous default template.",
			defaultOwnerTooltip: (ownerName) =>
				`Current default: ${ownerName} (will be replaced)`,
		},
		typesSection: {
			heading: "Types",
			desc: (typeField, classField) =>
				`Unified type registry for "${typeField}" and "${classField}" in YAML. Points can use an emoji or color (otherwise status color).`,
			resetColorTooltip: "Reset color (use status color)",
			setColorTooltip: "Set point color for type",
			colorBtnText: "Color",
			namePlaceholder: "Type name",
			builtinGeometryTooltip: "Built-in type geometry is fixed",
			moveUpTooltip: "Up",
			moveDownTooltip: "Down",
			deleteTooltip: "Remove from registry",
			deleteConfirmTitle: (label) => `Delete type "${label}"?`,
			deleteConfirmMessage: (label) =>
				`Removing "${label}" does NOT modify existing notes — only removes it from registry settings. Notes with this type will continue rendering on the map as regular points.`,
			addNamePlaceholder: "New type (e.g. cafe)",
		},
		statusesSection: {
			heading: "Statuses",
			desc: "Top-to-bottom order sets priority (higher status overrides lower). Value in YAML frontmatter is the status name.",
			automaticTooltip: "Automatic status (computed by body length threshold)",
			defaultBuiltinTooltip: "Built-in default status (for unmarked items)",
			autoBadge: "auto",
			namePlaceholder: "Status name",
			moveUpTooltip: "Up (higher priority)",
			moveDownTooltip: "Down (lower priority)",
			deleteTooltip: "Remove from registry",
			deleteConfirmTitle: (label) => `Delete status "${label}"?`,
			deleteConfirmMessage: (label) =>
				`Removing "${label}" does NOT modify existing notes — only removes it from registry settings. Notes with this status will display as "none" on the map.`,
			addNamePlaceholder: "New status (e.g. booked)",
			describedThresholdName: "Character threshold for \"described\"",
			describedThresholdDesc:
				"Minimum note body length (excluding YAML frontmatter) to be considered described.",
		},
		mapSection: {
			heading: "Map & cache",
			emojiMarkersName: "Show emojis instead of dots",
			emojiMarkersDesc:
				"When enabled, types with an emoji render as an emoji in a status-colored frame instead of a circle dot.",
			maskOpacityName: "Mask opacity",
			maskOpacityDesc: "Dimming of surrounding areas on the \"Note map\" panel.",
			tileUrlName: "Tile URL",
			tileUrlDesc: "OpenFreeMap vector tiles source (TileJSON).",
			geocoderUrlName: "Geocoder URL",
			geocoderUrlDesc:
				"Nominatim API base URL (default public Nominatim). Public Nominatim is intended for light interactive use only (max 1 req/s, cached locally); set a self-hosted Nominatim URL for heavier use.",
			placeLabelsName: "Place labels",
			placeLabelsDesc: "Show place labels on the map when zoomed in.",
			highlightLabelsName: "Highlight colored country & city labels",
			highlightLabelsDesc:
				"When a country or city has a status fill color, display its map label in white.",
			cacheName: "Cache",
			cacheDesc: "Clear saved geocoding and city boundary cache.",
			clearCacheBtn: "Clear cache",
		},
		foldersSection: {
			heading: "Folders",
			travelRootName: "Travel root folder",
			travelRootDesc: (defaultFolder) =>
				`Vault folder containing country, city and place notes (default "${defaultFolder}").`,
			photoFolderName: "Photos folder",
			photoFolderDesc: (defaultFolder) =>
				`Vault folder where gallery photos and attachments are stored by default (default "${defaultFolder}").`,
		},
		templatesSection: {
			heading: "Templates",
			folderName: "Templates folder",
			folderDesc: (filename) =>
				`Vault folder where "${filename}" template is created.`,
			defaultTemplateName: "Default template",
			defaultTemplateDesc: (filename) =>
				`Creates "${filename}" in the templates folder; never overwrites an existing file.`,
			createDefaultTemplateBtn: "Create default template",
			noteTemplatesHeading: "Note templates",
			noteTemplatesDesc: (templateFolder, filename) =>
				`Templates per type. If none match, "${templateFolder}/${filename}" (or built-in template) is used.`,
			emptyList: "No templates added yet — default template is used.",
			missingBadge: "File not found",
			missingPathFallback: "(path not specified)",
			noTypesSelected: "No types selected",
			defaultTagSuffix: "(default)",
		},
		metadataMenuSection: {
			heading: "Metadata Menu sync",
			enableName: "Enable synchronization",
			enableDesc: (typeField, statusField) =>
				`Automatically add new types and statuses (from "+" or settings) to "${typeField}" and "${statusField}" fields of the Metadata Menu fileClass.`,
			classNameLabel: "FileClass name",
			classNameDesc: (defaultName) =>
				`Class note name inside Metadata Menu class folder (default "${defaultName}", .md optional).`,
			createClassName: "Create fileClass",
			createClassDesc: (typeField, statusField) =>
				`Creates a Metadata Menu fileClass with "${typeField}" and "${statusField}" dropdowns filled from your types and statuses, applied to the travel folder. Never overwrites an existing file.`,
			createClassBtn: "Create fileClass",
			missingFileLine: (expectedPath) =>
				`FileClass "${expectedPath}" not found. Use "Create fileClass" above to create it.`,
			pluginDisabledLine: "Metadata Menu plugin is currently disabled in Obsidian.",
			manualCreateLine: (expectedPath, classFolder, typeField, statusField) =>
				`Create manually: run command "Metadata Menu: Create a new fileClass" or create note "${expectedPath}" in folder "${classFolder}" and add "${typeField}" and "${statusField}" Select fields with ValuesList source in YAML frontmatter.`,
			unrecognizedFormatLine: (filePath, typeField, statusField) =>
				`Found fileClass "${filePath}", but structure of "${typeField}" / "${statusField}" (Select + ValuesList) is not recognized.`,
			noWritesNoticeLine: "This file will not be modified when adding options.",
			fileFoundLine: (filePath) => `FileClass found: "${filePath}".`,
			fieldsReadyLine: (typeField, statusField) =>
				`Fields "${typeField}" and "${statusField}" are ready. Before the first write, a backup is saved in plugin backups/ folder.`,
			partialFieldsLine: (presentField, missingField) =>
				`Only field "${presentField}" was recognized; field "${missingField}" (Select + ValuesList) was not found.`,
			pluginDisabledSyncSkipped:
				"Metadata Menu plugin is currently disabled in Obsidian — sync is paused.",
			syncDisabledHint: "Sync is disabled (turn on the toggle above to enable).",
		},
	},
};

const RU_MESSAGES: TranslationTable = {
	common: {
		cancel: "Отмена",
		confirm: "Подтвердить",
		create: "Создать",
		save: "Сохранить",
		add: "Добавить",
		delete: "Удалить",
		edit: "Исправить",
		open: "Открыть",
		search: "Искать",
		paste: "Вставить",
		reset: "Сброс",
		country: "Страна",
		city: "Город",
		place: "Место",
		newNote: "Новая заметка",
		typeLabel: "Тип",
		statusLabel: "Статус",
		other: "Остальные",
		noStatus: "Без статуса",
		builtIn: "встроенный",
		emoji: "Эмодзи",
		color: "Цвет",
	},
	commands: {
		openWorldMap: "Открыть карту мира",
		openNoteMap: "Открыть карту заметки",
		bindToMap: "Привязать к карте",
		bindActiveToMap: "Привязать активную заметку к карте",
		markVisited: "Отметить посещённым",
		addToWishlist: "Добавить в желаемое",
		clearStatus: "Снять статус",
	},
	statusBar: {
		ariaLabel: "Travel Atlas: быстрые действия",
		unbound: "Атлас: не привязана",
		onMap: "Атлас: на карте",
		withStatus: (statusLower) => `Атлас: ${statusLower}`,
		bindNote: (fileName) => `Привязать «${fileName}» к карте...`,
		pickPointOnMap: "Выбрать точку на карте",
	},
	views: {
		worldMapTitle: "Карта мира",
		noteMapTitle: "Карта заметки",
		filtersCollapsed: "Фильтры ▸",
		filtersExpanded: "Фильтры ▾",
		layerCountries: "Страны",
		layerCities: "Города",
		layerPlaces: "Места",
		addTypeTooltip: "Добавить тип",
		addStatusTooltip: "Добавить статус",
		pickBannerText: (fileName) =>
			`Выберите точку на карте для «${fileName}» (кликните по карте)`,
		hoverGoogleMaps: "Google Карты (ПКМ — открыть)",
		stubTitle: "Заметка не привязана",
		stubDesc: "У активной заметки нет типа или геокоординат в шапке.",
		stubBindBtn: "Привязать к карте",
		stubGmapsBtn: "Взять координаты из Google Карты",
		actionNoteStatus: "Статус заметки",
		markerSizeLabel: "Размер значков",
		markerSizeAllOption: "Все",
		markerSizeTypeAria: "Тип значка",
		markerSizeStatusAria: "Статус значка",
		markerSizeSliderAria: "Масштаб значков",
		markerSizeAdd: "Добавить",
		markerSizeDeleteTooltip: "Удалить правило",
	},
	menu: {
		openNote: "Открыть заметку",
		openNoteMap: "Открыть карту заметки",
		openWorldMap: "Открыть карту мира",
		bindToMap: "Привязать к карте...",
		openGoogleMaps: "Открыть в Google Картах",
		clearStatus: "Снять статус",
		goToCity: (name) => `Перейти к городу «${name}»`,
		goToCountry: (name) => `Перейти к стране «${name}»`,
		createNoteNamed: (title) => `Создать заметку «${title}»...`,
		createPlaceHere: "Создать заметку по координатам (место)...",
		createCityNote: (name) => `Создать заметку города «${name}»...`,
		bindCityNote: (name) => `Привязать заметку к городу «${name}»...`,
		createCityHere: "Создать заметку города здесь...",
		createCountryNote: (name) => `Создать заметку страны «${name}»...`,
		bindCountryNote: (name) => `Привязать заметку к стране «${name}»...`,
		createTargetNoteCountry: (name) => `Создать заметку «${name}»`,
		createTargetNoteCity: (city, country) =>
			country ? `Создать заметку «${city}» (${country})` : `Создать заметку «${city}»`,
		chooseNotePlaceholder: (label) => `Выберите заметку для «${label}»…`,
	},
	notices: {
		statusSet: (label) => `Статус: ${label}`,
		statusCleared: "Статус снят",
		statusUpdateFailed: (msg) => `Не удалось обновить статус: ${msg}`,
		typeSet: (label) => `Тип: ${label}`,
		typeUpdateFailed: (msg) => `Не удалось обновить тип: ${msg}`,
		openNoteToBind: "Сначала откройте заметку для привязки к карте",
		openMarkdownFirst: "Сначала откройте заметку Markdown",
		worldMapOpenFailed: "Не удалось открыть вкладку карты мира",
		pickCancelled: "Выбор точки на карте отменён",
		coordsSaved: (fileName, lat, lon) =>
			`Координаты записаны для «${fileName}»: ${lat.toFixed(5)}, ${lon.toFixed(5)}`,
		coordsSaveFailed: (msg) => `Не удалось сохранить координаты: ${msg}`,
		coordsFromGmapsSuccess: "Координаты извлечены из ссылки Google Карт",
		noteCreated: (title) => `Создана заметка «${title}»`,
		notePathOccupiedByFolder: (path) =>
			`Не удалось создать заметку: путь «${path}» занят папкой`,
		noteBound: (target, file) => `Объект «${target}» привязан к «${file}»`,
		noteBindFailed: (msg) => `Не удалось привязать заметку: ${msg}`,
		metadataMenuUnrecognized:
			"Не удалось обновить класс Metadata Menu, добавьте значение вручную",
		osmNoTitle: "OpenStreetMap не вернул названия для этой точки",
		osmLookupFailed: (msg) => `Не удалось определить по OSM: ${msg}`,
		typeCreated: (label) => `Создан тип «${label}»`,
		statusCreated: (label) => `Создан статус «${label}»`,
		cacheAlreadyEmpty: "Кэш уже пуст",
		cacheCleared: (removedCount) => `Кэш очищен (удалено записей: ${removedCount})`,
		templateCreateFailedNoop: "Не удалось создать шаблон",
		templateCreated: (path) => `Шаблон создан: ${path}`,
		languageChanged:
			"Язык изменён. Перезапустите Obsidian (или выключите и включите Travel Atlas), чтобы обновить команды и открытые карты.",
		metadataMenuClassCreated: (path) => `Класс Metadata Menu создан: ${path}`,
		metadataMenuClassExists: (path) => `Класс Metadata Menu уже существует: ${path}`,
		metadataMenuNotEnabled: "Сначала установите и включите плагин Metadata Menu.",
		templateAlreadyExists: (path) => `Шаблон уже существует: ${path}`,
		templateCreateFailed: (msg) => `Не удалось создать шаблон: ${msg}`,
		typeNameEmpty: "Название типа не может быть пустым",
		typeAlreadyExists: (label) => `Тип «${label}» уже существует в реестре`,
		statusNameEmpty: "Название статуса не может быть пустым",
		statusReserved: (label) => `Название «${label}» зарезервировано`,
		statusAlreadyExists: (label) => `Статус «${label}» уже существует в реестре`,
	},
	bindModal: {
		title: "Привязать к карте",
		searchPlaceholder: "Название места, города или страны",
		pastePlaceholder: "Вставить «48.2085, 16.3731» или ссылку Google Maps",
		pickOnMap: "Выбрать на карте",
		gmapsFieldLabel: (fieldKey) => `Ссылка на Google Карты (поле ${fieldKey})`,
		gmapsPlaceholder: "https://maps.app.goo.gl/... или ссылка Google Maps",
		saveLink: "Сохранить ссылку",
		typeName: "Тип объекта",
		typeDesc: (fieldKey) =>
			`Запишется в поле «${fieldKey}» шапки заметки (label из реестра).`,
		statusName: "Статус",
		statusDesc: (fieldKey) =>
			`Запишется в поле «${fieldKey}» шапки заметки (label из реестра).`,
		enterSearchPrompt: "Введите поисковый запрос и нажмите «Искать».",
		linkRemovedMsg: "Ссылка удалена из шапки",
		linkRemovedNotice: "Ссылка на Google Карты удалена",
		linkSaveFailed: (msg) => `Не удалось сохранить ссылку: ${msg}`,
		invalidHttpUrl: "Введите корректную ссылку, начинающуюся с http:// или https://",
		savingLinkExtracting: "Сохраняем ссылку и извлекаем координаты…",
		linkAndCoordsSavedNotice: "Ссылка на Google Карты и координаты сохранены",
		linkSavedNoCoordsMsg:
			"Ссылка сохранена (координаты не распознаны — задайте точку отдельно)",
		linkSavedNotice: "Ссылка на Google Карты сохранена",
		linkSavedMsg: "Ссылка на Google Карты сохранена",
		parsingInput: "Разбираем координаты или ссылку…",
		loadingCityOutline: "Загружаем контур города…",
		coordsWrittenMsg: (lat, lon) =>
			`Координаты записаны: ${lat.toFixed(5)}, ${lon.toFixed(5)}`,
		searchingNominatim: "Поиск в Nominatim…",
		searchError: (msg) => `Ошибка поиска: ${msg}`,
		noCandidatesFound: "Кандидаты не найдены. Попробуйте изменить запрос.",
		boundToMapNotice: (name) => `Привязано к карте: ${name}`,
		frontmatterUpdateFailed: (msg) => `Не удалось обновить шапку заметки: ${msg}`,
	},
	createModal: {
		titleCountry: "Создать заметку страны",
		titleCity: "Создать заметку города",
		titlePlace: "Создать заметку",
		countryMeta: (name, iso) => `Страна: ${name}${iso ? ` (${iso})` : ""}`,
		coordsMeta: (lat, lon) => `Координаты: ${lat.toFixed(5)}, ${lon.toFixed(5)}`,
		templateDefaultSuffix: (name) => `${name} (по умолчанию)`,
		templateSingleInfo: (name, path) => `Шаблон: ${name} (${path})`,
		templateC1Info: (path) => `Шаблон по умолчанию: ${path}`,
		templateBuiltinInfo: "Шаблон: встроенный (по умолчанию)",
		invalidFilePathShort: "Укажите корректный путь файла (.md)",
		fileAlreadyExists: (path) => `Файл «${path}» уже существует`,
		folderMissingWillConfirm: (folder) =>
			`Папки «${folder}» нет — спросим подтверждение на создание`,
		folderExists: (folder) => `Папка «${folder}» существует`,
		vaultRootFolder: "Корневая папка хранилища",
		confirmCreateFolderTitle: "Создать папку?",
		confirmCreateFolderMsg: (folder, notePath) =>
			`Папки «${folder}» нет в хранилище. Создать её для заметки «${notePath}»?`,
		confirmCreateFolderBtn: "Создать папку",
		nameLabel: "Название",
		nameDesc: "Подставляется в путь файла и переменную {{title}} шаблона.",
		namePlaceholderCity: "Например: Грац",
		namePlaceholderCountry: "Например: Хорватия",
		namePlaceholderPoint: "Например: Перевал Селла",
		fromOsmBtn: "Из OSM",
		fromOsmTooltip: "Определить название объекта по координатам через OpenStreetMap",
		searchingShort: "Поиск…",
		typeLabel: "Тип (тема)",
		typeDesc: (fieldKey) =>
			`Запишется в поле «${fieldKey}» и определит подходящие шаблоны.`,
		templateLabel: "Шаблон",
		templateDesc: "Подходящие шаблоны для выбранного типа.",
		pathLabel: "Путь файла",
		pathDesc: "Предпросмотр пути новой заметки (можно редактировать).",
	},
	errors: {
		templatePathOccupied: (path) =>
			`Не удалось создать шаблон: путь «${path}» занят папкой`,
		pathOccupiedByFile: (path) => `Путь «${path}» занят файлом`,
		enterValidFilePath: "Укажите корректный путь файла",
		enterNoteTitle: "Введите название заметки",
		pathAlreadyExists: (path) => `Файл или папка «${path}» уже существует`,
		fileAlreadyExists: (path) => `Файл «${path}» уже существует`,
		folderNotConfirmed: (folder) =>
			`Папка «${folder}» не существует (создание не подтверждено)`,
		shortUrlExpandFailed: (reason) =>
			`Не удалось раскрыть короткую ссылку (${reason}). Откройте ссылку в браузере и вставьте длинный URL Google Maps или координаты.`,
		shortUrlHttpError: (status) =>
			`Короткая ссылка вернула HTTP ${status}. Откройте её в браузере и вставьте длинную ссылку Google Maps или координаты.`,
		shortUrlNoCoords:
			"Не удалось извлечь координаты из короткой ссылки maps.app.goo.gl. Откройте ссылку в браузере и вставьте полную ссылку Google Maps или координаты «48.2085, 16.3731».",
		pasteCoordsOrLink:
			"Вставьте координаты (например «48.2085, 16.3731») или ссылку Google Maps.",
		noCoordsInLink:
			"В этой ссылке не найдены координаты (@lat,lng или !3dLAT!4dLON). Скопируйте полную ссылку на место или координаты.",
		unrecognizedCoords:
			"Не удалось распознать координаты. Введите «48.2085, 16.3731» или ссылку Google Maps.",
		enterTypeName: "Введите название типа",
		typeIsBuiltin: (label) => `Тип «${label}» является встроенным`,
		typeDuplicate: (label) => `Тип «${label}» уже существует`,
		enterStatusName: "Введите название статуса",
		statusDuplicateOrReserved: (label) =>
			`Статус «${label}» уже существует или зарезервирован`,
		nominatimInvalidResponse: "Некорректный ответ Nominatim: ожидался массив",
	},
	noteTemplate: {
		photosHeading: "Фотки",
		storyHeading: "История",
	},
	settings: {
		title: "Travel Atlas",
		language: {
			name: "Язык",
			desc: "Язык интерфейса плагина, шаблона по умолчанию и полей заметок (тип, статус…). Заметки с полями на любом из языков продолжают работать.",
		},
		geometryOptions: {
			point: "Точка (point)",
			city: "Город (city)",
			country: "Страна (country)",
		},
		geometryShort: {
			point: "Точка",
			city: "Город",
			country: "Страна",
		},
		quickCreate: {
			titleType: "Новый тип",
			titleStatus: "Новый статус",
			nameLabel: "Название",
			nameDesc: "Обязательное уникальное значение (записывается в YAML-шапку).",
			placeholderType: "Например: кафе",
			placeholderStatus: "Например: ЖДУ ДРУГА",
			markerLabel: "Эмодзи или цвет",
			markerDescType:
				"Выберите цвет (случайный из палитры по умолчанию) или укажите смайлик.",
			markerDescStatus:
				"Выберите цвет (случайный из палитры по умолчанию) и/или укажите смайлик.",
			markerEmojiPlaceholder: "Эмодзи",
			geometryLabel: "Геометрия",
			geometryDesc:
				"Определяет, как тип отображается на карте и в панели заметки.",
		},
		templatesModal: {
			suggestPlaceholder: "Выберите файл шаблона...",
			titleEdit: "Исправить шаблон",
			titleNew: "Новый шаблон заметки",
			errEnterName: "Введите название шаблона",
			errEnterPath: "Укажите путь к файлу шаблона",
			nameLabel: "Название",
			nameDesc: "Удобное отображаемое имя записи (например: Путешествие - кафе).",
			namePlaceholder: "Путешествие - кафе",
			fileLabel: "Файл шаблона",
			fileDesc: "Путь к Markdown-файлу в хранилище.",
			filePlaceholder: (folder) => `${folder}/Путешествие - кафе.md`,
			chooseFileBtn: "Выбрать файл",
			fileMissingWarning: "Файл не найден в хранилище",
			suitableForLabel: "Для каких типов подходит",
			suitableForDesc:
				"Выберите один или несколько типов мест, городов или стран из реестра.",
			defaultForLabel: "По умолчанию для типа",
			defaultForDesc:
				"По одному шаблону на тип. При выборе заменит предыдущий шаблон по умолчанию.",
			defaultOwnerTooltip: (ownerName) =>
				`Сейчас по умолчанию: ${ownerName} (будет заменено)`,
		},
		typesSection: {
			heading: "Типы",
			desc: (typeField, classField) =>
				`Единый реестр типов для полей «${typeField}» и «${classField}» в YAML. Для точек можно задать смайлик или цвет (иначе — цвет статуса).`,
			resetColorTooltip: "Сбросить цвет (использовать цвет статуса)",
			setColorTooltip: "Задать цвет точки для типа",
			colorBtnText: "Цвет",
			namePlaceholder: "Название типа",
			builtinGeometryTooltip: "Геометрия встроенного типа фиксирована",
			moveUpTooltip: "Выше",
			moveDownTooltip: "Ниже",
			deleteTooltip: "Удалить из реестра",
			deleteConfirmTitle: (label) => `Удалить тип «${label}»?`,
			deleteConfirmMessage: (label) =>
				`Удаление значения «${label}» НЕ меняет заметки — удалится только запись из реестра настроек. Заметки с этим типом продолжат отображаться на карте как обычная точка.`,
			addNamePlaceholder: "Новый тип (напр. кафе)",
		},
		statusesSection: {
			heading: "Статусы",
			desc: "Порядок сверху вниз задаёт приоритет (более высокий статус перекрывает нижний). Значение в YAML-шапке — это название статуса.",
			automaticTooltip: "Автоматический статус (вычисляется по порогу символов)",
			defaultBuiltinTooltip: "Встроенный статус по умолчанию (для неразмеченных объектов)",
			autoBadge: "авто",
			namePlaceholder: "Название статуса",
			moveUpTooltip: "Выше (повысить приоритет)",
			moveDownTooltip: "Ниже (понизить приоритет)",
			deleteTooltip: "Удалить из реестра",
			deleteConfirmTitle: (label) => `Удалить статус «${label}»?`,
			deleteConfirmMessage: (label) =>
				`Удаление значения «${label}» НЕ меняет заметки — удалится только запись из реестра настроек. Заметки с этим статусом будут отображаться на карте как «нет».`,
			addNamePlaceholder: "Новый статус (напр. бронь)",
			describedThresholdName: "Порог символов для «описал»",
			describedThresholdDesc:
				"Минимальная длина текста заметки (без YAML-шапки), чтобы она считалась описанной.",
		},
		mapSection: {
			heading: "Карта и кэш",
			emojiMarkersName: "Показывать смайлики вместо точек",
			emojiMarkersDesc:
				"Если включено, для типов с указанным смайликом вместо круглой точки на карте рисуется смайлик в цветной рамке статуса.",
			maskOpacityName: "Непрозрачность маски",
			maskOpacityDesc: "Затемнение соседних территорий на панели «Карта заметки».",
			tileUrlName: "URL тайлов",
			tileUrlDesc: "Источник векторных тайлов OpenFreeMap (TileJSON).",
			geocoderUrlName: "Адрес геокодера",
			geocoderUrlDesc:
				"Базовый URL API Nominatim (по умолчанию публичный Nominatim). Публичный Nominatim предназначен только для лёгкого использования (не чаще 1 запроса/сек, с локальным кэшем); при активной нагрузке укажите собственный сервер.",
			placeLabelsName: "Подписи мест",
			placeLabelsDesc: "Показывать названия мест на карте при приближении.",
			highlightLabelsName: "Подсвечивать названия цветных стран и городов",
			highlightLabelsDesc:
				"Если страна или город выделены цветом статуса, их название на карте отображается белым.",
			cacheName: "Кэш",
			cacheDesc: "Очистить сохранённый кэш геокодинга и границ городов.",
			clearCacheBtn: "Очистить кэш",
		},
		foldersSection: {
			heading: "Папки",
			travelRootName: "Корневая папка путешествий",
			travelRootDesc: (defaultFolder) =>
				`Папка хранилища с заметками стран, городов и мест (по умолчанию «${defaultFolder}»).`,
			photoFolderName: "Папка с фото",
			photoFolderDesc: (defaultFolder) =>
				`Папка хранилища, в которой по умолчанию хранятся фото и вложения галереи (по умолчанию «${defaultFolder}»).`,
		},
		templatesSection: {
			heading: "Шаблоны",
			folderName: "Папка шаблонов",
			folderDesc: (filename) =>
				`Папка хранилища, где создаётся шаблон «${filename}».`,
			defaultTemplateName: "Шаблон по умолчанию",
			defaultTemplateDesc: (filename) =>
				`Создаёт «${filename}» в папке шаблонов; существующий файл не перезаписывается.`,
			createDefaultTemplateBtn: "Создать шаблон по умолчанию",
			noteTemplatesHeading: "Шаблоны заметок",
			noteTemplatesDesc: (templateFolder, filename) =>
				`Список шаблонов по типам. Если подходящих шаблонов нет — используется «${templateFolder}/${filename}» (или встроенный шаблон).`,
			emptyList: "Шаблоны пока не добавлены — используется шаблон по умолчанию.",
			missingBadge: "Файл не найден",
			missingPathFallback: "(путь не указан)",
			noTypesSelected: "Типы не выбраны",
			defaultTagSuffix: "(по умолчанию)",
		},
		metadataMenuSection: {
			heading: "Синхронизация с Metadata Menu",
			enableName: "Включить синхронизацию",
			enableDesc: (typeField, statusField) =>
				`Автоматически добавлять новые типы и статусы (из «+» или настроек) в поля «${typeField}» и «${statusField}» класса файла Metadata Menu.`,
			classNameLabel: "Имя класса файла",
			classNameDesc: (defaultName) =>
				`Название заметки класса в папке Metadata Menu (по умолчанию «${defaultName}», .md указывать не нужно).`,
			createClassName: "Создать класс",
			createClassDesc: (typeField, statusField) =>
				`Создаёт класс Metadata Menu с выпадающими списками «${typeField}» и «${statusField}» из ваших типов и статусов и привязывает его к папке путешествий. Существующий файл не перезаписывается.`,
			createClassBtn: "Создать класс",
			missingFileLine: (expectedPath) =>
				`Файл класса «${expectedPath}» не найден. Создайте его кнопкой «Создать класс» выше.`,
			pluginDisabledLine: "Плагин Metadata Menu сейчас выключен в Obsidian.",
			manualCreateLine: (expectedPath, classFolder, typeField, statusField) =>
				`Как создать вручную: откройте палитру команд («Metadata Menu: Create a new fileClass») или создайте заметку «${expectedPath}» в папке «${classFolder}» и добавьте в YAML-шапку (fields) поля «${typeField}» и «${statusField}» с типом Select и источником ValuesList.`,
			unrecognizedFormatLine: (filePath, typeField, statusField) =>
				`Найден файл класса «${filePath}», но структура полей «${typeField}» / «${statusField}» (Select + ValuesList) не распознана.`,
			noWritesNoticeLine: "При добавлении значений этот файл изменяться не будет.",
			fileFoundLine: (filePath) => `Файл класса найден: «${filePath}».`,
			fieldsReadyLine: (typeField, statusField) =>
				`Поля «${typeField}» и «${statusField}» готовы. Перед первой записью копия сохраняется в папку плагина backups/.`,
			partialFieldsLine: (presentField, missingField) =>
				`Распознано только поле ${presentField}; поле ${missingField} (Select + ValuesList) не найдено.`,
			pluginDisabledSyncSkipped:
				"Плагин Metadata Menu сейчас выключен в Obsidian — синхронизация не выполняется.",
			syncDisabledHint:
				"Синхронизация выключена (включите переключатель выше при необходимости).",
		},
	},
};

export const I18N_MESSAGES: Record<UiLocale, TranslationTable> = {
	en: EN_MESSAGES,
	ru: RU_MESSAGES,
};

/**
 * Возвращает словарь локализации для текущего языка Obsidian (`en` по умолчанию, `ru` при русской локали).
 */
export function tr(): TranslationTable {
	return I18N_MESSAGES[getUiLocale()];
}

export function getLocalizedGeometryOptions(): Record<TypeGeometry, string> {
	return tr().settings.geometryOptions;
}

export function getLocalizedFieldLabels(): {
	type: string;
	status: string;
	legacyClass: string;
} {
	return {
		type: YAML_FIELDS.type,
		status: YAML_FIELDS.status,
		legacyClass: YAML_FIELDS.legacyClass,
	};
}
