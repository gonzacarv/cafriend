/**
 * Bandera emoji desde un código ISO-3166 alpha-2, usando regional indicators.
 * Sin imágenes ni red: Android las renderiza de forma nativa.
 */
export function flagEmoji(countryCode: string): string {
  const code = countryCode.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(code)) return '☕'
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65))
}

export type Country = { code: string; name: string }

/**
 * Países productores de café, en el orden en que conviene ofrecerlos. Son los
 * que aparecen sin buscar nada; el resto del mundo está disponible igual, pero
 * escribiendo.
 */
const PRODUCER_CODES = [
  'BR', 'CO', 'ET', 'KE', 'GT', 'CR', 'PE', 'HN', 'MX', 'NI',
  'SV', 'PA', 'EC', 'BO', 'VE', 'JM', 'DO', 'CU', 'ID', 'VN',
  'IN', 'PG', 'TL', 'YE', 'RW', 'BI', 'TZ', 'UG', 'CD', 'CI',
  'CM', 'ZM', 'MW', 'ZW', 'MG', 'HT', 'PH', 'TH', 'LA', 'MM',
  'CN', 'AR', 'US',
]

/**
 * Los 249 países asignados de ISO-3166-1, como `alpha2:alpha3`.
 *
 * El alpha-3 no sale de Intl —no lo expone— así que va en tabla. Se guarda el
 * alpha-2, que es lo que arma la bandera; el alpha-3 es solo para mostrar.
 */
const CODE_TABLE = `
  AD:AND AE:ARE AF:AFG AG:ATG AI:AIA AL:ALB AM:ARM AO:AGO AQ:ATA AR:ARG AS:ASM AT:AUT AU:AUS
  AW:ABW AX:ALA AZ:AZE BA:BIH BB:BRB BD:BGD BE:BEL BF:BFA BG:BGR BH:BHR BI:BDI BJ:BEN BL:BLM
  BM:BMU BN:BRN BO:BOL BQ:BES BR:BRA BS:BHS BT:BTN BV:BVT BW:BWA BY:BLR BZ:BLZ CA:CAN CC:CCK
  CD:COD CF:CAF CG:COG CH:CHE CI:CIV CK:COK CL:CHL CM:CMR CN:CHN CO:COL CR:CRI CU:CUB CV:CPV
  CW:CUW CX:CXR CY:CYP CZ:CZE DE:DEU DJ:DJI DK:DNK DM:DMA DO:DOM DZ:DZA EC:ECU EE:EST EG:EGY
  EH:ESH ER:ERI ES:ESP ET:ETH FI:FIN FJ:FJI FK:FLK FM:FSM FO:FRO FR:FRA GA:GAB GB:GBR GD:GRD
  GE:GEO GF:GUF GG:GGY GH:GHA GI:GIB GL:GRL GM:GMB GN:GIN GP:GLP GQ:GNQ GR:GRC GS:SGS GT:GTM
  GU:GUM GW:GNB GY:GUY HK:HKG HM:HMD HN:HND HR:HRV HT:HTI HU:HUN ID:IDN IE:IRL IL:ISR IM:IMN
  IN:IND IO:IOT IQ:IRQ IR:IRN IS:ISL IT:ITA JE:JEY JM:JAM JO:JOR JP:JPN KE:KEN KG:KGZ KH:KHM
  KI:KIR KM:COM KN:KNA KP:PRK KR:KOR KW:KWT KY:CYM KZ:KAZ LA:LAO LB:LBN LC:LCA LI:LIE LK:LKA
  LR:LBR LS:LSO LT:LTU LU:LUX LV:LVA LY:LBY MA:MAR MC:MCO MD:MDA ME:MNE MF:MAF MG:MDG MH:MHL
  MK:MKD ML:MLI MM:MMR MN:MNG MO:MAC MP:MNP MQ:MTQ MR:MRT MS:MSR MT:MLT MU:MUS MV:MDV MW:MWI
  MX:MEX MY:MYS MZ:MOZ NA:NAM NC:NCL NE:NER NF:NFK NG:NGA NI:NIC NL:NLD NO:NOR NP:NPL NR:NRU
  NU:NIU NZ:NZL OM:OMN PA:PAN PE:PER PF:PYF PG:PNG PH:PHL PK:PAK PL:POL PM:SPM PN:PCN PR:PRI
  PS:PSE PT:PRT PW:PLW PY:PRY QA:QAT RE:REU RO:ROU RS:SRB RU:RUS RW:RWA SA:SAU SB:SLB SC:SYC
  SD:SDN SE:SWE SG:SGP SH:SHN SI:SVN SJ:SJM SK:SVK SL:SLE SM:SMR SN:SEN SO:SOM SR:SUR SS:SSD
  ST:STP SV:SLV SX:SXM SY:SYR SZ:SWZ TC:TCA TD:TCD TF:ATF TG:TGO TH:THA TJ:TJK TK:TKL TL:TLS
  TM:TKM TN:TUN TO:TON TR:TUR TT:TTO TV:TUV TW:TWN TZ:TZA UA:UKR UG:UGA UM:UMI US:USA UY:URY
  UZ:UZB VA:VAT VC:VCT VE:VEN VG:VGB VI:VIR VN:VNM VU:VUT WF:WLF WS:WSM YE:YEM YT:MYT ZA:ZAF
  ZM:ZMB ZW:ZWE
`
  .trim()
  .split(/\s+/)
  .map((pair) => pair.split(':') as [string, string])

const ALL_CODES = CODE_TABLE.map(([a2]) => a2)

const ALPHA3 = new Map(CODE_TABLE)

/** Código de 3 letras: BRA, COL, ARG. Vacío si el país no se reconoce. */
export function alpha3(countryCode: string): string {
  return ALPHA3.get(countryCode.trim().toUpperCase()) ?? ''
}

/**
 * Los nombres salen de Intl en vez de una tabla propia: son ~250 países y el
 * navegador ya los tiene traducidos. Si el motor no soporta DisplayNames se
 * cae al código, que sigue siendo utilizable junto a la banderita.
 */
const displayNames = (() => {
  try {
    return new Intl.DisplayNames(['es'], { type: 'region' })
  } catch {
    return null
  }
})()

const nameCache = new Map<string, string>()

export function countryName(code: string): string {
  const key = code.trim().toUpperCase()
  if (!key) return ''
  const cached = nameCache.get(key)
  if (cached) return cached

  let name = key
  try {
    name = displayNames?.of(key) ?? key
  } catch {
    /* código inválido: se muestra tal cual */
  }
  nameCache.set(key, name)
  return name
}

const country = (code: string): Country => ({ code, name: countryName(code) })

/** Productores primero y después el resto, alfabético y sin repetir. */
const ALL_COUNTRIES: Country[] = (() => {
  const producers = PRODUCER_CODES.map(country)
  const seen = new Set(PRODUCER_CODES)
  const rest = ALL_CODES.filter((c) => !seen.has(c))
    .map(country)
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
  return [...producers, ...rest]
})()

/** Sin buscar nada se ofrecen solo los productores: son el 99 % de las altas. */
export const PRODUCERS: Country[] = ALL_COUNTRIES.slice(0, PRODUCER_CODES.length)

export function searchCountries(query: string): Country[] {
  const q = normalizeText(query)
  if (!q) return PRODUCERS
  return ALL_COUNTRIES.filter(
    (c) => normalizeText(c.name).includes(q) || c.code.toLowerCase() === q,
  )
}

/** Sin acentos y en minúsculas, para que "peru" encuentre "Perú". */
function normalizeText(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}
