/**
 * Централизованная конфигурация имён YAML-полей frontmatter.
 *
 * По умолчанию используются русские ключи, совместимые с существующим хранилищем.
 * Чтобы переключить плагин на английские имена полей (или задать собственные),
 * измените пресет в `ACTIVE_YAML_FIELD_LOCALE` или передайте свои имена в `YAML_FIELDS`.
 */

export type YamlFieldLocale = "ru" | "en";

export interface YamlFieldNames {
	/** Тип объекта (`тип` / `type`). */
	type: string;
	/** Устаревшее дополнительное поле класса для точки (`класс` / `class`). */
	legacyClass: string;
	/** Геокоординаты `[lat, lon]` (`координаты` / `coordinates`). */
	coordinates: string;
	/** Код страны ISO-3166 alpha-3 (`страна_iso` / `country_iso`). */
	countryIso: string;
	/** Статус заметки (`статус` / `status`). */
	status: string;
	/** Краткое описание для карточки на карте (`кратко` / `summary`). */
	summary: string;
	/** Ссылка OpenStreetMap (`osm`). */
	osm: string;
	/** Основное поле ссылки Google Карт (`google_maps`). */
	googleMaps: string;
	/** Поддерживаемые алиасы для чтения ссылки Google Карт. */
	googleMapsAliases: readonly string[];
}

export const RUSSIAN_YAML_FIELDS: YamlFieldNames = {
	type: "тип",
	legacyClass: "класс",
	coordinates: "координаты",
	countryIso: "страна_iso",
	status: "статус",
	summary: "кратко",
	osm: "osm",
	googleMaps: "google_maps",
	googleMapsAliases: [
		"google_maps",
		"гугл_карта",
		"гугл_карты",
		"гугл карта",
		"google maps",
		"google_map",
		"gmaps",
	],
};

export const ENGLISH_YAML_FIELDS: YamlFieldNames = {
	type: "type",
	legacyClass: "class",
	coordinates: "coordinates",
	countryIso: "country_iso",
	status: "status",
	summary: "summary",
	osm: "osm",
	googleMaps: "google_maps",
	googleMapsAliases: ["google_maps", "google maps", "google_map", "gmaps"],
};

export const YAML_FIELD_PRESETS: Record<YamlFieldLocale, YamlFieldNames> = {
	ru: RUSSIAN_YAML_FIELDS,
	en: ENGLISH_YAML_FIELDS,
};

/**
 * Активный пресет имён YAML-полей. Поменяйте на `"en"`, чтобы переключить поля на английский.
 */
export const ACTIVE_YAML_FIELD_LOCALE: YamlFieldLocale = "ru";

export let YAML_FIELDS: YamlFieldNames = {
	...YAML_FIELD_PRESETS[ACTIVE_YAML_FIELD_LOCALE],
};

/**
 * Переключает активный набор имён YAML-полей (удобно для тестов или переключения языка).
 */
export function setYamlFieldsLocale(locale: YamlFieldLocale): YamlFieldNames {
	const preset = YAML_FIELD_PRESETS[locale];
	YAML_FIELDS = {
		...preset,
		googleMapsAliases: [...preset.googleMapsAliases],
	};
	return YAML_FIELDS;
}

/**
 * Возвращает копию набора YAML-полей по пресету или текущую активную конфигурацию.
 */
export function getYamlFields(locale?: YamlFieldLocale): YamlFieldNames {
	return locale ? YAML_FIELD_PRESETS[locale] : YAML_FIELDS;
}
