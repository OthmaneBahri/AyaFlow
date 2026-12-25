import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Stockage 100 % local sur l'appareil (aucun compte, aucune donnée envoyée sur un serveur).
 * Conserve la reprise automatique, les préférences, les favoris, le suivi discret et le cache hors-ligne.
 */

const PREFS_KEY = '@ayaflow/preferences_v1';
const SURAHS_CACHE_KEY = '@ayaflow/surahs_cache_v1';
const VERSES_CACHE_PREFIX = '@ayaflow/verses_v1:';

export const ALLOWED_PLAYBACK_RATES = [0.75, 1.0, 1.25, 1.5];
export const ALLOWED_PROGRESS_STATES = new Set(['learning', 'memorized']);

export const DEFAULT_PREFERENCES = {
  lastSurahId: 1,
  lastVerseNumber: 1,
  reciterId: 'yasser-al-dosari',
  cueMode: 'vibrate_clear',
  repeatCount: 1,
  pauseSeconds: 0,
  playbackRate: 1.0,
  showTranslation: false,
  favoriteSurahIds: [],
  downloadedKeys: [],
  surahProgress: {},
};

export function makeDownloadKey(reciterId, surahId) {
  return `${reciterId}:${surahId}`;
}

export function sanitizeSurahProgress(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const clean = {};
  for (const [key, value] of Object.entries(raw)) {
    const id = Number(key);
    if (Number.isInteger(id) && id >= 1 && id <= 114 && ALLOWED_PROGRESS_STATES.has(value)) {
      clean[id] = value;
    }
  }
  return clean;
}

export async function loadPreferences() {
  try {
    const raw = await AsyncStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw);
    const rate = Number(parsed?.playbackRate);
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      playbackRate: ALLOWED_PLAYBACK_RATES.includes(rate) ? rate : 1.0,
      favoriteSurahIds: Array.isArray(parsed?.favoriteSurahIds)
        ? parsed.favoriteSurahIds.filter((id) => Number.isInteger(id))
        : [],
      downloadedKeys: Array.isArray(parsed?.downloadedKeys)
        ? parsed.downloadedKeys.filter((k) => typeof k === 'string')
        : [],
      surahProgress: sanitizeSurahProgress(parsed?.surahProgress),
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export async function savePreferences(partialPrefs) {
  try {
    const current = await loadPreferences();
    const merged = { ...current, ...partialPrefs };
    await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(merged));
  } catch {
    // Ignore silencieusement si le stockage est saturé
  }
}

export async function cacheSurahsList(surahs) {
  try {
    if (Array.isArray(surahs) && surahs.length > 0) {
      await AsyncStorage.setItem(SURAHS_CACHE_KEY, JSON.stringify(surahs));
    }
  } catch {
    // Ignore
  }
}

export async function loadCachedSurahsList() {
  try {
    const raw = await AsyncStorage.getItem(SURAHS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export async function cacheSurahVerses(reciterId, surahId, verses) {
  try {
    if (!Array.isArray(verses) || verses.length === 0) return;
    await AsyncStorage.setItem(
      `${VERSES_CACHE_PREFIX}${reciterId}:${surahId}`,
      JSON.stringify(verses)
    );
  } catch {
    // Ignore
  }
}

export async function loadCachedSurahVerses(reciterId, surahId) {
  try {
    const raw = await AsyncStorage.getItem(
      `${VERSES_CACHE_PREFIX}${reciterId}:${surahId}`
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export async function removeCachedSurahVerses(reciterId, surahId) {
  try {
    await AsyncStorage.removeItem(`${VERSES_CACHE_PREFIX}${reciterId}:${surahId}`);
  } catch {
    // Ignore
  }
}
