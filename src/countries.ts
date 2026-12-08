import type { Feature, FeatureCollection, Geometry } from "geojson";
import { feature, merge } from "topojson-client";
import type {
	GeometryCollection,
	GeometryObject,
	MultiPolygon,
	Polygon,
	Topology,
} from "topojson-specification";
import worldAtlas50m from "world-atlas/countries-50m.json";
import { COUNTRY_CODES_BY_NAME } from "./countryCodes";

export interface CountryFeatureProperties {
	id: string;
	adm0_a3: string;
	iso_a3_eh: string;
	iso_a2_eh: string;
	name: string;
}

type RawCountryProps = { name?: string };
type CountriesTopology = Topology<{
	countries: GeometryCollection<RawCountryProps>;
}>;

let cachedCountriesGeoJSON: FeatureCollection<Geometry, CountryFeatureProperties> | null = null;

function isCrimeaPolygon(topology: CountriesTopology, arcs: number[][]): boolean {
	const polyGeo = feature(topology, { type: "Polygon", arcs });
	const outerRing = polyGeo.geometry.coordinates[0];
	if (!outerRing || outerRing.length === 0) {
		return false;
	}

	let minLng = Infinity;
	let maxLng = -Infinity;
	let minLat = Infinity;
	let maxLat = -Infinity;

	for (const [lng, lat] of outerRing) {
		if (lng < minLng) minLng = lng;
		if (lng > maxLng) maxLng = lng;
		if (lat < minLat) minLat = lat;
		if (lat > maxLat) maxLat = lat;
	}

	return minLng > 32 && maxLng < 37 && minLat > 44 && maxLat < 46.5;
}

/**
 * Разворачивает смежные точки кольца по долготе так, чтобы сегменты не прыгали через 360°.
 */
export function unwrapContinuousRing(ring: readonly number[][]): Array<[number, number]> {
	if (ring.length === 0) {
		return [];
	}
	let prevX = ring[0][0];
	const unwrapped: Array<[number, number]> = [[prevX, ring[0][1]]];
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

/**
 * world-atlas хранит кольца, пересекающие антимеридиан (Чукотка, Фиджи), со скачком 180 → -180.
 * MapLibre рисует такой сегмент горизонтальной линией через весь мир, поэтому кольца разворачиваются
 * в непрерывную долготу (например, до 190°); geojson-vt сам переносит вылезающую часть на соседнюю копию мира.
 */
function unwrapRingForRendering(ring: readonly number[][]): number[][] {
	const unwrapped = unwrapContinuousRing(ring);
	const isPolar =
		unwrapped.length > 1 &&
		unwrapped.some((p, i) => i > 0 && Math.abs(p[0] - unwrapped[i - 1][0]) > 180);
	if (!isPolar) {
		return unwrapped;
	}

	// Кольцо охватывает полюс (Антарктида): скачок 180 → -180 заменяем обходом по краю карты через полюс.
	const poleLat = unwrapped.reduce((sum, p) => sum + p[1], 0) < 0 ? -90 : 90;
	const result: number[][] = [unwrapped[0]];
	for (let i = 1; i < unwrapped.length; i++) {
		const [ax, ay] = unwrapped[i - 1];
		const [bx, by] = unwrapped[i];
		if (Math.abs(bx - ax) > 180) {
			const edgeA = ax > 0 ? 180 : -180;
			result.push([edgeA, ay], [edgeA, poleLat], [-edgeA, poleLat], [-edgeA, by]);
		}
		result.push([bx, by]);
	}
	return result;
}

function unwrapGeometryAcrossAntimeridian(geometry: Geometry): Geometry {
	if (geometry.type === "Polygon") {
		return { type: "Polygon", coordinates: geometry.coordinates.map(unwrapRingForRendering) };
	}
	if (geometry.type === "MultiPolygon") {
		return {
			type: "MultiPolygon",
			coordinates: geometry.coordinates.map((poly) => poly.map(unwrapRingForRendering)),
		};
	}
	return geometry;
}

function isPolygonOrMultiPolygon(
	geom: GeometryObject<RawCountryProps>,
): geom is Polygon<RawCountryProps> | MultiPolygon<RawCountryProps> {
	return geom.type === "Polygon" || geom.type === "MultiPolygon";
}

/**
 * Собирает GeoJSON стран из встроенного world-atlas 50m с международно признанными границами
 * (Крым перенесён из России и объединён с Украиной) и идентификаторами id = ADM0_A3.
 */
export function getCountriesGeoJSON(): FeatureCollection<Geometry, CountryFeatureProperties> {
	if (cachedCountriesGeoJSON) {
		return cachedCountriesGeoJSON;
	}

	const topology = worldAtlas50m as unknown as CountriesTopology;
	const rawGeometries = topology.objects.countries.geometries;

	const ukraineGeom = rawGeometries.find((g) => g.id === "804");
	const russiaGeom = rawGeometries.find((g) => g.id === "643");

	let patchedGeometries: Array<GeometryObject<RawCountryProps>> = rawGeometries;
	let mergedUkraineGeometry: GeoJSON.MultiPolygon | null = null;

	if (
		ukraineGeom &&
		isPolygonOrMultiPolygon(ukraineGeom) &&
		russiaGeom &&
		russiaGeom.type === "MultiPolygon"
	) {
		const crimeaIdx = russiaGeom.arcs.findIndex((polyArcs) =>
			isCrimeaPolygon(topology, polyArcs),
		);

		if (crimeaIdx !== -1) {
			const crimeaPolygon: Polygon<RawCountryProps> = {
				type: "Polygon",
				arcs: russiaGeom.arcs[crimeaIdx],
			};
			const russiaWithoutCrimea: MultiPolygon<RawCountryProps> = {
				...russiaGeom,
				arcs: russiaGeom.arcs.filter((_, idx) => idx !== crimeaIdx),
			};

			mergedUkraineGeometry = merge(topology, [ukraineGeom, crimeaPolygon]);
			patchedGeometries = rawGeometries.map((geom) =>
				geom === russiaGeom ? russiaWithoutCrimea : geom,
			);
		}
	}

	const rawCollection = feature(topology, {
		type: "GeometryCollection",
		geometries: patchedGeometries,
	});

	const features: Array<Feature<Geometry, CountryFeatureProperties>> = rawCollection.features.map(
		(rawFeature): Feature<Geometry, CountryFeatureProperties> => {
			const name = String(rawFeature.properties?.name ?? "");
			const codes = COUNTRY_CODES_BY_NAME[name];
			const id = codes?.adm0A3 ?? String(rawFeature.id ?? name);
			const geometry = unwrapGeometryAcrossAntimeridian(
				rawFeature.id === "804" && mergedUkraineGeometry
					? mergedUkraineGeometry
					: rawFeature.geometry,
			);

			return {
				type: "Feature",
				id,
				properties: {
					id,
					adm0_a3: id,
					iso_a3_eh: codes?.isoA3Eh ?? id,
					iso_a2_eh: codes?.isoA2Eh ?? "-99",
					name,
				},
				geometry,
			};
		},
	);

	cachedCountriesGeoJSON = {
		type: "FeatureCollection",
		features,
	};

	return cachedCountriesGeoJSON;
}

export function normalizeLongitude(lon: number): number {
	if (lon >= -180 && lon <= 180) {
		return lon;
	}
	const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
	return wrapped === -180 && lon > 0 ? 180 : wrapped;
}

function pointInRing(lon: number, lat: number, ring: readonly number[][]): boolean {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const xi = ring[i][0];
		const yi = ring[i][1];
		const xj = ring[j][0];
		const yj = ring[j][1];

		const intersects =
			yi > lat !== yj > lat &&
			lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
		if (intersects) {
			inside = !inside;
		}
	}
	return inside;
}

function pointInPolygonCoords(lon: number, lat: number, rings: readonly number[][][]): boolean {
	if (rings.length === 0 || !pointInRing(lon, lat, rings[0])) {
		return false;
	}
	for (let i = 1; i < rings.length; i++) {
		if (pointInRing(lon, lat, rings[i])) {
			return false;
		}
	}
	return true;
}

function pointInGeometryAtLon(lon: number, lat: number, geometry: Geometry): boolean {
	if (geometry.type === "Polygon") {
		return pointInPolygonCoords(lon, lat, geometry.coordinates);
	}
	if (geometry.type === "MultiPolygon") {
		return geometry.coordinates.some((poly) => pointInPolygonCoords(lon, lat, poly));
	}
	return false;
}

/**
 * Кольца могут выходить за ±180° (см. unwrapGeometryAcrossAntimeridian), поэтому точка
 * проверяется и в соседних копиях мира.
 */
function pointInGeometry(lon: number, lat: number, geometry: Geometry): boolean {
	return (
		pointInGeometryAtLon(lon, lat, geometry) ||
		(lon < -90 && pointInGeometryAtLon(lon + 360, lat, geometry)) ||
		(lon > 90 && pointInGeometryAtLon(lon - 360, lat, geometry))
	);
}

/**
 * Проверяет, попадает ли точка [lat, lon] внутрь геометрии GeoJSON.
 */
export function isPointInGeometry(lat: number, lon: number, geometry: Geometry): boolean {
	if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90) {
		return false;
	}
	return pointInGeometry(normalizeLongitude(lon), lat, geometry);
}

/**
 * Определяет ADM0_A3-код страны по координатам [lat, lon] на основе встроенных границ.
 */
export function findCountryIdByCoordinates(lat: number, lon: number): string | null {
	if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90) {
		return null;
	}
	const normLon = normalizeLongitude(lon);
	const collection = getCountriesGeoJSON();

	for (const feat of collection.features) {
		if (pointInGeometry(normLon, lat, feat.geometry)) {
			return feat.properties.id;
		}
	}
	return null;
}
