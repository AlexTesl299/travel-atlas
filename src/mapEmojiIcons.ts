import type { Feature, Point } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";

const EMOJI_PREFIX = "ta-emoji::";
const ICON_SIZE_PX = 52;
const ICON_PIXEL_RATIO = 2;

export const PLAIN_EMOJI_FRAME = "plain";

export function makeEmojiIconId(emoji: string, statusColor: string): string {
	return `${EMOJI_PREFIX}${encodeURIComponent(emoji)}::${encodeURIComponent(statusColor)}`;
}

export function parseEmojiIconId(
	iconId: string,
): { emoji: string; statusColor: string } | null {
	if (!iconId.startsWith(EMOJI_PREFIX)) {
		return null;
	}
	const rest = iconId.slice(EMOJI_PREFIX.length);
	const sep = rest.indexOf("::");
	if (sep <= 0) {
		return null;
	}
	try {
		const emoji = decodeURIComponent(rest.slice(0, sep));
		const statusColor = decodeURIComponent(rest.slice(sep + 2));
		return emoji && statusColor ? { emoji, statusColor } : null;
	} catch {
		return null;
	}
}

export function renderEmojiIconImage(
	emoji: string,
	statusColor: string,
): { width: number; height: number; data: Uint8ClampedArray } | null {
	if (typeof document === "undefined") {
		return null;
	}

	const canvas = document.createElement("canvas");
	canvas.width = ICON_SIZE_PX;
	canvas.height = ICON_SIZE_PX;
	const ctx = canvas.getContext("2d");
	if (!ctx) {
		return null;
	}

	const center = ICON_SIZE_PX / 2;
	const radius = center - 4;

	ctx.clearRect(0, 0, ICON_SIZE_PX, ICON_SIZE_PX);

	if (statusColor !== PLAIN_EMOJI_FRAME) {
		ctx.beginPath();
		ctx.arc(center, center, radius, 0, Math.PI * 2);
		ctx.fillStyle = "rgba(22, 22, 26, 0.88)";
		ctx.fill();
		ctx.lineWidth = 3.2;
		ctx.strokeStyle = statusColor;
		ctx.stroke();

		ctx.font =
			"26px 'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(emoji, center, center + 1);
	} else {
		ctx.save();
		ctx.shadowColor = "rgba(0, 0, 0, 0.72)";
		ctx.shadowBlur = 5;
		ctx.font =
			"32px 'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(emoji, center, center + 1);
		ctx.restore();
	}

	return {
		width: ICON_SIZE_PX,
		height: ICON_SIZE_PX,
		data: ctx.getImageData(0, 0, ICON_SIZE_PX, ICON_SIZE_PX).data,
	};
}

export function ensureEmojiIconOnMap(
	map: MapLibreMap | null | undefined,
	iconId: string,
): void {
	if (
		!map ||
		!iconId ||
		typeof map.hasImage !== "function" ||
		typeof map.addImage !== "function"
	) {
		return;
	}
	if (map.hasImage(iconId)) {
		return;
	}
	const parsed = parseEmojiIconId(iconId);
	if (!parsed) {
		return;
	}
	const image = renderEmojiIconImage(parsed.emoji, parsed.statusColor);
	if (!image) {
		return;
	}
	map.addImage(iconId, image, { pixelRatio: ICON_PIXEL_RATIO });
}

export function syncMapEmojiImages(
	map: MapLibreMap | null | undefined,
	features: ReadonlyArray<Feature<Point>>,
): void {
	if (!map || typeof map.addImage !== "function") {
		return;
	}
	const seen = new Set<string>();
	for (const feature of features) {
		const iconId: unknown = feature.properties?.iconId;
		if (typeof iconId !== "string" || !iconId || seen.has(iconId)) {
			continue;
		}
		seen.add(iconId);
		ensureEmojiIconOnMap(map, iconId);
	}
}

export function registerEmojiImageMissingHandler(map: MapLibreMap): void {
	map.on("styleimagemissing", (event: { id: string }) => {
		ensureEmojiIconOnMap(map, event.id);
	});
}
