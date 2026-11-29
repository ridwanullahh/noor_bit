/**
 * BismiLlah Ar-Rahman Ar-Roheem. Ash-hadu an laa ilaaha illa-Llah wahdaHu lasharikalaHu,
 * wa ash-hadu anna Muhammadan Abduhu wa Rasooluh.
 *
 * static-data.ts — the client-side data layer for the NoorBit STATIC edition.
 * The SSR /api/* routes do not exist on the static tier; this shim serves the SAME
 * shapes from (a) the bundled same-origin pools in /data/* (instant, first-paint) and
 * (b) the public hadith CDN for exact hadith numbers beyond the bundled pools
 * (full collection depth preserved, client-direct, CORS-open providers).
 */

export interface AyahData {
  text: string
  arabicText: string
  surahNumber: number
  surahName: string
  surahNameArabic: string
  ayahNumber: number
  numberInSurah: number
  juz: number
  reference: string
  sourceLink?: string
}

export interface HadithData {
  text: string
  arabicText?: string
  collection: string
  collectionName: string
  hadithNumber: number | string
  reference?: string
  grade?: string
  sourceLink?: string
}

const QURAN_POOL_URL = '/data/quran-pool.json'
const HADITH_POOL_URL = '/data/hadith-pool.json'
const HADITH_COLLECTIONS_URL = '/data/hadith-collections.json'
const HADITH_CDN = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1'
const HADITH_RAW = 'https://raw.githubusercontent.com/fawazahmed0/hadith-api/1'

const SUNNAH_MAP: Record<string, string> = {
  bukhari: 'bukhari', muslim: 'muslim', abudawud: 'abudawud', tirmidhi: 'tirmidhi',
  ibnmajah: 'ibnmajah', nasai: 'nasai', malik: 'malik', nawawi: 'nawawi40', qudsi: 'qudsi40',
}

export const getQuranComLink = (surah: number, ayah: number) => `https://quran.com/${surah}/${ayah}`
export const getSunnahLink = (collection: string, number: number) =>
  `https://sunnah.com/${SUNNAH_MAP[collection] || collection}/${number}`

// ── cached same-origin pool loaders ──
let _quranPool: { popular: Array<{ surah: number, ayahs: number }>, ayahs: AyahData[] } | null = null
let _quranIndex: Map<string, number> | null = null
let _hadithPool: HadithData[] | null = null
let _collections: Array<{ id: string, name: string, arabicName: string, count: number }> | null = null
const _collCache = new Map<string, { rows: HadithData[], nums: number[] }>()

export async function loadQuranPool() {
  if (_quranPool) return _quranPool
  const res = await $fetch<{ popular: Array<{ surah: number, ayahs: number }>, ayahs: AyahData[] }>(QURAN_POOL_URL)
  _quranPool = res
  _quranIndex = new Map(res.ayahs.map((a, i) => [`${a.surahNumber}:${a.numberInSurah}`, i]))
  return _quranPool
}

export async function loadHadithPool() {
  if (_hadithPool) return _hadithPool
  _hadithPool = await $fetch<HadithData[]>(HADITH_POOL_URL)
  return _hadithPool
}

export async function loadHadithCollections() {
  if (_collections) return _collections
  _collections = await $fetch(HADITH_COLLECTIONS_URL)
  return _collections
}

async function loadColl(coll: string) {
  if (_collCache.has(coll)) return _collCache.get(coll)!
  const data = await $fetch<{ rows: HadithData[], nums: number[] }>(`/data/hadith/${coll}.json`)
  _collCache.set(coll, data)
  return data
}

// ── seeded PRNG (same LCG the SSR edition used) ──
function seededRandom(seed: number) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) & 0xffffffff
    return (s >>> 0) / 0xffffffff
  }
}

// ── Ayah pickers (bundled pool — instant, NO network race) ──
export async function randomAyah(): Promise<AyahData> {
  const pool = await loadQuranPool()
  const popular = pool.popular[Math.floor(Math.random() * pool.popular.length)]
  const ayahNum = Math.floor(Math.random() * popular.ayahs) + 1
  const idx = _quranIndex?.get(`${popular.surah}:${ayahNum}`)
  const row = (idx !== undefined ? pool.ayahs[idx] : pool.ayahs[Math.floor(Math.random() * pool.ayahs.length)])
  return { ...row, sourceLink: getQuranComLink(row.surahNumber, row.numberInSurah) }
}

export async function seededAyah(seed: number): Promise<AyahData> {
  const pool = await loadQuranPool()
  const rand = seededRandom(seed + 7919)
  const popular = pool.popular[Math.floor(rand() * pool.popular.length)]
  const ayahNum = Math.floor(rand() * popular.ayahs) + 1
  const idx = _quranIndex?.get(`${popular.surah}:${ayahNum}`)
  const row = (idx !== undefined ? pool.ayahs[idx] : pool.ayahs[Math.floor(rand() * pool.ayahs.length)])
  return { ...row, sourceLink: getQuranComLink(row.surahNumber, row.numberInSurah) }
}

// ── Hadith pickers ──
export async function randomHadith(): Promise<HadithData> {
  const pool = await loadHadithPool()
  const row = pool[Math.floor(Math.random() * pool.length)]
  return { ...row, sourceLink: getSunnahLink(row.collection, Number(row.hadithNumber)) }
}

export async function seededHadith(seed: number): Promise<HadithData> {
  const rand = seededRandom(seed)
  const collections = await loadHadithCollections()
  const coll = collections[Math.floor(rand() * collections.length)]
  const number = Math.floor(rand() * coll.count) + 1
  const byNumber = await hadithByNumber(coll.id, number).catch(() => null)
  if (byNumber) return byNumber
  const nawNum = Math.floor(rand() * 42) + 1
  const naw = await hadithByNumber('nawawi', nawNum).catch(() => null)
  if (naw) return naw
  return randomHadith()
}

// Exact hadith by collection+number: bundled pool first (nearest pick), then the
// public CDN directly from the browser (full collection depth preserved).
export async function hadithByNumber(collection: string, number: number): Promise<HadithData | null> {
  const collMeta = (await loadHadithCollections()).find(c => c.id === collection)
  try {
    const data = await loadColl(collection)
    const exact = data.rows.find(r => Number(r.hadithNumber) === number)
    if (exact) return { ...exact, sourceLink: getSunnahLink(collection, number) }
    if (data.rows.length) {
      // nearest pooled hadith of the SAME collection (instant, honest — static pool)
      const nearest = data.rows.reduce((best, r) =>
        Math.abs(Number(r.hadithNumber) - number) < Math.abs(Number(best.hadithNumber) - number) ? r : best)
      return { ...nearest, sourceLink: getSunnahLink(collection, number) }
    }
  } catch { /* fall through to CDN */ }
  // CDN direct (eng + ara, exact per-number editions)
  const fetchJson = async (base: string, ed: string) => {
    try {
      const res = await fetch(`${base}/editions/${ed}/${number}.json`)
      if (res.ok) return await res.json()
    } catch { /* ignore */ }
    return null
  }
  for (const base of [HADITH_CDN, HADITH_RAW]) {
    const [eng, ara] = await Promise.all([fetchJson(base, `eng-${collection}`), fetchJson(base, `ara-${collection}`)])
    if (eng || ara) {
      const e = eng?.hadiths?.[0]
      const a = ara?.hadiths?.[0]
      if (e?.text || a?.text) {
        return {
          text: e?.text || '',
          arabicText: a?.text || '',
          collection,
          collectionName: collMeta?.name || collection,
          hadithNumber: number,
          grade: e?.grades?.[0]?.grade || '',
          reference: `${collMeta?.name || collection} ${number}`,
          sourceLink: getSunnahLink(collection, number),
        }
      }
    }
  }
  return null
}

// ── Daily pair (parity with the SSR /api/content/daily contract) ──
export async function dailyPair(now = new Date()): Promise<{ date: string, dayOfYear: number, hadith: HadithData | null, ayah: AyahData | null }> {
  const start = new Date(now.getFullYear(), 0, 0)
  const dayOfYear = Math.floor((now.getTime() - start.getTime()) / 86400000)
  const yearSeed = now.getFullYear() * 1000 + dayOfYear
  const [hadith, ayah] = await Promise.all([
    seededHadith(yearSeed).catch(() => null),
    seededAyah(yearSeed).catch(() => null),
  ])
  return { date: now.toISOString().split('T')[0], dayOfYear, hadith, ayah }
}
