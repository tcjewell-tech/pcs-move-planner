import installationsJson from '../data/installations.json'
import distancesJson from '../data/distances.json'

export interface Installation {
  id: string
  name: string
  aliases: string[]
  state: string
  zip: string
  lat: number | null
  lon: number | null
  unverified?: string
}

export interface Bah {
  year: number
  source: string
  mhaNames: Record<string, string>
  zipToMha: Record<string, string>
  rates: Record<string, { with: Record<string, number>; without: Record<string, number> }>
}

/** bah.json as build-bah.ts writes it: one entry per MHA, in `mhas` order. */
export interface BahFile {
  year: number
  source: string
  mhas: string[]
  names: string[]
  /** [with, without] dependents, each in GRADES order. */
  rates: [number[], number[]][]
  /** Each MHA's ZIP codes as runs; see encodeZipRuns in scripts/lib.ts. */
  zips: string[]
}

export const installations = installationsJson as Installation[]
/** `miles` is the upper triangle in `ids` order: row i holds the posts after it. */
export const distances = distancesJson as { source: string; built: string; ids: string[]; miles: (number | null)[][] }
const distanceRow = new Map(distances.ids.map((id, n) => [id, n]))

export const BAH_LOOKUP_URL = 'https://militarypay.defense.gov/Pay/Basic-Allowance-for-Housing/BAH-Rate-Lookup/'

export const GRADES = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `E-${n}`),
  ...[1, 2, 3, 4, 5].map((n) => `W-${n}`),
  'O-1E', 'O-2E', 'O-3E',
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `O-${n}`),
]

export function decodeBah(f: BahFile): Bah {
  const byGrade = (r: number[]) => Object.fromEntries(GRADES.map((g, i) => [g, r[i]]))
  const zipToMha: Record<string, string> = {}
  f.mhas.forEach((mha, n) => {
    let zip = 0 // the last ZIP written
    for (const run of f.zips[n] ? f.zips[n].split(',') : []) {
      const [gap, len = '1'] = run.split(':')
      const end = zip + Number(gap) + Number(len)
      for (zip += Number(gap); zip < end; zip++) zipToMha[String(zip).padStart(5, '0')] = mha
      zip--
    }
  })
  return {
    year: f.year, source: f.source, zipToMha,
    mhaNames: Object.fromEntries(f.mhas.map((m, n) => [m, f.names[n]])),
    rates: Object.fromEntries(f.mhas.map((m, n) => [m, { with: byGrade(f.rates[n][0]), without: byGrade(f.rates[n][1]) }])),
  }
}

// BAH data is built from the DoD download (npm run build:bah); the app still runs without it.
const bahModules = import.meta.glob<{ default: BahFile }>('../data/bah/*.json')
/** Null until `bahReady` settles, and after it when the data isn't built or didn't load. */
export let bah: Bah | null = null
/** The rates are the largest download, so they load in their own file after the app code. Never rejects. */
export const bahReady: Promise<void> = Promise.resolve(Object.values(bahModules)[0]?.())
  .then((m) => { if (m) bah = decodeBah(m.default) })
  .catch(() => {})

// Names and former names, lowercased once, in `installations` order.
const searchText = installations.map((i) => [i.name, ...i.aliases].join('\n').toLowerCase())

export const isOconus = (i: Installation) => i.state === 'AK' || i.state === 'HI'

export function searchInstallations(q: string, limit = 8): Installation[] {
  const s = q.trim().toLowerCase()
  if (!s) return installations.slice(0, limit)
  const typed = zipStation(s)
  // Listed posts at that ZIP come first: they have stored distances.
  if (typed) return [...installations.filter((i) => i.zip === typed.zip), typed]
  const found: Installation[] = []
  for (let n = 0; n < installations.length && found.length < limit; n++) if (searchText[n].includes(s)) found.push(installations[n])
  return found
}

export const isZipStation = (i: Installation) => i.id.startsWith('zip:')

/**
 * A duty station that isn't listed, typed as "28310" or "ZIP 28310". Null unless the BAH file has
 * rates for that ZIP. It has no coordinates, so travel miles must come from DTOD.
 */
export function zipStation(q: string, data: Bah | null = bah): Installation | null {
  const zip = /^(?:zip\s*)?(\d{5})$/i.exec(q.trim())?.[1]
  const mha = zip && data?.zipToMha[zip]
  if (!zip || !mha || !data?.rates[mha]) return null
  // County cost group codes (ZZ…) don't name a state. A test checks no Alaska or Hawaii ZIP is in one.
  const state = mha.startsWith('ZZ') ? '' : mha.slice(0, 2)
  return { id: `zip:${zip}`, name: `ZIP ${zip}`, aliases: [], state, zip, lat: null, lon: null }
}

/** Listed posts in the same housing area (MHA) as a typed-ZIP station: picking one gives stored miles. */
export function listedInSameMha(station: Installation, data: Bah | null = bah): Installation[] {
  const mha = isZipStation(station) ? bahFor(station, data)?.mha : undefined
  return mha ? installations.filter((i) => data?.zipToMha[i.zip] === mha) : []
}

/** OSRM driving miles; null when there is no road route or the pair is missing. */
export function drivingMiles(a: string, b: string): number | null {
  if (a === b) return 0
  const i = distanceRow.get(a)
  const j = distanceRow.get(b)
  if (i === undefined || j === undefined) return null
  return i < j ? distances.miles[i][j - i - 1] : distances.miles[j][i - j - 1]
}

/** Warning text when the report date is in a later year than the loaded rates; else null. */
export function bahStaleWarning(reportDate: string | null, data: Bah | null = bah) {
  const year = Number(reportDate?.slice(0, 4))
  if (!data || !(year > data.year)) return null
  return `BAH shown is the ${data.year} rate, but your report date is in ${year}. Rates change 1 January — check the official DoD BAH lookup.`
}

/** installation → ZIP → MHA → rates. Null when the ZIP has no MHA (never estimated). */
export function bahFor(i: Installation, data: Bah | null = bah) {
  const mha = data?.zipToMha[i.zip]
  if (!data || !mha || !data.rates[mha]) return null
  return { mha, name: data.mhaNames[mha] ?? mha, ...data.rates[mha] }
}
