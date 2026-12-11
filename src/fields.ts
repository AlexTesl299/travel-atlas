/**
 * Централизованная конфигурация имён YAML-полей frontmatter.
 *
 * Активный набор ключей задаётся настройкой языка плагина (английский по умолчанию).
 * При чтении принимаются ключи обоих языков, поэтому смена языка не ломает существующие заметки.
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
	googleMapsAliases: [
		"google_maps",
		"google maps",
		"google_map",
		"gmaps",
		"гугл_карта",
		"гугл_карты",
		"гугл карта",
	],
};

export const YAML_FIELD_PRESETS: Record<YamlFieldLocale, YamlFieldNames> = {
	ru: RUSSIAN_YAML_FIELDS,
	en: ENGLISH_YAML_FIELDS,
};

/**
 * Активный пресет имён YAML-полей. Поменяйте на `"en"`, чтобы переключить поля на английский.
 */
export const ACTIVE_YAML_FIELD_LOCALE: YamlFieldLocale = "en";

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

export type YamlFieldId = Exclude<keyof YamlFieldNames, "googleMapsAliases">;

/**
 * Возвращает все допустимые имена ключа поля: сначала для активного языка, затем для остальных.
 */
export function getFrontmatterKeyCandidates(field: YamlFieldId): string[] {
	const candidates = [YAML_FIELDS[field]];
	for (const preset of Object.values(YAML_FIELD_PRESETS)) {
		if (!candidates.includes(preset[field])) {
			candidates.push(preset[field]);
		}
	}
	return candidates;
}

/**
 * Находит ключ поля, который уже есть в frontmatter (на любом языке), иначе — ключ активного языка.
 * Запись через этот ключ не создаёт дубликатов вроде `тип` + `type` в одной заметке.
 */
export function resolveFrontmatterKey(
	frontmatter: Record<string, unknown> | null | undefined,
	field: YamlFieldId,
): string {
	if (frontmatter && typeof frontmatter === "object") {
		for (const key of getFrontmatterKeyCandidates(field)) {
			if (Object.prototype.hasOwnProperty.call(frontmatter, key)) {
				return key;
			}
		}
	}
	return YAML_FIELDS[field];
}

/**
 * Читает значение поля frontmatter с учётом ключей на любом поддерживаемом языке.
 */
export function readFrontmatterField(
	frontmatter: Record<string, unknown> | null | undefined,
	field: YamlFieldId,
): unknown {
	if (!frontmatter || typeof frontmatter !== "object") {
		return undefined;
	}
	return frontmatter[resolveFrontmatterKey(frontmatter, field)];
}
