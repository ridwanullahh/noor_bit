/**
 * BismiLlah Ar-Rahman Ar-Roheem. Ash-hadu an laa ilaaha illa-Llah wahdaHu lasharikalaHu,
 * wa ash-hadu anna Muhammadan Abduhu wa Rasooluh.
 *
 * build-static-data.mjs — build the BUNDLED data pools for the NoorBit static edition.
 * Run ONCE on a networked machine; the JSON output is committed to public/data/ so the
 * deployed static site has ZERO runtime server dependency for the daily/random content
 * (the Qur'an verse + hadith always render at first paint, day-seeded, same-origin).
 *
 * Sources (the same providers the SSR edition used):
 *   Qur'an  — https://api.alquran.cloud/v1  (ar + en.sahih)
 *   Hadith  — https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1 (eng-<c>.min.json + ara-<c>.min.json)
 *
 * Output:
 *   public/data/quran-pool.json         — every ayah (ar+en) of the popular-surah pool
 *   public/data/quran-surahs.json       — 114 surah metadata rows
 *   public/data/hadith-collections.json — collection metadata
 *   public/data/hadith-pool.json        — cross-collection spread (~instant daily/random picks)
 *   public/data/hadith/<coll>.json      — per-collection capped pool (nearest-pick lookups)
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'public', 'data');
const HADITH_DIR = path.join(OUT, 'hadith');
const QURAN_API = 'https://api.alquran.cloud/v1';
const HADITH_CDN = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1';
const HADITH_RAW = 'https://raw.githubusercontent.com/fawazahmed0/hadith-api/1';

const POPULAR_SURAHS = [
  [2, 286], [3, 200], [4, 176], [5, 120], [6, 165], [7, 206], [10, 109], [11, 123], [12, 111],
  [13, 43], [14, 52], [16, 128], [17, 111], [18, 110], [19, 98], [20, 135], [21, 112], [23, 118],
  [24, 64], [25, 77], [28, 88], [29, 69], [30, 60], [31, 34], [33, 73], [35, 45], [36, 83],
  [39, 75], [40, 85], [41, 54], [42, 53], [49, 18], [51, 60], [55, 78], [56, 96], [57, 29],
  [59, 24], [67, 30], [73, 20], [87, 19], [91, 15], [93, 11], [94, 8], [112, 4], [113, 5], [114, 6],
];

const COLLECTIONS = [
  { id: 'bukhari', name: 'Sahih al-Bukhari', arabicName: 'صحيح البخاري', count: 7563, cap: 400 },
  { id: 'muslim', name: 'Sahih Muslim', arabicName: 'صحيح مسلم', count: 7453, cap: 400 },
  { id: 'abudawud', name: 'Sunan Abu Dawud', arabicName: 'سنن أبو داود', count: 5274, cap: 350 },
  { id: 'tirmidhi', name: 'Jami at-Tirmidhi', arabicName: 'جامع الترمذي', count: 3956, cap: 300 },
  { id: 'ibnmajah', name: 'Sunan Ibn Majah', arabicName: 'سنن ابن ماجه', count: 4341, cap: 300 },
  { id: 'nasai', name: "Sunan an-Nasa'i", arabicName: 'سنن النسائي', count: 5758, cap: 350 },
  { id: 'malik', name: 'Muwatta Malik', arabicName: 'موطأ مالك', count: 1858, cap: 250 },
  { id: 'nawawi', name: '40 Hadith Nawawi', arabicName: 'الأربعون النووية', count: 42, cap: 0 },
  { id: 'qudsi', name: '40 Hadith Qudsi', arabicName: 'الأحاديث القدسية', count: 40, cap: 0 },
  { id: 'dehlawi', name: '40 Hadith Shah Waliullah', arabicName: 'أربعون حديث الدهلوي', count: 40, cap: 0 },
];

import { execFileSync } from 'node:child_process';

const j = (url) => {
  // The sandbox egress allows curl but not undici fetch — shell out to curl (also fine on CI).
  for (const attempt of [1, 2, 3, 4, 5]) {
    try {
      const out = execFileSync('curl', ['-sS', '-m', '30', '-A', 'NoorBit-static-data-builder/1.0', url], { maxBuffer: 512 * 1024 * 1024 });
      return JSON.parse(out.toString('utf8'));
    } catch (e) {
      console.error('  retry', attempt, url.slice(0, 90));
      execFileSync('sleep', [String(attempt)]);
    }
  }
  throw new Error(`fetch failed: ${url}`);
};

await mkdir(HADITH_DIR, { recursive: true });

// ── 1) Qur'an pools ──
console.log('[1/4] quran surah metadata…');
const surahsRes = await j(`${QURAN_API}/surah`);
const surahMeta = surahsRes.data.map((s) => ({
  number: s.number, name: s.name, englishName: s.englishName,
  englishNameTranslation: s.englishNameTranslation, numberOfAyahs: s.numberOfAyahs,
  revelationType: s.revelationType,
}));
await writeFile(path.join(OUT, 'quran-surahs.json'), JSON.stringify(surahMeta));

console.log('[2/4] quran pool: fetching', POPULAR_SURAHS.length, 'surahs (ar + en.sahih)…');
const pool = [];
const index = {};
for (const [num] of POPULAR_SURAHS) {
  const [araRes, engRes] = await Promise.allSettled([
    j(`${QURAN_API}/surah/${num}`),
    j(`${QURAN_API}/surah/${num}/en.sahih`),
  ]);
  const ara = araRes.status === 'fulfilled' ? araRes.value.data : null;
  const eng = engRes.status === 'fulfilled' ? engRes.value.data : null;
  const src = ara || eng;
  if (!src) { console.error('  surah failed, skipping:', num); continue; }
  const araAyahs = ara?.ayahs || [];
  const engAyahs = eng?.ayahs || [];
  const meta = surahMeta.find((s) => s.number === num);
  araAyahs.forEach((a, i) => {
    const row = {
      text: engAyahs[i]?.text || '',
      arabicText: a.text || '',
      surahNumber: num,
      surahName: meta?.englishName || src.englishName || '',
      surahNameArabic: meta?.name || src.name || '',
      ayahNumber: a.number,
      numberInSurah: a.numberInSurah,
      juz: a.juz,
      reference: `Surah ${meta?.englishName || src.englishName}, Ayah ${a.numberInSurah}`,
    };
    index[`${num}:${a.numberInSurah}`] = pool.length;
    pool.push(row);
  });
  process.stdout.write(`  ${num} ok (${pool.length} total)\n`);
}
await writeFile(path.join(OUT, 'quran-pool.json'), JSON.stringify({ popular: POPULAR_SURAHS.map(([s, a]) => ({ surah: s, ayahs: a })), ayahs: pool }));
console.log('  quran pool rows:', pool.length);

// ── 3) Hadith collections + per-collection capped pools ──
console.log('[3/4] hadith editions…');
const hadithCollections = COLLECTIONS.map(({ cap, ...c }) => c);
await writeFile(path.join(OUT, 'hadith-collections.json'), JSON.stringify(hadithCollections));

const spreadPool = [];
for (const coll of COLLECTIONS) {
  let eng = null, ara = null;
  try { eng = await j(`${HADITH_CDN}/editions/eng-${coll.id}.min.json`); } catch {
    try { eng = await j(`${HADITH_RAW}/editions/eng-${coll.id}.min.json`); } catch { console.error('  eng FAILED:', coll.id); }
  }
  try { ara = await j(`${HADITH_CDN}/editions/ara-${coll.id}.min.json`); } catch {
    try { ara = await j(`${HADITH_RAW}/editions/ara-${coll.id}.min.json`); } catch { /* arabic optional */ }
  }
  const engAll = (eng?.hadiths || []).filter((h) => (h.text || '').trim());
  const araByNum = new Map((ara?.hadiths || []).map((h) => [h.hadithnumber, h.text || '']));
  // Cap: full for the 40-collections, evenly spaced for the big books.
  const all = coll.cap > 0 && engAll.length > coll.cap
    ? Array.from({ length: coll.cap }, (_, i) => engAll[Math.floor((i * engAll.length) / coll.cap)])
    : engAll;
  const rows = all.map((h) => ({
    text: h.text || '',
    arabicText: araByNum.get(h.hadithnumber) || '',
    collection: coll.id,
    collectionName: coll.name,
    hadithNumber: h.hadithnumber,
    grade: h.grades?.[0]?.grade || '',
    reference: `${coll.name} ${h.hadithnumber}`,
  }));
  const nums = rows.map((r) => r.hadithNumber);
  await writeFile(path.join(HADITH_DIR, `${coll.id}.json`), JSON.stringify({ rows, nums }));
  // spread pool: proportional slice per collection (min 8, or full for 40s)
  const take = coll.count <= 100 ? rows.length : Math.max(8, Math.min(60, Math.floor(rows.length / 6)));
  const step = Math.max(1, Math.floor(rows.length / take));
  for (let i = 0; i < rows.length && spreadPool.length < 1200; i += step) spreadPool.push(rows[i]);
  console.log(`  ${coll.id}: pooled ${rows.length}/${engAll.length} (spread take ~${take})`);
}
await writeFile(path.join(OUT, 'hadith-pool.json'), JSON.stringify(spreadPool));
console.log('[4/4] done. hadith spread pool rows:', spreadPool.length);
