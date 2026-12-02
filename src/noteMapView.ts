import { ItemView, Menu, Notice, type TFile, WorkspaceLeaf } from "obsidian";
import { type GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { BindToMapModal, saveCoordinatesWithCityPolygon } from "./bindModal";
import { resolveCoordinateInput } from "./coordParser";
import type TravelAtlasPlugin from "./main";
import {
	registerEmojiImageMissingHandler,
	syncMapEmojiImages,
} from "./mapEmojiIcons";
import {
	applyColoredLabelPaintsToMap,
	buildEmptyNoteMapRenderState,
	buildNoteMapRenderState,
	buildNoteMapStyle,
	createDefaultMapFilters,
	type NoteMapRenderState,
	readObsidianMapColors,
} from "./mapStyle";
import { addGoogleMapsMenuItem, addStatusMenuItems, addTypeMenuItems } from "./noteActions";
import { parseGoogleMapsUrl, type TravelNoteEntry } from "./noteIndex";
import { getStatusColor, isNoneStatusId } from "./registry";
import { tr } from "./i18n";

export const VIEW_TYPE_NOTE_MAP = "travel-atlas-note";

const MAP_ATTRIBUTION = [
	'<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a>',
	'<a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>',
];

/**
 * Вид «Карта заметки» в правой боковой панели, следующий за активной заметкой.
 */
export class NoteMapView extends ItemView {
	navigation = false;
	private plugin: TravelAtlasPlugin;
	private map: MapLibreMap | null = null;
	private mapContainerEl: HTMLElement | null = null;
	private stubEl: HTMLElement | null = null;
	private stubBindBtnEl: HTMLButtonElement | null = null;
	private stubGmapsBtnEl: HTMLButtonElement | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private styleSyncTimer: number | null = null;
	private targetFile: TFile | null = null;
	private lastCameraKey: string | null = null;
	private wasStubVisible = false;
	private headerActionsAdded = false;

	constructor(leaf: WorkspaceLeaf, plugin: TravelAtlasPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_NOTE_MAP;
	}

	getDisplayText(): string {
		return tr().views.noteMapTitle;
	}

	getIcon(): string {
		return "compass";
	}

	async onOpen(): Promise<void> {
		this.destroyMap();

		if (!this.headerActionsAdded && typeof this.addAction === "function") {
			this.headerActionsAdded = true;
			this.addAction("map-pin", tr().commands.bindActiveToMap, () => {
				if (this.targetFile) {
					new BindToMapModal(this.plugin, this.targetFile).open();
				} else {
					this.plugin.openBindModalForActiveNote();
				}
			});
			this.addAction("check-circle", tr().views.actionNoteStatus, (evt) => {
				this.openTargetStatusMenu(evt);
			});
			this.addAction("map", tr().commands.openWorldMap, () => {
				void this.plugin.activateWorldMapView();
			});
		}

		this.contentEl.empty();
		this.contentEl.addClass("travel-atlas-note-content");

		this.mapContainerEl = this.contentEl.createDiv({ cls: "travel-atlas-map" });
		this.buildStubOverlay();

		this.targetFile = this.resolveInitialTargetFile();
		const state = this.computeCurrentState();
		const colors = readObsidianMapColors(this.mapContainerEl);

		this.map = new MapLibreMap({
			container: this.mapContainerEl,
			style: buildNoteMapStyle(colors, this.plugin.settings, state),
			center: state.center,
			zoom: state.zoom,
			attributionControl: {
				compact: true,
				customAttribution: MAP_ATTRIBUTION,
			},
		});
		registerEmojiImageMissingHandler(this.map);
		syncMapEmojiImages(this.map, [
			...state.primaryPlacesGeoJSON.features,
			...state.siblingPlacesGeoJSON.features,
		]);

		this.map.on("error", (event) => {
			console.error("Travel Atlas note map error:", event.error);
		});

		this.map.once("load", () => {
			this.applyCurrentState({ forceCamera: true });
		});

		window.requestAnimationFrame(() => {
			this.map?.resize();
			this.applyCurrentState({ forceCamera: true });
		});

		this.registerEvent(
			this.app.workspace.on("file-open", (file) => {
				this.handleWorkspaceFileChange(file);
			}),
		);

		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf?.view === this) {
					return;
				}
				const active = this.app.workspace.getActiveFile();
				this.handleWorkspaceFileChange(active);
			}),
		);

		this.registerEvent(
			this.plugin.noteIndex.on("changed", () => {
				this.applyCurrentState({ forceCamera: false });
			}),
		);

		if (typeof this.plugin.geocoder?.on === "function") {
			this.registerEvent(
				this.plugin.geocoder.on("polygons-updated", () => {
					this.applyCurrentState({ forceCamera: false });
				}),
			);
		}
		void this.plugin.geocoder?.warmupCache?.();

		this.registerEvent(
			this.plugin.events.on("settings-changed", () => {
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
		} else {
			this.updateStubVisibility(state);
		}
	}

	override onResize(): void {
		this.map?.resize();
	}

	async onClose(): Promise<void> {
		this.destroyMap();
		this.contentEl.removeClass("travel-atlas-note-content");
		this.contentEl.empty();
	}

	private buildStubOverlay(): void {
		const strings = tr();
		const stub = this.contentEl.createDiv({ cls: "travel-atlas-note-stub" });
		stub.createDiv({
			cls: "travel-atlas-note-stub-title",
			text: strings.views.stubTitle,
		});
		stub.createDiv({
			cls: "travel-atlas-note-stub-desc",
			text: strings.views.stubDesc,
		});
		const bindBtn = stub.createEl("button", {
			cls: "mod-cta travel-atlas-note-stub-btn",
			text: strings.views.stubBindBtn,
			attr: { type: "button" },
		});
		bindBtn.addEventListener("click", () => {
			if (!this.targetFile) {
				return;
			}
			new BindToMapModal(this.plugin, this.targetFile).open();
		});

		const gmapsBtn = stub.createEl("button", {
			cls: "travel-atlas-note-stub-gmaps-btn is-hidden",
			text: strings.views.stubGmapsBtn,
			attr: { type: "button" },
		});
		gmapsBtn.addEventListener("click", () => {
			void this.resolveCoordinatesFromFrontmatterLink();
		});

		this.stubEl = stub;
		this.stubBindBtnEl = bindBtn;
		this.stubGmapsBtnEl = gmapsBtn;
	}

	private async resolveCoordinatesFromFrontmatterLink(): Promise<void> {
		const file = this.targetFile;
		if (!file) {
			return;
		}
		const cache = this.app.metadataCache.getFileCache(file);
		const url = parseGoogleMapsUrl(cache?.frontmatter);
		if (!url) {
			return;
		}
		try {
			const coords = await resolveCoordinateInput(url);
			await saveCoordinatesWithCityPolygon(this.plugin, file, {
				lat: coords.lat,
				lon: coords.lon,
				fallbackType: null,
				googleMapsUrl: url,
			});
			new Notice(tr().notices.coordsFromGmapsSuccess);
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(msg);
		}
	}

	private resolveInitialTargetFile(): TFile | null {
		const active = this.app.workspace.getActiveFile();
		if (active && active.extension === "md") {
			return active;
		}
		return this.targetFile;
	}

	private handleWorkspaceFileChange(file: TFile | null): void {
		const recentLeaf = this.app.workspace.getMostRecentLeaf?.() ?? null;
		if (recentLeaf?.view === this && !file) {
			return;
		}

		if (file && file.extension === "md") {
			if (this.targetFile?.path === file.path) {
				return;
			}
			this.targetFile = file;
			this.applyCurrentState({ forceCamera: true });
			return;
		}

		// Если не осталось открытых Markdown-вкладок, показываем заглушку без файла.
		if (!file && this.app.workspace.getLeavesOfType("markdown").length === 0) {
			this.targetFile = null;
			this.applyCurrentState({ forceCamera: true });
		}
	}

	private resolveActiveNoteEntry(): TravelNoteEntry | null {
		if (!this.targetFile) {
			return null;
		}
		const fromIndex = this.plugin.noteIndex.getByPath(this.targetFile.path);
		if (fromIndex) {
			return fromIndex;
		}

		// Даже если заметка временно вне папки «Путешествия», попробуем прочитать её YAML через индекс-утилиту?
		// По ТЗ привязываются заметки из индекса; если записи нет, показывается заглушка.
		return null;
	}

	private computeCurrentState(): NoteMapRenderState {
		const entry = this.resolveActiveNoteEntry();
		if (!entry) {
			return buildEmptyNoteMapRenderState();
		}
		return buildNoteMapRenderState(
			entry,
			this.plugin.noteIndex.getEntries(),
			(osm) => this.plugin.geocoder?.getCachedPolygon?.(osm) ?? null,
			this.plugin.settings,
		);
	}

	private makeCameraKey(state: NoteMapRenderState): string | null {
		if (state.mode === "empty" || !state.targetEntry) {
			return null;
		}
		const coords = state.targetEntry.coordinates
			? `${state.targetEntry.coordinates[0]},${state.targetEntry.coordinates[1]}`
			: "";
		const osm = state.targetEntry.osm ?? "";
		const hasPolygon =
			osm && Boolean(this.plugin.geocoder?.getCachedPolygon?.(osm)) ? "1" : "0";
		return `${state.targetEntry.path}|${state.mode}|${state.targetCountryId ?? ""}|${coords}|${osm}|${hasPolygon}`;
	}

	private openTargetStatusMenu(evt: MouseEvent): void {
		const file = this.targetFile;
		if (!file) {
			new Notice(tr().notices.openMarkdownFirst);
			return;
		}
		const entry = this.resolveActiveNoteEntry();
		const menu = new Menu();
		addStatusMenuItems(menu, this.plugin, file, entry?.rawStatus ?? null, {
			showSuccessNotice: true,
		});
		menu.addSeparator();
		addTypeMenuItems(menu, this.plugin, file, entry?.type ?? null, {
			showSuccessNotice: true,
		});
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle(tr().menu.bindToMap)
				.setIcon("map-pin")
				.onClick(() => {
					new BindToMapModal(this.plugin, file).open();
				}),
		);
		addGoogleMapsMenuItem(menu, entry?.googleMapsUrl);
		menu.showAtMouseEvent(evt);
	}

	private updateStubVisibility(state: NoteMapRenderState): void {
		const isUnbound = state.mode === "empty";
		this.stubEl?.toggleClass("is-visible", isUnbound);
		if (this.stubBindBtnEl) {
			this.stubBindBtnEl.toggleClass("is-hidden", !this.targetFile);
		}
		if (this.stubGmapsBtnEl) {
			const gmapsUrl =
				isUnbound && this.targetFile
					? parseGoogleMapsUrl(
							this.app.metadataCache.getFileCache(this.targetFile)?.frontmatter,
						)
					: null;
			this.stubGmapsBtnEl.toggleClass("is-hidden", !gmapsUrl);
		}
		if (!isUnbound && this.wasStubVisible) {
			this.map?.resize();
		}
		this.wasStubVisible = isUnbound;
	}

	private applyCurrentState(options: { forceCamera: boolean }): void {
		const state = this.computeCurrentState();
		this.updateStubVisibility(state);
		syncMapEmojiImages(this.map, [
			...state.primaryPlacesGeoJSON.features,
			...state.siblingPlacesGeoJSON.features,
		]);

		if (!this.map || !this.mapContainerEl) {
			return;
		}

		if (
			!this.map.getLayer("countries-fill") ||
			!this.map.getLayer("note-mask-fill")
		) {
			this.map.once("style.load", () => {
				this.applyCurrentState(options);
			});
			return;
		}

		const colors = readObsidianMapColors(this.mapContainerEl);

		void this.map.getSource<GeoJSONSource>("note-mask")?.setData(state.maskGeoJSON);
		void this.map.getSource<GeoJSONSource>("note-target")?.setData(
			state.targetOutlineGeoJSON,
		);
		void this.map.getSource<GeoJSONSource>("note-siblings")?.setData(
			state.siblingPlacesGeoJSON,
		);
		void this.map.getSource<GeoJSONSource>("cities")?.setData(
			state.cityPolygonGeoJSON,
		);
		void this.map.getSource<GeoJSONSource>("places")?.setData(
			state.primaryPlacesGeoJSON,
		);

		if (state.mode === "country" && state.targetCountryId && state.targetEntry) {
			const statusColor = getStatusColor(state.targetEntry.effectiveStatus, this.plugin.settings);
			this.map.setLayoutProperty("countries-fill", "visibility", "visible");
			this.map.setFilter("countries-fill", ["==", ["get", "id"], state.targetCountryId]);
			this.map.setPaintProperty("countries-fill", "fill-color", statusColor);
		} else {
			this.map.setLayoutProperty("countries-fill", "visibility", "none");
		}

		this.map.setPaintProperty(
			"note-mask-fill",
			"fill-opacity",
			this.plugin.settings.maskOpacity,
		);
		this.map.setLayoutProperty(
			"note-target-line",
			"visibility",
			state.targetOutlineGeoJSON.features.length > 0 ? "visible" : "none",
		);
		this.map.setPaintProperty(
			"note-target-line",
			"line-color",
			state.targetEntry && !isNoneStatusId(state.targetEntry.effectiveStatus)
				? getStatusColor(state.targetEntry.effectiveStatus, this.plugin.settings)
				: colors.textNormal,
		);

		const showLabels = this.plugin.settings.showPlaceLabels ? "visible" : "none";
		this.map.setLayoutProperty("places-label", "visibility", showLabels);
		if (this.map.getLayer("note-siblings-label")) {
			this.map.setLayoutProperty("note-siblings-label", "visibility", showLabels);
		}
		applyColoredLabelPaintsToMap(
			this.map,
			colors,
			this.plugin.settings,
			state.targetEntry && (state.mode === "country" || state.mode === "city")
				? [state.targetEntry]
				: [],
			createDefaultMapFilters(this.plugin.settings),
			(osm) => this.plugin.geocoder?.getCachedPolygon?.(osm) ?? null,
		);

		const cameraKey = this.makeCameraKey(state);
		if (state.mode !== "empty" && (options.forceCamera || cameraKey !== this.lastCameraKey)) {
			this.lastCameraKey = cameraKey;
			this.frameCameraForState(state);
		} else if (state.mode === "empty") {
			this.lastCameraKey = null;
		}
	}

	private frameCameraForState(state: NoteMapRenderState): void {
		if (!this.map) {
			return;
		}
		if (state.bounds) {
			this.map.fitBounds(state.bounds, {
				padding: state.mode === "country" ? 26 : 36,
				duration: 0,
			});
			return;
		}
		this.map.jumpTo({
			center: state.center,
			zoom: state.zoom,
		});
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

		const state = this.computeCurrentState();
		this.updateStubVisibility(state);
		syncMapEmojiImages(this.map, [
			...state.primaryPlacesGeoJSON.features,
			...state.siblingPlacesGeoJSON.features,
		]);
		const colors = readObsidianMapColors(this.mapContainerEl);
		this.map.setStyle(buildNoteMapStyle(colors, this.plugin.settings, state), {
			diff: true,
		});
	}

	private destroyMap(): void {
		if (this.styleSyncTimer !== null) {
			window.clearTimeout(this.styleSyncTimer);
			this.styleSyncTimer = null;
		}
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.map?.remove();
		this.map = null;
		this.mapContainerEl = null;
		this.stubEl?.remove();
		this.stubEl = null;
		this.stubBindBtnEl = null;
		this.stubGmapsBtnEl = null;
		this.lastCameraKey = null;
		this.wasStubVisible = false;
	}
}
