import { ItemView, Keymap, Menu, Notice, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import {
	type GeoJSONSource,
	Map as MapLibreMap,
	type MapGeoJSONFeature,
	type MapMouseEvent,
	type PointLike,
} from "maplibre-gl";
import { CreateNoteFromMapModal } from "./createNoteModal";
import { findCountryIdByCoordinates, normalizeLongitude } from "./countries";
import { resolveCountryId } from "./countryCodes";
import type TravelAtlasPlugin from "./main";
import {
	registerEmojiImageMissingHandler,
	syncMapEmojiImages,
} from "./mapEmojiIcons";
import {
	applyColoredLabelPaintsToMap,
	buildCitiesGeoJSON,
	buildCitiesLayerFilter,
	buildCountryEntryMap,
	buildCountryFillColorExpression,
	buildPlacesCircleFilter,
	buildPlacesEmojiFilter,
	buildPlacesGeoJSON,
	buildPlacesLayerFilter,
	buildStyle,
	createDefaultMapFilters,
	isCountryEntryVisible,
	isPlaceTypeFilterEnabled,
	isStatusFilterEnabled,
	type MapFilters,
	type MarkerSizeDraft,
	readObsidianMapColors,
} from "./mapStyle";
import {
	addGoogleMapsMenuItem,
	addStatusMenuItems,
	addTypeMenuItems,
	BindNoteFuzzyModal,
	resolveCountryFolderAndLabel,
	sanitizePathSegment,
	type UnboundMapTarget,
} from "./noteActions";
import {
	type EffectiveStatus,
	stripOrderPrefix,
	TRAVEL_ROOT_FOLDER,
	type TravelNoteEntry,
	type TravelNoteType,
} from "./noteIndex";
import {
	createCirclePolygon,
	findParentCityEntry,
	splitGeometryAtAntimeridian,
} from "./noteMapMask";
import { loadNotePreview, type NotePreviewData } from "./notePreview";
import {
	getAllStatuses,
	getAllTypes,
	getCustomTypes,
	getStatusColor,
	getStatusDisplayLabel,
	getStatusEmoji,
	getTypeDisplayLabel,
} from "./registry";
import {
	clampMarkerSizeOffset,
	MARKER_SIZE_ALL_FILTER,
	MAX_MARKER_SIZE_OFFSET,
	MIN_MARKER_SIZE_OFFSET,
	QuickCreateRegistryModal,
	removeMarkerSizeRule,
	upsertMarkerSizeRule,
} from "./settings";
import { getUiLocale, tr } from "./i18n";

export const VIEW_TYPE_WORLD_MAP = "travel-atlas-world";

const BASEMAP_CITY_LAYERS: readonly string[] = [
	"place_city_major",
	"place_city",
	"place_town",
];
const BASEMAP_POINT_LAYERS: readonly string[] = ["place_village"];
const CITY_LABEL_HIT_PADDING_PX = 6;
const UNBOUND_CITY_HOVER_PADDING_PX = 3;
const UNBOUND_CITY_HOVER_FETCH_DELAY_MS = 300;
const UNBOUND_CITY_FALLBACK_RADIUS_KM = 3;

export interface PointPickRequest {
	file: TFile;
	fallbackType: TravelNoteType | null;
	onPick: (lat: number, lon: number) => Promise<void>;
}

const DEFAULT_CENTER: [number, number] = [10, 30];
const DEFAULT_ZOOM = 2;
const HOVER_DELAY_MS = 150;
const HOVER_OFFSET_PX = 14;
const POINT_HIT_PADDING_PX = 4;

const MAP_ATTRIBUTION = [
	'<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a>',
	'<a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>',
];

type LayerFilterKey = "showCountries" | "showCities" | "showPlaces";

const LAYER_FILTER_OPTIONS: ReadonlyArray<{ key: LayerFilterKey; getLabel: () => string }> = [
	{ key: "showCountries", getLabel: () => tr().views.layerCountries },
	{ key: "showCities", getLabel: () => tr().views.layerCities },
	{ key: "showPlaces", getLabel: () => tr().views.layerPlaces },
];

interface HoveredUnboundCityTarget {
	key: string;
	label: string;
	lat: number;
	lon: number;
	countryId: string | null;
	opacity: number;
}

interface HoveredBorderState {
	countryId: string | null;
	countryOpacity: number;
	cityPath: string | null;
	cityOpacity: number;
	unboundCity: HoveredUnboundCityTarget | null;
}

const EMPTY_HOVERED_BORDERS: HoveredBorderState = {
	countryId: null,
	countryOpacity: 0,
	cityPath: null,
	cityOpacity: 0,
	unboundCity: null,
};

/**
 * Вкладка «Карта мира» в основной области Obsidian.
 */
export class WorldMapView extends ItemView {
	navigation = false;
	private plugin: TravelAtlasPlugin;
	private map: MapLibreMap | null = null;
	private mapContainerEl: HTMLElement | null = null;
	private hoverCardEl: HTMLElement | null = null;
	private filterPanelEl: HTMLElement | null = null;
	private filterBodyEl: HTMLElement | null = null;
	private layersRowEl: HTMLElement | null = null;
	private statusesRowEl: HTMLElement | null = null;
	private sizeToggleBtnEl: HTMLButtonElement | null = null;
	private sizeBodyEl: HTMLElement | null = null;
	private sizeTypeSelectEl: HTMLSelectElement | null = null;
	private sizeStatusSelectEl: HTMLSelectElement | null = null;
	private sizeSliderEl: HTMLInputElement | null = null;
	private sizeValueEl: HTMLElement | null = null;
	private sizeAddBtnEl: HTMLButtonElement | null = null;
	private sizeRulesListEl: HTMLElement | null = null;
	private collapseBtnEl: HTMLButtonElement | null = null;
	private resetBtnEl: HTMLButtonElement | null = null;
	private layerButtons = new Map<LayerFilterKey, HTMLButtonElement>();
	private placeTypeButtons = new Map<string, HTMLButtonElement>();
	private statusButtons = new Map<
		EffectiveStatus,
		{ button: HTMLButtonElement; dot: HTMLElement }
	>();
	private filters: MapFilters;
	private filtersCollapsed = false;
	private sizeControlsExpanded = false;
	private sizeDraftTypeId = MARKER_SIZE_ALL_FILTER;
	private sizeDraftStatusId = MARKER_SIZE_ALL_FILTER;
	private sizeDraftOffset = 0;
	private sizeDraftDirty = false;
	private resizeObserver: ResizeObserver | null = null;
	private styleSyncTimer: number | null = null;
	private hoverTimer: number | null = null;
	private hoveredPath: string | null = null;
	private hoverRequestSeq = 0;
	private hoverPointer: { x: number; y: number } = { x: 0, y: 0 };
	private hoverCardVisible = false;
	private hoveredBorderState: HoveredBorderState = { ...EMPTY_HOVERED_BORDERS };
	private hoveredUnboundCityKey: string | null = null;
	private unboundCityFetchTimer: number | null = null;
	private countryEntryMap: Record<string, TravelNoteEntry> = {};
	private previewCache = new Map<string, NotePreviewData>();
	private removeCanvasLeaveListener: (() => void) | null = null;
	private pickBannerEl: HTMLElement | null = null;
	private pickBannerTextEl: HTMLElement | null = null;
	private pickRequest: PointPickRequest | null = null;
	private pickSubmitting = false;
	private removeEscapeKeyListener: (() => void) | null = null;
	private headerActionsAdded = false;

	constructor(leaf: WorkspaceLeaf, plugin: TravelAtlasPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.filters = createDefaultMapFilters(plugin.settings);
	}

	getViewType(): string {
		return VIEW_TYPE_WORLD_MAP;
	}

	getDisplayText(): string {
		return tr().views.worldMapTitle;
	}

	getIcon(): string {
		return "map";
	}

	enterPointPickMode(request: PointPickRequest): void {
		this.pickRequest = request;
		this.pickSubmitting = false;
		this.clearBorderHoverHighlight();
		this.hideHoverCard();
		this.syncPickModeUI();
		this.registerEscapeForPickMode();
	}

	exitPointPickMode(showCancelNotice = false): void {
		const hadRequest = this.pickRequest !== null;
		this.pickRequest = null;
		this.pickSubmitting = false;
		this.removeEscapeKeyListener?.();
		this.removeEscapeKeyListener = null;
		this.syncPickModeUI();
		if (showCancelNotice && hadRequest) {
			new Notice(tr().notices.pickCancelled);
		}
	}

	async onOpen(): Promise<void> {
		const pendingPick = this.pickRequest;
		this.destroyMap();
		this.pickRequest = pendingPick;

		if (!this.headerActionsAdded && typeof this.addAction === "function") {
			this.headerActionsAdded = true;
			this.addAction("compass", tr().commands.openNoteMap, () => {
				void this.plugin.activateNoteMapView();
			});
			this.addAction("map-pin", tr().commands.bindActiveToMap, () => {
				this.plugin.openBindModalForActiveNote();
			});
		}

		this.contentEl.empty();
		this.contentEl.addClass("travel-atlas-world-content");
		this.mapContainerEl = this.contentEl.createDiv({ cls: "travel-atlas-map" });
		this.buildFilterPanel();
		this.buildPickBanner();
		this.hoverCardEl = this.contentEl.createDiv({ cls: "travel-atlas-hover-card" });

		const colors = readObsidianMapColors(this.mapContainerEl);
		const entries = this.plugin.noteIndex.getEntries();
		this.rebuildCountryEntryMap(entries);
		const getPolygon = (osm: string | null | undefined) =>
			this.plugin.geocoder?.getCachedPolygon?.(osm) ?? null;

		this.map = new MapLibreMap({
			container: this.mapContainerEl,
			style: buildStyle(colors, this.plugin.settings, entries, this.filters, getPolygon),
			center: DEFAULT_CENTER,
			zoom: DEFAULT_ZOOM,
			attributionControl: {
				compact: true,
				customAttribution: MAP_ATTRIBUTION,
			},
		});
		registerEmojiImageMissingHandler(this.map);
		syncMapEmojiImages(this.map, buildPlacesGeoJSON(entries, this.plugin.settings).features);

		this.map.on("error", (event) => {
			console.error("Travel Atlas map error:", event.error);
		});

		this.registerMapInteractions(this.map);
		this.syncPickModeUI();
		if (this.pickRequest) {
			this.registerEscapeForPickMode();
		}

		window.requestAnimationFrame(() => {
			this.map?.resize();
		});

		this.registerEvent(
			this.plugin.noteIndex.on("changed", () => {
				this.invalidatePreviewCache();
				this.hideHoverCard();
				this.rebuildCountryEntryMap();
				this.syncDataWithMap();
			}),
		);

		if (typeof this.plugin.geocoder?.on === "function") {
			this.registerEvent(
				this.plugin.geocoder.on("polygons-updated", () => {
					this.syncDataWithMap();
				}),
			);
		}
		void this.plugin.geocoder?.warmupCache?.();

		this.registerEvent(
			this.plugin.events.on("settings-changed", () => {
				this.invalidatePreviewCache();
				this.clearBorderHoverHighlight();
				this.hideHoverCard();
				this.rebuildCountryEntryMap();
				this.rebuildLayerFilterButtons();
				this.rebuildStatusFilterButtons();
				this.rebuildMarkerSizeControls();
				this.updateFilterPanelUI();
				this.scheduleFullStyleSync();
			}),
		);

		this.registerEvent(
			this.app.workspace.on("css-change", () => {
				this.scheduleFullStyleSync();
			}),
		);

		this.resizeObserver = new ResizeObserver(() => {
			this.map?.resize();
		});
		this.resizeObserver.observe(this.mapContainerEl);

		if (!this.plugin.noteIndex.isInitialized()) {
			void this.plugin.noteIndex.rebuild();
		}
	}

	override onResize(): void {
		this.map?.resize();
	}

	async onClose(): Promise<void> {
		this.destroyMap();
		this.contentEl.removeClass("travel-atlas-world-content");
		this.contentEl.empty();
	}

	private buildPickBanner(): void {
		const banner = this.contentEl.createDiv({ cls: "travel-atlas-pick-banner" });
		for (const evtName of ["pointerdown", "mousedown", "click", "dblclick"] as const) {
			banner.addEventListener(evtName, (evt) => evt.stopPropagation());
		}

		this.pickBannerTextEl = banner.createSpan({ cls: "travel-atlas-pick-banner-text" });

		const cancelBtn = banner.createEl("button", {
			cls: "travel-atlas-pick-cancel",
			text: tr().common.cancel,
			attr: { type: "button" },
		});
		cancelBtn.addEventListener("click", (evt) => {
			evt.stopPropagation();
			this.exitPointPickMode(true);
		});

		this.pickBannerEl = banner;
		this.syncPickModeUI();
	}

	private syncPickModeUI(): void {
		const active = this.pickRequest !== null;
		this.mapContainerEl?.toggleClass("is-picking-point", active);
		if (this.map) {
			this.map.getCanvas().setCssProps({ cursor: active ? "crosshair" : "" });
		}
		if (this.pickBannerEl) {
			this.pickBannerEl.toggleClass("is-visible", active);
		}
		if (this.pickBannerTextEl) {
			this.pickBannerTextEl.setText(
				this.pickRequest
					? tr().views.pickBannerText(this.pickRequest.file.basename)
					: "",
			);
		}
	}

	private registerEscapeForPickMode(): void {
		this.removeEscapeKeyListener?.();
		this.removeEscapeKeyListener = null;

		if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
			return;
		}
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape" && this.pickRequest) {
				event.preventDefault();
				this.exitPointPickMode(true);
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		this.removeEscapeKeyListener = () => {
			window.removeEventListener("keydown", onKeyDown, true);
		};
	}

	private buildFilterPanel(): void {
		this.layerButtons.clear();
		this.placeTypeButtons.clear();
		this.statusButtons.clear();

		const panel = this.contentEl.createDiv({ cls: "travel-atlas-filter-panel" });
		this.filterPanelEl = panel;

		// Не передаём клики и прокрутку с панели фильтров в обработчики карты.
		for (const evtName of ["pointerdown", "mousedown", "wheel", "dblclick"] as const) {
			panel.addEventListener(evtName, (evt) => evt.stopPropagation());
		}

		const header = panel.createDiv({ cls: "travel-atlas-filter-header" });
		const collapseBtn = header.createEl("button", {
			cls: "travel-atlas-filter-toggle",
			attr: { type: "button" },
		});
		collapseBtn.addEventListener("click", () => {
			this.filtersCollapsed = !this.filtersCollapsed;
			this.updateFilterPanelUI();
		});
		this.collapseBtnEl = collapseBtn;

		const resetBtn = header.createEl("button", {
			cls: "travel-atlas-filter-reset",
			text: tr().common.reset,
			attr: { type: "button" },
		});
		resetBtn.addEventListener("click", () => {
			this.filters = createDefaultMapFilters(this.plugin.settings);
			this.updateFilterPanelUI();
			this.applyFiltersToMap();
		});
		this.resetBtnEl = resetBtn;

		const body = panel.createDiv({ cls: "travel-atlas-filter-body" });
		this.filterBodyEl = body;

		this.layersRowEl = body.createDiv({ cls: "travel-atlas-filter-row" });
		this.rebuildLayerFilterButtons();

		this.statusesRowEl = body.createDiv({ cls: "travel-atlas-filter-row" });
		this.rebuildStatusFilterButtons();

		this.buildMarkerSizeSection(body);
		this.updateFilterPanelUI();
	}

	private getActiveMarkerSizeDraft(): MarkerSizeDraft | null {
		if (!this.sizeDraftDirty) {
			return null;
		}
		return {
			typeId: this.sizeDraftTypeId,
			statusId: this.sizeDraftStatusId,
			sizeOffset: this.sizeDraftOffset,
		};
	}

	private formatMarkerSizeOffset(offset: number): string {
		if (offset > 0) {
			return `+${offset}`;
		}
		return String(offset);
	}

	private syncMarkerSizeDraftInputs(): void {
		if (this.sizeTypeSelectEl) {
			this.sizeTypeSelectEl.value = this.sizeDraftTypeId;
		}
		if (this.sizeStatusSelectEl) {
			this.sizeStatusSelectEl.value = this.sizeDraftStatusId;
		}
		if (this.sizeSliderEl) {
			this.sizeSliderEl.value = String(this.sizeDraftOffset);
		}
		if (this.sizeValueEl) {
			this.sizeValueEl.setText(this.formatMarkerSizeOffset(this.sizeDraftOffset));
		}
	}

	private syncMarkerSizesToMap(): void {
		if (!this.map) {
			return;
		}
		const placesSource = this.map.getSource<GeoJSONSource>("places");
		const citiesSource = this.map.getSource<GeoJSONSource>("cities");
		if (!placesSource || !citiesSource) {
			return;
		}
		const entries = this.plugin.noteIndex.getEntries();
		const previewDraft = this.getActiveMarkerSizeDraft();
		const placesGeoJSON = buildPlacesGeoJSON(
			entries,
			this.plugin.settings,
			previewDraft,
		);
		syncMapEmojiImages(this.map, placesGeoJSON.features);
		void placesSource.setData(placesGeoJSON);
		void citiesSource.setData(
			buildCitiesGeoJSON(
				entries,
				this.getCityPolygon,
				this.plugin.settings,
				previewDraft,
			),
		);
	}

	private async persistMarkerSizeRules(): Promise<void> {
		this.rebuildMarkerSizeRulesList();
		this.updateMarkerSizeToggleUI();
		this.syncMarkerSizesToMap();
		await this.plugin.saveSettings();
	}

	private buildMarkerSizeSection(body: HTMLElement): void {
		const views = tr().views;
		const section = body.createDiv({ cls: "travel-atlas-size-section" });

		const toggleBtn = section.createEl("button", {
			cls: "travel-atlas-size-toggle",
			attr: {
				type: "button",
				"aria-expanded": "false",
			},
		});
		toggleBtn.addEventListener("click", () => {
			this.sizeControlsExpanded = !this.sizeControlsExpanded;
			this.updateMarkerSizeToggleUI();
		});
		this.sizeToggleBtnEl = toggleBtn;

		const sizeBody = section.createDiv({ cls: "travel-atlas-size-body" });
		this.sizeBodyEl = sizeBody;

		const builderRow = sizeBody.createDiv({ cls: "travel-atlas-size-builder" });

		const typeSelect = builderRow.createEl("select", {
			cls: "travel-atlas-size-select",
			attr: { "aria-label": views.markerSizeTypeAria },
		});
		typeSelect.addEventListener("change", () => {
			this.sizeDraftTypeId = typeSelect.value || MARKER_SIZE_ALL_FILTER;
			if (this.sizeDraftDirty) {
				this.syncMarkerSizesToMap();
			}
		});
		this.sizeTypeSelectEl = typeSelect;

		const statusSelect = builderRow.createEl("select", {
			cls: "travel-atlas-size-select",
			attr: { "aria-label": views.markerSizeStatusAria },
		});
		statusSelect.addEventListener("change", () => {
			this.sizeDraftStatusId = statusSelect.value || MARKER_SIZE_ALL_FILTER;
			if (this.sizeDraftDirty) {
				this.syncMarkerSizesToMap();
			}
		});
		this.sizeStatusSelectEl = statusSelect;

		const sliderWrap = builderRow.createDiv({ cls: "travel-atlas-size-slider-wrap" });
		const slider = sliderWrap.createEl("input", {
			cls: "travel-atlas-size-slider",
			attr: {
				type: "range",
				min: String(MIN_MARKER_SIZE_OFFSET),
				max: String(MAX_MARKER_SIZE_OFFSET),
				step: "1",
				value: "0",
				"aria-label": views.markerSizeSliderAria,
			},
		});
		slider.addEventListener("input", () => {
			this.sizeDraftOffset = clampMarkerSizeOffset(Number(slider.value));
			this.sizeDraftDirty = true;
			if (this.sizeValueEl) {
				this.sizeValueEl.setText(this.formatMarkerSizeOffset(this.sizeDraftOffset));
			}
			this.syncMarkerSizesToMap();
		});
		this.sizeSliderEl = slider;

		const valueEl = sliderWrap.createSpan({
			cls: "travel-atlas-size-value",
			text: "0",
		});
		this.sizeValueEl = valueEl;

		const addBtn = builderRow.createEl("button", {
			cls: "travel-atlas-filter-pill travel-atlas-size-add-btn",
			text: views.markerSizeAdd,
			attr: { type: "button" },
		});
		addBtn.addEventListener("click", () => {
			if (
				this.sizeDraftTypeId === MARKER_SIZE_ALL_FILTER &&
				this.sizeDraftStatusId === MARKER_SIZE_ALL_FILTER &&
				this.sizeDraftOffset === 0
			) {
				this.sizeDraftDirty = false;
				this.syncMarkerSizeDraftInputs();
				this.syncMarkerSizesToMap();
				return;
			}
			this.plugin.settings.markerSizeRules = upsertMarkerSizeRule(
				this.plugin.settings.markerSizeRules,
				{
					typeId: this.sizeDraftTypeId,
					statusId: this.sizeDraftStatusId,
					sizeOffset: this.sizeDraftOffset,
				},
			);
			this.sizeDraftTypeId = MARKER_SIZE_ALL_FILTER;
			this.sizeDraftStatusId = MARKER_SIZE_ALL_FILTER;
			this.sizeDraftOffset = 0;
			this.sizeDraftDirty = false;
			this.syncMarkerSizeDraftInputs();
			void this.persistMarkerSizeRules();
		});
		this.sizeAddBtnEl = addBtn;

		this.sizeRulesListEl = sizeBody.createDiv({ cls: "travel-atlas-size-rules-list" });
		this.rebuildMarkerSizeControls();
		this.updateMarkerSizeToggleUI();
	}

	private rebuildMarkerSizeControls(): void {
		const views = tr().views;
		const settings = this.plugin.settings;

		if (this.sizeTypeSelectEl) {
			this.sizeTypeSelectEl.empty();
			this.sizeTypeSelectEl.createEl("option", {
				text: views.markerSizeAllOption,
				attr: { value: MARKER_SIZE_ALL_FILTER },
			});
			let hasDraftType = this.sizeDraftTypeId === MARKER_SIZE_ALL_FILTER;
			for (const item of getAllTypes(settings)) {
				const baseLabel = getTypeDisplayLabel(settings, item.id);
				const label = item.emoji ? `${item.emoji} ${baseLabel}` : baseLabel;
				this.sizeTypeSelectEl.createEl("option", {
					text: label,
					attr: { value: item.id },
				});
				if (item.id === this.sizeDraftTypeId) {
					hasDraftType = true;
				}
			}
			if (!hasDraftType) {
				this.sizeDraftTypeId = MARKER_SIZE_ALL_FILTER;
			}
		}

		if (this.sizeStatusSelectEl) {
			this.sizeStatusSelectEl.empty();
			this.sizeStatusSelectEl.createEl("option", {
				text: views.markerSizeAllOption,
				attr: { value: MARKER_SIZE_ALL_FILTER },
			});
			let hasDraftStatus = this.sizeDraftStatusId === MARKER_SIZE_ALL_FILTER;
			for (const item of getAllStatuses(settings)) {
				const baseLabel = getStatusDisplayLabel(item.id, settings, "filter");
				const label = item.emoji ? `${item.emoji} ${baseLabel}` : baseLabel;
				this.sizeStatusSelectEl.createEl("option", {
					text: label,
					attr: { value: item.id },
				});
				if (item.id === this.sizeDraftStatusId) {
					hasDraftStatus = true;
				}
			}
			if (!hasDraftStatus) {
				this.sizeDraftStatusId = MARKER_SIZE_ALL_FILTER;
			}
		}

		if (this.sizeAddBtnEl) {
			this.sizeAddBtnEl.setText(views.markerSizeAdd);
		}

		this.syncMarkerSizeDraftInputs();
		this.rebuildMarkerSizeRulesList();
		this.updateMarkerSizeToggleUI();
	}

	private formatMarkerRuleTypeLabel(typeId: string): string {
		const views = tr().views;
		if (typeId === MARKER_SIZE_ALL_FILTER) {
			return views.markerSizeAllOption;
		}
		const settings = this.plugin.settings;
		const matched = getAllTypes(settings).find((item) => item.id === typeId);
		const label = getTypeDisplayLabel(settings, typeId);
		return matched?.emoji ? `${matched.emoji} ${label}` : label;
	}

	private formatMarkerRuleStatusLabel(statusId: string): string {
		const views = tr().views;
		if (statusId === MARKER_SIZE_ALL_FILTER) {
			return views.markerSizeAllOption;
		}
		const settings = this.plugin.settings;
		const matched = getAllStatuses(settings).find((item) => item.id === statusId);
		const label = getStatusDisplayLabel(statusId, settings, "filter");
		return matched?.emoji ? `${matched.emoji} ${label}` : label;
	}

	private rebuildMarkerSizeRulesList(): void {
		if (!this.sizeRulesListEl) {
			return;
		}
		this.sizeRulesListEl.empty();
		const rules = this.plugin.settings.markerSizeRules ?? [];
		this.sizeRulesListEl.toggleClass("is-hidden", rules.length === 0);

		const deleteTooltip = tr().views.markerSizeDeleteTooltip;
		for (const rule of rules) {
			const row = this.sizeRulesListEl.createDiv({ cls: "travel-atlas-size-rule-row" });
			const summary = `${this.formatMarkerRuleTypeLabel(rule.typeId)} · ${this.formatMarkerRuleStatusLabel(rule.statusId)} · ${this.formatMarkerSizeOffset(rule.sizeOffset)}`;
			row.createSpan({
				cls: "travel-atlas-size-rule-label",
				text: summary,
			});

			const delBtn = row.createEl("button", {
				cls: "travel-atlas-size-delete-btn",
				text: "×",
				attr: {
					type: "button",
					title: deleteTooltip,
					"aria-label": deleteTooltip,
				},
			});
			delBtn.addEventListener("click", () => {
				this.plugin.settings.markerSizeRules = removeMarkerSizeRule(
					this.plugin.settings.markerSizeRules,
					rule.id,
				);
				void this.persistMarkerSizeRules();
			});
		}
	}

	private updateMarkerSizeToggleUI(): void {
		const count = this.plugin.settings.markerSizeRules?.length ?? 0;
		const baseLabel = tr().views.markerSizeLabel;
		const countSuffix = count > 0 ? ` (${count})` : "";
		const arrow = this.sizeControlsExpanded ? "▴" : "▾";
		if (this.sizeToggleBtnEl) {
			this.sizeToggleBtnEl.setText(`${baseLabel}${countSuffix} ${arrow}`);
			this.sizeToggleBtnEl.setAttr(
				"aria-expanded",
				this.sizeControlsExpanded ? "true" : "false",
			);
		}
		if (this.sizeBodyEl) {
			this.sizeBodyEl.toggleClass("is-collapsed", !this.sizeControlsExpanded);
		}
	}

	private rebuildLayerFilterButtons(): void {
		if (!this.layersRowEl) {
			return;
		}
		this.layersRowEl.empty();
		this.layerButtons.clear();
		this.placeTypeButtons.clear();

		for (const option of LAYER_FILTER_OPTIONS) {
			const btn = this.layersRowEl.createEl("button", {
				cls: "travel-atlas-filter-pill",
				text: option.getLabel(),
				attr: { type: "button" },
			});
			btn.addEventListener("click", () => {
				this.filters[option.key] = !this.filters[option.key];
				this.updateFilterPanelUI();
				this.applyFiltersToMap();
			});
			this.layerButtons.set(option.key, btn);
		}

		const configuredTypes = getCustomTypes(this.plugin.settings);
		const configuredIds = new Set(configuredTypes.map((item) => item.id));
		if (!this.filters.placeTypes) {
			this.filters.placeTypes = {};
		}
		for (const existingKey of Object.keys(this.filters.placeTypes)) {
			if (!configuredIds.has(existingKey)) {
				delete this.filters.placeTypes[existingKey];
			}
		}

		for (const typeCfg of configuredTypes) {
			if (this.filters.placeTypes[typeCfg.id] === undefined) {
				this.filters.placeTypes[typeCfg.id] = true;
			}
			const btn = this.layersRowEl.createEl("button", {
				cls: "travel-atlas-filter-pill",
				attr: { type: "button" },
			});
			if (typeCfg.emoji) {
				btn.createSpan({
					cls: "travel-atlas-filter-emoji",
					text: typeCfg.emoji,
				});
			} else if (typeCfg.geometry === "point" && typeCfg.color) {
				const dot = btn.createSpan({ cls: "travel-atlas-filter-dot" });
				dot.setCssProps({ "--travel-atlas-dot-color": typeCfg.color });
			}
			btn.createSpan({ text: typeCfg.label });
			btn.addEventListener("click", () => {
				const current = isPlaceTypeFilterEnabled(this.filters, typeCfg.id);
				this.filters.placeTypes[typeCfg.id] = !current;
				this.updateFilterPanelUI();
				this.applyFiltersToMap();
			});
			this.placeTypeButtons.set(typeCfg.id, btn);
		}

		const addTypeTooltip = tr().views.addTypeTooltip;
		const addTypeBtn = this.layersRowEl.createEl("button", {
			cls: "travel-atlas-filter-pill travel-atlas-filter-add-btn",
			text: "+",
			attr: {
				type: "button",
				title: addTypeTooltip,
				"aria-label": addTypeTooltip,
			},
		});
		addTypeBtn.addEventListener("click", () => {
			new QuickCreateRegistryModal(this.plugin, "type").open();
		});
	}

	private rebuildStatusFilterButtons(): void {
		if (!this.statusesRowEl) {
			return;
		}
		this.statusesRowEl.empty();
		this.statusButtons.clear();

		const options: Array<{ key: EffectiveStatus; label: string }> = getAllStatuses(
			this.plugin.settings,
		).map((item) => ({
			key: item.id,
			label: getStatusDisplayLabel(item.id, this.plugin.settings, "filter"),
		}));
		const validStatusKeys = new Set(options.map((item) => item.key));
		for (const existingKey of Object.keys(this.filters.statuses)) {
			if (!validStatusKeys.has(existingKey)) {
				delete this.filters.statuses[existingKey];
			}
		}

		for (const option of options) {
			if (this.filters.statuses[option.key] === undefined) {
				this.filters.statuses[option.key] = true;
			}
			const btn = this.statusesRowEl.createEl("button", {
				cls: "travel-atlas-filter-pill",
				attr: { type: "button" },
			});
			const dot = btn.createSpan({ cls: "travel-atlas-filter-dot" });
			btn.createSpan({ text: option.label });
			btn.addEventListener("click", () => {
				const current = isStatusFilterEnabled(this.filters, option.key);
				this.filters.statuses[option.key] = !current;
				this.updateFilterPanelUI();
				this.applyFiltersToMap();
			});
			this.statusButtons.set(option.key, { button: btn, dot });
		}

		const addStatusTooltip = tr().views.addStatusTooltip;
		const addStatusBtn = this.statusesRowEl.createEl("button", {
			cls: "travel-atlas-filter-pill travel-atlas-filter-add-btn",
			text: "+",
			attr: {
				type: "button",
				title: addStatusTooltip,
				"aria-label": addStatusTooltip,
			},
		});
		addStatusBtn.addEventListener("click", () => {
			new QuickCreateRegistryModal(this.plugin, "status").open();
		});
	}

	private hasInactiveFilters(): boolean {
		if (!this.filters.showCountries || !this.filters.showCities || !this.filters.showPlaces) {
			return true;
		}
		if (
			getCustomTypes(this.plugin.settings).some(
				(item) => !isPlaceTypeFilterEnabled(this.filters, item.id),
			)
		) {
			return true;
		}
		const knownStatuses: EffectiveStatus[] = getAllStatuses(this.plugin.settings).map(
			(item) => item.id,
		);
		return knownStatuses.some((status) => !isStatusFilterEnabled(this.filters, status));
	}

	private updateFilterPanelUI(): void {
		if (this.collapseBtnEl) {
			const views = tr().views;
			this.collapseBtnEl.setText(
				this.filtersCollapsed ? views.filtersCollapsed : views.filtersExpanded,
			);
		}
		if (this.filterBodyEl) {
			this.filterBodyEl.toggleClass("is-collapsed", this.filtersCollapsed);
		}
		if (this.resetBtnEl) {
			this.resetBtnEl.toggleClass("is-hidden", !this.hasInactiveFilters());
		}

		this.updateMarkerSizeToggleUI();
		for (const [key, btn] of this.layerButtons.entries()) {
			btn.toggleClass("is-active", this.filters[key]);
		}

		for (const [typeId, btn] of this.placeTypeButtons.entries()) {
			btn.toggleClass("is-active", isPlaceTypeFilterEnabled(this.filters, typeId));
		}

		for (const [status, entry] of this.statusButtons.entries()) {
			entry.button.toggleClass("is-active", isStatusFilterEnabled(this.filters, status));
			const statusEmoji = getStatusEmoji(status, this.plugin.settings);
			if (statusEmoji) {
				entry.dot.toggleClass("travel-atlas-filter-dot", false);
				entry.dot.toggleClass("travel-atlas-filter-emoji", true);
				entry.dot.setCssProps({ "--travel-atlas-dot-color": "" });
				entry.dot.setText(statusEmoji);
			} else {
				entry.dot.toggleClass("travel-atlas-filter-emoji", false);
				entry.dot.toggleClass("travel-atlas-filter-dot", true);
				entry.dot.setText("");
				entry.dot.setCssProps({ "--travel-atlas-dot-color": getStatusColor(status, this.plugin.settings) });
			}
		}
	}

	private applyFiltersToMap(): void {
		this.clearBorderHoverHighlight();
		this.hideHoverCard();

		if (!this.map) {
			return;
		}
		if (!this.map.getLayer("countries-fill")) {
			this.map.once("style.load", () => {
				this.applyFiltersToMap();
			});
			return;
		}

		const entries = this.plugin.noteIndex.getEntries();

		this.map.setLayoutProperty(
			"countries-fill",
			"visibility",
			this.filters.showCountries ? "visible" : "none",
		);
		this.map.setPaintProperty(
			"countries-fill",
			"fill-color",
			buildCountryFillColorExpression(this.plugin.settings, entries, this.filters),
		);

		const citiesFilter = buildCitiesLayerFilter(this.filters, this.plugin.settings);
		const citiesVisibility = citiesFilter ? "visible" : "none";
		this.map.setLayoutProperty("cities-fill", "visibility", citiesVisibility);
		this.map.setLayoutProperty("cities-line", "visibility", citiesVisibility);
		this.map.setFilter("cities-fill", citiesFilter);
		this.map.setFilter("cities-line", citiesFilter);

		const placesFilter = buildPlacesLayerFilter(this.filters, this.plugin.settings);
		const placesCircleFilter = buildPlacesCircleFilter(
			placesFilter,
			this.filters,
			this.plugin.settings,
		);
		const placesEmojiFilter = buildPlacesEmojiFilter(
			placesFilter,
			this.filters,
			this.plugin.settings,
		);

		this.map.setLayoutProperty(
			"places-circle",
			"visibility",
			placesCircleFilter ? "visible" : "none",
		);
		this.map.setFilter("places-circle", placesCircleFilter);
		if (this.map.getLayer("places-emoji")) {
			this.map.setLayoutProperty(
				"places-emoji",
				"visibility",
				placesEmojiFilter ? "visible" : "none",
			);
			this.map.setFilter("places-emoji", placesEmojiFilter);
		}
		this.map.setLayoutProperty(
			"places-label",
			"visibility",
			placesFilter && this.plugin.settings.showPlaceLabels ? "visible" : "none",
		);
		this.map.setFilter("places-label", placesFilter);

		if (this.mapContainerEl) {
			const colors = readObsidianMapColors(this.mapContainerEl);
			applyColoredLabelPaintsToMap(
				this.map,
				colors,
				this.plugin.settings,
				entries,
				this.filters,
				this.getCityPolygon,
			);
		}
	}

	private rebuildCountryEntryMap(
		entries: readonly TravelNoteEntry[] = this.plugin.noteIndex.getEntries(),
	): void {
		this.countryEntryMap = buildCountryEntryMap(entries, this.plugin.settings);
	}

	private invalidatePreviewCache(): void {
		this.previewCache.clear();
		this.hoverRequestSeq += 1;
	}

	private registerMapInteractions(map: MapLibreMap): void {
		map.on("mousemove", (event) => {
			this.handleMapMouseMove(event);
		});
		map.on("mouseout", () => {
			map.getCanvas().setCssProps({ cursor: this.pickRequest ? "crosshair" : "" });
			this.clearBorderHoverHighlight();
			this.hideHoverCard();
		});

		const canvas = map.getCanvas();
		const onCanvasLeave = () => {
			canvas.setCssProps({ cursor: this.pickRequest ? "crosshair" : "" });
			this.clearBorderHoverHighlight();
			this.hideHoverCard();
		};
		canvas.addEventListener("mouseleave", onCanvasLeave);
		this.removeCanvasLeaveListener = () => {
			canvas.removeEventListener("mouseleave", onCanvasLeave);
		};

		map.on("dragstart", () => {
			canvas.setCssProps({ cursor: this.pickRequest ? "crosshair" : "" });
			this.clearBorderHoverHighlight();
			this.hideHoverCard();
		});
		map.on("zoomstart", () => {
			this.hideHoverCard();
		});
		map.on("movestart", () => {
			this.hideHoverCard();
		});
		map.on("click", (event) => {
			this.handleMapClick(event);
		});
		map.on("contextmenu", (event) => {
			this.handleMapContextMenu(event);
		});
	}

	private resolveCountryIdForEntryOrPoint(
		entry: TravelNoteEntry | null,
		parentCity: TravelNoteEntry | null,
		point: { x: number; y: number },
		lngLat: { lat: number; lng: number },
	): string | null {
		return (
			resolveCountryId(entry?.countryIso) ??
			(parentCity ? resolveCountryId(parentCity.countryIso) : null) ??
			(entry?.coordinates
				? findCountryIdByCoordinates(entry.coordinates[0], entry.coordinates[1])
				: null) ??
			(parentCity?.coordinates
				? findCountryIdByCoordinates(
						parentCity.coordinates[0],
						parentCity.coordinates[1],
					)
				: null) ??
			this.findCountryIdAt(point, lngLat.lat, lngLat.lng)
		);
	}

	private resolveBorderHoverTarget(
		event: MapMouseEvent,
		interactiveEntry: TravelNoteEntry | null,
	): HoveredBorderState {
		if (interactiveEntry && interactiveEntry.geometry !== "country") {
			if (interactiveEntry.geometry === "city") {
				const countryId = this.resolveCountryIdForEntryOrPoint(
					interactiveEntry,
					null,
					event.point,
					event.lngLat,
				);
				return {
					countryId,
					countryOpacity: countryId ? 0.44 : 0,
					cityPath: interactiveEntry.path,
					cityOpacity: 0.96,
					unboundCity: null,
				};
			}

			const entries = this.plugin.noteIndex.getEntries();
			const parentCity = findParentCityEntry(interactiveEntry, entries, this.getCityPolygon);
			const hasCityGeometry = Boolean(
				parentCity &&
					(parentCity.coordinates ||
						(parentCity.osm && this.getCityPolygon(parentCity.osm))),
			);
			const countryId = this.resolveCountryIdForEntryOrPoint(
				interactiveEntry,
				parentCity,
				event.point,
				event.lngLat,
			);
			return {
				countryId,
				countryOpacity: countryId ? (hasCityGeometry ? 0.4 : 0.78) : 0,
				cityPath: hasCityGeometry ? parentCity!.path : null,
				cityOpacity: hasCityGeometry ? 0.88 : 0,
				unboundCity: null,
			};
		}

		const basemapCity = this.findBasemapCityTarget(
			event.point,
			event.lngLat,
			UNBOUND_CITY_HOVER_PADDING_PX,
		);
		if (basemapCity) {
			if (basemapCity.existingEntry) {
				const existingCity = basemapCity.existingEntry;
				const countryId = basemapCity.target.countryId;
				return {
					countryId,
					countryOpacity: countryId ? 0.44 : 0,
					cityPath: existingCity.path,
					cityOpacity: 0.96,
					unboundCity: null,
				};
			}

			const { label, lat, lon, countryId } = basemapCity.target;
			const key = `${countryId ?? ""}|${label.trim().toLowerCase()}|${lat.toFixed(1)}|${lon.toFixed(1)}`;
			return {
				countryId,
				countryOpacity: countryId ? 0.44 : 0,
				cityPath: null,
				cityOpacity: 0,
				unboundCity: {
					key,
					label,
					lat,
					lon,
					countryId,
					opacity: 0.94,
				},
			};
		}

		if (interactiveEntry?.geometry === "country") {
			const countryId = this.resolveCountryIdForEntryOrPoint(
				interactiveEntry,
				null,
				event.point,
				event.lngLat,
			);
			return countryId
				? {
						countryId,
						countryOpacity: 0.92,
						cityPath: null,
						cityOpacity: 0,
						unboundCity: null,
					}
				: { ...EMPTY_HOVERED_BORDERS };
		}

		const countryFeatures = this.queryExistingFeatures(
			[event.point.x, event.point.y],
			["countries-fill"],
		);
		for (const feature of countryFeatures) {
			const countryId: unknown = feature.properties?.id;
			if (typeof countryId === "string" && countryId) {
				return {
					countryId,
					countryOpacity: 0.92,
					cityPath: null,
					cityOpacity: 0,
					unboundCity: null,
				};
			}
		}

		return { ...EMPTY_HOVERED_BORDERS };
	}

	private clearUnboundCityFetchTimer(): void {
		if (this.unboundCityFetchTimer !== null) {
			window.clearTimeout(this.unboundCityFetchTimer);
			this.unboundCityFetchTimer = null;
		}
	}

	private setUnboundCityHoverGeometry(
		geometry: Parameters<typeof splitGeometryAtAntimeridian>[0],
		opacity: number,
	): void {
		if (!this.map) {
			return;
		}
		const source = this.map.getSource<GeoJSONSource>("hover-unbound-city");
		if (source && typeof source.setData === "function") {
			void source.setData({
				type: "FeatureCollection",
				features: [
					{
						type: "Feature",
						properties: {},
						geometry: splitGeometryAtAntimeridian(geometry),
					},
				],
			});
		}
		if (this.map.getLayer("hover-unbound-city-line")) {
			this.map.setLayoutProperty("hover-unbound-city-line", "visibility", "visible");
			this.map.setPaintProperty("hover-unbound-city-line", "line-opacity", opacity);
		}
	}

	private clearUnboundCityHoverHighlight(): void {
		this.clearUnboundCityFetchTimer();
		const hadKey = this.hoveredUnboundCityKey !== null;
		this.hoveredUnboundCityKey = null;
		if (!this.map) {
			return;
		}
		if (hadKey) {
			const source = this.map.getSource<GeoJSONSource>("hover-unbound-city");
			if (source && typeof source.setData === "function") {
				void source.setData({ type: "FeatureCollection", features: [] });
			}
		}
		if (this.map.getLayer("hover-unbound-city-line")) {
			this.map.setLayoutProperty("hover-unbound-city-line", "visibility", "none");
		}
	}

	private applyUnboundCityHoverHighlight(target: HoveredUnboundCityTarget | null): void {
		if (!target) {
			this.clearUnboundCityHoverHighlight();
			return;
		}
		if (this.hoveredUnboundCityKey === target.key) {
			if (this.map?.getLayer("hover-unbound-city-line")) {
				this.map.setLayoutProperty("hover-unbound-city-line", "visibility", "visible");
				this.map.setPaintProperty("hover-unbound-city-line", "line-opacity", target.opacity);
			}
			return;
		}

		this.clearUnboundCityFetchTimer();
		this.hoveredUnboundCityKey = target.key;

		const cached = this.plugin.geocoder?.getCachedCityPolygonByQuery?.(
			target.label,
			target.countryId,
		);
		if (cached?.geometry) {
			this.setUnboundCityHoverGeometry(cached.geometry, target.opacity);
			return;
		}

		const fallbackCircle = {
			type: "Polygon" as const,
			coordinates: createCirclePolygon(
				target.lat,
				target.lon,
				UNBOUND_CITY_FALLBACK_RADIUS_KM,
			),
		};
		this.setUnboundCityHoverGeometry(fallbackCircle, target.opacity);

		if (cached?.known || !this.plugin.geocoder?.getOrFetchCityPolygon) {
			return;
		}

		const requestedKey = target.key;
		this.unboundCityFetchTimer = window.setTimeout(() => {
			this.unboundCityFetchTimer = null;
			if (this.hoveredUnboundCityKey !== requestedKey || !this.map) {
				return;
			}
			void this.plugin.geocoder
				?.getOrFetchCityPolygon({
					query: target.label,
					countryCode: target.countryId,
				})
				.then((result) => {
					if (this.hoveredUnboundCityKey !== requestedKey || !this.map) {
						return;
					}
					if (result.geometry) {
						this.setUnboundCityHoverGeometry(result.geometry, target.opacity);
					}
				})
				.catch((error) => {
					console.warn(
						"Travel Atlas: не удалось загрузить полигон города при наведении",
						error,
					);
				});
		}, UNBOUND_CITY_HOVER_FETCH_DELAY_MS);
	}

	private applyBorderHoverHighlight(next: HoveredBorderState): void {
		const prev = this.hoveredBorderState;
		const sameUnboundCity =
			(prev.unboundCity === null && next.unboundCity === null) ||
			(prev.unboundCity !== null &&
				next.unboundCity !== null &&
				prev.unboundCity.key === next.unboundCity.key &&
				prev.unboundCity.opacity === next.unboundCity.opacity);
		if (
			prev.countryId === next.countryId &&
			prev.countryOpacity === next.countryOpacity &&
			prev.cityPath === next.cityPath &&
			prev.cityOpacity === next.cityOpacity &&
			sameUnboundCity
		) {
			return;
		}
		this.hoveredBorderState = next;

		if (!this.map) {
			if (!next.unboundCity) {
				this.clearUnboundCityFetchTimer();
				this.hoveredUnboundCityKey = null;
			}
			return;
		}

		if (
			(prev.countryId !== next.countryId || prev.countryOpacity !== next.countryOpacity) &&
			this.map.getLayer("hover-country-line")
		) {
			if (next.countryId) {
				this.map.setLayoutProperty("hover-country-line", "visibility", "visible");
				this.map.setFilter("hover-country-line", ["==", ["get", "id"], next.countryId]);
				this.map.setPaintProperty("hover-country-line", "line-opacity", next.countryOpacity);
			} else {
				this.map.setLayoutProperty("hover-country-line", "visibility", "none");
			}
		}

		if (
			(prev.cityPath !== next.cityPath || prev.cityOpacity !== next.cityOpacity) &&
			this.map.getLayer("hover-city-line")
		) {
			if (next.cityPath) {
				this.map.setLayoutProperty("hover-city-line", "visibility", "visible");
				this.map.setFilter("hover-city-line", ["==", ["get", "path"], next.cityPath]);
				this.map.setPaintProperty("hover-city-line", "line-opacity", next.cityOpacity);
			} else {
				this.map.setLayoutProperty("hover-city-line", "visibility", "none");
			}
		}

		this.applyUnboundCityHoverHighlight(next.unboundCity);
	}

	private clearBorderHoverHighlight(): void {
		this.clearUnboundCityHoverHighlight();
		this.applyBorderHoverHighlight({ ...EMPTY_HOVERED_BORDERS });
	}

	private handleMapMouseMove(event: MapMouseEvent): void {
		if (!this.map) {
			return;
		}
		if (this.pickRequest) {
			this.map.getCanvas().setCssProps({ cursor: "" });
			this.clearBorderHoverHighlight();
			this.hideHoverCard();
			return;
		}
		if (event.originalEvent.buttons !== 0) {
			this.map.getCanvas().setCssProps({ cursor: "" });
			this.clearBorderHoverHighlight();
			this.hideHoverCard();
			return;
		}

		const interactiveEntry = this.findInteractiveEntry(event.point);
		const hoverBorders = this.resolveBorderHoverTarget(event, interactiveEntry);
		this.applyBorderHoverHighlight(hoverBorders);
		const entry = hoverBorders.unboundCity ? null : interactiveEntry;
		this.map.getCanvas().setCssProps({ cursor: entry ? "pointer" : "" });
		if (!entry) {
			this.hideHoverCard();
			return;
		}

		this.hoverPointer = { x: event.point.x, y: event.point.y };
		if (this.hoveredPath === entry.path) {
			if (this.hoverCardVisible) {
				this.positionHoverCard(event.point.x, event.point.y);
			}
			return;
		}

		this.clearHoverTimer();
		this.hoverRequestSeq += 1;
		this.hoveredPath = entry.path;
		this.hideHoverCardElement();

		const seq = this.hoverRequestSeq;
		this.hoverTimer = window.setTimeout(() => {
			this.hoverTimer = null;
			void this.showHoverCard(entry, seq);
		}, HOVER_DELAY_MS);
	}

	private handleMapClick(event: MapMouseEvent): void {
		if (this.pickRequest) {
			if (this.pickSubmitting) {
				return;
			}
			const activePick = this.pickRequest;
			const { lat, lng } = event.lngLat;
			this.pickSubmitting = true;
			this.pickRequest = null;
			this.removeEscapeKeyListener?.();
			this.removeEscapeKeyListener = null;
			this.syncPickModeUI();

			void activePick
				.onPick(lat, lng)
				.catch((error) => {
					const msg = error instanceof Error ? error.message : String(error);
					new Notice(tr().notices.coordsSaveFailed(msg));
				})
				.finally(() => {
					this.pickSubmitting = false;
				});
			return;
		}

		const entry = this.findInteractiveEntry(event.point);
		if (!entry) {
			return;
		}
		if (entry.geometry === "country") {
			const basemapCity = this.findBasemapCityTarget(
				event.point,
				event.lngLat,
				UNBOUND_CITY_HOVER_PADDING_PX,
			);
			if (basemapCity) {
				if (basemapCity.existingEntry) {
					this.hideHoverCard();
					this.openNoteForEntry(basemapCity.existingEntry, event.originalEvent);
				}
				return;
			}
		}
		this.hideHoverCard();
		this.openNoteForEntry(entry, event.originalEvent);
	}

	private getCountryNameFromMapPoint(
		point: { x: number; y: number },
		countryId: string,
	): string | null {
		const countryFeatures = this.queryExistingFeatures([point.x, point.y], ["countries-fill"]);
		for (const feature of countryFeatures) {
			if (feature.properties?.id !== countryId) {
				continue;
			}
			const rawName: unknown = feature.properties?.name;
			if (typeof rawName === "string" && rawName.trim()) {
				return rawName.trim();
			}
		}
		return null;
	}

	private getCleanTravelRootFolder(): string {
		return (
			this.plugin.settings.travelRootFolder
				?.trim()
				.replace(/^\/+|\/+$/g, "") || TRAVEL_ROOT_FOLDER
		);
	}

	private resolveCityParentFolder(cityEntry: TravelNoteEntry | null): string | null {
		if (!cityEntry || cityEntry.geometry !== "city") {
			return null;
		}
		const cleanRoot = this.getCleanTravelRootFolder();
		const travelPrefix = `${cleanRoot}/`;
		if (!cityEntry.path.startsWith(travelPrefix)) {
			return null;
		}
		const relativePath = cityEntry.path.slice(travelPrefix.length);
		const relativeSegments = relativePath.split("/").filter(Boolean);
		if (relativeSegments.length >= 3) {
			const lastSlash = cityEntry.path.lastIndexOf("/");
			return lastSlash > 0 ? cityEntry.path.slice(0, lastSlash) : null;
		}
		return null;
	}

	private resolveExistingCityFolder(
		lat: number,
		lon: number,
		countryId: string | null,
		countryLabel: string,
		boundCityEntry: TravelNoteEntry | null,
		unboundCityTarget: Extract<UnboundMapTarget, { kind: "city" }> | null,
	): string | null {
		const cleanRoot = this.getCleanTravelRootFolder();
		const directOrNearbyCity =
			boundCityEntry ??
			findParentCityEntry(
				{
					path: "",
					basename: "",
					type: "место",
					geometry: "point",
					coordinates: [lat, lon],
					countryIso: countryId,
					rawStatus: null,
					effectiveStatus: "нет",
					summary: null,
					osm: null,
					bodyLength: 0,
				},
				this.plugin.noteIndex.getEntries(),
				this.getCityPolygon,
			);

		const cityFolder = this.resolveCityParentFolder(directOrNearbyCity);
		if (
			cityFolder &&
			this.app.vault.getAbstractFileByPath(cityFolder) instanceof TFolder
		) {
			return cityFolder;
		}

		if (unboundCityTarget) {
			const citySeg = sanitizePathSegment(unboundCityTarget.label);
			if (citySeg) {
				const countryInfo = resolveCountryFolderAndLabel(
					this.plugin,
					unboundCityTarget.countryId ?? countryId,
					countryLabel || null,
				);
				const countrySeg = sanitizePathSegment(
					countryInfo.folderName || countryInfo.displayName || "",
				);
				const candidateFolder = countrySeg
					? `${cleanRoot}/${countrySeg}/${citySeg}`
					: `${cleanRoot}/${citySeg}`;
				if (this.app.vault.getAbstractFileByPath(candidateFolder) instanceof TFolder) {
					return candidateFolder;
				}
			}
		}

		return null;
	}

	private openLocationContextMenu(
		context: {
			lat: number;
			lon: number;
			countryId: string | null;
			countryLabel: string;
			countryEntry: TravelNoteEntry | null;
			boundCityEntry: TravelNoteEntry | null;
			unboundCityTarget: Extract<UnboundMapTarget, { kind: "city" }> | null;
			unboundPointTarget: { label: string; lat: number; lon: number } | null;
		},
		mouseEvent: MouseEvent,
	): void {
		const menu = new Menu();
		let hasNavigationSection = false;

		if (context.boundCityEntry) {
			const cityEntry = context.boundCityEntry;
			menu.addItem((item) =>
				item
					.setTitle(tr().menu.goToCity(stripOrderPrefix(cityEntry.basename)))
					.setIcon("file-text")
					.onClick((evt) => {
						this.openNoteForEntry(cityEntry, evt);
					}),
			);
			hasNavigationSection = true;
		}

		if (
			context.countryEntry &&
			context.countryEntry.path !== context.boundCityEntry?.path
		) {
			const countryEntry = context.countryEntry;
			menu.addItem((item) =>
				item
					.setTitle(tr().menu.goToCountry(stripOrderPrefix(countryEntry.basename)))
					.setIcon("map")
					.onClick((evt) => {
						this.openNoteForEntry(countryEntry, evt);
					}),
			);
			hasNavigationSection = true;
		}

		if (hasNavigationSection) {
			menu.addSeparator();
		}

		const parentCityFolder = this.resolveExistingCityFolder(
			context.lat,
			context.lon,
			context.countryId,
			context.countryLabel,
			context.boundCityEntry,
			context.unboundCityTarget,
		);
		const placeLat = context.unboundPointTarget?.lat ?? context.lat;
		const placeLon = context.unboundPointTarget?.lon ?? context.lon;
		const placeTitle = context.unboundPointTarget?.label;

		menu.addItem((item) =>
			item
				.setTitle(
					placeTitle
						? tr().menu.createNoteNamed(placeTitle)
						: tr().menu.createPlaceHere,
				)
				.setIcon("map-pin")
				.onClick(() => {
					new CreateNoteFromMapModal(this.plugin, {
						kind: "point",
						lat: placeLat,
						lon: placeLon,
						countryId: context.countryId,
						countryLabel: context.countryLabel || null,
						defaultTitle: placeTitle,
						parentCityFolder,
					}).open();
				}),
		);

		if (context.unboundCityTarget) {
			const cityTarget = context.unboundCityTarget;
			menu.addItem((item) =>
				item
					.setTitle(tr().menu.createCityNote(cityTarget.label))
					.setIcon("compass")
					.onClick(() => {
						new CreateNoteFromMapModal(this.plugin, {
							kind: "city",
							lat: cityTarget.lat,
							lon: cityTarget.lon,
							countryId: cityTarget.countryId ?? context.countryId,
							countryLabel: context.countryLabel || null,
							defaultTitle: cityTarget.label,
							osm: cityTarget.osm,
						}).open();
					}),
			);
			menu.addItem((item) =>
				item
					.setTitle(tr().menu.bindCityNote(cityTarget.label))
					.setIcon("link")
					.onClick(() => {
						new BindNoteFuzzyModal(
							this.app,
							cityTarget,
							this.plugin.geocoder,
							undefined,
							this.plugin.settings,
						).open();
					}),
			);
		} else if (!context.boundCityEntry) {
			menu.addItem((item) =>
				item
					.setTitle(tr().menu.createCityHere)
					.setIcon("compass")
					.onClick(() => {
						new CreateNoteFromMapModal(this.plugin, {
							kind: "city",
							lat: context.lat,
							lon: context.lon,
							countryId: context.countryId,
							countryLabel: context.countryLabel || null,
						}).open();
					}),
			);
		}

		if (!context.countryEntry && context.countryId) {
			const countryTitle = context.countryLabel || context.countryId;
			const unboundCountryTarget: Extract<UnboundMapTarget, { kind: "country" }> = {
				kind: "country",
				countryId: context.countryId,
				label: countryTitle,
			};
			menu.addItem((item) =>
				item
					.setTitle(tr().menu.createCountryNote(countryTitle))
					.setIcon("map")
					.onClick(() => {
						new CreateNoteFromMapModal(this.plugin, {
							kind: "country",
							countryId: context.countryId,
							countryLabel: countryTitle,
						}).open();
					}),
			);
			menu.addItem((item) =>
				item
					.setTitle(tr().menu.bindCountryNote(countryTitle))
					.setIcon("link")
					.onClick(() => {
						new BindNoteFuzzyModal(
							this.app,
							unboundCountryTarget,
							this.plugin.geocoder,
							undefined,
							this.plugin.settings,
						).open();
					}),
			);
		}

		const quickEditEntry = context.boundCityEntry ?? context.countryEntry;
		if (quickEditEntry) {
			const file = this.app.vault.getAbstractFileByPath(quickEditEntry.path);
			if (file instanceof TFile) {
				menu.addSeparator();
				addStatusMenuItems(menu, this.plugin, file, quickEditEntry.rawStatus, {
					showSuccessNotice: true,
				});
				menu.addSeparator();
				addTypeMenuItems(menu, this.plugin, file, quickEditEntry.type, {
					showSuccessNotice: true,
				});
				addGoogleMapsMenuItem(menu, quickEditEntry.googleMapsUrl);
			}
		}

		menu.showAtMouseEvent(mouseEvent);
	}

	private handleMapContextMenu(event: MapMouseEvent): void {
		event.originalEvent.preventDefault();
		this.hideHoverCard();

		if (this.pickRequest) {
			return;
		}

		const lat = event.lngLat.lat;
		const lon = normalizeLongitude(event.lngLat.lng);
		const interactiveEntry = this.findInteractiveEntry(event.point);

		if (interactiveEntry && interactiveEntry.geometry === "point") {
			const countryId = this.resolveCountryIdForEntryOrPoint(
				interactiveEntry,
				null,
				event.point,
				event.lngLat,
			);
			const countryEntry = countryId ? this.countryEntryMap[countryId] ?? null : null;
			this.openBoundEntryContextMenu(
				interactiveEntry,
				event.originalEvent,
				countryEntry,
			);
			return;
		}

		const basemapCity = this.findBasemapCityTarget(
			event.point,
			event.lngLat,
			CITY_LABEL_HIT_PADDING_PX,
		);
		const boundCityEntry =
			interactiveEntry?.geometry === "city"
				? interactiveEntry
				: basemapCity?.existingEntry ?? null;
		const unboundCityTarget =
			!boundCityEntry && basemapCity ? basemapCity.target : null;
		const unboundPointTarget =
			!boundCityEntry && !unboundCityTarget
				? this.findBasemapPointTarget(event.point, event.lngLat)
				: null;

		const countryId =
			(interactiveEntry?.geometry === "country"
				? resolveCountryId(interactiveEntry.countryIso)
				: null) ??
			unboundCityTarget?.countryId ??
			this.findCountryIdAt(event.point, lat, lon);
		const countryEntry =
			interactiveEntry?.geometry === "country"
				? interactiveEntry
				: countryId
					? this.countryEntryMap[countryId] ?? null
					: null;
		const countryInfo = countryId
			? resolveCountryFolderAndLabel(
					this.plugin,
					countryId,
					this.getCountryNameFromMapPoint(event.point, countryId),
				)
			: null;
		const countryLabel = countryInfo?.displayName || countryId || "";

		this.openLocationContextMenu(
			{
				lat,
				lon,
				countryId,
				countryLabel,
				countryEntry,
				boundCityEntry,
				unboundCityTarget,
				unboundPointTarget,
			},
			event.originalEvent,
		);
	}

	private openBoundEntryContextMenu(
		entry: TravelNoteEntry,
		mouseEvent: MouseEvent,
		countryEntry?: TravelNoteEntry | null,
	): void {
		const file = this.app.vault.getAbstractFileByPath(entry.path);
		if (!(file instanceof TFile)) {
			return;
		}

		const menu = new Menu();
		addStatusMenuItems(menu, this.plugin, file, entry.rawStatus, {
			showSuccessNotice: true,
		});
		menu.addSeparator();
		addTypeMenuItems(menu, this.plugin, file, entry.type, {
			showSuccessNotice: true,
		});
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle(tr().menu.openNote)
				.setIcon("file-text")
				.onClick((evt) => {
					this.openNoteForEntry(entry, evt);
				}),
		);
		if (countryEntry && countryEntry.path !== entry.path) {
			menu.addItem((item) =>
				item
					.setTitle(tr().menu.goToCountry(stripOrderPrefix(countryEntry.basename)))
					.setIcon("map")
					.onClick((evt) => {
						this.openNoteForEntry(countryEntry, evt);
					}),
			);
		}
		addGoogleMapsMenuItem(menu, entry.googleMapsUrl);
		menu.showAtMouseEvent(mouseEvent);
	}

	private extractBasemapFeatureName(properties: Record<string, unknown> | undefined): string {
		if (!properties) {
			return "";
		}
		// Название на языке плагина, затем английское/латиница/местное (как в подписях карты).
		const keys =
			getUiLocale() === "ru"
				? ["name:ru", "name:en", "name:latin", "name"]
				: ["name:en", "name:latin", "name"];
		for (const key of keys) {
			const val = properties[key];
			if (typeof val === "string" && val.trim()) {
				return val.trim();
			}
		}
		return "";
	}

	private findCityEntryNear(
		lat: number,
		lon: number,
		label: string,
	): TravelNoteEntry | null {
		const normalizedLabel = label ? stripOrderPrefix(label).toLowerCase() : "";
		for (const entry of this.plugin.noteIndex.getEntries()) {
			if (entry.geometry !== "city" || !entry.coordinates) {
				continue;
			}
			const [entryLat, entryLon] = entry.coordinates;
			const closeByCoords =
				Math.abs(entryLat - lat) <= 0.08 && Math.abs(entryLon - lon) <= 0.08;
			if (!closeByCoords) {
				continue;
			}
			const entryName = stripOrderPrefix(entry.basename).toLowerCase();
			if (!normalizedLabel || entryName === normalizedLabel) {
				return entry;
			}
		}
		return null;
	}

	private findCountryIdAt(point: { x: number; y: number }, lat: number, lon: number): string | null {
		const countryFeatures = this.queryExistingFeatures([point.x, point.y], ["countries-fill"]);
		for (const feature of countryFeatures) {
			const countryId: unknown = feature.properties?.id;
			if (typeof countryId === "string" && countryId) {
				return countryId;
			}
		}
		return findCountryIdByCoordinates(lat, lon);
	}

	private findBasemapCityTarget(
		point: { x: number; y: number },
		fallbackLngLat: { lat: number; lng: number },
		paddingPx = CITY_LABEL_HIT_PADDING_PX,
	): {
		target: Extract<UnboundMapTarget, { kind: "city" }>;
		existingEntry?: TravelNoteEntry;
	} | null {
		const exactPoint: PointLike = [point.x, point.y];
		const basemapCities = [...this.queryExistingFeatures(exactPoint, BASEMAP_CITY_LAYERS)];
		if (paddingPx > 0) {
			const cityBox: [PointLike, PointLike] = [
				[point.x - paddingPx, point.y - paddingPx],
				[point.x + paddingPx, point.y + paddingPx],
			];
			basemapCities.push(...this.queryExistingFeatures(cityBox, BASEMAP_CITY_LAYERS));
		}

		for (const cityFeature of basemapCities) {
			let lat = fallbackLngLat.lat;
			let lon = normalizeLongitude(fallbackLngLat.lng);
			if (
				cityFeature.geometry.type === "Point" &&
				Array.isArray(cityFeature.geometry.coordinates) &&
				cityFeature.geometry.coordinates.length >= 2
			) {
				lon = normalizeLongitude(cityFeature.geometry.coordinates[0]);
				lat = cityFeature.geometry.coordinates[1];
			}

			const label =
				this.extractBasemapFeatureName(cityFeature.properties) || tr().common.city;
			const existingEntry = this.findCityEntryNear(lat, lon, label);
			if (existingEntry) {
				return {
					target: {
						kind: "city",
						label,
						lat,
						lon,
						countryId: this.resolveCountryIdForEntryOrPoint(
							existingEntry,
							null,
							point,
							{ lat, lng: lon },
						),
					},
					existingEntry,
				};
			}

			return {
				target: {
					kind: "city",
					label,
					lat,
					lon,
					countryId: this.findCountryIdAt(point, lat, lon),
				},
			};
		}

		return null;
	}

	private findBasemapPointTarget(
		point: { x: number; y: number },
		fallbackLngLat: { lat: number; lng: number },
		paddingPx = CITY_LABEL_HIT_PADDING_PX,
	): { label: string; lat: number; lon: number } | null {
		const exactPoint: PointLike = [point.x, point.y];
		const features = [...this.queryExistingFeatures(exactPoint, BASEMAP_POINT_LAYERS)];
		if (paddingPx > 0) {
			const box: [PointLike, PointLike] = [
				[point.x - paddingPx, point.y - paddingPx],
				[point.x + paddingPx, point.y + paddingPx],
			];
			features.push(...this.queryExistingFeatures(box, BASEMAP_POINT_LAYERS));
		}

		for (const feat of features) {
			const label = this.extractBasemapFeatureName(feat.properties);
			if (!label) {
				continue;
			}
			let lat = fallbackLngLat.lat;
			let lon = normalizeLongitude(fallbackLngLat.lng);
			if (
				feat.geometry.type === "Point" &&
				Array.isArray(feat.geometry.coordinates) &&
				feat.geometry.coordinates.length >= 2
			) {
				lon = normalizeLongitude(feat.geometry.coordinates[0]);
				lat = feat.geometry.coordinates[1];
			}
			return { label, lat, lon };
		}
		return null;
	}

	private openNoteForEntry(entry: TravelNoteEntry, modEvent: MouseEvent | KeyboardEvent): void {
		const file = this.app.vault.getAbstractFileByPath(entry.path);
		if (!(file instanceof TFile)) {
			return;
		}
		const newLeaf = Keymap.isModEvent(modEvent);
		void this.app.workspace.openLinkText(file.path, "", newLeaf);
	}

	private queryExistingFeatures(
		geometry: PointLike | [PointLike, PointLike],
		layerIds: readonly string[],
	): MapGeoJSONFeature[] {
		if (!this.map) {
			return [];
		}
		const activeLayers = layerIds.filter((id) => Boolean(this.map?.getLayer(id)));
		if (activeLayers.length === 0) {
			return [];
		}
		return this.map.queryRenderedFeatures(geometry, { layers: activeLayers });
	}

	private entryFromPathFeatures(features: readonly MapGeoJSONFeature[]): TravelNoteEntry | null {
		for (const feature of features) {
			const path: unknown = feature.properties?.path;
			if (typeof path === "string" && path.length > 0) {
				const entry = this.plugin.noteIndex.getByPath(path);
				if (entry) {
					return entry;
				}
			}
		}
		return null;
	}

	private findInteractiveEntry(point: { x: number; y: number }): TravelNoteEntry | null {
		const exactPoint: PointLike = [point.x, point.y];
		const pointBox: [PointLike, PointLike] = [
			[point.x - POINT_HIT_PADDING_PX, point.y - POINT_HIT_PADDING_PX],
			[point.x + POINT_HIT_PADDING_PX, point.y + POINT_HIT_PADDING_PX],
		];

		const placeExact = this.entryFromPathFeatures(
			this.queryExistingFeatures(exactPoint, ["places-circle", "places-emoji", "places-label"]),
		);
		if (placeExact) {
			return placeExact;
		}

		const placeNearby = this.entryFromPathFeatures(
			this.queryExistingFeatures(pointBox, ["places-circle", "places-emoji", "places-label"]),
		);
		if (placeNearby) {
			return placeNearby;
		}

		const cityExact = this.entryFromPathFeatures(
			this.queryExistingFeatures(exactPoint, ["cities-fill", "cities-line"]),
		);
		if (cityExact) {
			return cityExact;
		}

		const cityLineNearby = this.entryFromPathFeatures(
			this.queryExistingFeatures(pointBox, ["cities-line"]),
		);
		if (cityLineNearby) {
			return cityLineNearby;
		}

		if (!this.filters.showCountries) {
			return null;
		}

		const countryFeatures = this.queryExistingFeatures(exactPoint, ["countries-fill"]);
		for (const feature of countryFeatures) {
			const countryId: unknown = feature.properties?.id;
			if (typeof countryId !== "string" || !countryId) {
				continue;
			}
			const entry = this.countryEntryMap[countryId];
			if (
				entry &&
				isStatusFilterEnabled(this.filters, entry.effectiveStatus) &&
				isCountryEntryVisible(entry, this.plugin.settings, this.filters)
			) {
				return entry;
			}
		}

		return null;
	}

	private clearHoverTimer(): void {
		if (this.hoverTimer !== null) {
			window.clearTimeout(this.hoverTimer);
			this.hoverTimer = null;
		}
	}

	private hideHoverCardElement(): void {
		if (this.hoverCardEl) {
			this.hoverCardEl.removeClass("is-visible");
		}
		this.hoverCardVisible = false;
	}

	private hideHoverCard(): void {
		this.clearHoverTimer();
		this.hoverRequestSeq += 1;
		this.hoveredPath = null;
		this.hideHoverCardElement();
	}

	private async showHoverCard(entry: TravelNoteEntry, seq: number): Promise<void> {
		let preview = this.previewCache.get(entry.path);
		if (!preview) {
			const loaded = await loadNotePreview(this.app, entry, this.plugin.settings);
			if (seq !== this.hoverRequestSeq) {
				return;
			}
			this.previewCache.set(entry.path, loaded);
			preview = loaded;
		}

		if (
			seq !== this.hoverRequestSeq ||
			this.hoveredPath !== entry.path ||
			!this.hoverCardEl ||
			!this.mapContainerEl
		) {
			return;
		}

		this.renderHoverCard(this.hoverCardEl, preview);
		this.hoverCardEl.addClass("is-visible");
		this.hoverCardVisible = true;
		this.positionHoverCard(this.hoverPointer.x, this.hoverPointer.y);
	}

	private renderHoverCard(cardEl: HTMLElement, preview: NotePreviewData): void {
		cardEl.empty();

		const headerEl = cardEl.createDiv({ cls: "travel-atlas-hover-header" });
		headerEl.createDiv({
			cls: "travel-atlas-hover-title",
			text: preview.title,
		});

		const badgeEl = headerEl.createSpan({ cls: "travel-atlas-hover-badge" });
		if (preview.statusEmoji) {
			badgeEl.createSpan({
				cls: "travel-atlas-hover-emoji",
				text: preview.statusEmoji,
			});
		} else {
			badgeEl.setCssProps({ "--travel-atlas-badge-border": preview.statusColor });
			const dotEl = badgeEl.createSpan({ cls: "travel-atlas-hover-dot" });
			dotEl.setCssProps({ "--travel-atlas-dot-color": preview.statusColor });
		}
		badgeEl.createSpan({ text: preview.statusLabel });

		if (preview.typeEmoji || preview.typeColor || preview.isCustomType) {
			const typeRowEl = cardEl.createDiv({ cls: "travel-atlas-hover-meta" });
			const typeBadgeEl = typeRowEl.createSpan({ cls: "travel-atlas-hover-type-badge" });
			if (preview.typeEmoji) {
				typeBadgeEl.createSpan({
					cls: "travel-atlas-hover-emoji",
					text: preview.typeEmoji,
				});
			} else if (preview.typeColor) {
				const typeDotEl = typeBadgeEl.createSpan({ cls: "travel-atlas-hover-dot" });
				typeDotEl.setCssProps({ "--travel-atlas-dot-color": preview.typeColor });
			}
			typeBadgeEl.createSpan({ text: preview.typeLabel });
		}

		if (preview.excerpt) {
			cardEl.createDiv({
				cls: "travel-atlas-hover-excerpt",
				text: preview.excerpt,
			});
		}

		if (preview.googleMapsUrl) {
			cardEl.createDiv({
				cls: "travel-atlas-hover-gmaps",
				text: tr().views.hoverGoogleMaps,
			});
		}

		if (preview.photoUrls.length > 0) {
			const photosEl = cardEl.createDiv({ cls: "travel-atlas-hover-photos" });
			for (const url of preview.photoUrls) {
				photosEl.createEl("img", {
					cls: "travel-atlas-hover-photo",
					attr: {
						src: url,
						alt: preview.title,
					},
				});
			}
		}
	}

	private positionHoverCard(pointerX: number, pointerY: number): void {
		if (!this.hoverCardEl || !this.mapContainerEl) {
			return;
		}

		const margin = 8;
		const containerWidth = this.mapContainerEl.clientWidth;
		const containerHeight = this.mapContainerEl.clientHeight;
		const cardWidth = this.hoverCardEl.offsetWidth;
		const cardHeight = this.hoverCardEl.offsetHeight;

		let left = pointerX + HOVER_OFFSET_PX;
		if (left + cardWidth + margin > containerWidth) {
			left = pointerX - cardWidth - HOVER_OFFSET_PX;
		}
		left = Math.max(margin, Math.min(left, Math.max(margin, containerWidth - cardWidth - margin)));

		let top = pointerY + HOVER_OFFSET_PX;
		if (top + cardHeight + margin > containerHeight) {
			top = pointerY - cardHeight - HOVER_OFFSET_PX;
		}
		top = Math.max(margin, Math.min(top, Math.max(margin, containerHeight - cardHeight - margin)));

		this.hoverCardEl.setCssProps({ left: `${Math.round(left)}px`, top: `${Math.round(top)}px` });
	}

	private getCityPolygon = (osm: string | null | undefined) =>
		this.plugin.geocoder?.getCachedPolygon?.(osm) ?? null;

	private syncDataWithMap(): void {
		if (!this.map) {
			return;
		}

		const placesSource = this.map.getSource<GeoJSONSource>("places");
		const citiesSource = this.map.getSource<GeoJSONSource>("cities");
		if (!placesSource || !citiesSource || !this.map.getLayer("countries-fill")) {
			this.map.once("style.load", () => {
				this.syncDataWithMap();
			});
			return;
		}

		const entries = this.plugin.noteIndex.getEntries();
		const previewDraft = this.getActiveMarkerSizeDraft();
		const placesGeoJSON = buildPlacesGeoJSON(
			entries,
			this.plugin.settings,
			previewDraft,
		);
		syncMapEmojiImages(this.map, placesGeoJSON.features);
		void placesSource.setData(placesGeoJSON);
		void citiesSource.setData(
			buildCitiesGeoJSON(
				entries,
				this.getCityPolygon,
				this.plugin.settings,
				previewDraft,
			),
		);
		this.applyFiltersToMap();
	}

	private scheduleFullStyleSync(): void {
		if (this.styleSyncTimer !== null) {
			window.clearTimeout(this.styleSyncTimer);
		}
		this.styleSyncTimer = window.setTimeout(() => {
			this.styleSyncTimer = null;
			this.syncFullStyle();
		}, 50);
	}

	private syncFullStyle(): void {
		if (!this.map || !this.mapContainerEl) {
			return;
		}
		if (!this.map.getLayer("countries-fill")) {
			this.map.once("style.load", () => {
				this.syncFullStyle();
			});
			return;
		}
		const colors = readObsidianMapColors(this.mapContainerEl);
		const entries = this.plugin.noteIndex.getEntries();
		const previewDraft = this.getActiveMarkerSizeDraft();
		const placesGeoJSON = buildPlacesGeoJSON(
			entries,
			this.plugin.settings,
			previewDraft,
		);
		syncMapEmojiImages(this.map, placesGeoJSON.features);
		this.clearUnboundCityHoverHighlight();
		this.hoveredBorderState = { ...EMPTY_HOVERED_BORDERS };
		const nextStyle = buildStyle(
			colors,
			this.plugin.settings,
			entries,
			this.filters,
			this.getCityPolygon,
		);
		if (previewDraft) {
			nextStyle.sources = {
				...nextStyle.sources,
				places: {
					type: "geojson",
					data: placesGeoJSON,
				},
				cities: {
					type: "geojson",
					data: buildCitiesGeoJSON(
						entries,
						this.getCityPolygon,
						this.plugin.settings,
						previewDraft,
					),
				},
			};
		}
		this.map.setStyle(nextStyle, { diff: true });
	}

	private destroyMap(): void {
		this.hideHoverCard();
		this.clearUnboundCityHoverHighlight();
		this.hoveredBorderState = { ...EMPTY_HOVERED_BORDERS };
		this.pickRequest = null;
		this.pickSubmitting = false;
		this.removeEscapeKeyListener?.();
		this.removeEscapeKeyListener = null;
		if (this.styleSyncTimer !== null) {
			window.clearTimeout(this.styleSyncTimer);
			this.styleSyncTimer = null;
		}
		this.removeCanvasLeaveListener?.();
		this.removeCanvasLeaveListener = null;
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.map?.remove();
		this.map = null;
		this.mapContainerEl = null;
		this.pickBannerEl?.remove();
		this.pickBannerEl = null;
		this.pickBannerTextEl = null;
		this.hoverCardEl?.remove();
		this.hoverCardEl = null;
		this.filterPanelEl?.remove();
		this.filterPanelEl = null;
		this.filterBodyEl = null;
		this.layersRowEl = null;
		this.statusesRowEl = null;
		this.sizeToggleBtnEl = null;
		this.sizeBodyEl = null;
		this.sizeTypeSelectEl = null;
		this.sizeStatusSelectEl = null;
		this.sizeSliderEl = null;
		this.sizeValueEl = null;
		this.sizeAddBtnEl = null;
		this.sizeRulesListEl = null;
		this.collapseBtnEl = null;
		this.resetBtnEl = null;
		this.layerButtons.clear();
		this.placeTypeButtons.clear();
		this.statusButtons.clear();
		this.previewCache.clear();
		this.countryEntryMap = {};
	}
}
