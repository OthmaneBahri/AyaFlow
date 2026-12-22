/**
 * Client API sécurisé pour le texte coranique officiel (Quran.com API v4)
 * et l'audio verset par verset (EveryAyah).
 *
 * Règles de sécurité appliquées :
 * - Connexions exclusivement en HTTPS (aucun trafic non chiffré).
 * - Aucun secret ni clé privée dans le code client.
 * - Liste blanche stricte des récitateurs autorisés.
 * - Validation des entrées (numéros de sourate et verset) et délai max (timeout).
 */

const QURAN_API_BASE = 'https://api.quran.com/api/v4';
const EVERYAYAH_BASE = 'https://everyayah.com/data';
const REQUEST_TIMEOUT_MS = 10000;

export const RECITERS = [
  {
    id: 'yasser-al-dosari',
    name: 'Yasser Al-Dosari',
    arabicName: 'ياسر الدوسري',
    folder: 'Yasser_Ad-Dussary_128kbps',
  },
  {
    id: 'mishary-alafasy',
    name: 'Mishary Rashid Al-Afasy',
    arabicName: 'مشاري راشد العفاسي',
    folder: 'Alafasy_128kbps',
  },
  {
    id: 'abdurrahman-as-sudais',
    name: 'Abdur-Rahman As-Sudais',
    arabicName: 'عبد الرحمن السديس',
    folder: 'Abdurrahmaan_As-Sudais_192kbps',
  },
  {
    id: 'maher-al-muaiqly',
    name: 'Maher Al-Muaiqly',
    arabicName: 'ماهر المعيقلي',
    folder: 'MaherAlMuaiqly128kbps',
  },
  {
    id: 'mahmoud-al-husary',
    name: 'Mahmoud Khalil Al-Husary',
    arabicName: 'محمود خليل الحصري',
    folder: 'Husary_128kbps',
  },
  {
    id: 'mohamed-al-minshawi',
    name: 'Mohamed Siddiq Al-Minshawi',
    arabicName: 'محمد صديق المنشاوي',
    folder: 'Minshawy_Murattal_128kbps',
  },
  {
    id: 'abdul-basit',
    name: 'Abdul Basit Abdul Samad',
    arabicName: 'عبد الباسط عبد الصمد',
    folder: 'Abdul_Basit_Murattal_192kbps',
  },
];

export const DEFAULT_SURAH = {
  id: 1,
  nameSimple: 'Al-Fatihah',
  nameArabic: 'الفاتحة',
  nameFrench: "L'ouverture",
  versesCount: 7,
};

function assertHttpsUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('https://')) {
    throw new Error('Connexion refusée : seule une adresse HTTPS est autorisée.');
  }
  return url;
}

function pad3(number) {
  return String(number).padStart(3, '0');
}

async function fetchJsonSafely(url) {
  assertHttpsUrl(url);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Le serveur a répondu avec le code ${response.status}.`);
    }

    return await response.json();
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error('Délai dépassé : vérifie ta connexion Internet.');
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchSurahs() {
  const data = await fetchJsonSafely(`${QURAN_API_BASE}/chapters?language=fr`);

  if (!data || !Array.isArray(data.chapters) || data.chapters.length === 0) {
    throw new Error('Format de réponse inattendu pour la liste des sourates.');
  }

  return data.chapters
    .filter((c) => Number.isInteger(c.id) && c.id >= 1 && c.id <= 114 && Number.isInteger(c.verses_count))
    .map((c) => ({
      id: c.id,
      nameSimple: String(c.name_simple || `Sourate ${c.id}`),
      nameArabic: String(c.name_arabic || ''),
      nameFrench: String(c.translated_name?.name || ''),
      versesCount: c.verses_count,
    }));
}

export async function fetchSurahVerses(surahId) {
  if (!Number.isInteger(surahId) || surahId < 1 || surahId > 114) {
    throw new Error('Numéro de sourate invalide.');
  }

  const data = await fetchJsonSafely(
    `${QURAN_API_BASE}/quran/verses/uthmani?chapter_number=${surahId}`
  );

  if (!data || !Array.isArray(data.verses)) {
    throw new Error('Format de réponse inattendu pour les versets.');
  }

  return data.verses.map((v, index) => ({
    verseNumber: index + 1,
    verseKey: String(v.verse_key || `${surahId}:${index + 1}`),
    textUthmani: String(v.text_uthmani || ''),
  }));
}

export function buildVerseAudioUrl(reciter, surahId, verseNumber) {
  const allowedReciter = RECITERS.find((r) => r.id === reciter?.id);
  if (!allowedReciter) {
    throw new Error('Récitateur non reconnu.');
  }
  if (!Number.isInteger(surahId) || surahId < 1 || surahId > 114) {
    throw new Error('Numéro de sourate invalide.');
  }
  if (!Number.isInteger(verseNumber) || verseNumber < 1 || verseNumber > 286) {
    throw new Error('Numéro de verset invalide.');
  }

  return assertHttpsUrl(
    `${EVERYAYAH_BASE}/${allowedReciter.folder}/${pad3(surahId)}${pad3(verseNumber)}.mp3`
  );
}

export function buildSurahAudioSources(reciter, surah) {
  const count = surah?.versesCount || 0;
  const sources = [];

  for (let verse = 1; verse <= count; verse += 1) {
    sources.push({
      uri: buildVerseAudioUrl(reciter, surah.id, verse),
      name: `${surah.nameSimple} — Verset ${verse}/${count}`,
    });
  }

  return sources;
}
