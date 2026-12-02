import type { Feature, FeatureCollection, Geometry, MultiPolygon, Polygon } from "geojson";
import { isPointInGeometry, normalizeLongitude } from "./countries";
import { cleanQuerySegment } from "./geocoder";
import { TRAVEL_ROOT_FOLDER, type TravelNoteEntry } from "./noteIndex";

const MAX_MERCATOR_LAT = 85.0511;
const HOLE_MAX_LAT = 85.05;
const HOLE_EDGE_LON = 179.9999;
const MIN_RING_AREA = 1e-10;

const THEMATIC_FOLDER_NAMES = new Set(["горы", "поселки", "места в дали"]);

type LngLatPoint = [number, number];
type Ring = LngLatPoint[];

function signedRingArea(ring: readonly LngLatPoint[]): number {
	let sum = 0;
	for (let i = 0; i < ring.length - 1; i++) {
		const [x1, y1] = ring[i];
		const [x2, y2] = ring[i + 1];
		sum += x1 * y2 - x2 * y1;
	}
	return sum / 2;
}

function ensureRingClosed(points: LngLatPoint[]): Ring {
	if (points.length === 0) {
		return [];
	}
	const deduped: LngLatPoint[] = [points[0]];
	for (let i = 1; i < points.length; i++) {
		const prev = deduped[deduped.length - 1];
		const cur = points[i];
		if (Math.abs(cur[0] - prev[0]) > 1e-11 || Math.abs(cur[1] - prev[1]) > 1e-11) {
			deduped.push(cur);
		}
	}
	if (deduped.length < 3) {
		return [];
	}
	const first = deduped[0];
	const last = deduped[deduped.length - 1];
	if (Math.abs(first[0] - last[0]) > 1e-11 || Math.abs(first[1] - last[1]) > 1e-11) {
		deduped.push([first[0], first[1]]);
	}
	return deduped.length >= 4 ? deduped : [];
}

function ensureWinding(ring: Ring, ccw: boolean): Ring {
	const area = signedRingArea(ring);
	if ((ccw && area < 0) || (!ccw && area > 0)) {
		return [...ring].reverse();
	}
	return ring;
}

/**
 * Разворачивает смежные точки кольца по долготе так, чтобы сегменты не прыгали через 360°.
 */
export function unwrapContinuousRing(ring: readonly number[][]): Ring {
	if (ring.length === 0) {
		return [];
	}
	let prevX = ring[0][0];
	const unwrapped: LngLatPoint[] = [[prevX, ring[0][1]]];
	for (let i = 1; i < ring.length; i++) {
		let x = ring[i][0];
		const y = ring[i][1];
		while (x - prevX > 180) x -= 360;
		while (x - prevX < -180) x += 360;
		unwrapped.push([x, y]);
		prevX = x;
	}

	// Если кольцо замкнулось со сдвигом на 360° (например, охватывает полюс), оставляем как есть.
	const endDelta = Math.abs(unwrapped[0][0] - unwrapped[unwrapped.length - 1][0]);
	if (endDelta > 1e-3) {
		return ring.map(([x, y]) => [x, y]);
	}
	return unwrapped;
}

function clipRingHalfPlane(
	ring: readonly LngLatPoint[],
	edgeX: number,
	keepGreaterOrEqual: boolean,
): LngLatPoint[] {
	if (ring.length < 2) {
		return [];
	}

	const isInside = (p: LngLatPoint) =>
		keepGreaterOrEqual ? p[0] >= edgeX : p[0] <= edgeX;

	const intersect = (a: LngLatPoint, b: LngLatPoint): LngLatPoint => {
		const dx = b[0] - a[0];
		if (Math.abs(dx) < 1e-12) {
			return [edgeX, a[1]];
		}
		const t = (edgeX - a[0]) / dx;
		return [edgeX, a[1] + t * (b[1] - a[1])];
	};

	const open =
		Math.abs(ring[0][0] - ring[ring.length - 1][0]) < 1e-11 &&
		Math.abs(ring[0][1] - ring[ring.length - 1][1]) < 1e-11
			? ring.slice(0, -1)
			: ring;

	if (open.length < 3) {
		return [];
	}

	const output: LngLatPoint[] = [];
	let prev = open[open.length - 1];
	let prevInside = isInside(prev);

	for (const cur of open) {
		const curInside = isInside(cur);
		if (curInside) {
			if (!prevInside) {
				output.push(intersect(prev, cur));
			}
			output.push(cur);
		} else if (prevInside) {
			output.push(intersect(prev, cur));
		}
		prev = cur;
		prevInside = curInside;
	}

	return output;
}

function splitUnwrappedRingToAntimeridianPieces(
	unwrapped: readonly LngLatPoint[],
	clampLonLimit: number,
): Ring[] {
	if (unwrapped.length < 4) {
		return [];
	}

	let minX = Infinity;
	let maxX = -Infinity;
	for (const [x] of unwrapped) {
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
	}

	const startK = Math.floor((minX + 180) / 360);
	const endK = Math.floor((maxX + 180) / 360);
	const pieces: Ring[] = [];

	for (let k = startK; k <= endK; k++) {
		const bandMin = k * 360 - 180;
		const bandMax = k * 360 + 180;
		const clippedMin = clipRingHalfPlane(unwrapped, bandMin, true);
		const clipped = clipRingHalfPlane(clippedMin, bandMax, false);
		if (clipped.length < 3) {
			continue;
		}

		const shifted: LngLatPoint[] = clipped.map(([x, y]) => {
			const normX = Math.max(-clampLonLimit, Math.min(clampLonLimit, x - k * 360));
			const normY = Math.max(-HOLE_MAX_LAT, Math.min(HOLE_MAX_LAT, y));
			return [normX, normY];
		});

		const closed = ensureRingClosed(shifted);
		if (closed.length >= 4 && Math.abs(signedRingArea(closed)) > MIN_RING_AREA) {
			pieces.push(closed);
		}
	}

	return pieces;
}

/**
 * Разрезает геометрию Polygon/MultiPolygon по антимеридиану ±180°, убирая перебросы линий через весь мир.
 */
export function splitGeometryAtAntimeridian(geometry: Geometry): MultiPolygon {
	const rawPolygons =
		geometry.type === "Polygon"
			? [geometry.coordinates]
			: geometry.type === "MultiPolygon"
				? geometry.coordinates
				: [];

	const resultPolygons: number[][][][] = [];

	for (const poly of rawPolygons) {
		if (!poly || poly.length === 0) {
			continue;
		}
		const outerUnwrapped = unwrapContinuousRing(poly[0]);
		const outerPieces = splitUnwrappedRingToAntimeridianPieces(outerUnwrapped, 180);

		const innerPieces: Ring[] = [];
		for (let i = 1; i < poly.length; i++) {
			const innerUnwrapped = unwrapContinuousRing(poly[i]);
			for (const piece of splitUnwrappedRingToAntimeridianPieces(innerUnwrapped, 180)) {
				innerPieces.push(ensureWinding(piece, false));
			}
		}

		for (const outerPiece of outerPieces) {
			const outerCcw = ensureWinding(outerPiece, true);
			if (outerPieces.length === 1 && innerPieces.length > 0) {
				resultPolygons.push([outerCcw, ...innerPieces]);
			} else {
				resultPolygons.push([outerCcw]);
			}
		}
	}

	return {
		type: "MultiPolygon",
		coordinates: resultPolygons,
	};
}

/**
 * Строит GeoJSON инверсной маски «весь мир минус целевая область» с корректной обработкой антимеридиана.
 */
export function buildInverseMaskFeatureCollection(
	targetGeometry: Polygon | MultiPolygon | null,
): FeatureCollection<MultiPolygon> {
	if (!targetGeometry) {
		return {
			type: "FeatureCollection",
			features: [],
		};
	}

	const rawPolygons =
		targetGeometry.type === "Polygon"
			? [targetGeometry.coordinates]
			: targetGeometry.coordinates;

	const holesInWorld: Ring[] = [];
	const maskedIslands: number[][][][] = [];

	for (const poly of rawPolygons) {
		if (!poly || poly.length === 0) {
			continue;
		}
		const outerUnwrapped = unwrapContinuousRing(poly[0]);
		for (const piece of splitUnwrappedRingToAntimeridianPieces(outerUnwrapped, HOLE_EDGE_LON)) {
			// Внешнее кольцо мира задаётся против часовой стрелки, вырезы — по часовой.
			holesInWorld.push(ensureWinding(piece, false));
		}

		for (let i = 1; i < poly.length; i++) {
			const innerUnwrapped = unwrapContinuousRing(poly[i]);
			for (const holePiece of splitUnwrappedRingToAntimeridianPieces(
				innerUnwrapped,
				HOLE_EDGE_LON,
			)) {
				maskedIslands.push([ensureWinding(holePiece, true)]);
			}
		}
	}

	const worldOuterRing: Ring = [
		[-180, -MAX_MERCATOR_LAT],
		[180, -MAX_MERCATOR_LAT],
		[180, MAX_MERCATOR_LAT],
		[-180, MAX_MERCATOR_LAT],
		[-180, -MAX_MERCATOR_LAT],
	];

	const maskFeature: Feature<MultiPolygon> = {
		type: "Feature",
		properties: {},
		geometry: {
			type: "MultiPolygon",
			coordinates: [[worldOuterRing, ...holesInWorld], ...maskedIslands],
		},
	};

	return {
		type: "FeatureCollection",
		features: [maskFeature],
	};
}

/**
 * Вычисляет минимальные по ширине долготные границы [[west, south], [east, north]],
 * корректно центрирующие страны на антимеридиане (Россия, США, Фиджи).
 */
export function computeAntimeridianBounds(
	geometry: Polygon | MultiPolygon,
): [[number, number], [number, number]] | null {
	const rawPolygons =
		geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;

	interface RingBox {
		minX: number;
		maxX: number;
		minY: number;
		maxY: number;
		area: number;
		centerX: number;
	}

	const boxes: RingBox[] = [];

	for (const poly of rawPolygons) {
		if (!poly || poly.length === 0) {
			continue;
		}
		const unwrapped = unwrapContinuousRing(poly[0]);
		if (unwrapped.length === 0) {
			continue;
		}

		let minX = Infinity;
		let maxX = -Infinity;
		let minY = Infinity;
		let maxY = -Infinity;
		for (const [x, y] of unwrapped) {
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
		}

		boxes.push({
			minX,
			maxX,
			minY,
			maxY,
			area: Math.abs(signedRingArea(unwrapped)),
			centerX: (minX + maxX) / 2,
		});
	}

	if (boxes.length === 0) {
		return null;
	}

	// Опорный полигон — самый крупный (материковая часть США/России, Вити-Леву у Фиджи).
	let anchor = boxes[0];
	for (const box of boxes) {
		if (box.area > anchor.area) {
			anchor = box;
		}
	}

	let west = Infinity;
	let east = -Infinity;
	let south = Infinity;
	let north = -Infinity;

	for (const box of boxes) {
		let bestShift = 0;
		let bestDist = Infinity;
		for (const shift of [-360, 0, 360]) {
			const dist = Math.abs(box.centerX + shift - anchor.centerX);
			if (dist < bestDist) {
				bestDist = dist;
				bestShift = shift;
			}
		}

		west = Math.min(west, box.minX + bestShift);
		east = Math.max(east, box.maxX + bestShift);
		south = Math.min(south, box.minY);
		north = Math.max(north, box.maxY);
	}

	// Небольшой запас, если вся геометрия выродилась в точку.
	if (Math.abs(east - west) < 1e-4) {
		west -= 0.01;
		east += 0.01;
	}
	if (Math.abs(north - south) < 1e-4) {
		south -= 0.01;
		north += 0.01;
	}

	return [
		[west, Math.max(-MAX_MERCATOR_LAT, south)],
		[east, Math.min(MAX_MERCATOR_LAT, north)],
	];
}

function getParentFolder(path: string): string {
	const idx = path.lastIndexOf("/");
	return idx === -1 ? "" : path.slice(0, idx);
}

function getFolderName(folderPath: string): string {
	const idx = folderPath.lastIndexOf("/");
	return idx === -1 ? folderPath : folderPath.slice(idx + 1);
}

function isThematicFolderName(name: string): boolean {
	const normalized = cleanQuerySegment(name).toLowerCase().replace(/ё/g, "е");
	const rawNormalized = name.trim().toLowerCase().replace(/ё/g, "е");
	return THEMATIC_FOLDER_NAMES.has(rawNormalized) || THEMATIC_FOLDER_NAMES.has(normalized);
}

/**
 * Определяет папку города для заметки типа «город»:
 * 1) если заметка лежит внутри одноимённой папки (`Вена/Вена.md`) — возвращает эту папку;
 * 2) если лежит на уровень выше, но рядом есть подпапка с таким же именем (`Австрия/Вена.md` и папка `Австрия/Вена/`) — находит её по индексированным местам.
 */
export function resolveCityFolderPath(
	cityEntry: TravelNoteEntry,
	allEntries: readonly TravelNoteEntry[],
): string | null {
	const parentFolder = getParentFolder(cityEntry.path);
	if (!parentFolder) {
		return null;
	}

	const cityClean = cleanQuerySegment(cityEntry.basename).toLowerCase();
	const parentClean = cleanQuerySegment(getFolderName(parentFolder)).toLowerCase();
	if (cityClean && parentClean && cityClean === parentClean) {
		return parentFolder;
	}

	const expectedSubPrefix = `${parentFolder}/`;
	for (const candidate of allEntries) {
		if (candidate.path === cityEntry.path || !candidate.path.startsWith(expectedSubPrefix)) {
			continue;
		}
		const rest = candidate.path.slice(expectedSubPrefix.length);
		const slashIdx = rest.indexOf("/");
		if (slashIdx > 0) {
			const childFolderName = rest.slice(0, slashIdx);
			if (cleanQuerySegment(childFolderName).toLowerCase() === cityClean) {
				return `${parentFolder}/${childFolderName}`;
			}
		}
	}

	return null;
}

/**
 * Возвращает заметки мест, относящихся к папке города (включая саму заметку города).
 */
export function getCityPlaceEntries(
	cityEntry: TravelNoteEntry,
	allEntries: readonly TravelNoteEntry[],
): TravelNoteEntry[] {
	const cityFolder = resolveCityFolderPath(cityEntry, allEntries);
	if (!cityFolder) {
		return cityEntry.coordinates ? [cityEntry] : [];
	}

	const prefix = `${cityFolder}/`;
	const result: TravelNoteEntry[] = [];
	if (cityEntry.coordinates) {
		result.push(cityEntry);
	}

	for (const candidate of allEntries) {
		if (
			candidate.path !== cityEntry.path &&
			candidate.geometry === "point" &&
			candidate.coordinates &&
			candidate.path.startsWith(prefix)
		) {
			result.push(candidate);
		}
	}
	return result;
}

function getPlaceCityFolder(
	placeEntry: TravelNoteEntry,
	allEntries: readonly TravelNoteEntry[],
	travelRootFolder: string = TRAVEL_ROOT_FOLDER,
): string | null {
	const parentFolder = getParentFolder(placeEntry.path);
	if (!parentFolder) {
		return null;
	}

	const parentName = getFolderName(parentFolder);
	if (isThematicFolderName(parentName)) {
		return null;
	}

	const cleanRoot =
		travelRootFolder.trim().replace(/^\/+|\/+$/g, "") || TRAVEL_ROOT_FOLDER;
	const rootSegments = cleanRoot.split("/").filter(Boolean);
	const segments = placeEntry.path.split("/").filter(Boolean);
	const startsWithRoot =
		rootSegments.length > 0 &&
		segments.length > rootSegments.length &&
		rootSegments.every(
			(seg, idx) => segments[idx].trim().toLowerCase() === seg.toLowerCase(),
		);
	const folderDepthInsideTravel = startsWithRoot
		? segments.length - rootSegments.length - 1
		: segments.length - 1;

	// На уровне страны (`<корень>/Австрия/Место.md`, depth=1) без заметки-города папка принадлежит стране, а не городу.
	if (folderDepthInsideTravel < 2) {
		const hasCityInFolder = allEntries.some(
			(e) => e.geometry === "city" && getParentFolder(e.path) === parentFolder,
		);
		if (!hasCityInFolder) {
			return null;
		}
	}

	// Если файл глубже внутри подпапки города, поднимаемся на уровень папки, содержащей заметку-город (если есть).
	let cursor = parentFolder;
	while (cursor && cursor.toLowerCase() !== cleanRoot.toLowerCase()) {
		const hasCityNoteHere = allEntries.some(
			(e) =>
				e.geometry === "city" &&
				getParentFolder(e.path) === cursor &&
				cleanQuerySegment(e.basename).toLowerCase() ===
					cleanQuerySegment(getFolderName(cursor)).toLowerCase(),
		);
		if (hasCityNoteHere) {
			return cursor;
		}
		cursor = getParentFolder(cursor);
	}

	return parentFolder;
}

/**
 * Возвращает соседние заметки типа с геометрией «point» из того же города (без самой активной заметки).
 */
export function getSiblingPlaceEntries(
	placeEntry: TravelNoteEntry,
	allEntries: readonly TravelNoteEntry[],
	travelRootFolder: string = TRAVEL_ROOT_FOLDER,
): TravelNoteEntry[] {
	const cityFolder = getPlaceCityFolder(placeEntry, allEntries, travelRootFolder);
	if (!cityFolder) {
		return [];
	}

	const prefix = `${cityFolder}/`;
	return allEntries.filter(
		(candidate) =>
			candidate.path !== placeEntry.path &&
			candidate.geometry === "point" &&
			Boolean(candidate.coordinates) &&
			candidate.path.startsWith(prefix),
	);
}

/**
 * Находит родительский город для заметки-места: сперва по папке города, затем по попаданию координат в полигон или 3-км радиус.
 */
export function findParentCityEntry(
	placeEntry: TravelNoteEntry,
	allEntries: readonly TravelNoteEntry[],
	getCityPolygon?: (osm: string | null | undefined) => Polygon | MultiPolygon | null,
): TravelNoteEntry | null {
	if (placeEntry.geometry !== "point") {
		return null;
	}

	const cityEntries = allEntries.filter((entry) => entry.geometry === "city");
	if (cityEntries.length === 0) {
		return null;
	}

	for (const city of cityEntries) {
		const folder = resolveCityFolderPath(city, allEntries);
		if (folder && placeEntry.path.startsWith(`${folder}/`)) {
			return city;
		}
	}

	if (!placeEntry.coordinates) {
		return null;
	}

	const [lat, lon] = [placeEntry.coordinates[0], normalizeLongitude(placeEntry.coordinates[1])];
	for (const city of cityEntries) {
		const poly = city.osm ? getCityPolygon?.(city.osm) ?? null : null;
		if (poly && isPointInGeometry(lat, lon, poly)) {
			return city;
		}
	}

	const latRad = (lat * Math.PI) / 180;
	const kmPerDegLat = 111.195;
	const kmPerDegLon = Math.max(5, kmPerDegLat * Math.abs(Math.cos(latRad)));
	let closestCity: TravelNoteEntry | null = null;
	let closestDistKm = 3;

	for (const city of cityEntries) {
		if (!city.coordinates) {
			continue;
		}
		const hasRealPolygon = Boolean(city.osm && getCityPolygon?.(city.osm));
		if (hasRealPolygon) {
			continue;
		}
		const dLatKm = (lat - city.coordinates[0]) * kmPerDegLat;
		const dLonKm = (lon - normalizeLongitude(city.coordinates[1])) * kmPerDegLon;
		const distKm = Math.hypot(dLatKm, dLonKm);
		if (distKm <= closestDistKm) {
			closestDistKm = distKm;
			closestCity = city;
		}
	}

	return closestCity;
}

export function getNormalizedCoordinates(entry: TravelNoteEntry): [number, number] | null {
	if (!entry.coordinates) {
		return null;
	}
	return [entry.coordinates[0], normalizeLongitude(entry.coordinates[1])];
}

/**
 * Создаёт замкнутое GeoJSON-кольцо окружности заданного радиуса в километрах вокруг точки.
 */
export function createCirclePolygon(
	lat: number,
	lon: number,
	radiusKm = 3,
	steps = 48,
): number[][][] {
	const earthRadiusKm = 6371;
	const normLon = normalizeLongitude(lon);
	const latRad = (lat * Math.PI) / 180;
	const dLat = (radiusKm / earthRadiusKm) * (180 / Math.PI);
	const cosLat = Math.max(0.05, Math.abs(Math.cos(latRad)));
	const dLon = dLat / cosLat;

	const ring: number[][] = [];
	for (let i = 0; i < steps; i++) {
		const angle = (i / steps) * 2 * Math.PI;
		ring.push([normLon + dLon * Math.cos(angle), lat + dLat * Math.sin(angle)]);
	}
	ring.push([ring[0][0], ring[0][1]]);
	return [ring];
}

function perpendicularDistanceSq(p: LngLatPoint, a: LngLatPoint, b: LngLatPoint): number {
	const dx = b[0] - a[0];
	const dy = b[1] - a[1];
	const lenSq = dx * dx + dy * dy;
	if (lenSq === 0) {
		const pdx = p[0] - a[0];
		const pdy = p[1] - a[1];
		return pdx * pdx + pdy * pdy;
	}
	const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
	const projX = a[0] + t * dx;
	const projY = a[1] + t * dy;
	const diffX = p[0] - projX;
	const diffY = p[1] - projY;
	return diffX * diffX + diffY * diffY;
}

function douglasPeuckerOpen(
	points: readonly LngLatPoint[],
	toleranceSq: number,
): LngLatPoint[] {
	if (points.length <= 2) {
		return [...points];
	}

	const keep = new Uint8Array(points.length);
	keep[0] = 1;
	keep[points.length - 1] = 1;

	const stack: Array<[number, number]> = [[0, points.length - 1]];
	while (stack.length > 0) {
		const [start, end] = stack.pop()!;
		if (end - start <= 1) {
			continue;
		}
		let maxDistSq = -1;
		let maxIdx = -1;
		const a = points[start];
		const b = points[end];
		for (let i = start + 1; i < end; i++) {
			const distSq = perpendicularDistanceSq(points[i], a, b);
			if (distSq > maxDistSq) {
				maxDistSq = distSq;
				maxIdx = i;
			}
		}
		if (maxIdx !== -1 && maxDistSq > toleranceSq) {
			keep[maxIdx] = 1;
			stack.push([start, maxIdx], [maxIdx, end]);
		}
	}

	const result: LngLatPoint[] = [];
	for (let i = 0; i < points.length; i++) {
		if (keep[i]) {
			result.push(points[i]);
		}
	}
	return result;
}

function simplifyRing(ring: readonly number[][], tolerance = 0.0008): Ring {
	const rawPoints: LngLatPoint[] = [];
	for (const pt of ring) {
		if (Array.isArray(pt) && pt.length >= 2) {
			const x = Number(pt[0]);
			const y = Number(pt[1]);
			if (Number.isFinite(x) && Number.isFinite(y)) {
				rawPoints.push([x, y]);
			}
		}
	}
	const closedOriginal = ensureRingClosed(rawPoints);
	if (closedOriginal.length < 4) {
		return [];
	}

	const open = closedOriginal.slice(0, -1);
	if (open.length <= 6) {
		return ensureRingClosed(
			open.map(([x, y]) => [Number(x.toFixed(5)), Number(y.toFixed(5))]),
		);
	}

	// Разделяем замкнутое кольцо через наиболее удалённую от первой точку.
	let splitIdx = 1;
	let maxDistSq = -1;
	const p0 = open[0];
	for (let i = 1; i < open.length; i++) {
		const dx = open[i][0] - p0[0];
		const dy = open[i][1] - p0[1];
		const dSq = dx * dx + dy * dy;
		if (dSq > maxDistSq) {
			maxDistSq = dSq;
			splitIdx = i;
		}
	}

	const tolSq = tolerance * tolerance;
	const part1 = douglasPeuckerOpen(open.slice(0, splitIdx + 1), tolSq);
	const part2 = douglasPeuckerOpen([...open.slice(splitIdx), p0], tolSq);
	const combined = [...part1.slice(0, -1), ...part2.slice(0, -1)].map(
		([x, y]): LngLatPoint => [Number(x.toFixed(5)), Number(y.toFixed(5))],
	);

	const simplified = ensureRingClosed(combined);
	if (simplified.length >= 4 && Math.abs(signedRingArea(simplified)) > MIN_RING_AREA) {
		return simplified;
	}

	return ensureRingClosed(
		open.map(([x, y]) => [Number(x.toFixed(5)), Number(y.toFixed(5))]),
	);
}

/**
 * Упрощает геометрию Polygon/MultiPolygon алгоритмом Дугласа — Пекера и округляет координаты.
 */
export function simplifyPolygonGeometry(
	geometry: Polygon | MultiPolygon,
	tolerance = 0.0008,
): Polygon | MultiPolygon | null {
	const simplifyPolygonCoords = (rings: readonly number[][][]): number[][][] | null => {
		if (rings.length === 0) {
			return null;
		}
		const outer = simplifyRing(rings[0], tolerance);
		if (outer.length < 4) {
			return null;
		}
		const out: number[][][] = [outer];
		for (let i = 1; i < rings.length; i++) {
			const hole = simplifyRing(rings[i], tolerance);
			if (hole.length >= 4) {
				out.push(hole);
			}
		}
		return out;
	};

	if (geometry.type === "Polygon") {
		const coords = simplifyPolygonCoords(geometry.coordinates);
		return coords ? { type: "Polygon", coordinates: coords } : null;
	}

	const polygons: number[][][][] = [];
	for (const poly of geometry.coordinates) {
		const coords = simplifyPolygonCoords(poly);
		if (coords) {
			polygons.push(coords);
		}
	}
	if (polygons.length === 0) {
		return null;
	}
	if (polygons.length === 1) {
		return { type: "Polygon", coordinates: polygons[0] };
	}
	return { type: "MultiPolygon", coordinates: polygons };
}
