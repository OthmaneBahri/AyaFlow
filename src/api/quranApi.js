/**
 * Client API sécurisé pour AyaFlow :
 * - Texte coranique officiel Uthmani, mots, traduction française (Hamidullah)
 *   et repères temporels mot à mot vérifiés via Quran.com API v4.
 * - Audio verset par verset en HTTPS via Quran.com / EveryAyah (liste blanche stricte).
 *
 * Règles de sécurité & fiabilité :
 * - Connexions exclusivement en HTTPS + vérification stricte des domaines audio autorisés.
 * - Aucun secret ni clé privée dans le code client.
 * - Jamais d'estimation artificielle des repères temporels : la surbrillance mot à mot
 *   n'est activée que pour les récitateurs disposant de timestamps officiels vérifiés.
 */

const QURAN_API_BASE = 'https://api.quran.com/api/v4';
const QURAN_VERSES_CDN = 'https://verses.quran.com';
const EVERYAYAH_BASE = 'https://everyayah.com/data';
const FRENCH_TRANSLATION_ID = 31; // Muhammad Hamidullah
const REQUEST_TIMEOUT_MS = 12000;

export const ALLOWED_AUDIO_HOSTS = new Set([
  'everyayah.com',
  'verses.quran.com',
  'mirrors.quranicaudio.com',
  'audio.qurancdn.com',
]);

export const RECITERS = [
  {
    id: 'yasser-al-dosari',
    name: 'Yasser Al-Dosari',
    arabicName: 'ياسر الدوسري',
    folder: 'Yasser_Ad-Dussary_128kbps',
    quranComId: null,
    hasWordSync: false,
  },
  {
    id: 'mishary-alafasy',
    name: 'Mishary Rashid Al-Afasy',
    arabicName: 'مشاري راشد العفاسي',
    folder: 'Alafasy_128kbps',
    quranComId: 7,
    hasWordSync: true,
  },
  {
    id: 'mahmoud-al-husary',
    name: 'Mahmoud Khalil Al-Husary',
    arabicName: 'محمود خليل الحصري',
    folder: 'Husary_128kbps',
    quranComId: 6,
    hasWordSync: true,
  },
  {
    id: 'mohamed-al-minshawi',
    name: 'Mohamed Siddiq Al-Minshawi',
    arabicName: 'محمد صديق المنشاوي',
    folder: 'Minshawy_Murattal_128kbps',
    quranComId: 9,
    hasWordSync: true,
  },
  {
    id: 'abdurrahman-as-sudais',
    name: 'Abdur-Rahman As-Sudais',
    arabicName: 'عبد الرحمن السديس',
    folder: 'Abdurrahmaan_As-Sudais_192kbps',
    quranComId: 3,
    hasWordSync: true,
  },
  {
    id: 'abdul-basit',
    name: 'Abdul Basit Abdul Samad',
    arabicName: 'عبد الباسط عبد الصمد',
    folder: 'Abdul_Basit_Murattal_192kbps',
    quranComId: 2,
    hasWordSync: true,
  },
  {
    id: 'maher-al-muaiqly',
    name: 'Maher Al-Muaiqly',
    arabicName: 'ماهر المعيقلي',
    folder: 'MaherAlMuaiqly128kbps',
    quranComId: null,
    hasWordSync: false,
  },
];

export const DEFAULT_SURAH = {
  id: 1,
  nameSimple: 'Al-Fatihah',
  nameArabic: 'الفاتحة',
  nameFrench: "L'ouverture",
  versesCount: 7,
};

export function pad3(number) {
  return String(number).padStart(3, '0');
}

function assertHttpsUrl(url) {
  if (typeof url !== 'string') {
    throw new Error('Connexion refusée : seule une adresse HTTPS est autorisée.');
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      throw new Error('Connexion refusée : seule une adresse HTTPS est autorisée.');
    }
    return parsed.href;
  } catch {
    throw new Error('Connexion refusée : seule une adresse HTTPS est autorisée.');
  }
}

export function assertAllowedAudioUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return null;
  }

  let normalized = rawUrl.trim();
  if (normalized.startsWith('//')) {
    normalized = `https:${normalized}`;
  } else if (!/^[a-z]+:\/\//i.test(normalized)) {
    const cleanPath = normalized.replace(/^\/+/, '');
    normalized = `${QURAN_VERSES_CDN}/${cleanPath}`;
  }

  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'https:') {
      return null;
    }
    if (!ALLOWED_AUDIO_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function cleanTranslationText(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<sup[^>]*>.*?<\/sup>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&laquo;/gi, '«')
    .replace(/&raquo;/gi, '»')
    .replace(/&#8217;/g, '’')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseVerifiedSegments(rawSegments, wordCount) {
  if (!Array.isArray(rawSegments) || rawSegments.length === 0 || wordCount <= 0) {
    return null;
  }

  const parsed = [];
  for (const entry of rawSegments) {
    if (!Array.isArray(entry) || entry.length < 4) continue;
    const startWord = Number(entry[0]);
    const endWord = Number(entry[1]);
    const startMs = Number(entry[2]);
    const endMs = Number(entry[3]);

    if (
      Number.isFinite(startWord) &&
      Number.isFinite(endWord) &&
      Number.isFinite(startMs) &&
      Number.isFinite(endMs) &&
      startWord >= 0 &&
      endWord > startWord &&
      startWord < wordCount &&
      endMs > startMs
    ) {
      parsed.push({
        startWord,
        endWord: Math.min(endWord, wordCount),
        startMs,
        endMs,
      });
    }
  }

  return parsed.length > 0 ? parsed : null;
}

export function toFriendlyNetworkError(error, fallbackMessage) {
  const raw = String(error?.message || '').toLowerCase();
  const name = String(error?.name || '');

  if (
    name === 'AbortError' ||
    raw.includes('fetch failed') ||
    raw.includes('network request failed') ||
    raw.includes('failed to fetch') ||
    raw.includes('network') ||
    raw.includes('enotfound') ||
    raw.includes('econn') ||
    raw.includes('ehostunreach') ||
    raw.includes('enetunreach') ||
    raw.includes('unable to resolve') ||
    raw.includes('unknownhost') ||
    raw.includes('failed to connect') ||
    raw.includes('timeout') ||
    raw.includes('timed out') ||
    raw.includes('socket') ||
    raw.includes('connection') ||
    raw.includes('dns') ||
    raw.includes('offline')
  ) {
    return 'Pas de connexion Internet. Vérifie ton Wi-Fi ou tes données mobiles, ou écoute une sourate téléchargée hors-ligne.';
  }

  const hasRawUrl = raw.includes('http://') || raw.includes('https://');
  if (
    !hasRawUrl &&
    (raw.includes('seule une adresse https') ||
      raw.includes('non https') ||
      raw.includes('non autorisé') ||
      raw.includes('invalide') ||
      raw.includes('momentanément indisponible'))
  ) {
    return error.message;
  }

  return (
    fallbackMessage ||
    'Impossible de joindre le service pour le moment. Vérifie ta connexion et réessaie.'
  );
}

async function fetchJsonSafely(url) {
  const safeUrl = assertHttpsUrl(url);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(safeUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(
        'Le service du Coran est momentanément indisponible. Réessaie dans quelques instants.'
      );
    }

    return await response.json();
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error(
        'La connexion est trop lente ou coupée. Vérifie ton Wi-Fi ou tes données mobiles puis réessaie.'
      );
    }
    throw new Error(toFriendlyNetworkError(error));
  } finally {
    clearTimeout(timeoutId);
  }
}

export function buildEveryAyahUrl(reciter, surahId, verseNumber) {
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

export async function fetchSurahs() {
  const data = await fetchJsonSafely(`${QURAN_API_BASE}/chapters?language=fr`);

  if (!data || !Array.isArray(data.chapters) || data.chapters.length === 0) {
    throw new Error('Format de réponse inattendu pour la liste des sourates.');
  }

  return data.chapters
    .filter(
      (c) =>
        Number.isInteger(c.id) &&
        c.id >= 1 &&
        c.id <= 114 &&
        Number.isInteger(c.verses_count)
    )
    .map((c) => ({
      id: c.id,
      nameSimple: String(c.name_simple || `Sourate ${c.id}`),
      nameArabic: String(c.name_arabic || ''),
      nameFrench: String(c.translated_name?.name || ''),
      versesCount: c.verses_count,
    }));
}

export async function fetchSurahVerses(surahId, reciter) {
  if (!Number.isInteger(surahId) || surahId < 1 || surahId > 114) {
    throw new Error('Numéro de sourate invalide.');
  }

  const allowedReciter = RECITERS.find((r) => r.id === reciter?.id) || RECITERS[0];
  const audioParam = allowedReciter.quranComId
    ? `&audio=${allowedReciter.quranComId}`
    : '';

  const url =
    `${QURAN_API_BASE}/verses/by_chapter/${surahId}` +
    `?words=true&word_fields=text_uthmani&translations=${FRENCH_TRANSLATION_ID}` +
    `${audioParam}&per_page=300`;

  const data = await fetchJsonSafely(url);

  if (!data || !Array.isArray(data.verses) || data.verses.length === 0) {
    throw new Error('Format de réponse inattendu pour les versets.');
  }

  return data.verses.map((v, index) => {
    const verseNumber = index + 1;
    const rawWords = Array.isArray(v.words) ? v.words : [];

    const words = rawWords
      .filter((w) => w && w.char_type_name === 'word' && w.text_uthmani)
      .map((w, wordIdx) => ({
        index: wordIdx,
        text: String(w.text_uthmani),
      }));

    const endWord = rawWords.find((w) => w && w.char_type_name === 'end');
    const endSymbol = endWord?.text_uthmani ? String(endWord.text_uthmani) : '';
    const textUthmani = words.map((w) => w.text).join(' ');

    const translationRaw = Array.isArray(v.translations)
      ? v.translations[0]?.text || ''
      : '';

    const officialAudioUrl =
      allowedReciter.quranComId && v.audio?.url
        ? assertAllowedAudioUrl(v.audio.url)
        : null;

    const audioUrl = officialAudioUrl || buildEveryAyahUrl(allowedReciter, surahId, verseNumber);

    const segments =
      allowedReciter.hasWordSync && officialAudioUrl
        ? parseVerifiedSegments(v.audio?.segments, words.length)
        : null;

    return {
      verseNumber,
      verseKey: String(v.verse_key || `${surahId}:${verseNumber}`),
      words,
      endSymbol,
      textUthmani,
      translationFr: cleanTranslationText(translationRaw),
      audioUrl,
      segments,
    };
  });
}

/**
 * Retourne l'intervalle [startWord, endWord) officiellement vérifié pour l'instant donné,
 * ou null si aucun repère vérifié ne correspond.
 */
export function findActiveWordRange(segments, currentTimeSec) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return null;
  }
  const ms = Math.round((currentTimeSec || 0) * 1000);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (ms >= seg.startMs && ms <= seg.endMs) {
      return { startWord: seg.startWord, endWord: seg.endWord };
    }
  }
  return null;
}
