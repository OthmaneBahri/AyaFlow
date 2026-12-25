import { Directory, File, Paths } from 'expo-file-system';
import {
  assertAllowedAudioUrl,
  buildEveryAyahUrl,
  pad3,
  RECITERS,
  toFriendlyNetworkError,
} from '../api/quranApi';

/**
 * Gestionnaire de téléchargement hors-ligne sécurisé.
 * Utilise uniquement le dossier privé de l'application (Paths.document) :
 * aucune permission Android d'accès au stockage externe n'est nécessaire.
 */

const OFFLINE_ROOT_NAME = 'ayaflow-offline';

function assertSafeIds(reciterId, surahId) {
  const validReciter = RECITERS.find((r) => r.id === reciterId);
  if (!validReciter) {
    throw new Error('Récitateur non autorisé.');
  }
  if (!Number.isInteger(surahId) || surahId < 1 || surahId > 114) {
    throw new Error('Numéro de sourate invalide.');
  }
  return validReciter;
}

function getSurahDirectory(reciterId, surahId) {
  assertSafeIds(reciterId, surahId);
  return new Directory(Paths.document, OFFLINE_ROOT_NAME, reciterId, String(surahId));
}

function getVerseFile(reciterId, surahId, verseNumber) {
  if (!Number.isInteger(verseNumber) || verseNumber < 1 || verseNumber > 286) {
    throw new Error('Numéro de verset invalide.');
  }
  const dir = getSurahDirectory(reciterId, surahId);
  return new File(dir, `${pad3(surahId)}${pad3(verseNumber)}.mp3`);
}

function isNonEmptyFile(file) {
  return Boolean(file && file.exists && (file.size === undefined || file.size > 0));
}

export function getLocalVerseUriIfExists(reciterId, surahId, verseNumber) {
  try {
    const file = getVerseFile(reciterId, surahId, verseNumber);
    if (isNonEmptyFile(file)) {
      return file.uri;
    }
    return null;
  } catch {
    return null;
  }
}

export function isSurahAudioCompleteOffline(reciterId, surahId, versesCount) {
  if (!Number.isInteger(versesCount) || versesCount < 1) {
    return false;
  }
  try {
    const dir = getSurahDirectory(reciterId, surahId);
    if (!dir.exists) return false;
    for (let v = 1; v <= versesCount; v += 1) {
      const file = getVerseFile(reciterId, surahId, v);
      if (!isNonEmptyFile(file)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function downloadSurahOffline({
  reciter,
  surah,
  verses,
  onProgress,
  shouldCancel,
}) {
  const validReciter = assertSafeIds(reciter.id, surah.id);
  if (!Number.isInteger(surah.versesCount) || surah.versesCount < 1) {
    throw new Error('Nombre de versets invalide.');
  }

  const dir = getSurahDirectory(validReciter.id, surah.id);

  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }

  const total = surah.versesCount;

  for (let verseNum = 1; verseNum <= total; verseNum += 1) {
    if (shouldCancel && shouldCancel()) {
      return { completed: false, canceled: true };
    }

    const targetFile = getVerseFile(validReciter.id, surah.id, verseNum);

    if (!isNonEmptyFile(targetFile)) {
      const verseData = Array.isArray(verses) ? verses[verseNum - 1] : null;
      const rawUrl =
        verseData?.audioUrl || buildEveryAyahUrl(validReciter, surah.id, verseNum);
      const safeUrl = assertAllowedAudioUrl(rawUrl);

      if (!safeUrl) {
        throw new Error('Téléchargement refusé : serveur audio non autorisé ou non HTTPS.');
      }

      try {
        await File.downloadFileAsync(safeUrl, targetFile, { idempotent: true });
      } catch (err) {
        try {
          if (targetFile.exists) {
            targetFile.delete();
          }
        } catch {
          // Ignore
        }
        throw new Error(
          toFriendlyNetworkError(
            err,
            'Le téléchargement a été interrompu. Vérifie ta connexion Internet et réessaie.'
          )
        );
      }
    }

    if (onProgress) {
      onProgress(verseNum, total);
    }
  }

  return { completed: true, canceled: false };
}

export function deleteSurahOffline(reciterId, surahId) {
  try {
    const dir = getSurahDirectory(reciterId, surahId);
    if (dir.exists) {
      dir.delete();
    }
  } catch {
    // Ignore
  }
}

const inFlightKeywordDownloads = new Map();

/**
 * Met en cache localement (dans Paths.cache privé) l'audio court (~6 Ko) d'un mot-clé 80/20
 * pour une lecture quasi instantanée et hors-ligne dès la 2e écoute.
 * - Le nom du fichier inclut le nom du MP3 officiel pour invalider automatiquement tout ancien cache.
 * - Déduplique les appels simultanés en cas de double-clic rapide.
 */
export async function getOrCacheKeywordAudio(keywordId, rawAudioUrl) {
  if (typeof keywordId !== 'string' || !/^[a-z0-9-]+$/i.test(keywordId)) {
    throw new Error('Identifiant de mot invalide.');
  }

  const safeUrl = assertAllowedAudioUrl(rawAudioUrl);
  if (!safeUrl) {
    throw new Error('Source audio non autorisée.');
  }

  const rawBasename = new URL(safeUrl).pathname.split('/').pop() || 'audio.mp3';
  const safeStem = rawBasename.replace(/[^a-z0-9_-]/gi, '').replace(/mp3$/i, '') || 'audio';
  const fileName = `${keywordId}-${safeStem}.mp3`;

  const cacheDir = new Directory(Paths.cache, 'ayaflow-wbw');
  if (!cacheDir.exists) {
    cacheDir.create({ intermediates: true, idempotent: true });
  }

  const cachedFile = new File(cacheDir, fileName);
  if (isNonEmptyFile(cachedFile)) {
    return cachedFile.uri;
  }

  if (inFlightKeywordDownloads.has(fileName)) {
    return inFlightKeywordDownloads.get(fileName);
  }

  const downloadPromise = (async () => {
    try {
      await File.downloadFileAsync(safeUrl, cachedFile, { idempotent: true });
      if (!isNonEmptyFile(cachedFile)) {
        throw new Error('Fichier audio vide.');
      }
      return cachedFile.uri;
    } catch (err) {
      try {
        if (cachedFile.exists) {
          cachedFile.delete();
        }
      } catch {
        // Ignore
      }
      throw new Error(
        toFriendlyNetworkError(
          err,
          'Connexion Internet requise pour écouter ce mot la première fois.'
        )
      );
    } finally {
      inFlightKeywordDownloads.delete(fileName);
    }
  })();

  inFlightKeywordDownloads.set(fileName, downloadPromise);
  return downloadPromise;
}
