import {
	ButtonComponent,
	DropdownComponent,
	Modal,
	Notice,
	Setting,
	TextComponent,
	TFolder,
} from "obsidian";
import { findCountryIdByCoordinates, normalizeLongitude } from "./countries";
import { resolveCountryId } from "./countryCodes";
import { YAML_FIELDS } from "./fields";
import { tr } from "./i18n";
import type TravelAtlasPlugin from "./main";
import {
	createNoteWithTemplate,
	findDefaultTemplateFile,
	getDefaultTemplatePath,
	getMatchingTemplatesForType,
	getMissingFolderPaths,
	normalizeNoteFilePathInput,
	resolveCountryFolderAndLabel,
	sanitizePathSegment,
} from "./noteActions";
import { TRAVEL_ROOT_FOLDER } from "./noteIndex";
import {
	findTypeInRegistry,
	getAllTypes,
	getTypeDisplayLabel,
	getTypeEntryByGeometry,
	getTypeGeometry,
	type TypeGeometry,
} from "./registry";
import {
	confirmActionModal,
	findVaultFileByPathCaseInsensitive,
	type Settings,
} from "./settings";

export interface MapNoteCreationSeed {
	kind: TypeGeometry;
	lat?: number;
	lon?: number;
	countryId?: string | null;
	countryLabel?: string | null;
	defaultTitle?: string;
	osm?: string | null;
	parentCityFolder?: string | null;
}

function collectCountryFolderOptions(
	plugin: Pick<TravelAtlasPlugin, "app">,
	countryRootFolder: string,
	priorityFolder: string | null,
): string[] {
	const found = new Set<string>();
	found.add(countryRootFolder);
	if (priorityFolder) {
		found.add(priorityFolder);
	}

	const prefix = `${countryRootFolder}/`;
	const loadedFiles = plugin.app.vault.getAllLoadedFiles?.() ?? [];
	for (const item of loadedFiles) {
		if (item instanceof TFolder && item.path.startsWith(prefix)) {
			found.add(item.path);
		}
	}

	if (found.size <= 1) {
		const mdFiles = plugin.app.vault.getMarkdownFiles?.() ?? [];
		for (const file of mdFiles) {
			if (!file.path.startsWith(prefix)) {
				continue;
			}
			const slashIdx = file.path.lastIndexOf("/");
			if (slashIdx > countryRootFolder.length) {
				found.add(file.path.slice(0, slashIdx));
			}
		}
	}

	const list = Array.from(found);
	list.sort((a, b) => {
		if (priorityFolder) {
			if (a === priorityFolder) return -1;
			if (b === priorityFolder) return 1;
		}
		if (a === countryRootFolder) return -1;
		if (b === countryRootFolder) return 1;
		return a.localeCompare(b, "ru");
	});
	return list.slice(0, 10);
}

/**
 * Модальное окно создания новой заметки прямо с карты (по стране, городу, точке или пустому месту).
 */
export class CreateNoteFromMapModal extends Modal {
	private plugin: TravelAtlasPlugin;
	private seed: MapNoteCreationSeed;
	private isSaving = false;
	private isReverseLoading = false;
	private isClosed = false;

	constructor(plugin: TravelAtlasPlugin, seed: MapNoteCreationSeed) {
		super(plugin.app);
		this.plugin = plugin;
		this.seed = seed;
	}

	onOpen(): void {
		this.isClosed = false;
		this.isSaving = false;
		this.isReverseLoading = false;

		const settings: Settings = this.plugin.settings;
		const travelRootFolder =
			settings.travelRootFolder?.trim().replace(/^\/+|\/+$/g, "") ||
			TRAVEL_ROOT_FOLDER;
		const hasCoords =
			typeof this.seed.lat === "number" &&
			Number.isFinite(this.seed.lat) &&
			typeof this.seed.lon === "number" &&
			Number.isFinite(this.seed.lon);
		const normLon = hasCoords ? normalizeLongitude(this.seed.lon as number) : null;

		const resolvedCountryId =
			resolveCountryId(this.seed.countryId) ??
			(hasCoords && normLon !== null
				? findCountryIdByCoordinates(this.seed.lat as number, normLon)
				: null);
		const countryInfo = resolveCountryFolderAndLabel(
			this.plugin,
			resolvedCountryId,
			this.seed.countryLabel,
		);
		const countryFolderSeg = sanitizePathSegment(
			countryInfo.folderName || countryInfo.displayName || "",
		);
		const countryRootFolder = countryFolderSeg
			? `${travelRootFolder}/${countryFolderSeg}`
			: travelRootFolder;

		const existingParentCityFolder =
			this.seed.parentCityFolder &&
			this.plugin.app.vault.getAbstractFileByPath(this.seed.parentCityFolder) instanceof
				TFolder
				? this.seed.parentCityFolder
				: null;

		let selectedTypeId = getTypeEntryByGeometry(settings, this.seed.kind).id;
		let selectedTemplateChoice = "__auto__";
		let draftTitle = this.seed.defaultTitle?.trim() || "";
		if (!draftTitle && this.seed.kind === "country") {
			draftTitle = countryInfo.displayName || countryFolderSeg || "";
		}
		let draftOsm = this.seed.osm ?? null;
		let selectedPlaceFolderOverride: string | null = null;
		let pathEditedManually = false;

		const computeDefaultFilePath = (typeId: string, titleValue: string): string => {
			const geom = getTypeGeometry(settings, typeId);
			const cleanName = sanitizePathSegment(titleValue);
			if (geom === "country") {
				const countrySeg = sanitizePathSegment(
					countryInfo.folderName || countryInfo.displayName || cleanName,
				);
				const folder = countrySeg
					? `${travelRootFolder}/${countrySeg}`
					: travelRootFolder;
				const fileBase = cleanName || countrySeg || tr().common.country;
				return `${folder}/${fileBase}.md`;
			}
			if (geom === "city") {
				const citySeg = cleanName || tr().common.city;
				const folder = `${countryRootFolder}/${citySeg}`;
				return `${folder}/${citySeg}.md`;
			}
			const placeFolder =
				selectedPlaceFolderOverride || existingParentCityFolder || countryRootFolder;
			const placeBase = cleanName || tr().common.newNote;
			return `${placeFolder}/${placeBase}.md`;
		};

		let draftFilePath = computeDefaultFilePath(selectedTypeId, draftTitle);

		const modalTitle =
			this.seed.kind === "country"
				? tr().createModal.titleCountry
				: this.seed.kind === "city"
					? tr().createModal.titleCity
					: tr().createModal.titlePlace;
		this.setTitle(modalTitle);
		this.modalEl.addClass("travel-atlas-create-note-modal");

		const { contentEl } = this;
		contentEl.empty();

		const metaParts: string[] = [];
		if (countryInfo.displayName || resolvedCountryId) {
			metaParts.push(
				tr().createModal.countryMeta(
					countryInfo.displayName || resolvedCountryId || "",
					resolvedCountryId || null,
				),
			);
		}
		if (hasCoords && normLon !== null) {
			metaParts.push(
				tr().createModal.coordsMeta(
					this.seed.lat as number,
					normLon,
				),
			);
		}
		if (metaParts.length > 0) {
			contentEl.createDiv({
				cls: "travel-atlas-create-meta",
				text: metaParts.join(" · "),
			});
		}

		let titleComp!: TextComponent;
		let pathComp!: TextComponent;
		let templateSetting!: Setting;
		let templateDropdownHostEl!: HTMLElement;
		let templateInfoEl: HTMLElement | null = null;
		let subfolderChipsEl: HTMLElement | null = null;
		let pathStatusEl: HTMLElement | null = null;
		let errorEl: HTMLElement | null = null;

		const setError = (msg: string) => {
			if (!errorEl) {
				return;
			}
			errorEl.setText(msg);
			errorEl.toggleClass("is-visible", msg.length > 0);
		};

		const syncTemplateControl = () => {
			const matchInfo = getMatchingTemplatesForType(
				this.plugin.app,
				settings,
				selectedTypeId,
			);
			const showDropdown = matchInfo.matchingEntries.length > 1;
			templateSetting.settingEl.toggleClass("is-hidden", !showDropdown);

			if (showDropdown) {
				templateDropdownHostEl.empty();
				const defaultSelected =
					matchInfo.defaultEntry?.id ?? matchInfo.matchingEntries[0].id;
				if (
					selectedTemplateChoice === "__auto__" ||
					!matchInfo.matchingEntries.some((t) => t.id === selectedTemplateChoice)
				) {
					selectedTemplateChoice = defaultSelected;
				}
				const options: Record<string, string> = {};
				for (const entry of matchInfo.matchingEntries) {
					const isDef = matchInfo.defaultEntry?.id === entry.id;
					options[entry.id] = isDef
						? tr().createModal.templateDefaultSuffix(entry.name)
						: entry.name;
				}
				new DropdownComponent(templateDropdownHostEl)
					.addOptions(options)
					.setValue(selectedTemplateChoice)
					.onChange((value) => {
						selectedTemplateChoice = value;
					});
				templateInfoEl?.toggleClass("is-hidden", true);
				return;
			}

			if (matchInfo.matchingEntries.length === 1) {
				selectedTemplateChoice = matchInfo.matchingEntries[0].id;
				if (templateInfoEl) {
					templateInfoEl.setText(
						tr().createModal.templateSingleInfo(
							matchInfo.matchingEntries[0].name,
							matchInfo.matchingEntries[0].path,
						),
					);
					templateInfoEl.toggleClass("is-hidden", false);
				}
				return;
			}

			selectedTemplateChoice = "__auto__";
			const existingC1 = findDefaultTemplateFile(this.plugin.app, settings);
			const defaultC1Path = existingC1?.path ?? getDefaultTemplatePath(settings);
			const hasC1 = Boolean(existingC1);
			if (templateInfoEl) {
				templateInfoEl.setText(
					hasC1
						? tr().createModal.templateC1Info(defaultC1Path)
						: tr().createModal.templateBuiltinInfo,
				);
				templateInfoEl.toggleClass("is-hidden", false);
			}
		};

		const syncPathStatus = () => {
			if (!pathStatusEl) {
				return;
			}
			const parsed = normalizeNoteFilePathInput(draftFilePath);
			if (!parsed) {
				pathStatusEl.setText(tr().createModal.invalidFilePathShort);
				pathStatusEl.toggleClass("is-conflict", true);
				return;
			}
			const existing =
				this.plugin.app.vault.getAbstractFileByPath(parsed.notePath) ||
				findVaultFileByPathCaseInsensitive(this.plugin.app, parsed.notePath);
			if (existing) {
				pathStatusEl.setText(tr().createModal.fileAlreadyExists(parsed.notePath));
				pathStatusEl.toggleClass("is-conflict", true);
				return;
			}

			try {
				const missing = getMissingFolderPaths(this.plugin.app, parsed.folderPath);
				if (missing.length > 0) {
					pathStatusEl.setText(
						tr().createModal.folderMissingWillConfirm(parsed.folderPath),
					);
				} else {
					pathStatusEl.setText(
						parsed.folderPath
							? tr().createModal.folderExists(parsed.folderPath)
							: tr().createModal.vaultRootFolder,
					);
				}
				pathStatusEl.toggleClass("is-conflict", false);
			} catch (err) {
				pathStatusEl.setText(err instanceof Error ? err.message : String(err));
				pathStatusEl.toggleClass("is-conflict", true);
			}
		};

		const syncAutoFilePathIfNeeded = () => {
			if (pathEditedManually) {
				return;
			}
			draftFilePath = computeDefaultFilePath(selectedTypeId, draftTitle);
			pathComp?.setValue(draftFilePath);
		};

		const subfolderOptions = collectCountryFolderOptions(
			this.plugin,
			countryRootFolder,
			existingParentCityFolder,
		);

		const syncSubfolderChips = () => {
			if (!subfolderChipsEl) {
				return;
			}
			const geom = getTypeGeometry(settings, selectedTypeId);
			const shouldShow = geom === "point" && subfolderOptions.length > 1;
			subfolderChipsEl.toggleClass("is-hidden", !shouldShow);
			if (!shouldShow) {
				return;
			}
			subfolderChipsEl.empty();
			const parsedCurrent = normalizeNoteFilePathInput(draftFilePath);
			const activeFolder = parsedCurrent?.folderPath ?? "";

			for (const folderOption of subfolderOptions) {
				const shortLabel =
					folderOption === countryRootFolder
						? countryFolderSeg || travelRootFolder
						: folderOption.startsWith(`${countryRootFolder}/`)
							? folderOption.slice(countryRootFolder.length + 1)
							: folderOption;
				const chipBtn = subfolderChipsEl.createEl("button", {
					cls: "travel-atlas-create-folder-chip",
					text: shortLabel,
					attr: { type: "button", title: folderOption },
				});
				chipBtn.toggleClass("is-active", activeFolder === folderOption);
				chipBtn.addEventListener("click", () => {
					const parsedNow = normalizeNoteFilePathInput(draftFilePath);
					const liveBase =
						sanitizePathSegment(draftTitle) ||
						parsedNow?.fileBase ||
						tr().common.newNote;
					selectedPlaceFolderOverride = folderOption;
					pathEditedManually = false;
					draftFilePath = `${folderOption}/${liveBase}.md`;
					pathComp.setValue(draftFilePath);
					syncSubfolderChips();
					syncPathStatus();
				});
			}
		};

		const handleSubmit = async () => {
			if (this.isSaving || this.isClosed) {
				return;
			}
			setError("");

			const parsedPath = normalizeNoteFilePathInput(draftFilePath);
			if (!parsedPath) {
				setError(tr().errors.enterValidFilePath);
				return;
			}

			this.isSaving = true;
			try {
				const createdFile = await createNoteWithTemplate(this.plugin, {
					filePath: parsedPath.notePath,
					typeId: selectedTypeId,
					templateChoice: selectedTemplateChoice,
					lat: hasCoords ? this.seed.lat : null,
					lon: normLon,
					countryId: resolvedCountryId,
					osm: draftOsm,
					confirmCreateFolders: (targetFolder) =>
						confirmActionModal(this.plugin.app, {
							title: tr().createModal.confirmCreateFolderTitle,
							message: tr().createModal.confirmCreateFolderMsg(
								targetFolder,
								parsedPath.notePath,
							),
							confirmText: tr().createModal.confirmCreateFolderBtn,
							confirmClass: "mod-cta",
						}),
				});
				if (createdFile && !this.isClosed) {
					this.close();
				}
			} catch (error) {
				const msg = error instanceof Error ? error.message : String(error);
				setError(msg);
			} finally {
				this.isSaving = false;
			}
		};

		const nameSetting = new Setting(contentEl)
			.setName(tr().createModal.nameLabel)
			.setDesc(tr().createModal.nameDesc)
			.addText((text) => {
				titleComp = text;
				text
					.setPlaceholder(
						this.seed.kind === "city"
							? tr().createModal.namePlaceholderCity
							: this.seed.kind === "country"
								? tr().createModal.namePlaceholderCountry
								: tr().createModal.namePlaceholderPoint,
					)
					.setValue(draftTitle)
					.onChange((value) => {
						draftTitle = value;
						setError("");
						syncAutoFilePathIfNeeded();
						syncPathStatus();
					});
				text.inputEl.addEventListener("keydown", (evt) => {
					if (evt.key === "Enter") {
						evt.preventDefault();
						void handleSubmit();
					}
				});
				if (
					typeof window !== "undefined" &&
					typeof window.requestAnimationFrame === "function"
				) {
					window.requestAnimationFrame(() => text.inputEl.focus?.());
				} else {
					text.inputEl.focus?.();
				}
			});

		if (
			hasCoords &&
			normLon !== null &&
			this.seed.kind !== "country" &&
			typeof this.plugin.geocoder?.reverse === "function"
		) {
			nameSetting.addButton((btn) =>
				btn
					.setButtonText(tr().createModal.fromOsmBtn)
					.setTooltip(tr().createModal.fromOsmTooltip)
					.onClick(async () => {
						if (this.isReverseLoading || this.isClosed) {
							return;
						}
						this.isReverseLoading = true;
						btn.setButtonText(tr().createModal.searchingShort);
						try {
							const res = await this.plugin.geocoder.reverse(
								this.seed.lat as number,
								normLon,
							);
							if (this.isClosed) {
								return;
							}
							const candidateName =
								res?.name?.trim() ||
								res?.displayName?.split(",")[0]?.trim() ||
								"";
							if (!candidateName) {
								new Notice(tr().notices.osmNoTitle);
								return;
							}
							draftTitle = candidateName;
							titleComp.setValue(candidateName);
							if (res?.osm && !draftOsm) {
								draftOsm = res.osm;
							}
							setError("");
							syncAutoFilePathIfNeeded();
							syncPathStatus();
						} catch (error) {
							const msg = error instanceof Error ? error.message : String(error);
							new Notice(tr().notices.osmLookupFailed(msg));
						} finally {
							this.isReverseLoading = false;
							if (!this.isClosed) {
								btn.setButtonText(tr().createModal.fromOsmBtn);
							}
						}
					}),
			);
		}

		const typeOptions: Record<string, string> = {};
		for (const typeDef of getAllTypes(settings)) {
			const label = getTypeDisplayLabel(settings, typeDef.id);
			typeOptions[typeDef.id] = typeDef.emoji ? `${typeDef.emoji} ${label}` : label;
		}

		new Setting(contentEl)
			.setName(tr().createModal.typeLabel)
			.setDesc(tr().createModal.typeDesc(YAML_FIELDS.type))
			.addDropdown((dropdown) =>
				dropdown
					.addOptions(typeOptions)
					.setValue(selectedTypeId)
					.onChange((value) => {
						const matched = findTypeInRegistry(settings, value);
						if (!matched) {
							return;
						}
						selectedTypeId = matched.id;
						if (matched.geometry === "country" && !draftTitle.trim()) {
							draftTitle = countryInfo.displayName || countryFolderSeg || "";
							titleComp.setValue(draftTitle);
						}
						syncAutoFilePathIfNeeded();
						syncSubfolderChips();
						syncTemplateControl();
						syncPathStatus();
					}),
			);

		templateSetting = new Setting(contentEl)
			.setName(tr().createModal.templateLabel)
			.setDesc(tr().createModal.templateDesc);
		templateDropdownHostEl = templateSetting.controlEl;
		templateInfoEl = contentEl.createDiv({ cls: "travel-atlas-create-template-info" });
		syncTemplateControl();

		new Setting(contentEl)
			.setName(tr().createModal.pathLabel)
			.setDesc(tr().createModal.pathDesc)
			.addText((text) => {
				pathComp = text;
				text.inputEl.addClass("travel-atlas-create-path-input");
				text
					.setPlaceholder(`${travelRootFolder}/...`)
					.setValue(draftFilePath)
					.onChange((value) => {
						pathEditedManually = true;
						draftFilePath = value;
						setError("");
						syncSubfolderChips();
						syncPathStatus();
					});
				text.inputEl.addEventListener("keydown", (evt) => {
					if (evt.key === "Enter") {
						evt.preventDefault();
						void handleSubmit();
					}
				});
			});

		subfolderChipsEl = contentEl.createDiv({ cls: "travel-atlas-create-folder-chips" });
		syncSubfolderChips();

		pathStatusEl = contentEl.createDiv({ cls: "travel-atlas-create-path-preview" });
		syncPathStatus();

		errorEl = contentEl.createDiv({ cls: "travel-atlas-quick-create-error" });

		const actionsEl = contentEl.createDiv({ cls: "travel-atlas-confirm-actions" });
		new ButtonComponent(actionsEl).setButtonText(tr().common.cancel).onClick(() => {
			this.close();
		});
		new ButtonComponent(actionsEl)
			.setButtonText(tr().common.create)
			.setCta()
			.onClick(() => handleSubmit());
	}

	onClose(): void {
		this.isClosed = true;
		this.modalEl.removeClass("travel-atlas-create-note-modal");
		this.contentEl.empty();
	}
}
