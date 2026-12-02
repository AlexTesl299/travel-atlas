import { type App, type CachedMetadata, normalizePath, TFile } from "obsidian";
import { type EffectiveStatus, stripOrderPrefix, type TravelNoteEntry } from "./noteIndex";
import {
	findTypeInRegistry,
	getStatusColor,
	getStatusDisplayLabel,
	getStatusEmoji,
	getTypeColor,
	getTypeDisplayLabel,
	getTypeEmoji,
	type RegistrySource,
} from "./registry";
import { type Settings } from "./settings";

const MAX_PHOTOS = 3;
const MAX_EXCERPT_LENGTH = 200;

const IMAGE_EXTENSIONS = new Set([
	"png",
	"jpg",
	"jpeg",
	"gif",
	"webp",
	"bmp",
	"svg",
	"avif",
]);

export interface NotePreviewData {
	title: string;
	typeLabel: string;
	typeEmoji: string;
	typeColor: string;
	isCustomType: boolean;
	status: EffectiveStatus;
	statusLabel: string;
	statusColor: string;
	statusEmoji: string;
	excerpt: string;
	googleMapsUrl: string | null;
	photoUrls: string[];
}

export function getStatusLabel(
	status: EffectiveStatus,
	settings?: RegistrySource,
): string {
	return getStatusDisplayLabel(status, settings);
}

export function extractBodyText(
	content: string,
	cache: CachedMetadata | null | undefined,
): string {
	const fmEndOffset = cache?.frontmatterPosition?.end?.offset;
	if (typeof fmEndOffset === "number" && fmEndOffset >= 0) {
		return content.slice(fmEndOffset);
	}
	return content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
}

/**
 * Извлекает ссылки на вложения внутри callout-блоков > [!gallery].
 */
export function extractGalleryCalloutTargets(body: string): string[] {
	const lines = body.split(/\r?\n/);
	const galleryLines: string[] = [];
	let inGallery = false;

	for (const line of lines) {
		if (/^\s*>\s*\[!gallery\]/i.test(line)) {
			inGallery = true;
			continue;
		}
		if (inGallery) {
			if (/^\s*>/.test(line)) {
				galleryLines.push(line.replace(/^\s*>\s?/, ""));
			} else {
				inGallery = false;
			}
		}
	}

	if (galleryLines.length === 0) {
		return [];
	}

	return extractEmbedTargets(galleryLines.join("\n"));
}

export function extractEmbedTargets(markdown: string): string[] {
	const targets: string[] = [];
	const wikiEmbedRe = /!\[\[([^\]]+)\]\]/g;
	for (const match of markdown.matchAll(wikiEmbedRe)) {
		const raw = match[1].split("|")[0].split("#")[0].trim();
		if (raw) {
			targets.push(raw);
		}
	}

	const mdImageRe = /!\[[^\]]*\]\(([^)]+)\)/g;
	for (const match of markdown.matchAll(mdImageRe)) {
		const raw = match[1].trim().replace(/^<|>$/g, "");
		if (raw && !/^(?:https?:|data:|app:)/i.test(raw)) {
			targets.push(raw);
		}
	}

	return targets;
}

/**
 * Удаляет callout-галереи и Markdown-разметку, возвращая до ~200 символов чистого текста.
 */
export function buildPlainExcerpt(body: string, maxLength = MAX_EXCERPT_LENGTH): string {
	const lines = body.split(/\r?\n/);
	const keptLines: string[] = [];
	let inGallery = false;

	for (const line of lines) {
		if (/^\s*>\s*\[!gallery\]/i.test(line)) {
			inGallery = true;
			continue;
		}
		if (inGallery) {
			if (/^\s*>/.test(line)) {
				continue;
			}
			inGallery = false;
		}
		keptLines.push(line);
	}

	let text = keptLines.join("\n");
	text = text
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/~~~[\s\S]*?~~~/g, " ")
		.replace(/!\[\[[^\]]*\]\]/g, " ")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, "$2")
		.replace(/\[\[([^\]]+)\]\]/g, "$1")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/^\s*>\s*\[![^\]]+\][+-]?/gm, " ")
		.replace(/^\s*>\s?/gm, " ")
		.replace(/^\s{0,3}#{1,6}\s+/gm, "")
		.replace(/^\s{0,3}(?:[-*_]\s*){3,}$/gm, " ")
		.replace(/^\s*[-*+]\s+/gm, "")
		.replace(/[`*_~=#]/g, "")
		.replace(/\s+/g, " ")
		.trim();

	if (!text) {
		return "";
	}
	if (text.length <= maxLength) {
		return text;
	}

	const sliced = text.slice(0, maxLength);
	const lastSpace = sliced.lastIndexOf(" ");
	const cut = lastSpace >= Math.floor(maxLength * 0.6) ? sliced.slice(0, lastSpace) : sliced;
	return `${cut.trimEnd()}…`;
}

function resolveImageUrls(
	app: App,
	sourcePath: string,
	targets: readonly string[],
	limit: number,
	photoFolder?: string,
): string[] {
	const seenPaths = new Set<string>();
	const urls: string[] = [];
	const cleanPhotoFolder =
		typeof photoFolder === "string"
			? normalizePath(photoFolder.trim()).replace(/^\/+|\/+$/g, "")
			: "";

	for (const linkpath of targets) {
		if (urls.length >= limit) {
			break;
		}
		let dest = app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath);
		if (!dest && cleanPhotoFolder) {
			const trimmedTarget = linkpath.trim().replace(/^\/+/, "");
			if (trimmedTarget) {
				const candidatePath = trimmedTarget.startsWith(`${cleanPhotoFolder}/`)
					? trimmedTarget
					: normalizePath(`${cleanPhotoFolder}/${trimmedTarget}`);
				const candidate = app.vault.getAbstractFileByPath(candidatePath);
				if (candidate instanceof TFile) {
					dest = candidate;
				}
			}
		}
		if (!dest || !IMAGE_EXTENSIONS.has(dest.extension.toLowerCase())) {
			continue;
		}
		if (seenPaths.has(dest.path)) {
			continue;
		}
		seenPaths.add(dest.path);
		urls.push(app.vault.getResourcePath(dest));
	}

	return urls;
}

/**
 * Собирает данные для hover-карточки: название, статус, краткое описание и до 3 фото.
 */
export async function loadNotePreview(
	app: App,
	entry: TravelNoteEntry,
	settings: Settings,
): Promise<NotePreviewData> {
	const matchedType = findTypeInRegistry(settings, entry.type);
	const base: NotePreviewData = {
		title: stripOrderPrefix(entry.basename),
		typeLabel: getTypeDisplayLabel(settings, entry.type),
		typeEmoji: getTypeEmoji(settings, entry.type),
		typeColor: getTypeColor(settings, entry.type),
		isCustomType: matchedType ? !matchedType.builtin : Boolean(entry.type),
		status: entry.effectiveStatus,
		statusLabel: getStatusLabel(entry.effectiveStatus, settings),
		statusColor: getStatusColor(entry.effectiveStatus, settings),
		statusEmoji: getStatusEmoji(entry.effectiveStatus, settings),
		excerpt: entry.summary ?? "",
		googleMapsUrl: entry.googleMapsUrl ?? null,
		photoUrls: [],
	};

	const abstractFile = app.vault.getAbstractFileByPath(entry.path);
	if (!(abstractFile instanceof TFile)) {
		return base;
	}

	const cache = app.metadataCache.getFileCache(abstractFile);
	const content = await app.vault.cachedRead(abstractFile);
	const body = extractBodyText(content, cache);

	if (!base.excerpt) {
		base.excerpt = buildPlainExcerpt(body);
	}

	const galleryTargets = extractGalleryCalloutTargets(body);
	let photoUrls = resolveImageUrls(
		app,
		entry.path,
		galleryTargets,
		MAX_PHOTOS,
		settings.photoFolder,
	);

	if (photoUrls.length === 0) {
		const cacheEmbeds = (cache?.embeds ?? [])
			.map((embed) => embed.link.split("|")[0].split("#")[0].trim())
			.filter(Boolean);
		const fallbackTargets = cacheEmbeds.length > 0 ? cacheEmbeds : extractEmbedTargets(body);
		photoUrls = resolveImageUrls(
			app,
			entry.path,
			fallbackTargets,
			MAX_PHOTOS,
			settings.photoFolder,
		);
	}

	base.photoUrls = photoUrls;
	return base;
}
