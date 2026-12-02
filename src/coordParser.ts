import { requestUrl } from "obsidian";
import type { RequestUrlFn } from "./geocoder";
import { tr } from "./i18n";

export interface ParsedCoordinates {
	lat: number;
	lon: number;
}

export class CoordinateParseError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "CoordinateParseError";
	}
}

const PLAIN_COORDS_RE =
	/^\s*[[(]?\s*([+-]?\d+(?:\.\d+)?)\s*[,;\s]\s*([+-]?\d+(?:\.\d+)?)\s*[\])]?\s*$/;

const DATA_PIN_EXACT_RE = /!8m2!3d([+-]?\d+(?:\.\d+)?)!4d([+-]?\d+(?:\.\d+)?)/g;
const DATA_3D4D_RE = /!3d([+-]?\d+(?:\.\d+)?)!4d([+-]?\d+(?:\.\d+)?)/g;
const AT_LAT_LON_RE = /@([+-]?\d+(?:\.\d+)?),([+-]?\d+(?:\.\d+)?)(?:[,/?z]|$)/g;
const PATH_COORDS_RE = /\/(?:search|place)\/([+-]?\d+(?:\.\d+)?),\s*\+?([+-]?\d+(?:\.\d+)?)(?:[/?]|$)/;

const SHORT_LINK_MAX_HOPS = 4;
const COORDINATE_QUERY_KEYS = ["q", "ll", "query", "center", "sll", "destination", "origin", "viewpoint"];

function isValidLatLon(lat: number, lon: number): boolean {
	return (
		Number.isFinite(lat) &&
		Number.isFinite(lon) &&
		lat >= -90 &&
		lat <= 90 &&
		lon >= -180 &&
		lon <= 180
	);
}

function makeCoordinates(latRaw: string | number, lonRaw: string | number): ParsedCoordinates | null {
	const lat = Number(latRaw);
	const lon = Number(lonRaw);
	if (!isValidLatLon(lat, lon)) {
		return null;
	}
	return { lat, lon };
}

function matchLastLatLon(source: string, pattern: RegExp): ParsedCoordinates | null {
	let result: ParsedCoordinates | null = null;
	const re = new RegExp(pattern.source, pattern.flags);
	for (const match of source.matchAll(re)) {
		const coords = makeCoordinates(match[1], match[2]);
		if (coords) {
			result = coords;
		}
	}
	return result;
}

export function parsePlainCoordinates(input: string): ParsedCoordinates | null {
	const match = input.match(PLAIN_COORDS_RE);
	if (!match) {
		return null;
	}
	return makeCoordinates(match[1], match[2]);
}

function parseCoordinatesFromSearchParam(value: string | null): ParsedCoordinates | null {
	if (!value) {
		return null;
	}
	const cleaned = value.trim().replace(/^loc:/i, "");
	return parsePlainCoordinates(cleaned);
}

/**
 * Извлекает координаты из длинной ссылки Google Maps (приоритет: !3dLAT!4dLON -> query/path -> @lat,lng).
 */
export function parseCoordinatesFromGoogleMapsUrl(rawUrl: string): ParsedCoordinates | null {
	const trimmed = rawUrl.trim();
	if (!trimmed) {
		return null;
	}

	let decodedUrl = trimmed;
	try {
		decodedUrl = decodeURIComponent(trimmed);
	} catch {
		// Некорректное %-кодирование — продолжаем со строкой как есть.
	}

	for (const candidate of [trimmed, decodedUrl]) {
		const exactPin = matchLastLatLon(candidate, DATA_PIN_EXACT_RE);
		if (exactPin) {
			return exactPin;
		}
		const anyDataPin = matchLastLatLon(candidate, DATA_3D4D_RE);
		if (anyDataPin) {
			return anyDataPin;
		}
	}

	try {
		const url = new URL(trimmed);
		for (const key of COORDINATE_QUERY_KEYS) {
			const parsed = parseCoordinatesFromSearchParam(url.searchParams.get(key));
			if (parsed) {
				return parsed;
			}
		}

		const pathMatch = url.pathname.match(PATH_COORDS_RE);
		if (pathMatch) {
			const coords = makeCoordinates(pathMatch[1], pathMatch[2]);
			if (coords) {
				return coords;
			}
		}

		const continueUrl = url.searchParams.get("continue");
		if (continueUrl && continueUrl !== rawUrl) {
			const nested = parseCoordinatesFromGoogleMapsUrl(continueUrl);
			if (nested) {
				return nested;
			}
		}
	} catch {
		// Неполный URL всё равно можно проверить регулярками ниже.
	}

	for (const candidate of [trimmed, decodedUrl]) {
		const atCoords = matchLastLatLon(candidate, AT_LAT_LON_RE);
		if (atCoords) {
			return atCoords;
		}
	}

	return null;
}

export function isShortGoogleMapsUrl(rawInput: string): boolean {
	try {
		const url = new URL(unwrapUrlCandidate(rawInput));
		const host = url.hostname.toLowerCase();
		if (host === "maps.app.goo.gl" || host.endsWith(".maps.app.goo.gl")) {
			return true;
		}
		if ((host === "goo.gl" || host === "www.goo.gl") && url.pathname.startsWith("/maps")) {
			return true;
		}
	} catch {
		return false;
	}
	return false;
}

/**
 * Раскрывает обрамление вида <url> или [подпись](url) и возвращает чистую строку ссылки.
 */
export function unwrapUrlCandidate(rawInput: string): string {
	const trimmed = rawInput.trim();
	const mdLink = trimmed.match(/^\[[^\]]*\]\(\s*([^)]+?)\s*\)$/);
	if (mdLink) {
		return mdLink[1].replace(/^<|>$/g, "").trim();
	}
	return trimmed.replace(/^<|>$/g, "").trim();
}

/**
 * Возвращает валидный http/https URL (раскрывая Markdown-обёртку), либо null.
 */
export function extractAnyHttpUrl(rawInput: string): string | null {
	const unwrapped = unwrapUrlCandidate(rawInput);
	if (!unwrapped) {
		return null;
	}
	try {
		const parsed = new URL(unwrapped);
		if (parsed.protocol === "http:" || parsed.protocol === "https:") {
			return unwrapped;
		}
	} catch {
		return null;
	}
	return null;
}

/**
 * Проверяет, относится ли URL к Google Maps (полная или короткая ссылка).
 */
export function isGoogleMapsUrl(rawInput: string): boolean {
	const clean = extractAnyHttpUrl(rawInput);
	if (!clean) {
		return false;
	}
	if (isShortGoogleMapsUrl(clean)) {
		return true;
	}
	try {
		const parsed = new URL(clean);
		const host = parsed.hostname.toLowerCase();
		const path = parsed.pathname.toLowerCase();
		if (host === "g.co" && path.startsWith("/maps")) {
			return true;
		}
		if (host.startsWith("maps.google.")) {
			return true;
		}
		if (
			/(?:^|\.)google\.[a-z.]{2,}$/i.test(host) &&
			(path.startsWith("/maps") || path.startsWith("/search"))
		) {
			return true;
		}
	} catch {
		return false;
	}
	return false;
}

/**
 * Извлекает ссылку Google Maps из строки (в т.ч. из Markdown [текст](url)) или возвращает null.
 */
export function extractGoogleMapsUrl(rawInput: string): string | null {
	const clean = extractAnyHttpUrl(rawInput);
	if (!clean || !isGoogleMapsUrl(clean)) {
		return null;
	}
	return clean;
}

/**
 * Безопасно открывает внешнюю http/https ссылку во внешнем браузере.
 */
export function openExternalUrl(rawUrl: string | null | undefined): boolean {
	if (!rawUrl) {
		return false;
	}
	const clean = extractAnyHttpUrl(rawUrl);
	if (!clean || typeof window === "undefined" || typeof window.open !== "function") {
		return false;
	}
	window.open(clean, "_blank", "noopener,noreferrer");
	return true;
}

function unescapeHtmlAndJsUrl(value: string): string {
	return value
		.replace(/\\u003d/gi, "=")
		.replace(/\\u0026/gi, "&")
		.replace(/\\u002f/gi, "/")
		.replace(/\\\//g, "/")
		.replace(/&amp;/gi, "&");
}

function getHeaderCaseInsensitive(
	headers: Record<string, string> | undefined,
	targetName: string,
): string | null {
	if (!headers) {
		return null;
	}
	const lower = targetName.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === lower && typeof value === "string" && value.trim()) {
			return value.trim();
		}
	}
	return null;
}

export function extractCoordinatesFromGoogleMapsHtml(html: string): ParsedCoordinates | null {
	if (!html) {
		return null;
	}

	const normalized = unescapeHtmlAndJsUrl(html);
	const googleUrls = normalized.match(
		/https?:\/\/(?:www\.|maps\.)?google\.[^"'\s<>\\]+\/(?:maps|search)[^"'\s<>\\]*/gi,
	);
	if (googleUrls) {
		for (const candidateUrl of googleUrls) {
			const coords = parseCoordinatesFromGoogleMapsUrl(candidateUrl);
			if (coords) {
				return coords;
			}
		}
	}

	const staticCenter = normalized.match(
		/[?&]center=([+-]?\d{1,2}\.\d{3,})(?:,|%2C)([+-]?\d{1,3}\.\d{3,})/i,
	);
	if (staticCenter) {
		const coords = makeCoordinates(staticCenter[1], staticCenter[2]);
		if (coords) {
			return coords;
		}
	}

	const exactPin = matchLastLatLon(
		normalized,
		/!8m2!3d([+-]?\d{1,2}\.\d{3,})!4d([+-]?\d{1,3}\.\d{3,})/g,
	);
	if (exactPin) {
		return exactPin;
	}

	const anyPin = matchLastLatLon(
		normalized,
		/!3d([+-]?\d{1,2}\.\d{3,})!4d([+-]?\d{1,3}\.\d{3,})/g,
	);
	if (anyPin) {
		return anyPin;
	}

	const atCoords = matchLastLatLon(
		normalized,
		/@([+-]?\d{1,2}\.\d{3,}),([+-]?\d{1,3}\.\d{3,})(?:[,/?z"']|$)/g,
	);
	if (atCoords) {
		return atCoords;
	}

	return null;
}

function extractContinueUrlFromHtml(html: string): string | null {
	const normalized = unescapeHtmlAndJsUrl(html);
	const match = normalized.match(
		/https?:\/\/(?:www\.|maps\.)?google\.[^"'\s<>\\]+\/maps[^"'\s<>\\]*/i,
	);
	return match ? match[0] : null;
}

async function expandShortGoogleMapsUrl(
	shortUrl: string,
	request: RequestUrlFn,
): Promise<ParsedCoordinates> {
	let currentUrl = shortUrl.trim();
	const visited = new Set<string>();

	for (let hop = 0; hop < SHORT_LINK_MAX_HOPS; hop++) {
		if (visited.has(currentUrl)) {
			break;
		}
		visited.add(currentUrl);

		let response;
		try {
			response = await request({
				url: currentUrl,
				method: "GET",
				headers: {
					Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
					"Accept-Language": "ru,en;q=0.9",
				},
				throw: false,
			});
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			throw new CoordinateParseError(tr().errors.shortUrlExpandFailed(reason));
		}

		const responseUrl = (response as { url?: unknown }).url;
		if (typeof responseUrl === "string" && responseUrl) {
			const fromResponseUrl = parseCoordinatesFromGoogleMapsUrl(responseUrl);
			if (fromResponseUrl) {
				return fromResponseUrl;
			}
		}

		const location = getHeaderCaseInsensitive(response.headers, "location");
		if (location) {
			let nextUrl = location;
			try {
				nextUrl = new URL(location, currentUrl).toString();
			} catch {
				// Используем исходное значение location.
			}
			const fromLocation = parseCoordinatesFromGoogleMapsUrl(nextUrl);
			if (fromLocation) {
				return fromLocation;
			}
			if (response.status >= 300 && response.status < 400) {
				currentUrl = nextUrl;
				continue;
			}
		}

		if (response.status >= 400) {
			throw new CoordinateParseError(
				tr().errors.shortUrlHttpError(response.status),
			);
		}

		const fromHtml = extractCoordinatesFromGoogleMapsHtml(response.text);
		if (fromHtml) {
			return fromHtml;
		}

		const continueUrl = extractContinueUrlFromHtml(response.text);
		if (continueUrl && !visited.has(continueUrl)) {
			currentUrl = continueUrl;
			continue;
		}

		break;
	}

	throw new CoordinateParseError(tr().errors.shortUrlNoCoords);
}

/**
 * Разбирает вставку пользователя: «lat, lon», длинную ссылку Google Maps или короткую ссылку maps.app.goo.gl.
 */
export async function resolveCoordinateInput(
	rawInput: string,
	request: RequestUrlFn = requestUrl,
): Promise<ParsedCoordinates> {
	const trimmed = unwrapUrlCandidate(rawInput);
	if (!trimmed) {
		throw new CoordinateParseError(tr().errors.pasteCoordsOrLink);
	}

	const plain = parsePlainCoordinates(trimmed);
	if (plain) {
		return plain;
	}

	const fromLongUrl = parseCoordinatesFromGoogleMapsUrl(trimmed);
	if (fromLongUrl) {
		return fromLongUrl;
	}

	if (isShortGoogleMapsUrl(trimmed)) {
		return expandShortGoogleMapsUrl(trimmed, request);
	}

	if (/^https?:\/\//i.test(trimmed)) {
		throw new CoordinateParseError(tr().errors.noCoordsInLink);
	}

	throw new CoordinateParseError(tr().errors.unrecognizedCoords);
}
