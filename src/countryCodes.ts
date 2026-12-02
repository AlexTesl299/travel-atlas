import { getUiLocale, type UiLocale } from "./i18n";

export interface CountryCodeEntry {
	adm0A3: string;
	isoA3Eh: string;
	isoA2Eh: string;
}

// Сопоставление имён из world-atlas/countries-50m.json с кодами Natural Earth 50m (ADM0_A3, ISO_A3_EH, ISO_A2_EH).
export const COUNTRY_CODES_BY_NAME: Record<string, CountryCodeEntry> = {
	"Afghanistan": { adm0A3: "AFG", isoA3Eh: "AFG", isoA2Eh: "AF" },
	"Albania": { adm0A3: "ALB", isoA3Eh: "ALB", isoA2Eh: "AL" },
	"Algeria": { adm0A3: "DZA", isoA3Eh: "DZA", isoA2Eh: "DZ" },
	"American Samoa": { adm0A3: "ASM", isoA3Eh: "ASM", isoA2Eh: "AS" },
	"Andorra": { adm0A3: "AND", isoA3Eh: "AND", isoA2Eh: "AD" },
	"Angola": { adm0A3: "AGO", isoA3Eh: "AGO", isoA2Eh: "AO" },
	"Anguilla": { adm0A3: "AIA", isoA3Eh: "AIA", isoA2Eh: "AI" },
	"Antarctica": { adm0A3: "ATA", isoA3Eh: "ATA", isoA2Eh: "AQ" },
	"Antigua and Barb.": { adm0A3: "ATG", isoA3Eh: "ATG", isoA2Eh: "AG" },
	"Argentina": { adm0A3: "ARG", isoA3Eh: "ARG", isoA2Eh: "AR" },
	"Armenia": { adm0A3: "ARM", isoA3Eh: "ARM", isoA2Eh: "AM" },
	"Aruba": { adm0A3: "ABW", isoA3Eh: "ABW", isoA2Eh: "AW" },
	"Ashmore and Cartier Is.": { adm0A3: "ATC", isoA3Eh: "AUS", isoA2Eh: "AU" },
	"Australia": { adm0A3: "AUS", isoA3Eh: "AUS", isoA2Eh: "AU" },
	"Austria": { adm0A3: "AUT", isoA3Eh: "AUT", isoA2Eh: "AT" },
	"Azerbaijan": { adm0A3: "AZE", isoA3Eh: "AZE", isoA2Eh: "AZ" },
	"Bahamas": { adm0A3: "BHS", isoA3Eh: "BHS", isoA2Eh: "BS" },
	"Bahrain": { adm0A3: "BHR", isoA3Eh: "BHR", isoA2Eh: "BH" },
	"Bangladesh": { adm0A3: "BGD", isoA3Eh: "BGD", isoA2Eh: "BD" },
	"Barbados": { adm0A3: "BRB", isoA3Eh: "BRB", isoA2Eh: "BB" },
	"Belarus": { adm0A3: "BLR", isoA3Eh: "BLR", isoA2Eh: "BY" },
	"Belgium": { adm0A3: "BEL", isoA3Eh: "BEL", isoA2Eh: "BE" },
	"Belize": { adm0A3: "BLZ", isoA3Eh: "BLZ", isoA2Eh: "BZ" },
	"Benin": { adm0A3: "BEN", isoA3Eh: "BEN", isoA2Eh: "BJ" },
	"Bermuda": { adm0A3: "BMU", isoA3Eh: "BMU", isoA2Eh: "BM" },
	"Bhutan": { adm0A3: "BTN", isoA3Eh: "BTN", isoA2Eh: "BT" },
	"Bolivia": { adm0A3: "BOL", isoA3Eh: "BOL", isoA2Eh: "BO" },
	"Bosnia and Herz.": { adm0A3: "BIH", isoA3Eh: "BIH", isoA2Eh: "BA" },
	"Botswana": { adm0A3: "BWA", isoA3Eh: "BWA", isoA2Eh: "BW" },
	"Br. Indian Ocean Ter.": { adm0A3: "IOT", isoA3Eh: "IOT", isoA2Eh: "IO" },
	"Brazil": { adm0A3: "BRA", isoA3Eh: "BRA", isoA2Eh: "BR" },
	"British Virgin Is.": { adm0A3: "VGB", isoA3Eh: "VGB", isoA2Eh: "VG" },
	"Brunei": { adm0A3: "BRN", isoA3Eh: "BRN", isoA2Eh: "BN" },
	"Bulgaria": { adm0A3: "BGR", isoA3Eh: "BGR", isoA2Eh: "BG" },
	"Burkina Faso": { adm0A3: "BFA", isoA3Eh: "BFA", isoA2Eh: "BF" },
	"Burundi": { adm0A3: "BDI", isoA3Eh: "BDI", isoA2Eh: "BI" },
	"Cabo Verde": { adm0A3: "CPV", isoA3Eh: "CPV", isoA2Eh: "CV" },
	"Cambodia": { adm0A3: "KHM", isoA3Eh: "KHM", isoA2Eh: "KH" },
	"Cameroon": { adm0A3: "CMR", isoA3Eh: "CMR", isoA2Eh: "CM" },
	"Canada": { adm0A3: "CAN", isoA3Eh: "CAN", isoA2Eh: "CA" },
	"Cayman Is.": { adm0A3: "CYM", isoA3Eh: "CYM", isoA2Eh: "KY" },
	"Central African Rep.": { adm0A3: "CAF", isoA3Eh: "CAF", isoA2Eh: "CF" },
	"Chad": { adm0A3: "TCD", isoA3Eh: "TCD", isoA2Eh: "TD" },
	"Chile": { adm0A3: "CHL", isoA3Eh: "CHL", isoA2Eh: "CL" },
	"China": { adm0A3: "CHN", isoA3Eh: "CHN", isoA2Eh: "CN" },
	"Colombia": { adm0A3: "COL", isoA3Eh: "COL", isoA2Eh: "CO" },
	"Comoros": { adm0A3: "COM", isoA3Eh: "COM", isoA2Eh: "KM" },
	"Congo": { adm0A3: "COG", isoA3Eh: "COG", isoA2Eh: "CG" },
	"Cook Is.": { adm0A3: "COK", isoA3Eh: "COK", isoA2Eh: "CK" },
	"Costa Rica": { adm0A3: "CRI", isoA3Eh: "CRI", isoA2Eh: "CR" },
	"Croatia": { adm0A3: "HRV", isoA3Eh: "HRV", isoA2Eh: "HR" },
	"Cuba": { adm0A3: "CUB", isoA3Eh: "CUB", isoA2Eh: "CU" },
	"Curaçao": { adm0A3: "CUW", isoA3Eh: "CUW", isoA2Eh: "CW" },
	"Cyprus": { adm0A3: "CYP", isoA3Eh: "CYP", isoA2Eh: "CY" },
	"Czechia": { adm0A3: "CZE", isoA3Eh: "CZE", isoA2Eh: "CZ" },
	"Côte d'Ivoire": { adm0A3: "CIV", isoA3Eh: "CIV", isoA2Eh: "CI" },
	"Dem. Rep. Congo": { adm0A3: "COD", isoA3Eh: "COD", isoA2Eh: "CD" },
	"Denmark": { adm0A3: "DNK", isoA3Eh: "DNK", isoA2Eh: "DK" },
	"Djibouti": { adm0A3: "DJI", isoA3Eh: "DJI", isoA2Eh: "DJ" },
	"Dominica": { adm0A3: "DMA", isoA3Eh: "DMA", isoA2Eh: "DM" },
	"Dominican Rep.": { adm0A3: "DOM", isoA3Eh: "DOM", isoA2Eh: "DO" },
	"Ecuador": { adm0A3: "ECU", isoA3Eh: "ECU", isoA2Eh: "EC" },
	"Egypt": { adm0A3: "EGY", isoA3Eh: "EGY", isoA2Eh: "EG" },
	"El Salvador": { adm0A3: "SLV", isoA3Eh: "SLV", isoA2Eh: "SV" },
	"Eq. Guinea": { adm0A3: "GNQ", isoA3Eh: "GNQ", isoA2Eh: "GQ" },
	"Eritrea": { adm0A3: "ERI", isoA3Eh: "ERI", isoA2Eh: "ER" },
	"Estonia": { adm0A3: "EST", isoA3Eh: "EST", isoA2Eh: "EE" },
	"Ethiopia": { adm0A3: "ETH", isoA3Eh: "ETH", isoA2Eh: "ET" },
	"Faeroe Is.": { adm0A3: "FRO", isoA3Eh: "FRO", isoA2Eh: "FO" },
	"Falkland Is.": { adm0A3: "FLK", isoA3Eh: "FLK", isoA2Eh: "FK" },
	"Fiji": { adm0A3: "FJI", isoA3Eh: "FJI", isoA2Eh: "FJ" },
	"Finland": { adm0A3: "FIN", isoA3Eh: "FIN", isoA2Eh: "FI" },
	"Fr. Polynesia": { adm0A3: "PYF", isoA3Eh: "PYF", isoA2Eh: "PF" },
	"Fr. S. Antarctic Lands": { adm0A3: "ATF", isoA3Eh: "ATF", isoA2Eh: "TF" },
	"France": { adm0A3: "FRA", isoA3Eh: "FRA", isoA2Eh: "FR" },
	"Gabon": { adm0A3: "GAB", isoA3Eh: "GAB", isoA2Eh: "GA" },
	"Gambia": { adm0A3: "GMB", isoA3Eh: "GMB", isoA2Eh: "GM" },
	"Georgia": { adm0A3: "GEO", isoA3Eh: "GEO", isoA2Eh: "GE" },
	"Germany": { adm0A3: "DEU", isoA3Eh: "DEU", isoA2Eh: "DE" },
	"Ghana": { adm0A3: "GHA", isoA3Eh: "GHA", isoA2Eh: "GH" },
	"Greece": { adm0A3: "GRC", isoA3Eh: "GRC", isoA2Eh: "GR" },
	"Greenland": { adm0A3: "GRL", isoA3Eh: "GRL", isoA2Eh: "GL" },
	"Grenada": { adm0A3: "GRD", isoA3Eh: "GRD", isoA2Eh: "GD" },
	"Guam": { adm0A3: "GUM", isoA3Eh: "GUM", isoA2Eh: "GU" },
	"Guatemala": { adm0A3: "GTM", isoA3Eh: "GTM", isoA2Eh: "GT" },
	"Guernsey": { adm0A3: "GGY", isoA3Eh: "GGY", isoA2Eh: "GG" },
	"Guinea": { adm0A3: "GIN", isoA3Eh: "GIN", isoA2Eh: "GN" },
	"Guinea-Bissau": { adm0A3: "GNB", isoA3Eh: "GNB", isoA2Eh: "GW" },
	"Guyana": { adm0A3: "GUY", isoA3Eh: "GUY", isoA2Eh: "GY" },
	"Haiti": { adm0A3: "HTI", isoA3Eh: "HTI", isoA2Eh: "HT" },
	"Heard I. and McDonald Is.": { adm0A3: "HMD", isoA3Eh: "HMD", isoA2Eh: "HM" },
	"Honduras": { adm0A3: "HND", isoA3Eh: "HND", isoA2Eh: "HN" },
	"Hong Kong": { adm0A3: "HKG", isoA3Eh: "HKG", isoA2Eh: "HK" },
	"Hungary": { adm0A3: "HUN", isoA3Eh: "HUN", isoA2Eh: "HU" },
	"Iceland": { adm0A3: "ISL", isoA3Eh: "ISL", isoA2Eh: "IS" },
	"India": { adm0A3: "IND", isoA3Eh: "IND", isoA2Eh: "IN" },
	"Indian Ocean Ter.": { adm0A3: "IOA", isoA3Eh: "AUS", isoA2Eh: "AU" },
	"Indonesia": { adm0A3: "IDN", isoA3Eh: "IDN", isoA2Eh: "ID" },
	"Iran": { adm0A3: "IRN", isoA3Eh: "IRN", isoA2Eh: "IR" },
	"Iraq": { adm0A3: "IRQ", isoA3Eh: "IRQ", isoA2Eh: "IQ" },
	"Ireland": { adm0A3: "IRL", isoA3Eh: "IRL", isoA2Eh: "IE" },
	"Isle of Man": { adm0A3: "IMN", isoA3Eh: "IMN", isoA2Eh: "IM" },
	"Israel": { adm0A3: "ISR", isoA3Eh: "ISR", isoA2Eh: "IL" },
	"Italy": { adm0A3: "ITA", isoA3Eh: "ITA", isoA2Eh: "IT" },
	"Jamaica": { adm0A3: "JAM", isoA3Eh: "JAM", isoA2Eh: "JM" },
	"Japan": { adm0A3: "JPN", isoA3Eh: "JPN", isoA2Eh: "JP" },
	"Jersey": { adm0A3: "JEY", isoA3Eh: "JEY", isoA2Eh: "JE" },
	"Jordan": { adm0A3: "JOR", isoA3Eh: "JOR", isoA2Eh: "JO" },
	"Kazakhstan": { adm0A3: "KAZ", isoA3Eh: "KAZ", isoA2Eh: "KZ" },
	"Kenya": { adm0A3: "KEN", isoA3Eh: "KEN", isoA2Eh: "KE" },
	"Kiribati": { adm0A3: "KIR", isoA3Eh: "KIR", isoA2Eh: "KI" },
	"Kosovo": { adm0A3: "KOS", isoA3Eh: "-99", isoA2Eh: "XK" },
	"Kuwait": { adm0A3: "KWT", isoA3Eh: "KWT", isoA2Eh: "KW" },
	"Kyrgyzstan": { adm0A3: "KGZ", isoA3Eh: "KGZ", isoA2Eh: "KG" },
	"Laos": { adm0A3: "LAO", isoA3Eh: "LAO", isoA2Eh: "LA" },
	"Latvia": { adm0A3: "LVA", isoA3Eh: "LVA", isoA2Eh: "LV" },
	"Lebanon": { adm0A3: "LBN", isoA3Eh: "LBN", isoA2Eh: "LB" },
	"Lesotho": { adm0A3: "LSO", isoA3Eh: "LSO", isoA2Eh: "LS" },
	"Liberia": { adm0A3: "LBR", isoA3Eh: "LBR", isoA2Eh: "LR" },
	"Libya": { adm0A3: "LBY", isoA3Eh: "LBY", isoA2Eh: "LY" },
	"Liechtenstein": { adm0A3: "LIE", isoA3Eh: "LIE", isoA2Eh: "LI" },
	"Lithuania": { adm0A3: "LTU", isoA3Eh: "LTU", isoA2Eh: "LT" },
	"Luxembourg": { adm0A3: "LUX", isoA3Eh: "LUX", isoA2Eh: "LU" },
	"Macao": { adm0A3: "MAC", isoA3Eh: "MAC", isoA2Eh: "MO" },
	"Macedonia": { adm0A3: "MKD", isoA3Eh: "MKD", isoA2Eh: "MK" },
	"Madagascar": { adm0A3: "MDG", isoA3Eh: "MDG", isoA2Eh: "MG" },
	"Malawi": { adm0A3: "MWI", isoA3Eh: "MWI", isoA2Eh: "MW" },
	"Malaysia": { adm0A3: "MYS", isoA3Eh: "MYS", isoA2Eh: "MY" },
	"Maldives": { adm0A3: "MDV", isoA3Eh: "MDV", isoA2Eh: "MV" },
	"Mali": { adm0A3: "MLI", isoA3Eh: "MLI", isoA2Eh: "ML" },
	"Malta": { adm0A3: "MLT", isoA3Eh: "MLT", isoA2Eh: "MT" },
	"Marshall Is.": { adm0A3: "MHL", isoA3Eh: "MHL", isoA2Eh: "MH" },
	"Mauritania": { adm0A3: "MRT", isoA3Eh: "MRT", isoA2Eh: "MR" },
	"Mauritius": { adm0A3: "MUS", isoA3Eh: "MUS", isoA2Eh: "MU" },
	"Mexico": { adm0A3: "MEX", isoA3Eh: "MEX", isoA2Eh: "MX" },
	"Micronesia": { adm0A3: "FSM", isoA3Eh: "FSM", isoA2Eh: "FM" },
	"Moldova": { adm0A3: "MDA", isoA3Eh: "MDA", isoA2Eh: "MD" },
	"Monaco": { adm0A3: "MCO", isoA3Eh: "MCO", isoA2Eh: "MC" },
	"Mongolia": { adm0A3: "MNG", isoA3Eh: "MNG", isoA2Eh: "MN" },
	"Montenegro": { adm0A3: "MNE", isoA3Eh: "MNE", isoA2Eh: "ME" },
	"Montserrat": { adm0A3: "MSR", isoA3Eh: "MSR", isoA2Eh: "MS" },
	"Morocco": { adm0A3: "MAR", isoA3Eh: "MAR", isoA2Eh: "MA" },
	"Mozambique": { adm0A3: "MOZ", isoA3Eh: "MOZ", isoA2Eh: "MZ" },
	"Myanmar": { adm0A3: "MMR", isoA3Eh: "MMR", isoA2Eh: "MM" },
	"N. Cyprus": { adm0A3: "CYN", isoA3Eh: "-99", isoA2Eh: "-99" },
	"N. Mariana Is.": { adm0A3: "MNP", isoA3Eh: "MNP", isoA2Eh: "MP" },
	"Namibia": { adm0A3: "NAM", isoA3Eh: "NAM", isoA2Eh: "NA" },
	"Nauru": { adm0A3: "NRU", isoA3Eh: "NRU", isoA2Eh: "NR" },
	"Nepal": { adm0A3: "NPL", isoA3Eh: "NPL", isoA2Eh: "NP" },
	"Netherlands": { adm0A3: "NLD", isoA3Eh: "NLD", isoA2Eh: "NL" },
	"New Caledonia": { adm0A3: "NCL", isoA3Eh: "NCL", isoA2Eh: "NC" },
	"New Zealand": { adm0A3: "NZL", isoA3Eh: "NZL", isoA2Eh: "NZ" },
	"Nicaragua": { adm0A3: "NIC", isoA3Eh: "NIC", isoA2Eh: "NI" },
	"Niger": { adm0A3: "NER", isoA3Eh: "NER", isoA2Eh: "NE" },
	"Nigeria": { adm0A3: "NGA", isoA3Eh: "NGA", isoA2Eh: "NG" },
	"Niue": { adm0A3: "NIU", isoA3Eh: "NIU", isoA2Eh: "NU" },
	"Norfolk Island": { adm0A3: "NFK", isoA3Eh: "NFK", isoA2Eh: "NF" },
	"North Korea": { adm0A3: "PRK", isoA3Eh: "PRK", isoA2Eh: "KP" },
	"Norway": { adm0A3: "NOR", isoA3Eh: "NOR", isoA2Eh: "NO" },
	"Oman": { adm0A3: "OMN", isoA3Eh: "OMN", isoA2Eh: "OM" },
	"Pakistan": { adm0A3: "PAK", isoA3Eh: "PAK", isoA2Eh: "PK" },
	"Palau": { adm0A3: "PLW", isoA3Eh: "PLW", isoA2Eh: "PW" },
	"Palestine": { adm0A3: "PSX", isoA3Eh: "PSE", isoA2Eh: "PS" },
	"Panama": { adm0A3: "PAN", isoA3Eh: "PAN", isoA2Eh: "PA" },
	"Papua New Guinea": { adm0A3: "PNG", isoA3Eh: "PNG", isoA2Eh: "PG" },
	"Paraguay": { adm0A3: "PRY", isoA3Eh: "PRY", isoA2Eh: "PY" },
	"Peru": { adm0A3: "PER", isoA3Eh: "PER", isoA2Eh: "PE" },
	"Philippines": { adm0A3: "PHL", isoA3Eh: "PHL", isoA2Eh: "PH" },
	"Pitcairn Is.": { adm0A3: "PCN", isoA3Eh: "PCN", isoA2Eh: "PN" },
	"Poland": { adm0A3: "POL", isoA3Eh: "POL", isoA2Eh: "PL" },
	"Portugal": { adm0A3: "PRT", isoA3Eh: "PRT", isoA2Eh: "PT" },
	"Puerto Rico": { adm0A3: "PRI", isoA3Eh: "PRI", isoA2Eh: "PR" },
	"Qatar": { adm0A3: "QAT", isoA3Eh: "QAT", isoA2Eh: "QA" },
	"Romania": { adm0A3: "ROU", isoA3Eh: "ROU", isoA2Eh: "RO" },
	"Russia": { adm0A3: "RUS", isoA3Eh: "RUS", isoA2Eh: "RU" },
	"Rwanda": { adm0A3: "RWA", isoA3Eh: "RWA", isoA2Eh: "RW" },
	"S. Geo. and the Is.": { adm0A3: "SGS", isoA3Eh: "SGS", isoA2Eh: "GS" },
	"S. Sudan": { adm0A3: "SDS", isoA3Eh: "SSD", isoA2Eh: "SS" },
	"Saint Helena": { adm0A3: "SHN", isoA3Eh: "SHN", isoA2Eh: "SH" },
	"Saint Lucia": { adm0A3: "LCA", isoA3Eh: "LCA", isoA2Eh: "LC" },
	"Samoa": { adm0A3: "WSM", isoA3Eh: "WSM", isoA2Eh: "WS" },
	"San Marino": { adm0A3: "SMR", isoA3Eh: "SMR", isoA2Eh: "SM" },
	"Saudi Arabia": { adm0A3: "SAU", isoA3Eh: "SAU", isoA2Eh: "SA" },
	"Senegal": { adm0A3: "SEN", isoA3Eh: "SEN", isoA2Eh: "SN" },
	"Serbia": { adm0A3: "SRB", isoA3Eh: "SRB", isoA2Eh: "RS" },
	"Seychelles": { adm0A3: "SYC", isoA3Eh: "SYC", isoA2Eh: "SC" },
	"Siachen Glacier": { adm0A3: "KAS", isoA3Eh: "-99", isoA2Eh: "-99" },
	"Sierra Leone": { adm0A3: "SLE", isoA3Eh: "SLE", isoA2Eh: "SL" },
	"Singapore": { adm0A3: "SGP", isoA3Eh: "SGP", isoA2Eh: "SG" },
	"Sint Maarten": { adm0A3: "SXM", isoA3Eh: "SXM", isoA2Eh: "SX" },
	"Slovakia": { adm0A3: "SVK", isoA3Eh: "SVK", isoA2Eh: "SK" },
	"Slovenia": { adm0A3: "SVN", isoA3Eh: "SVN", isoA2Eh: "SI" },
	"Solomon Is.": { adm0A3: "SLB", isoA3Eh: "SLB", isoA2Eh: "SB" },
	"Somalia": { adm0A3: "SOM", isoA3Eh: "SOM", isoA2Eh: "SO" },
	"Somaliland": { adm0A3: "SOL", isoA3Eh: "-99", isoA2Eh: "-99" },
	"South Africa": { adm0A3: "ZAF", isoA3Eh: "ZAF", isoA2Eh: "ZA" },
	"South Korea": { adm0A3: "KOR", isoA3Eh: "KOR", isoA2Eh: "KR" },
	"Spain": { adm0A3: "ESP", isoA3Eh: "ESP", isoA2Eh: "ES" },
	"Sri Lanka": { adm0A3: "LKA", isoA3Eh: "LKA", isoA2Eh: "LK" },
	"St-Barthélemy": { adm0A3: "BLM", isoA3Eh: "BLM", isoA2Eh: "BL" },
	"St-Martin": { adm0A3: "MAF", isoA3Eh: "MAF", isoA2Eh: "MF" },
	"St. Kitts and Nevis": { adm0A3: "KNA", isoA3Eh: "KNA", isoA2Eh: "KN" },
	"St. Pierre and Miquelon": { adm0A3: "SPM", isoA3Eh: "SPM", isoA2Eh: "PM" },
	"St. Vin. and Gren.": { adm0A3: "VCT", isoA3Eh: "VCT", isoA2Eh: "VC" },
	"Sudan": { adm0A3: "SDN", isoA3Eh: "SDN", isoA2Eh: "SD" },
	"Suriname": { adm0A3: "SUR", isoA3Eh: "SUR", isoA2Eh: "SR" },
	"Sweden": { adm0A3: "SWE", isoA3Eh: "SWE", isoA2Eh: "SE" },
	"Switzerland": { adm0A3: "CHE", isoA3Eh: "CHE", isoA2Eh: "CH" },
	"Syria": { adm0A3: "SYR", isoA3Eh: "SYR", isoA2Eh: "SY" },
	"São Tomé and Principe": { adm0A3: "STP", isoA3Eh: "STP", isoA2Eh: "ST" },
	"Taiwan": { adm0A3: "TWN", isoA3Eh: "TWN", isoA2Eh: "TW" },
	"Tajikistan": { adm0A3: "TJK", isoA3Eh: "TJK", isoA2Eh: "TJ" },
	"Tanzania": { adm0A3: "TZA", isoA3Eh: "TZA", isoA2Eh: "TZ" },
	"Thailand": { adm0A3: "THA", isoA3Eh: "THA", isoA2Eh: "TH" },
	"Timor-Leste": { adm0A3: "TLS", isoA3Eh: "TLS", isoA2Eh: "TL" },
	"Togo": { adm0A3: "TGO", isoA3Eh: "TGO", isoA2Eh: "TG" },
	"Tonga": { adm0A3: "TON", isoA3Eh: "TON", isoA2Eh: "TO" },
	"Trinidad and Tobago": { adm0A3: "TTO", isoA3Eh: "TTO", isoA2Eh: "TT" },
	"Tunisia": { adm0A3: "TUN", isoA3Eh: "TUN", isoA2Eh: "TN" },
	"Turkey": { adm0A3: "TUR", isoA3Eh: "TUR", isoA2Eh: "TR" },
	"Turkmenistan": { adm0A3: "TKM", isoA3Eh: "TKM", isoA2Eh: "TM" },
	"Turks and Caicos Is.": { adm0A3: "TCA", isoA3Eh: "TCA", isoA2Eh: "TC" },
	"U.S. Virgin Is.": { adm0A3: "VIR", isoA3Eh: "VIR", isoA2Eh: "VI" },
	"Uganda": { adm0A3: "UGA", isoA3Eh: "UGA", isoA2Eh: "UG" },
	"Ukraine": { adm0A3: "UKR", isoA3Eh: "UKR", isoA2Eh: "UA" },
	"United Arab Emirates": { adm0A3: "ARE", isoA3Eh: "ARE", isoA2Eh: "AE" },
	"United Kingdom": { adm0A3: "GBR", isoA3Eh: "GBR", isoA2Eh: "GB" },
	"United States of America": { adm0A3: "USA", isoA3Eh: "USA", isoA2Eh: "US" },
	"Uruguay": { adm0A3: "URY", isoA3Eh: "URY", isoA2Eh: "UY" },
	"Uzbekistan": { adm0A3: "UZB", isoA3Eh: "UZB", isoA2Eh: "UZ" },
	"Vanuatu": { adm0A3: "VUT", isoA3Eh: "VUT", isoA2Eh: "VU" },
	"Vatican": { adm0A3: "VAT", isoA3Eh: "VAT", isoA2Eh: "VA" },
	"Venezuela": { adm0A3: "VEN", isoA3Eh: "VEN", isoA2Eh: "VE" },
	"Vietnam": { adm0A3: "VNM", isoA3Eh: "VNM", isoA2Eh: "VN" },
	"W. Sahara": { adm0A3: "SAH", isoA3Eh: "ESH", isoA2Eh: "EH" },
	"Wallis and Futuna Is.": { adm0A3: "WLF", isoA3Eh: "WLF", isoA2Eh: "WF" },
	"Yemen": { adm0A3: "YEM", isoA3Eh: "YEM", isoA2Eh: "YE" },
	"Zambia": { adm0A3: "ZMB", isoA3Eh: "ZMB", isoA2Eh: "ZM" },
	"Zimbabwe": { adm0A3: "ZWE", isoA3Eh: "ZWE", isoA2Eh: "ZW" },
	"eSwatini": { adm0A3: "SWZ", isoA3Eh: "SWZ", isoA2Eh: "SZ" },
	"Åland": { adm0A3: "ALD", isoA3Eh: "ALA", isoA2Eh: "AX" },
};

const COUNTRY_CODE_LIST = Object.values(COUNTRY_CODES_BY_NAME);
const ISO_LOOKUP_CACHE = new Map<string, string | null>();

/**
 * Преобразует код страны из YAML (ADM0_A3, ISO_A3_EH или ISO2) в ADM0_A3,
 * используемый в качестве id фич в источнике "countries".
 */
export function resolveCountryId(rawIso: string | null | undefined): string | null {
	if (!rawIso) {
		return null;
	}
	const code = rawIso.trim().toUpperCase();
	if (!code || code === "-99") {
		return null;
	}

	if (ISO_LOOKUP_CACHE.has(code)) {
		return ISO_LOOKUP_CACHE.get(code) ?? null;
	}

	let resolved: string | null = null;

	const byAdm0 = COUNTRY_CODE_LIST.find((e) => e.adm0A3 === code);
	if (byAdm0) {
		resolved = byAdm0.adm0A3;
	} else {
		const byA3 =
			COUNTRY_CODE_LIST.find((e) => e.isoA3Eh === code && e.adm0A3 === e.isoA3Eh) ??
			COUNTRY_CODE_LIST.find((e) => e.isoA3Eh === code);
		if (byA3) {
			resolved = byA3.adm0A3;
		} else {
			const byA2 =
				COUNTRY_CODE_LIST.find((e) => e.isoA2Eh === code && e.adm0A3 === e.isoA3Eh) ??
				COUNTRY_CODE_LIST.find((e) => e.isoA2Eh === code);
			if (byA2) {
				resolved = byA2.adm0A3;
			}
		}
	}

	ISO_LOOKUP_CACHE.set(code, resolved);
	return resolved;
}

/**
 * Возвращает двухбуквенный код ISO2 (например "at") для фильтра Nominatim `countrycodes`.
 */
export function toIso2CountryCode(rawIso: string | null | undefined): string | null {
	if (!rawIso) {
		return null;
	}
	const code = rawIso.trim().toUpperCase();
	if (!code || code === "-99") {
		return null;
	}
	const direct = COUNTRY_CODE_LIST.find((e) => e.isoA2Eh === code);
	if (direct) {
		return direct.isoA2Eh.toLowerCase();
	}
	const adm0 = resolveCountryId(code);
	if (!adm0) {
		return /^[A-Z]{2}$/.test(code) ? code.toLowerCase() : null;
	}
	const match = COUNTRY_CODE_LIST.find((e) => e.adm0A3 === adm0 && e.isoA2Eh !== "-99");
	return match ? match.isoA2Eh.toLowerCase() : null;
}

const RUSSIAN_COUNTRY_NAME_OVERRIDES: Record<string, string> = {
	US: "США",
	KR: "Южная Корея",
	KP: "Северная Корея",
	CD: "ДР Конго",
	CG: "Конго",
};

/**
 * Возвращает локализованное название страны (`ru` или `en`) по её ISO/ADM0_A3-коду.
 */
export function getLocalizedCountryName(
	rawIso: string | null | undefined,
	locale: UiLocale = getUiLocale(),
): string | null {
	const iso2 = toIso2CountryCode(rawIso);
	if (iso2) {
		const upper2 = iso2.toUpperCase();
		if (locale === "ru" && RUSSIAN_COUNTRY_NAME_OVERRIDES[upper2]) {
			return RUSSIAN_COUNTRY_NAME_OVERRIDES[upper2];
		}
		try {
			if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
				const name = new Intl.DisplayNames([locale], { type: "region" }).of(upper2);
				if (name && name.toUpperCase() !== upper2) {
					return name;
				}
			}
		} catch {
			// Игнорируем отсутствие ICU-локали в тестовом окружении.
		}
	}

	const adm0 = resolveCountryId(rawIso);
	if (adm0) {
		for (const [name, entry] of Object.entries(COUNTRY_CODES_BY_NAME)) {
			if (entry.adm0A3 === adm0) {
				return name;
			}
		}
	}
	return null;
}

/**
 * Возвращает человекочитаемое название страны на русском по её ISO/ADM0_A3-коду.
 */
export function getLocalizedCountryNameRu(rawIso: string | null | undefined): string | null {
	return getLocalizedCountryName(rawIso, "ru");
}
