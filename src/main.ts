import { Events, Menu, Notice, Plugin, TFile } from "obsidian";
import { BindToMapModal, saveCoordinatesWithCityPolygon } from "./bindModal";
import { normalizeLongitude } from "./countries";
import { CityPolygonSync } from "./cityPolygonSync";
import { Geocoder } from "./geocoder";
import { disposeMapLibreWorker, initMapLibreWorker } from "./mapWorker";
import {
	addGoogleMapsMenuItem,
	addStatusMenuItems,
	addTypeMenuItems,
	ensureDefaultTemplate,
	type EnsureDefaultTemplateResult,
	setNoteStatus,
} from "./noteActions";
import {
	extractFirstElementString,
	isTravelNotePath,
	NoteIndex,
	parseGoogleMapsUrl,
	parseTravelNoteCategory,
	type RawNoteStatus,
	type TravelNoteType,
} from "./noteIndex";
import {
	BUILTIN_STATUS_IDS,
	createDefaultRegistry,
	getStatusById,
	getStatusColor,
	getStatusDisplayLabel,
	getStatusEmoji,
	isNoneStatusId,
	resolveStatusFromYaml,
} from "./registry";
import {
	DEFAULT_SETTINGS,
	mergeSettings,
	needsRegistryMigration,
	type RawSettingsInput,
	type Settings,
	TravelAtlasSettingTab,
} from "./settings";
import { VIEW_TYPE_WORLD_MAP, WorldMapView } from "./worldMapView";
import { VIEW_TYPE_NOTE_MAP, NoteMapView } from "./noteMapView";
import { readFrontmatterField } from "./fields";
import { applyPluginLanguage, tr } from "./i18n";
import {
	type MetadataMenuClassInspection,
	type MetadataMenuFieldKind,
	createMetadataMenuClassFile,
	inspectMetadataMenuClassStatus,
	syncValueToMetadataMenuClass,
} from "./metadataMenuSync";

/**
 * Основной класс плагина Travel Atlas.
 */
export default class TravelAtlasPlugin extends Plugin {
	settings: Settings = {
		...DEFAULT_SETTINGS,
		registry: createDefaultRegistry(),
	};
	noteIndex!: NoteIndex;
	geocoder!: Geocoder;
	readonly events = new Events();
	private statusBarEl: HTMLElement | null = null;
	private statusBarDotEl: HTMLElement | null = null;
	private statusBarTextEl: HTMLElement | null = null;
	private lastActiveMarkdownPath: string | null = null;
	private settingsSaveQueue: Promise<void> = Promise.resolve();

	async onload(): Promise<void> {

		await this.loadSettings();
		this.addSettingTab(new TravelAtlasSettingTab(this.app, this));

		this.noteIndex = new NoteIndex(this, () => this.settings);
		this.noteIndex.start();
		this.geocoder = new Geocoder(this);
		new CityPolygonSync(this).start();

		initMapLibreWorker();

		this.registerView(
			VIEW_TYPE_WORLD_MAP,
			(leaf) => new WorldMapView(leaf, this),
		);
		this.registerView(
			VIEW_TYPE_NOTE_MAP,
			(leaf) => new NoteMapView(leaf, this),
		);

		const commands = tr().commands;
		this.addRibbonIcon("map", commands.openWorldMap, () => {
			void this.activateWorldMapView();
		});
		this.addRibbonIcon("compass", commands.openNoteMap, () => {
			void this.activateNoteMapView();
		});
		this.addRibbonIcon("map-pin", commands.bindActiveToMap, () => {
			this.openBindModalForActiveNote();
		});

		this.addCommand({
			id: "open-world-map",
			name: commands.openWorldMap,
			icon: "map",
			callback: () => {
				void this.activateWorldMapView();
			},
		});

		this.addCommand({
			id: "open-note-map",
			name: commands.openNoteMap,
			icon: "compass",
			callback: () => {
				void this.activateNoteMapView();
			},
		});

		this.addCommand({
			id: "bind-to-map",
			name: commands.bindToMap,
			icon: "map-pin",
			checkCallback: (checking) => {
				const activeFile = this.resolveTargetMarkdownFile();
				if (!activeFile) {
					return false;
				}
				if (!checking) {
					new BindToMapModal(this, activeFile).open();
				}
				return true;
			},
		});

		const statusCommands: ReadonlyArray<{
			id: string;
			name: string;
			icon: string;
			statusId: RawNoteStatus;
		}> = [
			{
				id: "mark-visited",
				name: commands.markVisited,
				icon: "check",
				statusId: BUILTIN_STATUS_IDS.VISITED,
			},
			{
				id: "mark-wishlist",
				name: commands.addToWishlist,
				icon: "bookmark",
				statusId: BUILTIN_STATUS_IDS.WISHLIST,
			},
			{
				id: "clear-status",
				name: commands.clearStatus,
				icon: "x",
				statusId: null,
			},
		];

		for (const cmd of statusCommands) {
			this.addCommand({
				id: cmd.id,
				name: cmd.name,
				icon: cmd.icon,
				checkCallback: (checking) => {
					const activeFile = this.resolveTargetMarkdownFile();
					if (!activeFile) {
						return false;
					}
					if (!checking) {
						const targetStatus = cmd.statusId
							? getStatusById(this.settings, cmd.statusId)
							: null;
						const nextStatusId =
							targetStatus && !isNoneStatusId(targetStatus.id)
								? targetStatus.id
								: null;
						const notice =
							nextStatusId && targetStatus
								? tr().notices.statusSet(targetStatus.label)
								: tr().notices.statusCleared;
						void setNoteStatus(this, activeFile, nextStatusId)
							.then(() => {
								new Notice(notice);
							})
							.catch((error) => {
								const msg = error instanceof Error ? error.message : String(error);
								new Notice(tr().notices.statusUpdateFailed(msg));
							});
					}
					return true;
				},
			});
		}

		this.setupStatusBar();
		this.registerNoteMenuItems();
	}

	onunload(): void {
		this.statusBarEl = null;
		this.statusBarDotEl = null;
		this.statusBarTextEl = null;
		disposeMapLibreWorker();
	}

	async loadSettings(): Promise<void> {
		const loaded = (await this.loadData()) as RawSettingsInput | null;
		const shouldSaveMigration = needsRegistryMigration(loaded);
		this.settings = mergeSettings(loaded);
		applyPluginLanguage(this.settings.language);
		if (shouldSaveMigration && typeof this.saveData === "function") {
			await this.saveData(this.settings);
		}
	}

	async saveSettings(): Promise<void> {
		this.noteIndex?.recomputeStatuses();
		this.events.trigger("settings-changed");

		const snapshot = mergeSettings(this.settings);
		const task = this.settingsSaveQueue.then(() => this.saveData(snapshot));
		this.settingsSaveQueue = task.then(
			() => undefined,
			() => undefined,
		);
		await task;
	}

	async clearCache(): Promise<number> {
		return this.geocoder.clearCache();
	}

	async ensureDefaultTemplate(): Promise<EnsureDefaultTemplateResult> {
		return ensureDefaultTemplate(this.app, this.settings);
	}

	async syncMetadataMenuOption(
		kind: MetadataMenuFieldKind,
		label: string,
	): Promise<void> {
		await syncValueToMetadataMenuClass(this, kind, label);
	}

	async createMetadataMenuClass(): Promise<{ created: boolean; path: string } | null> {
		return createMetadataMenuClassFile(this);
	}

	async inspectMetadataMenuClass(): Promise<MetadataMenuClassInspection> {
		return inspectMetadataMenuClassStatus(
			this.app,
			this.settings.metadataMenuClassName,
		);
	}

	async activateWorldMapView(): Promise<WorldMapView | null> {
		const { workspace } = this.app;

		let leaf = workspace.getLeavesOfType(VIEW_TYPE_WORLD_MAP)[0];
		if (!leaf) {
			leaf = workspace.getLeaf("tab");
			await leaf.setViewState({
				type: VIEW_TYPE_WORLD_MAP,
				active: true,
			});
		}

		await workspace.revealLeaf(leaf);
		return leaf.view instanceof WorldMapView ? leaf.view : null;
	}

	async activateNoteMapView(): Promise<NoteMapView | null> {
		const { workspace } = this.app;

		let leaf = workspace.getLeavesOfType(VIEW_TYPE_NOTE_MAP)[0];
		if (!leaf) {
			const rightLeaf = workspace.getRightLeaf(false) ?? workspace.getRightLeaf(true);
			leaf = rightLeaf ?? workspace.getLeaf("tab");
			await leaf.setViewState({
				type: VIEW_TYPE_NOTE_MAP,
				active: true,
			});
		}

		await workspace.revealLeaf(leaf);
		return leaf.view instanceof NoteMapView ? leaf.view : null;
	}

	openBindModalForActiveNote(): void {
		const file = this.resolveTargetMarkdownFile();
		if (!file) {
			new Notice(tr().notices.openNoteToBind);
			return;
		}
		new BindToMapModal(this, file).open();
	}

	resolveTargetMarkdownFile(): TFile | null {
		const active = this.app.workspace.getActiveFile();
		if (active instanceof TFile && active.extension === "md") {
			this.lastActiveMarkdownPath = active.path;
			return active;
		}

		if (this.lastActiveMarkdownPath) {
			const candidate = this.app.vault.getAbstractFileByPath(this.lastActiveMarkdownPath);
			if (
				candidate instanceof TFile &&
				candidate.extension === "md" &&
				this.app.workspace.getLeavesOfType("markdown").length > 0
			) {
				return candidate;
			}
			this.lastActiveMarkdownPath = null;
		}

		return null;
	}

	private trackActiveMarkdownFile(file: TFile | null): void {
		if (file instanceof TFile && file.extension === "md") {
			this.lastActiveMarkdownPath = file.path;
		} else if (!file && this.app.workspace.getLeavesOfType("markdown").length === 0) {
			this.lastActiveMarkdownPath = null;
		}
	}

	private setupStatusBar(): void {
		if (typeof this.addStatusBarItem !== "function") {
			return;
		}

		const statusBarItem = this.addStatusBarItem();
		statusBarItem.addClass("mod-clickable", "travel-atlas-status-bar-item");
		statusBarItem.setAttribute("aria-label", tr().statusBar.ariaLabel);

		this.statusBarEl = statusBarItem;
		this.statusBarDotEl = statusBarItem.createSpan({ cls: "travel-atlas-status-dot" });
		this.statusBarTextEl = statusBarItem.createSpan({ cls: "travel-atlas-status-text" });

		this.registerDomEvent(statusBarItem, "click", (evt) => {
			this.openQuickActionsMenu(evt);
		});

		this.registerEvent(
			this.app.workspace.on("file-open", (file) => {
				this.trackActiveMarkdownFile(file);
				this.updateStatusBar();
			}),
		);
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", () => {
				this.trackActiveMarkdownFile(this.app.workspace.getActiveFile());
				this.updateStatusBar();
			}),
		);
		this.registerEvent(
			this.noteIndex.on("changed", () => {
				this.updateStatusBar();
			}),
		);
		this.registerEvent(
			this.events.on("settings-changed", () => {
				this.updateStatusBar();
			}),
		);

		this.trackActiveMarkdownFile(this.app.workspace.getActiveFile());
		this.updateStatusBar();
	}

	private updateStatusBar(): void {
		if (!this.statusBarEl || !this.statusBarDotEl || !this.statusBarTextEl) {
			return;
		}

		const file = this.resolveTargetMarkdownFile();
		if (!file) {
			this.statusBarDotEl.toggleClass("is-hidden", true);
			this.statusBarDotEl.setText("");
			this.statusBarTextEl.setText("Travel Atlas");
			return;
		}

		const entry = this.noteIndex.getByPath(file.path);
		this.statusBarDotEl.toggleClass("is-hidden", false);

		if (!entry) {
			this.statusBarDotEl.toggleClass("travel-atlas-status-emoji", false);
			this.statusBarDotEl.toggleClass("travel-atlas-status-dot", true);
			this.statusBarDotEl.setText("");
			this.statusBarDotEl.toggleClass("is-unbound", true);
			this.statusBarDotEl.setCssProps({ "--travel-atlas-dot-color": "" });
			this.statusBarTextEl.setText(tr().statusBar.unbound);
			return;
		}

		const statusEmoji = getStatusEmoji(entry.effectiveStatus, this.settings);
		if (statusEmoji) {
			this.statusBarDotEl.toggleClass("travel-atlas-status-dot", false);
			this.statusBarDotEl.toggleClass("travel-atlas-status-emoji", true);
			this.statusBarDotEl.toggleClass("is-unbound", false);
			this.statusBarDotEl.setCssProps({ "--travel-atlas-dot-color": "" });
			this.statusBarDotEl.setText(statusEmoji);
		} else {
			this.statusBarDotEl.toggleClass("travel-atlas-status-emoji", false);
			this.statusBarDotEl.toggleClass("travel-atlas-status-dot", true);
			this.statusBarDotEl.toggleClass("is-unbound", false);
			this.statusBarDotEl.setText("");
			this.statusBarDotEl.setCssProps({ "--travel-atlas-dot-color": getStatusColor(
				entry.effectiveStatus,
				this.settings,
			) });
		}

		if (isNoneStatusId(entry.effectiveStatus)) {
			this.statusBarTextEl.setText(tr().statusBar.onMap);
		} else {
			this.statusBarTextEl.setText(
				tr().statusBar.withStatus(
					getStatusDisplayLabel(entry.effectiveStatus, this.settings).toLowerCase(),
				),
			);
		}
	}

	private resolveMenuNoteState(file: TFile): {
		typeId: TravelNoteType | null;
		rawStatus: RawNoteStatus;
		googleMapsUrl: string | null;
	} {
		const entry = this.noteIndex.getByPath(file.path);
		if (entry) {
			return {
				typeId: entry.type,
				rawStatus: entry.rawStatus,
				googleMapsUrl: entry.googleMapsUrl ?? null,
			};
		}
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
		const category = parseTravelNoteCategory(fm, this.settings);
		const rawStatusStr = extractFirstElementString(readFrontmatterField(fm, "status"));
		const matchedStatus = rawStatusStr
			? resolveStatusFromYaml(this.settings, rawStatusStr)
			: null;
		return {
			typeId: category?.type ?? null,
			rawStatus: matchedStatus ? matchedStatus.id : null,
			googleMapsUrl: parseGoogleMapsUrl(fm),
		};
	}

	private openQuickActionsMenu(evt: MouseEvent): void {
		const menu = new Menu();
		const file = this.resolveTargetMarkdownFile();
		const strings = tr();

		if (file) {
			const noteState = this.resolveMenuNoteState(file);
			menu.addItem((item) =>
				item
					.setTitle(strings.statusBar.bindNote(file.basename))
					.setIcon("map-pin")
					.onClick(() => {
						new BindToMapModal(this, file).open();
					}),
			);
			menu.addItem((item) =>
				item
					.setTitle(strings.statusBar.pickPointOnMap)
					.setIcon("crosshair")
					.onClick(() => {
						void this.startPickPointOnMap(file, noteState.typeId);
					}),
			);
			menu.addSeparator();
			addStatusMenuItems(menu, this, file, noteState.rawStatus, {
				showSuccessNotice: true,
			});
			menu.addSeparator();
			addTypeMenuItems(menu, this, file, noteState.typeId, {
				showSuccessNotice: true,
			});
			addGoogleMapsMenuItem(menu, noteState.googleMapsUrl);
			menu.addSeparator();
		}

		menu.addItem((item) =>
			item
				.setTitle(strings.menu.openNoteMap)
				.setIcon("compass")
				.onClick(() => {
					void this.activateNoteMapView();
				}),
		);
		menu.addItem((item) =>
			item
				.setTitle(strings.menu.openWorldMap)
				.setIcon("map")
				.onClick(() => {
					void this.activateWorldMapView();
				}),
		);

		menu.showAtMouseEvent(evt);
	}

	private registerNoteMenuItems(): void {
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, abstractFile) => {
				if (!(abstractFile instanceof TFile) || abstractFile.extension !== "md") {
					return;
				}
				const entry = this.noteIndex.getByPath(abstractFile.path);
				if (
					!entry &&
					!isTravelNotePath(abstractFile.path, this.settings.travelRootFolder)
				) {
					return;
				}
				const noteState = this.resolveMenuNoteState(abstractFile);
				const strings = tr();

				menu.addSeparator();
				menu.addItem((item) =>
					item
						.setTitle(strings.menu.bindToMap)
						.setIcon("map-pin")
						.onClick(() => {
							new BindToMapModal(this, abstractFile).open();
						}),
				);
				menu.addItem((item) =>
					item
						.setTitle(strings.menu.openNoteMap)
						.setIcon("compass")
						.onClick(() => {
							void this.openFileAndActivateNoteMap(abstractFile);
						}),
				);
				addGoogleMapsMenuItem(menu, noteState.googleMapsUrl);
			}),
		);
	}

	private async openFileAndActivateNoteMap(file: TFile): Promise<void> {
		this.lastActiveMarkdownPath = file.path;
		if (this.app.workspace.getActiveFile()?.path !== file.path) {
			const targetLeaf =
				this.app.workspace.getLeavesOfType("markdown")[0] ??
				this.app.workspace.getLeaf("tab");
			await targetLeaf.openFile(file);
		}
		await this.activateNoteMapView();
	}

	async startPickPointOnMap(
		file: TFile,
		fallbackType: TravelNoteType | null,
		bindingOptions?: {
			overwriteType?: boolean;
			statusUpdate?: { nextStatus: RawNoteStatus };
		},
	): Promise<void> {
		const view = await this.activateWorldMapView();
		if (!view) {
			new Notice(tr().notices.worldMapOpenFailed);
			return;
		}

		view.enterPointPickMode({
			file,
			fallbackType,
			onPick: async (lat, lon) => {
				await saveCoordinatesWithCityPolygon(this, file, {
					lat,
					lon,
					fallbackType,
					overwriteType: bindingOptions?.overwriteType,
					statusUpdate: bindingOptions?.statusUpdate,
				});
				new Notice(
					tr().notices.coordsSaved(file.basename, lat, normalizeLongitude(lon)),
				);
			},
		});
	}
}
