import { buildEveryAyahUrl } from '../api/quranApi';

/**
 * Constructeur pur et testable de la playlist native AudioPlaylist.
 *
 * Avantages clés :
 * - Les pauses inter-versets (1 s, 2 s, 3 s) et le signal sonore discret sont insérés
 *   comme vraies pistes natives locales dans ExoPlayer : zéro bégaiement au changement
 *   de verset, zéro blocage en pause infinie, et 100 % fonctionnel écran verrouillé.
 * - Les répétitions Hifz (1×, 2×, 3×, 5×) et boucles d'intervalle sont gérées nativement.
 * - En boucle sur un seul verset sans pause ni son, la piste est dupliquée pour garantir
 *   l'émission fiable de trackChanged (vibration) à chaque répétition sur Android.
 */
export function buildHifzPlaylist({
  surah,
  reciter,
  verses = [],
  hasMatchingVerses = false,
  repeatCount = 1,
  pauseSeconds = 0,
  loopRange = { enabled: false, start: 1, end: 1 },
  embedSoundCue = false,
  cueMode,
  getLocalUri = () => null,
  cueAsset = null,
  silenceAssets = {},
}) {
  if (!surah || !reciter || !Number.isInteger(surah.versesCount) || surah.versesCount < 1) {
    return [];
  }

  const safeRepeat = Number.isInteger(repeatCount) && repeatCount >= 1 ? repeatCount : 1;
  const safePause = [0, 1, 2, 3].includes(pauseSeconds) ? pauseSeconds : 0;

  const startV = loopRange?.enabled
    ? Math.min(Math.max(1, loopRange.start || 1), surah.versesCount)
    : 1;
  const endV = loopRange?.enabled
    ? Math.min(Math.max(startV, loopRange.end || surah.versesCount), surah.versesCount)
    : surah.versesCount;

  const entries = [];
  const silenceAsset = safePause > 0 ? silenceAssets[safePause] : null;
  const shouldEmbedSoundCue =
    (embedSoundCue || cueMode === 'sound') && cueAsset !== null && cueAsset !== undefined;

  for (let v = startV; v <= endV; v += 1) {
    const localUri = getLocalUri(reciter.id, surah.id, v);
    const verseData = hasMatchingVerses ? verses[v - 1] : null;
    const uri = localUri || verseData?.audioUrl || buildEveryAyahUrl(reciter, surah.id, v);

    for (let rep = 1; rep <= safeRepeat; rep += 1) {
      const isLastVerseInRange = v === endV && rep === safeRepeat;

      entries.push({
        type: 'verse',
        verseNumber: v,
        repeatIndex: rep,
        source: {
          uri,
          name:
            safeRepeat > 1
              ? `${surah.nameSimple} — Verset ${v}/${surah.versesCount} (${rep}/${safeRepeat})`
              : `${surah.nameSimple} — Verset ${v}/${surah.versesCount}`,
        },
      });

      if (silenceAsset) {
        entries.push({
          type: 'pause',
          verseNumber: v,
          repeatIndex: rep,
          pauseSeconds: safePause,
          source: silenceAsset,
        });
      }

      if (shouldEmbedSoundCue && (!isLastVerseInRange || loopRange?.enabled)) {
        const nextVerseNum = rep < safeRepeat ? v : v < endV ? v + 1 : startV;
        const nextRepNum = rep < safeRepeat ? rep + 1 : 1;
        entries.push({
          type: 'cue',
          verseNumber: nextVerseNum,
          repeatIndex: nextRepNum,
          source: cueAsset,
        });
      }
    }
  }

  // En boucle sur un seul verset (1 seule piste), ExoPlayer n'émet pas trackChanged sur 0 -> 0 :
  // dupliquer une fois l'entrée garantit 0 -> 1 -> 0 et donc le déclenchement de la vibration.
  if (entries.length === 1 && loopRange?.enabled) {
    entries.push({ ...entries[0] });
  }

  return entries;
}

export function findVerseEntryIndex(entries, verseNumber, repeatIndex = 1) {
  if (!Array.isArray(entries) || entries.length === 0) return -1;
  const exact = entries.findIndex(
    (e) => e.type === 'verse' && e.verseNumber === verseNumber && e.repeatIndex === repeatIndex
  );
  if (exact >= 0) return exact;
  return entries.findIndex((e) => e.type === 'verse' && e.verseNumber === verseNumber);
}

/**
 * Trouve l'index du verset précédent avant `fromIndex` (utile lorsque Précédent
 * sur l'écran verrouillé ou Bluetooth tombe sur une piste de silence ou de son discret).
 */
export function findPreviousVerseEntryIndex(entries, fromIndex) {
  if (!Array.isArray(entries) || entries.length === 0) return -1;
  for (let i = fromIndex - 1; i >= 0; i -= 1) {
    if (entries[i]?.type === 'verse') {
      return i;
    }
  }
  return -1;
}
