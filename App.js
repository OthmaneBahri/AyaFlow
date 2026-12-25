import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  requestNotificationPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlaylist,
  useAudioPlaylistStatus,
} from 'expo-audio';
import {
  assertAllowedAudioUrl,
  DEFAULT_SURAH,
  fetchSurahs,
  fetchSurahVerses,
  findActiveWordRange,
  RECITERS,
  toFriendlyNetworkError,
} from './src/api/quranApi';
import { CUE_MODES, triggerVerseCue } from './src/utils/feedbackCue';
import {
  buildHifzPlaylist,
  findPreviousVerseEntryIndex,
  findVerseEntryIndex,
} from './src/utils/playlistBuilder';
import { NextIcon, PauseIcon, PlayIcon, PrevIcon, ReplayIcon } from './src/components/PlayerIcons';
import { KEYWORD_CATEGORIES, QURAN_KEYWORDS } from './src/data/quranKeywords';
import {
  ALLOWED_PLAYBACK_RATES,
  cacheSurahsList,
  cacheSurahVerses,
  loadCachedSurahsList,
  loadCachedSurahVerses,
  loadPreferences,
  makeDownloadKey,
  removeCachedSurahVerses,
  savePreferences,
} from './src/storage/appStorage';
import {
  deleteSurahOffline,
  downloadSurahOffline,
  getLocalVerseUriIfExists,
  getOrCacheKeywordAudio,
  isSurahAudioCompleteOffline,
} from './src/storage/offlineManager';
import { THEME } from './src/theme';

const VERSE_CUE_ASSET = require('./assets/verse-cue.wav');
const SILENCE_ASSETS = {
  1: require('./assets/silence-1s.wav'),
  2: require('./assets/silence-2s.wav'),
  3: require('./assets/silence-3s.wav'),
};
const APP_LOGO_ASSET = require('./assets/icon.png');
const TOP_INSET = Platform.OS === 'android' ? (RNStatusBar.currentHeight || 24) + 10 : 54;
const IS_EXPO_GO =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
  Constants.appOwnership === 'expo';
const APP_VERSION = Constants.expoConfig?.version || '1.2.0';

const REPEAT_OPTIONS = [1, 2, 3, 5];
const PAUSE_OPTIONS = [0, 1, 2, 3];
const VALID_CUE_IDS = new Set(CUE_MODES.map((m) => m.id));

const PROGRESS_OPTIONS = [
  { id: null, label: 'Aucun' },
  { id: 'learning', label: 'En cours' },
  { id: 'memorized', label: 'Apprise ✓' },
];

export default function App() {
  return (
    <SafeAreaProvider>
      <AyaFlowApp />
    </SafeAreaProvider>
  );
}

function AyaFlowApp() {
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(TOP_INSET, insets.top + 8);
  const bottomPadding = Math.max(14, insets.bottom + 8);
  const modalBottomPadding = Math.max(16, insets.bottom + 8);
  const sheetBottomPadding = Math.max(28, insets.bottom + 16);

  const [prefsLoaded, setPrefsLoaded] = useState(false);

  const [surahs, setSurahs] = useState([DEFAULT_SURAH]);
  const [selectedSurah, setSelectedSurah] = useState(DEFAULT_SURAH);
  const [selectedReciter, setSelectedReciter] = useState(RECITERS[0]);
  const [verses, setVerses] = useState([]);
  const [versesLoadedForKey, setVersesLoadedForKey] = useState(null);
  const [currentVerseNumber, setCurrentVerseNumber] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);

  // Réglages utilisateur sauvegardés localement
  const [cueMode, setCueMode] = useState('vibrate_clear');
  const [repeatCount, setRepeatCount] = useState(1);
  const [pauseSeconds, setPauseSeconds] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [showTranslation, setShowTranslation] = useState(false);
  const [favoriteSurahIds, setFavoriteSurahIds] = useState([]);
  const [downloadedKeys, setDownloadedKeys] = useState([]);
  const [surahProgress, setSurahProgress] = useState({});

  // État Hifz
  const [currentRepeat, setCurrentRepeat] = useState(1);
  const [isOnPauseTrack, setIsOnPauseTrack] = useState(false);
  const [loopRange, setLoopRange] = useState({ enabled: false, start: 1, end: 7 });

  // État glossaire 80/20
  const [keywordCategory, setKeywordCategory] = useState('all');
  const [playingKeywordId, setPlayingKeywordId] = useState(null);
  const [keywordAudioError, setKeywordAudioError] = useState(null);

  // État téléchargement hors-ligne (scoppé par sourate + récitateur)
  const [isCurrentSurahOffline, setIsCurrentSurahOffline] = useState(false);
  const [downloadState, setDownloadState] = useState({
    active: false,
    surahId: null,
    reciterId: null,
    done: 0,
    total: 0,
    error: null,
  });

  // États UI & modales
  const [loadingSurahs, setLoadingSurahs] = useState(true);
  const [loadingVerses, setLoadingVerses] = useState(true);
  const [errorMessage, setErrorMessage] = useState(null);
  const [activeModal, setActiveModal] = useState(null);
  const [surahSearch, setSurahSearch] = useState('');
  const [surahFilter, setSurahFilter] = useState('all');

  // Refs stables (empêchent tout redémarrage parasite du lecteur natif)
  const cueModeRef = useRef(cueMode);
  const selectedSurahRef = useRef(selectedSurah);
  const selectedReciterRef = useRef(selectedReciter);
  const repeatCountRef = useRef(repeatCount);
  const playbackRateRef = useRef(playbackRate);
  const playlistEntriesRef = useRef([]);
  const isPlayingRef = useRef(false);
  const suppressVibrationForIndexRef = useRef(-1);
  const desiredVerseOnPlaylistBuildRef = useRef(1);
  const autoPlayAfterRebuildRef = useRef(false);
  const cancelDownloadRef = useRef(false);
  const keywordPlaySeqRef = useRef(0);
  const keywordTimeoutRef = useRef(null);
  const lockScreenActiveRef = useRef(false);
  const notificationRequestedRef = useRef(false);

  useEffect(() => { cueModeRef.current = cueMode; }, [cueMode]);
  useEffect(() => { selectedSurahRef.current = selectedSurah; }, [selectedSurah]);
  useEffect(() => { selectedReciterRef.current = selectedReciter; }, [selectedReciter]);
  useEffect(() => { repeatCountRef.current = repeatCount; }, [repeatCount]);
  useEffect(() => { playbackRateRef.current = playbackRate; }, [playbackRate]);

  // Petit lecteur hors-ligne dédié au bouton "Tester le signal"
  const cuePlayer = useAudioPlayer(VERSE_CUE_ASSET);

  // Lecteur dédié à la prononciation audio officielle des mots-clés 80/20
  const wordPlayer = useAudioPlayer(null, { updateInterval: 100 });

  useEffect(() => {
    const sub = wordPlayer.addListener('playbackStatusUpdate', (s) => {
      if (s.didJustFinish) {
        if (keywordTimeoutRef.current) {
          clearTimeout(keywordTimeoutRef.current);
          keywordTimeoutRef.current = null;
        }
        setPlayingKeywordId(null);
      } else if (s.error) {
        if (keywordTimeoutRef.current) {
          clearTimeout(keywordTimeoutRef.current);
          keywordTimeoutRef.current = null;
        }
        setPlayingKeywordId(null);
        setKeywordAudioError(
          'Connexion Internet requise pour écouter la prononciation des mots.'
        );
      }
    });

    return () => {
      sub.remove();
      if (keywordTimeoutRef.current) {
        clearTimeout(keywordTimeoutRef.current);
        keywordTimeoutRef.current = null;
      }
    };
  }, [wordPlayer]);

  const currentSelectionKey = `${selectedReciter.id}:${selectedSurah.id}`;
  const embedSoundCue = cueMode === 'sound';

  // Construction de la playlist native
  const playlistEntries = useMemo(() => {
    if (!prefsLoaded) return [];

    const hasMatchingVerses = versesLoadedForKey === currentSelectionKey && verses.length > 0;
    if (selectedReciter.quranComId && !hasMatchingVerses && !isCurrentSurahOffline) {
      return [];
    }

    return buildHifzPlaylist({
      surah: selectedSurah,
      reciter: selectedReciter,
      verses,
      hasMatchingVerses,
      repeatCount,
      pauseSeconds,
      loopRange,
      embedSoundCue,
      getLocalUri: getLocalVerseUriIfExists,
      cueAsset: VERSE_CUE_ASSET,
      silenceAssets: SILENCE_ASSETS,
    });
  }, [
    prefsLoaded,
    versesLoadedForKey,
    currentSelectionKey,
    verses,
    selectedReciter,
    selectedSurah,
    isCurrentSurahOffline,
    loopRange,
    repeatCount,
    pauseSeconds,
    embedSoundCue,
  ]);

  playlistEntriesRef.current = playlistEntries;

  const playlistSources = useMemo(
    () => playlistEntries.map((e) => e.source),
    [playlistEntries]
  );

  // Lecteur natif AudioPlaylist (écran verrouillé Précédent / Pause / Suivant + arrière-plan)
  const playlist = useAudioPlaylist({
    sources: playlistSources,
    updateInterval: 100,
    loop: loopRange.enabled ? 'all' : 'none',
  });
  const status = useAudioPlaylistStatus(playlist);

  const isPlaying = Boolean(status.playing);
  isPlayingRef.current = isPlaying;

  // Remontée propre en français simple si la lecture streaming échoue (ex. perte Wi-Fi)
  useEffect(() => {
    if (status.error) {
      setErrorMessage(
        toFriendlyNetworkError(
          new Error(String(status.error)),
          'Impossible de lire cet audio pour le moment. Vérifie ta connexion Internet et réessaie.'
        )
      );
    }
  }, [status.error]);

  // Application fluide de la vitesse de récitation sur les pistes de versets uniquement
  useEffect(() => {
    try {
      const currentEntry = playlistEntriesRef.current[playlist.currentIndex];
      const targetRate = currentEntry && currentEntry.type !== 'verse' ? 1.0 : playbackRate;
      playlist.playbackRate = targetRate;
    } catch {
      // Ignore si la playlist est en cours d'initialisation
    }
  }, [playlist, playbackRate]);

  // Configuration globale du mode audio (arrière-plan + focus exclusif)
  useEffect(() => {
    setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
      allowsRecording: false,
      shouldRouteThroughEarpiece: false,
    }).catch(() => {});
  }, []);

  // Chargement initial : préférences locales (reprise auto) + liste des 114 sourates
  const initApp = useCallback(async () => {
    setLoadingSurahs(true);
    setErrorMessage(null);

    const prefs = await loadPreferences();
    const savedReciter = RECITERS.find((r) => r.id === prefs.reciterId) || RECITERS[0];

    setSelectedReciter(savedReciter);
    setCueMode(VALID_CUE_IDS.has(prefs.cueMode) ? prefs.cueMode : 'vibrate_clear');
    setRepeatCount(REPEAT_OPTIONS.includes(prefs.repeatCount) ? prefs.repeatCount : 1);
    setPauseSeconds(PAUSE_OPTIONS.includes(prefs.pauseSeconds) ? prefs.pauseSeconds : 0);
    setPlaybackRate(
      ALLOWED_PLAYBACK_RATES.includes(prefs.playbackRate) ? prefs.playbackRate : 1.0
    );
    setShowTranslation(Boolean(prefs.showTranslation));
    setFavoriteSurahIds(prefs.favoriteSurahIds);
    setDownloadedKeys(prefs.downloadedKeys);
    setSurahProgress(prefs.surahProgress || {});

    const cachedSurahs = await loadCachedSurahsList();
    let activeList = cachedSurahs || [DEFAULT_SURAH];
    if (cachedSurahs) {
      setSurahs(cachedSurahs);
    }

    try {
      const freshList = await fetchSurahs();
      activeList = freshList;
      setSurahs(freshList);
      cacheSurahsList(freshList);
    } catch (error) {
      if (!cachedSurahs) {
        setErrorMessage(error?.message || 'Pas de connexion Internet.');
      }
    } finally {
      const targetSurah =
        activeList.find((s) => s.id === prefs.lastSurahId) || activeList[0] || DEFAULT_SURAH;
      const safeVerse = Math.min(
        Math.max(1, Number(prefs.lastVerseNumber) || 1),
        targetSurah.versesCount
      );

      desiredVerseOnPlaylistBuildRef.current = safeVerse;
      setSelectedSurah(targetSurah);
      setCurrentVerseNumber(safeVerse);
      setLoopRange({ enabled: false, start: 1, end: targetSurah.versesCount });
      setPrefsLoaded(true);
      setLoadingSurahs(false);
    }
  }, []);

  useEffect(() => {
    initApp();
  }, [initApp]);

  function handleRetry() {
    setErrorMessage(null);
    if (surahs.length <= 1) {
      initApp();
    }
    setReloadToken((n) => n + 1);
  }

  // Sauvegarde automatique des préférences à chaque changement
  useEffect(() => {
    if (!prefsLoaded) return;
    savePreferences({
      lastSurahId: selectedSurah.id,
      lastVerseNumber: currentVerseNumber,
      reciterId: selectedReciter.id,
      cueMode,
      repeatCount,
      pauseSeconds,
      playbackRate,
      showTranslation,
      favoriteSurahIds,
      downloadedKeys,
      surahProgress,
    });
  }, [
    prefsLoaded,
    selectedSurah.id,
    currentVerseNumber,
    selectedReciter.id,
    cueMode,
    repeatCount,
    pauseSeconds,
    playbackRate,
    showTranslation,
    favoriteSurahIds,
    downloadedKeys,
    surahProgress,
  ]);

  // Vérification du statut hors-ligne de la sourate/récitateur sélectionnés
  useEffect(() => {
    const complete = isSurahAudioCompleteOffline(
      selectedReciter.id,
      selectedSurah.id,
      selectedSurah.versesCount
    );
    setIsCurrentSurahOffline(complete);
  }, [selectedReciter.id, selectedSurah.id, selectedSurah.versesCount, downloadedKeys]);

  // Chargement des versets (mots Uthmani + traduction FR + repères officiels vérifiés)
  useEffect(() => {
    if (!prefsLoaded) return;
    let cancelled = false;

    async function loadVerses() {
      setLoadingVerses(true);
      setErrorMessage(null);

      const cached = await loadCachedSurahVerses(selectedReciter.id, selectedSurah.id);
      if (!cancelled && cached) {
        setVerses(cached);
        setVersesLoadedForKey(currentSelectionKey);
        setLoadingVerses(false);
      }

      try {
        const freshVerses = await fetchSurahVerses(selectedSurah.id, selectedReciter);
        if (!cancelled) {
          setVerses(freshVerses);
          setVersesLoadedForKey(currentSelectionKey);
          if (
            isSurahAudioCompleteOffline(
              selectedReciter.id,
              selectedSurah.id,
              selectedSurah.versesCount
            )
          ) {
            cacheSurahVerses(selectedReciter.id, selectedSurah.id, freshVerses);
          }
        }
      } catch (error) {
        if (!cancelled && !cached) {
          setVerses([]);
          setVersesLoadedForKey(null);
          setErrorMessage(error?.message || 'Pas de connexion Internet.');
        }
      } finally {
        if (!cancelled) {
          setLoadingVerses(false);
        }
      }
    }

    loadVerses();
    return () => {
      cancelled = true;
    };
  }, [
    prefsLoaded,
    selectedSurah.id,
    selectedSurah.versesCount,
    selectedReciter,
    currentSelectionKey,
    reloadToken,
  ]);

  const buildMetadataStable = useCallback((entry) => {
    const surah = selectedSurahRef.current;
    const reciter = selectedReciterRef.current;
    const repTotal = repeatCountRef.current;
    const verseNum = entry?.verseNumber || 1;
    const repSuffix =
      repTotal > 1 && entry?.repeatIndex ? ` (${entry.repeatIndex}/${repTotal})` : '';

    return {
      title: `${surah.nameSimple} — Verset ${verseNum}/${surah.versesCount}${repSuffix}`,
      artist: reciter.name,
      albumTitle: 'AyaFlow',
    };
  }, []);

  const ensureLockScreenEnabled = useCallback(
    async (targetPlaylist, entry) => {
      if (IS_EXPO_GO) return;

      if (Platform.OS === 'android' && !notificationRequestedRef.current) {
        notificationRequestedRef.current = true;
        try {
          await requestNotificationPermissionsAsync();
        } catch {
          // Non bloquant
        }
      }

      const metadata = buildMetadataStable(entry);
      try {
        if (!lockScreenActiveRef.current) {
          targetPlaylist.setActiveForLockScreen(true, metadata, {
            showPreviousTrack: true,
            showNextTrack: true,
            showSeekBackward: false,
            showSeekForward: false,
          });
          lockScreenActiveRef.current = true;
        } else {
          targetPlaylist.updateLockScreenMetadata(metadata);
        }
      } catch {
        // Non bloquant
      }
    },
    [buildMetadataStable]
  );

  /**
   * Cycle de vie UNIQUE lié uniquement à l'instance native `playlist`.
   */
  useEffect(() => {
    let cancelled = false;
    lockScreenActiveRef.current = false;
    suppressVibrationForIndexRef.current = -1;
    setIsOnPauseTrack(false);

    const entries = playlistEntriesRef.current;
    if (entries.length === 0) {
      return undefined;
    }

    const subscription = playlist.addListener('trackChanged', ({ previousIndex, currentIndex }) => {
      const activeEntries = playlistEntriesRef.current;
      const entry = activeEntries[currentIndex];
      if (!entry) return;

      if (
        typeof previousIndex === 'number' &&
        currentIndex < previousIndex &&
        entry.type !== 'verse'
      ) {
        const prevVerseIdx = findPreviousVerseEntryIndex(activeEntries, currentIndex);
        if (prevVerseIdx >= 0 && prevVerseIdx !== currentIndex) {
          playlist.skipTo(prevVerseIdx);
          return;
        }
      }

      if (entry.type === 'pause') {
        try {
          playlist.playbackRate = 1.0;
        } catch {
          // Ignore
        }
        setIsOnPauseTrack(true);
        return;
      }

      setIsOnPauseTrack(false);

      if (entry.type === 'cue') {
        try {
          playlist.playbackRate = 1.0;
        } catch {
          // Ignore
        }
        setCurrentVerseNumber(entry.verseNumber);
        setCurrentRepeat(entry.repeatIndex);
        desiredVerseOnPlaylistBuildRef.current = entry.verseNumber;
        return;
      }

      try {
        playlist.playbackRate = playbackRateRef.current;
      } catch {
        // Ignore
      }
      setCurrentVerseNumber(entry.verseNumber);
      setCurrentRepeat(entry.repeatIndex);
      desiredVerseOnPlaylistBuildRef.current = entry.verseNumber;

      if (lockScreenActiveRef.current) {
        try {
          playlist.updateLockScreenMetadata(buildMetadataStable(entry));
        } catch {
          // Ignore
        }
      }

      if (suppressVibrationForIndexRef.current === currentIndex) {
        suppressVibrationForIndexRef.current = -1;
        return;
      }
      suppressVibrationForIndexRef.current = -1;

      const activeMode = cueModeRef.current;
      if (activeMode === 'vibrate_clear' || activeMode === 'vibrate_soft') {
        triggerVerseCue(activeMode, null);
      }
    });

    const targetVerse = desiredVerseOnPlaylistBuildRef.current;
    const foundIdx = findVerseEntryIndex(entries, targetVerse, 1);
    const startIdx = foundIdx >= 0 ? foundIdx : 0;
    const startEntry = entries[startIdx];

    if (startIdx > 0 && playlist.currentIndex !== startIdx) {
      suppressVibrationForIndexRef.current = startIdx;
      playlist.skipTo(startIdx);
    }

    if (startEntry) {
      setCurrentVerseNumber(startEntry.verseNumber);
      setCurrentRepeat(startEntry.repeatIndex);
    }

    if (autoPlayAfterRebuildRef.current) {
      autoPlayAfterRebuildRef.current = false;
      ensureLockScreenEnabled(playlist, startEntry).then(() => {
        if (!cancelled) {
          playlist.play();
        }
      });
    }

    return () => {
      cancelled = true;
      subscription.remove();
      if (!IS_EXPO_GO) {
        try {
          playlist.clearLockScreenControls();
        } catch {
          // Nettoyage silencieux
        }
      }
    };
  }, [playlist, buildMetadataStable, ensureLockScreenEnabled]);

  const isBuffering = Boolean(status.isBuffering);
  const currentPlaylistEntry = playlistEntries[status.currentIndex] || null;
  const activePauseTrack = isOnPauseTrack || currentPlaylistEntry?.type === 'pause';

  async function handleTogglePlay() {
    if (status.playing) {
      playlist.pause();
      return;
    }
    if (playlistEntries.length === 0) {
      if (!errorMessage) {
        setErrorMessage(
          "Connecte-toi à Internet ou télécharge cette sourate pour l'écouter hors-ligne."
        );
      }
      return;
    }
    setErrorMessage(null);

    const atEndOfPlaylist =
      status.didJustFinish ||
      (status.currentIndex >= playlistEntries.length - 1 &&
        status.duration > 0 &&
        status.currentTime >= status.duration - 0.25);

    if (atEndOfPlaylist) {
      const firstEntry = playlistEntries[0];
      suppressVibrationForIndexRef.current = 0;
      playlist.skipTo(0);
      if (firstEntry) {
        setCurrentVerseNumber(firstEntry.verseNumber);
        setCurrentRepeat(firstEntry.repeatIndex);
        desiredVerseOnPlaylistBuildRef.current = firstEntry.verseNumber;
      }
      await ensureLockScreenEnabled(playlist, firstEntry);
      playlist.play();
      return;
    }

    const currentEntry = playlistEntries[status.currentIndex] || playlistEntries[0];
    await ensureLockScreenEnabled(playlist, currentEntry);
    playlist.play();
  }

  function jumpToVerseInPlaylist(verseNum, { triggerFeedback = false } = {}) {
    const idx = findVerseEntryIndex(playlistEntries, verseNum, 1);
    if (idx < 0) return;

    const alreadyAtTarget = playlist.currentIndex === idx;
    suppressVibrationForIndexRef.current = !triggerFeedback && !alreadyAtTarget ? idx : -1;
    desiredVerseOnPlaylistBuildRef.current = verseNum;
    setIsOnPauseTrack(false);
    setCurrentVerseNumber(verseNum);
    setCurrentRepeat(1);

    if (!alreadyAtTarget) {
      playlist.skipTo(idx);
    }

    if (triggerFeedback && cueModeRef.current === 'sound') {
      triggerVerseCue('sound', cuePlayer);
    }
  }

  function handlePreviousVerse() {
    const minV = loopRange.enabled ? loopRange.start : 1;
    if (currentVerseNumber <= minV) return;
    jumpToVerseInPlaylist(currentVerseNumber - 1, { triggerFeedback: isPlaying });
  }

  function handleNextVerse() {
    const maxV = loopRange.enabled ? loopRange.end : selectedSurah.versesCount;
    if (currentVerseNumber >= maxV) return;
    jumpToVerseInPlaylist(currentVerseNumber + 1, { triggerFeedback: isPlaying });
  }

  async function handleReplayVerse() {
    if (playlistEntries.length === 0) return;

    const targetIdx = findVerseEntryIndex(playlistEntries, currentVerseNumber, currentRepeat);
    const fallbackIdx =
      targetIdx >= 0 ? targetIdx : findVerseEntryIndex(playlistEntries, currentVerseNumber, 1);
    if (fallbackIdx < 0) return;

    const targetEntry = playlistEntries[fallbackIdx];
    setIsOnPauseTrack(false);

    try {
      playlist.playbackRate = playbackRateRef.current;
    } catch {
      // Ignore
    }

    if (playlist.currentIndex !== fallbackIdx) {
      suppressVibrationForIndexRef.current = fallbackIdx;
      playlist.skipTo(fallbackIdx);
    } else {
      try {
        await playlist.seekTo(0);
      } catch {
        // Ignore si seekTo échoue pendant le chargement
      }
    }

    await ensureLockScreenEnabled(playlist, targetEntry);
    playlist.play();
  }

  function handleSelectSurah(surah, initialVerse = 1) {
    playlist.pause();
    const safeVerse = Math.min(Math.max(1, initialVerse), surah.versesCount);
    desiredVerseOnPlaylistBuildRef.current = safeVerse;
    autoPlayAfterRebuildRef.current = false;

    setSelectedSurah(surah);
    setCurrentVerseNumber(safeVerse);
    setCurrentRepeat(1);
    setLoopRange({ enabled: false, start: 1, end: surah.versesCount });
    setActiveModal(null);
    setSurahSearch('');
  }

  function handleSelectReciter(reciter) {
    if (reciter.id === selectedReciter.id) {
      setActiveModal(null);
      return;
    }
    playlist.pause();
    desiredVerseOnPlaylistBuildRef.current = currentVerseNumber;
    autoPlayAfterRebuildRef.current = false;

    setSelectedReciter(reciter);
    setCurrentRepeat(1);
    setActiveModal(null);
  }

  function handleSelectVerse(verseNumber) {
    setActiveModal(null);
    if (loopRange.enabled && (verseNumber < loopRange.start || verseNumber > loopRange.end)) {
      desiredVerseOnPlaylistBuildRef.current = verseNumber;
      autoPlayAfterRebuildRef.current = isPlaying;
      setLoopRange((prev) => ({ ...prev, enabled: false }));
      setCurrentVerseNumber(verseNumber);
      return;
    }
    jumpToVerseInPlaylist(verseNumber, { triggerFeedback: false });
  }

  function handleChangeCueMode(modeId) {
    if (modeId === cueMode) {
      triggerVerseCue(modeId, cuePlayer);
      return;
    }
    const rebuildNeeded = cueMode === 'sound' || modeId === 'sound';
    if (rebuildNeeded) {
      desiredVerseOnPlaylistBuildRef.current = currentVerseNumber;
      autoPlayAfterRebuildRef.current = isPlaying;
    }
    setCueMode(modeId);
    triggerVerseCue(modeId, cuePlayer);
  }

  function handleChangeRepeatCount(n) {
    if (n === repeatCount) return;
    desiredVerseOnPlaylistBuildRef.current = currentVerseNumber;
    autoPlayAfterRebuildRef.current = isPlaying;
    setRepeatCount(n);
    setCurrentRepeat(1);
  }

  function handleChangePauseSeconds(sec) {
    if (sec === pauseSeconds) return;
    desiredVerseOnPlaylistBuildRef.current = currentVerseNumber;
    autoPlayAfterRebuildRef.current = isPlaying;
    setPauseSeconds(sec);
  }

  function handleSetSurahProgress(statusId) {
    setSurahProgress((prev) => {
      const next = { ...prev };
      if (!statusId) {
        delete next[selectedSurah.id];
      } else {
        next[selectedSurah.id] = statusId;
      }
      return next;
    });
  }

  function handleOpenKeywordsModal() {
    if (status.playing) {
      playlist.pause();
    }
    setKeywordAudioError(null);
    setActiveModal('keywords');
  }

  async function handlePlayKeyword(item) {
    const safeUrl = assertAllowedAudioUrl(item?.audioUrl);
    if (!safeUrl) return;

    setKeywordAudioError(null);

    if (keywordTimeoutRef.current) {
      clearTimeout(keywordTimeoutRef.current);
      keywordTimeoutRef.current = null;
    }

    try {
      wordPlayer.pause();
    } catch {
      // Ignore si le lecteur mot est déjà à l'arrêt
    }

    if (status.playing) {
      playlist.pause();
    }

    const playSeq = ++keywordPlaySeqRef.current;
    setPlayingKeywordId(item.id);

    keywordTimeoutRef.current = setTimeout(() => {
      if (keywordPlaySeqRef.current === playSeq) {
        setPlayingKeywordId(null);
        setKeywordAudioError(
          'Impossible de charger la prononciation pour le moment. Vérifie ta connexion.'
        );
      }
    }, 7000);

    try {
      const localUri = await getOrCacheKeywordAudio(item.id, safeUrl);
      if (keywordPlaySeqRef.current !== playSeq) return;
      wordPlayer.replace(localUri);
      wordPlayer.play();
    } catch (err) {
      if (keywordPlaySeqRef.current === playSeq) {
        if (keywordTimeoutRef.current) {
          clearTimeout(keywordTimeoutRef.current);
          keywordTimeoutRef.current = null;
        }
        setPlayingKeywordId(null);
        setKeywordAudioError(
          err?.message ||
            'Connexion Internet requise pour écouter la prononciation des mots.'
        );
      }
    }
  }

  function handleCloseKeywordsModal() {
    keywordPlaySeqRef.current += 1;
    if (keywordTimeoutRef.current) {
      clearTimeout(keywordTimeoutRef.current);
      keywordTimeoutRef.current = null;
    }
    try {
      wordPlayer.pause();
    } catch {
      // Ignore
    }
    setPlayingKeywordId(null);
    setKeywordAudioError(null);
    setActiveModal(null);
  }

  function handleJumpToKeywordVerse(item) {
    keywordPlaySeqRef.current += 1;
    if (keywordTimeoutRef.current) {
      clearTimeout(keywordTimeoutRef.current);
      keywordTimeoutRef.current = null;
    }
    try {
      wordPlayer.pause();
    } catch {
      // Ignore
    }
    setPlayingKeywordId(null);

    const targetSurah = surahs.find((s) => s.id === item.surahId);
    if (!targetSurah) {
      setKeywordAudioError(
        'Connecte-toi une première fois à Internet pour charger la liste complète des 114 sourates.'
      );
      return;
    }

    setKeywordAudioError(null);
    if (targetSurah.id === selectedSurah.id) {
      handleSelectVerse(item.verseNumber);
    } else {
      handleSelectSurah(targetSurah, item.verseNumber);
    }
  }

  function handleCyclePlaybackRate() {
    const idx = ALLOWED_PLAYBACK_RATES.indexOf(playbackRate);
    const nextRate = ALLOWED_PLAYBACK_RATES[(idx + 1) % ALLOWED_PLAYBACK_RATES.length];
    setPlaybackRate(nextRate);
  }

  function handleToggleFavorite() {
    setFavoriteSurahIds((prev) =>
      prev.includes(selectedSurah.id)
        ? prev.filter((id) => id !== selectedSurah.id)
        : [...prev, selectedSurah.id]
    );
  }

  async function handleStartOfflineDownload() {
    if (downloadState.active) return;

    const targetSurah = selectedSurah;
    const targetReciter = selectedReciter;
    const matchingVerses = versesLoadedForKey === currentSelectionKey ? verses : [];

    if (targetReciter.quranComId && matchingVerses.length === 0) {
      setDownloadState((prev) => ({
        ...prev,
        error: 'Patiente une seconde le temps de charger les versets avant de télécharger.',
      }));
      return;
    }

    cancelDownloadRef.current = false;
    setDownloadState({
      active: true,
      surahId: targetSurah.id,
      reciterId: targetReciter.id,
      done: 0,
      total: targetSurah.versesCount,
      error: null,
    });

    try {
      if (matchingVerses.length > 0) {
        await cacheSurahVerses(targetReciter.id, targetSurah.id, matchingVerses);
      }

      const result = await downloadSurahOffline({
        reciter: targetReciter,
        surah: targetSurah,
        verses: matchingVerses,
        onProgress: (done, total) => {
          setDownloadState((prev) => ({ ...prev, done, total }));
        },
        shouldCancel: () => cancelDownloadRef.current,
      });

      if (result.completed) {
        const key = makeDownloadKey(targetReciter.id, targetSurah.id);
        if (
          selectedSurahRef.current.id === targetSurah.id &&
          selectedReciterRef.current.id === targetReciter.id &&
          isPlayingRef.current
        ) {
          autoPlayAfterRebuildRef.current = true;
        }
        setDownloadedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
      }

      setDownloadState({
        active: false,
        surahId: null,
        reciterId: null,
        done: 0,
        total: 0,
        error: null,
      });
    } catch (error) {
      setDownloadState({
        active: false,
        surahId: null,
        reciterId: null,
        done: 0,
        total: 0,
        error:
          error?.message ||
          'Le téléchargement a été interrompu. Vérifie ta connexion Internet et réessaie.',
      });
    }
  }

  function handleCancelOfflineDownload() {
    cancelDownloadRef.current = true;
  }

  async function handleDeleteOfflineSurah() {
    if (isPlayingRef.current) {
      autoPlayAfterRebuildRef.current = true;
    }
    deleteSurahOffline(selectedReciter.id, selectedSurah.id);
    await removeCachedSurahVerses(selectedReciter.id, selectedSurah.id);
    const key = makeDownloadKey(selectedReciter.id, selectedSurah.id);
    setDownloadedKeys((prev) => prev.filter((k) => k !== key));
    setIsCurrentSurahOffline(false);
  }

  function adjustLoopBound(bound, delta) {
    setLoopRange((prev) => {
      const max = selectedSurah.versesCount;
      if (bound === 'start') {
        const nextStart = Math.min(Math.max(1, prev.start + delta), prev.end);
        if (nextStart === prev.start) return prev;
        desiredVerseOnPlaylistBuildRef.current = currentVerseNumber;
        autoPlayAfterRebuildRef.current = isPlaying;
        return { ...prev, start: nextStart };
      }
      const nextEnd = Math.max(prev.start, Math.min(max, prev.end + delta));
      if (nextEnd === prev.end) return prev;
      desiredVerseOnPlaylistBuildRef.current = currentVerseNumber;
      autoPlayAfterRebuildRef.current = isPlaying;
      return { ...prev, end: nextEnd };
    });
  }

  const hasCurrentVerses = versesLoadedForKey === currentSelectionKey;
  const currentVerseObj = hasCurrentVerses ? verses[currentVerseNumber - 1] : null;
  const isFavorite = favoriteSurahIds.includes(selectedSurah.id);
  const currentSurahStatus = surahProgress[selectedSurah.id] || null;

  const progressStats = useMemo(() => {
    let memorized = 0;
    let learning = 0;
    for (const val of Object.values(surahProgress)) {
      if (val === 'memorized') memorized += 1;
      else if (val === 'learning') learning += 1;
    }
    return { memorized, learning };
  }, [surahProgress]);

  const activeWordRange =
    selectedReciter.hasWordSync &&
    status.playing &&
    currentPlaylistEntry?.type === 'verse' &&
    currentPlaylistEntry?.verseNumber === currentVerseNumber &&
    currentVerseObj?.segments
      ? findActiveWordRange(currentVerseObj.segments, status.currentTime)
      : null;

  const filteredSurahs = useMemo(() => {
    const q = surahSearch.trim().toLowerCase();
    return surahs.filter((s) => {
      if (surahFilter === 'favorites' && !favoriteSurahIds.includes(s.id)) {
        return false;
      }
      if (
        surahFilter === 'offline' &&
        !downloadedKeys.includes(makeDownloadKey(selectedReciter.id, s.id))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        String(s.id).includes(q) ||
        s.nameSimple.toLowerCase().includes(q) ||
        s.nameFrench.toLowerCase().includes(q) ||
        s.nameArabic.includes(q)
      );
    });
  }, [surahs, surahSearch, surahFilter, favoriteSurahIds, downloadedKeys, selectedReciter.id]);

  const filteredKeywords = useMemo(() => {
    if (keywordCategory === 'all') return QURAN_KEYWORDS;
    return QURAN_KEYWORDS.filter((k) => k.category === keywordCategory);
  }, [keywordCategory]);

  const verseNumbers = useMemo(
    () => Array.from({ length: selectedSurah.versesCount }, (_, i) => i + 1),
    [selectedSurah.versesCount]
  );

  const progressRatio =
    currentPlaylistEntry?.type === 'verse' && status.duration && status.duration > 0
      ? Math.min(1, Math.max(0, (status.currentTime || 0) / status.duration))
      : 0;

  const activeCueLabel = CUE_MODES.find((m) => m.id === cueMode)?.label || 'Signal';
  const hasHifzCustom =
    repeatCount > 1 || pauseSeconds > 0 || loopRange.enabled || playbackRate !== 1.0;

  const hifzSummaryParts = [];
  if (repeatCount > 1) hifzSummaryParts.push(`${repeatCount}×`);
  if (pauseSeconds > 0) hifzSummaryParts.push(`${pauseSeconds}s`);
  if (playbackRate !== 1.0) hifzSummaryParts.push(`v${playbackRate}`);
  if (loopRange.enabled) hifzSummaryParts.push('⟳');
  const hifzSummary = hifzSummaryParts.length > 0 ? hifzSummaryParts.join(' · ') : 'Hifz';

  const isDownloadingCurrent =
    downloadState.active &&
    downloadState.surahId === selectedSurah.id &&
    downloadState.reciterId === selectedReciter.id;

  const offlinePercent =
    downloadState.total > 0
      ? Math.round((downloadState.done / downloadState.total) * 100)
      : 0;

  const minAllowedVerse = loopRange.enabled ? loopRange.start : 1;
  const maxAllowedVerse = loopRange.enabled ? loopRange.end : selectedSurah.versesCount;

  return (
    <View style={[styles.screen, { paddingTop: topPadding, paddingBottom: bottomPadding }]}>
      <StatusBar style="light" />

      {/* En-tête sobre façon Mawaqit */}
      <View style={styles.header}>
        <Pressable
          onPress={() => setActiveModal('about')}
          accessibilityLabel="À propos d'AyaFlow, sources officielles et confidentialité"
          style={({ pressed }) => [styles.brandRow, pressed && styles.pressed]}
        >
          <View style={styles.logoFrame}>
            <Image source={APP_LOGO_ASSET} style={styles.brandLogo} />
          </View>
          <View style={{ flexShrink: 1 }}>
            <View style={styles.appTitleRow}>
              <Text style={styles.appTitle} numberOfLines={1}>
                AyaFlow
              </Text>
              <Text style={styles.aboutDot}>ⓘ</Text>
            </View>
            <Text style={styles.appSubtitle} numberOfLines={1}>
              القرآن الكريم
            </Text>
          </View>
        </Pressable>

        <View style={styles.headerRight}>
          <Pressable
            onPress={handleOpenKeywordsModal}
            accessibilityLabel="Ouvrir le repère des mots-clés 80/20"
            style={({ pressed }) => [styles.wordsPillButton, pressed && styles.pressed]}
          >
            <Text style={styles.wordsPillText}>Mots</Text>
          </Pressable>

          <Pressable
            onPress={handleToggleFavorite}
            accessibilityLabel={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
            style={({ pressed }) => [
              styles.iconButton,
              isFavorite && styles.iconButtonActive,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.iconButtonText, isFavorite && styles.iconButtonTextActive]}>
              {isFavorite ? '★' : '☆'}
            </Text>
          </Pressable>

          <View style={[styles.statusBadge, isPlaying && styles.statusBadgePlaying]}>
            <View style={[styles.statusDot, isPlaying && styles.statusDotPlaying]} />
            <Text
              style={[styles.statusBadgeText, isPlaying && styles.statusBadgeTextPlaying]}
              numberOfLines={1}
            >
              {activePauseTrack && isPlaying
                ? `Pause ${pauseSeconds}s…`
                : isBuffering
                ? 'Chargement…'
                : isPlaying
                ? 'En lecture'
                : 'En pause'}
            </Text>
          </View>
        </View>
      </View>

      {/* Bandeau d'erreur éventuel (messages simples en français) */}
      {errorMessage ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <Pressable onPress={handleRetry} style={styles.retryButton}>
            <Text style={styles.retryButtonText}>Réessayer</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Carte de sélection Sourate / Verset / Récitateur */}
      <View style={styles.selectorsCard}>
        <Pressable
          onPress={() => setActiveModal('surah')}
          style={({ pressed }) => [styles.selectorRow, pressed && styles.pressed]}
        >
          <View style={styles.selectorInfo}>
            <Text style={styles.selectorLabel}>
              Sourate
              {currentSurahStatus === 'memorized'
                ? ' · Apprise ✓'
                : currentSurahStatus === 'learning'
                ? ' · En cours'
                : ''}
            </Text>
            <Text style={styles.selectorValue} numberOfLines={1}>
              {selectedSurah.id}. {selectedSurah.nameSimple}
              {selectedSurah.nameFrench ? ` — ${selectedSurah.nameFrench}` : ''}
            </Text>
          </View>
          <Text style={styles.selectorChevron}>Changer ▾</Text>
        </Pressable>

        <View style={styles.divider} />

        <View style={styles.selectorSplitRow}>
          <Pressable
            onPress={() => setActiveModal('verse')}
            style={({ pressed }) => [styles.selectorHalf, pressed && styles.pressed]}
          >
            <Text style={styles.selectorLabel}>Verset</Text>
            <Text style={styles.selectorValue}>
              {currentVerseNumber} / {selectedSurah.versesCount} ▾
            </Text>
          </Pressable>

          <View style={styles.verticalDivider} />

          <Pressable
            onPress={() => setActiveModal('reciter')}
            style={({ pressed }) => [styles.selectorHalf, pressed && styles.pressed]}
          >
            <Text style={styles.selectorLabel}>
              Récitateur {selectedReciter.hasWordSync ? '✦' : ''}
            </Text>
            <Text style={styles.selectorValue} numberOfLines={1}>
              {selectedReciter.name} ▾
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Carte centrale du verset (spacieuse, arche sobre façon Mawaqit) */}
      <View style={styles.verseCard}>
        <View style={styles.ornamentRow}>
          <View style={styles.ornamentLine} />
          <Text style={styles.ornamentStar}>۞</Text>
          <Text style={styles.surahArabic}>سورة {selectedSurah.nameArabic}</Text>
          <Text style={styles.ornamentStar}>۞</Text>
          <View style={styles.ornamentLine} />
        </View>

        <View style={styles.verseMetaRow}>
          <View style={styles.verseMetaLeft}>
            <Text style={styles.verseCounter}>
              Verset {currentVerseNumber} / {selectedSurah.versesCount}
            </Text>
            {repeatCount > 1 ? (
              <View style={styles.miniTag}>
                <Text style={styles.miniTagText}>
                  Rép. {currentRepeat}/{repeatCount}
                </Text>
              </View>
            ) : null}
            {loopRange.enabled ? (
              <View style={styles.miniTag}>
                <Text style={styles.miniTagText}>
                  ⟳ {loopRange.start}–{loopRange.end}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.verseMetaRight}>
            <Pressable
              onPress={handleCyclePlaybackRate}
              accessibilityLabel="Changer la vitesse de récitation"
              style={({ pressed }) => [
                styles.frToggle,
                playbackRate !== 1.0 && styles.frToggleActive,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[styles.frToggleText, playbackRate !== 1.0 && styles.frToggleTextActive]}
              >
                {playbackRate === 1 ? '1×' : `${playbackRate}×`}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setShowTranslation((prev) => !prev)}
              accessibilityLabel="Afficher ou masquer la traduction française"
              style={({ pressed }) => [
                styles.frToggle,
                showTranslation && styles.frToggleActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.frToggleText, showTranslation && styles.frToggleTextActive]}>
                FR
              </Text>
            </Pressable>
          </View>
        </View>

        <ScrollView
          style={styles.verseScroll}
          contentContainerStyle={styles.verseScrollContent}
          showsVerticalScrollIndicator={false}
        >
          {loadingVerses && !currentVerseObj ? (
            <ActivityIndicator size="small" color={THEME.gold} />
          ) : currentVerseObj ? (
            <>
              <Text style={styles.verseArabic}>
                {currentVerseObj.words && currentVerseObj.words.length > 0
                  ? currentVerseObj.words.map((w, idx) => {
                      const isSpoken =
                        activeWordRange !== null &&
                        idx >= activeWordRange.startWord &&
                        idx < activeWordRange.endWord;
                      return (
                        <Text
                          key={w.index}
                          style={isSpoken ? styles.wordHighlighted : undefined}
                        >
                          {w.text}{' '}
                        </Text>
                      );
                    })
                  : currentVerseObj.textUthmani}
                {currentVerseObj.endSymbol ? (
                  <Text style={styles.verseEndSymbol}>{currentVerseObj.endSymbol}</Text>
                ) : null}
              </Text>

              {showTranslation && currentVerseObj.translationFr ? (
                <View style={styles.translationBox}>
                  <View style={styles.translationDivider} />
                  <Text style={styles.translationText}>{currentVerseObj.translationFr}</Text>
                </View>
              ) : null}
            </>
          ) : (
            <Text style={styles.verseFallback}>
              Connecte-toi à Internet ou télécharge cette sourate pour l'écouter hors-ligne.
            </Text>
          )}
        </ScrollView>

        {activePauseTrack && isPlaying ? (
          <Text style={styles.pauseHintText}>Pause silencieuse ({pauseSeconds} s) pour répéter…</Text>
        ) : (
          <View style={styles.progressTrack}>
            <View
              style={[styles.progressFill, { width: `${Math.round(progressRatio * 100)}%` }]}
            />
          </View>
        )}
      </View>

      {/* Contrôles de lecture mains-libres (icônes géométriques parfaitement centrées) */}
      <View style={styles.controlsRow}>
        <Pressable
          onPress={handlePreviousVerse}
          disabled={currentVerseNumber <= minAllowedVerse}
          accessibilityLabel="Verset précédent"
          style={({ pressed }) => [
            styles.secondaryControl,
            currentVerseNumber <= minAllowedVerse && styles.controlDisabled,
            pressed && styles.pressed,
          ]}
        >
          <PrevIcon color={THEME.gold} />
          <Text style={styles.secondaryControlLabel} numberOfLines={1}>
            Précédent
          </Text>
        </Pressable>

        <View style={styles.playOuterRing}>
          <Pressable
            onPress={handleTogglePlay}
            accessibilityLabel={isPlaying ? 'Mettre en pause' : 'Lancer la lecture'}
            style={({ pressed }) => [styles.playControl, pressed && styles.pressed]}
          >
            {isPlaying ? (
              <PauseIcon color={THEME.emeraldInk} />
            ) : (
              <PlayIcon color={THEME.emeraldInk} />
            )}
          </Pressable>
        </View>

        <Pressable
          onPress={handleNextVerse}
          disabled={currentVerseNumber >= maxAllowedVerse}
          accessibilityLabel="Verset suivant"
          style={({ pressed }) => [
            styles.secondaryControl,
            currentVerseNumber >= maxAllowedVerse && styles.controlDisabled,
            pressed && styles.pressed,
          ]}
        >
          <NextIcon color={THEME.gold} />
          <Text style={styles.secondaryControlLabel} numberOfLines={1}>
            Suivant
          </Text>
        </Pressable>

        <Pressable
          onPress={handleReplayVerse}
          disabled={playlistEntries.length === 0}
          accessibilityLabel="Recommencer le verset"
          style={({ pressed }) => [
            styles.secondaryControl,
            playlistEntries.length === 0 && styles.controlDisabled,
            pressed && styles.pressed,
          ]}
        >
          <ReplayIcon color={THEME.gold} />
          <Text style={styles.secondaryControlLabel} numberOfLines={1}>
            Rejouer
          </Text>
        </Pressable>
      </View>

      {/* Barre discrète en bas : 3 raccourcis propres */}
      <View style={styles.bottomDock}>
        <Pressable
          onPress={() => setActiveModal('cue')}
          style={({ pressed }) => [styles.dockPill, pressed && styles.pressed]}
        >
          <Text style={styles.dockLabel}>Signal</Text>
          <Text style={styles.dockValue} numberOfLines={1}>
            {activeCueLabel}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setActiveModal('hifz')}
          style={({ pressed }) => [
            styles.dockPill,
            hasHifzCustom && styles.dockPillActive,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.dockLabel}>Mémorisation</Text>
          <Text
            style={[styles.dockValue, hasHifzCustom && styles.dockValueActive]}
            numberOfLines={1}
          >
            {hifzSummary}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setActiveModal('offline')}
          style={({ pressed }) => [
            styles.dockPill,
            isCurrentSurahOffline && styles.dockPillActive,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.dockLabel}>Hors-ligne</Text>
          <Text
            style={[styles.dockValue, isCurrentSurahOffline && styles.dockValueActive]}
            numberOfLines={1}
          >
            {isDownloadingCurrent
              ? `${offlinePercent}%`
              : isCurrentSurahOffline
              ? 'Enregistrée ✓'
              : 'Télécharger'}
          </Text>
        </Pressable>
      </View>

      {IS_EXPO_GO ? (
        <Text style={styles.expoGoHint}>
          Mode Expo Go · Les contrôles écran verrouillé s'activent dans l'APK AyaFlow.
        </Text>
      ) : null}

      {/* ===================== MODAL : SOURATES (+ SUIVI DISCRET) ===================== */}
      <Modal
        visible={activeModal === 'surah'}
        animationType="slide"
        onRequestClose={() => setActiveModal(null)}
      >
        <View
          style={[
            styles.modalScreen,
            { paddingTop: topPadding, paddingBottom: modalBottomPadding },
          ]}
        >
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Choisir une sourate</Text>
            <Pressable onPress={() => setActiveModal(null)} style={styles.closeButton}>
              <Text style={styles.closeButtonText}>Fermer</Text>
            </Pressable>
          </View>

          {/* Barre de suivi discret (100 % local) */}
          {progressStats.memorized > 0 || progressStats.learning > 0 ? (
            <View style={styles.progressSummaryBox}>
              <View style={styles.progressSummaryTop}>
                <Text style={styles.progressSummaryText}>
                  Suivi personnel : {progressStats.memorized} / 114 apprises
                  {progressStats.learning > 0 ? ` · ${progressStats.learning} en cours` : ''}
                </Text>
              </View>
              <View style={styles.progressSummaryTrack}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${Math.round((progressStats.memorized / 114) * 100)}%` },
                  ]}
                />
              </View>
            </View>
          ) : null}

          <TextInput
            value={surahSearch}
            onChangeText={setSurahSearch}
            placeholder="Rechercher (ex. 18, Kahf, Caverne…)"
            placeholderTextColor={THEME.textMuted}
            style={styles.searchInput}
          />

          <View style={styles.filterTabs}>
            {[
              { id: 'all', label: `Toutes (${surahs.length})` },
              { id: 'favorites', label: `★ Favoris (${favoriteSurahIds.length})` },
              { id: 'offline', label: '↓ Hors-ligne' },
            ].map((tab) => {
              const active = surahFilter === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  onPress={() => setSurahFilter(tab.id)}
                  style={[styles.filterTab, active && styles.filterTabActive]}
                >
                  <Text style={[styles.filterTabText, active && styles.filterTabTextActive]}>
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {loadingSurahs ? (
            <ActivityIndicator size="large" color={THEME.gold} style={{ marginTop: 24 }} />
          ) : (
            <FlatList
              data={filteredSurahs}
              keyExtractor={(item) => String(item.id)}
              ListEmptyComponent={
                <Text style={styles.emptyListText}>Aucune sourate dans cette catégorie.</Text>
              }
              renderItem={({ item }) => {
                const isSelected = item.id === selectedSurah.id;
                const fav = favoriteSurahIds.includes(item.id);
                const off = downloadedKeys.includes(makeDownloadKey(selectedReciter.id, item.id));
                const prog = surahProgress[item.id];
                return (
                  <Pressable
                    onPress={() => handleSelectSurah(item)}
                    style={[styles.listItem, isSelected && styles.listItemSelected]}
                  >
                    <View style={styles.listItemLeft}>
                      <Text style={styles.listItemTitle}>
                        {item.id}. {item.nameSimple} {fav ? '★' : ''} {off ? '↓' : ''}
                        {prog === 'memorized' ? ' ✓' : prog === 'learning' ? ' ◐' : ''}
                      </Text>
                      <Text style={styles.listItemSub}>
                        {item.nameFrench ? `${item.nameFrench} · ` : ''}
                        {item.versesCount} versets
                      </Text>
                    </View>
                    <Text style={styles.listItemArabic}>{item.nameArabic}</Text>
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      </Modal>

      {/* ===================== MODAL : MOTS-CLÉS 80/20 ===================== */}
      <Modal
        visible={activeModal === 'keywords'}
        animationType="slide"
        onRequestClose={handleCloseKeywordsModal}
      >
        <View
          style={[
            styles.modalScreen,
            { paddingTop: topPadding, paddingBottom: modalBottomPadding },
          ]}
        >
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Mots-clés du Coran (80/20)</Text>
            <Pressable onPress={handleCloseKeywordsModal} style={styles.closeButton}>
              <Text style={styles.closeButtonText}>Fermer</Text>
            </Pressable>
          </View>

          <Text style={styles.modalInfoBanner}>
            Passerelle simple darija / français → arabe coranique. Appuie sur un mot pour
            écouter sa vraie prononciation (audio officiel Quran.com).
          </Text>

          {keywordAudioError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{keywordAudioError}</Text>
            </View>
          ) : null}

          <View style={styles.filterTabs}>
            {KEYWORD_CATEGORIES.map((cat) => {
              const active = keywordCategory === cat.id;
              return (
                <Pressable
                  key={cat.id}
                  onPress={() => setKeywordCategory(cat.id)}
                  style={[styles.filterTab, active && styles.filterTabActive]}
                >
                  <Text style={[styles.filterTabText, active && styles.filterTabTextActive]}>
                    {cat.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <FlatList
            data={filteredKeywords}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ paddingBottom: 24 }}
            renderItem={({ item }) => {
              const isListening = playingKeywordId === item.id;
              return (
                <View style={[styles.keywordCard, isListening && styles.keywordCardActive]}>
                  <View style={styles.keywordTopRow}>
                    <View style={styles.keywordLeft}>
                      <Text style={styles.keywordMeaning}>{item.meaningFr}</Text>
                      <Text style={styles.keywordPhonetic}>{item.phonetic}</Text>
                    </View>
                    <Text style={styles.keywordArabic}>{item.arabic}</Text>
                  </View>

                  <Text style={styles.keywordBridge}>{item.bridgeTip}</Text>

                  <View style={styles.keywordActions}>
                    <Pressable
                      onPress={() => handlePlayKeyword(item)}
                      style={({ pressed }) => [
                        styles.keywordListenBtn,
                        isListening && styles.keywordListenBtnActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.keywordListenText,
                          isListening && styles.keywordListenTextActive,
                        ]}
                      >
                        {isListening ? 'Lecture…' : 'Écouter le mot'}
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={() => handleJumpToKeywordVerse(item)}
                      style={({ pressed }) => [styles.keywordVerseBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.keywordVerseText}>
                        S.{item.surahId} v.{item.verseNumber} →
                      </Text>
                    </Pressable>
                  </View>
                </View>
              );
            }}
          />
        </View>
      </Modal>

      {/* ===================== MODAL : VERSETS ===================== */}
      <Modal
        visible={activeModal === 'verse'}
        animationType="slide"
        onRequestClose={() => setActiveModal(null)}
      >
        <View
          style={[
            styles.modalScreen,
            { paddingTop: topPadding, paddingBottom: modalBottomPadding },
          ]}
        >
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Verset — {selectedSurah.nameSimple}</Text>
            <Pressable onPress={() => setActiveModal(null)} style={styles.closeButton}>
              <Text style={styles.closeButtonText}>Fermer</Text>
            </Pressable>
          </View>

          <FlatList
            data={verseNumbers}
            numColumns={5}
            keyExtractor={(n) => String(n)}
            contentContainerStyle={styles.verseGrid}
            renderItem={({ item }) => {
              const isSelected = item === currentVerseNumber;
              return (
                <Pressable
                  onPress={() => handleSelectVerse(item)}
                  style={[styles.verseChip, isSelected && styles.verseChipSelected]}
                >
                  <Text
                    style={[
                      styles.verseChipText,
                      isSelected && styles.verseChipTextSelected,
                    ]}
                  >
                    {item}
                  </Text>
                </Pressable>
              );
            }}
          />
        </View>
      </Modal>

      {/* ===================== MODAL : RÉCITATEURS ===================== */}
      <Modal
        visible={activeModal === 'reciter'}
        animationType="slide"
        onRequestClose={() => setActiveModal(null)}
      >
        <View
          style={[
            styles.modalScreen,
            { paddingTop: topPadding, paddingBottom: modalBottomPadding },
          ]}
        >
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Choisir un récitateur</Text>
            <Pressable onPress={() => setActiveModal(null)} style={styles.closeButton}>
              <Text style={styles.closeButtonText}>Fermer</Text>
            </Pressable>
          </View>

          <Text style={styles.modalInfoBanner}>
            ✦ Le suivi mot à mot en surbrillance est activé uniquement pour les récitateurs
            disposant de repères officiels vérifiés à la milliseconde (Quran.com), afin de
            garantir une lecture exacte.
          </Text>

          <FlatList
            data={RECITERS}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => {
              const isSelected = item.id === selectedReciter.id;
              return (
                <Pressable
                  onPress={() => handleSelectReciter(item)}
                  style={[styles.listItem, isSelected && styles.listItemSelected]}
                >
                  <View style={styles.listItemLeft}>
                    <Text style={styles.listItemTitle}>{item.name}</Text>
                    <Text style={styles.listItemSub}>
                      {item.hasWordSync
                        ? '✦ Suivi mot à mot vérifié disponible'
                        : 'Audio verset par verset (sans repères mot à mot)'}
                    </Text>
                  </View>
                  <Text style={styles.listItemArabic}>{item.arabicName}</Text>
                </Pressable>
              );
            }}
          />
        </View>
      </Modal>

      {/* ===================== MODAL : SIGNAL ENTRE VERSETS ===================== */}
      <Modal
        visible={activeModal === 'cue'}
        transparent
        animationType="fade"
        onRequestClose={() => setActiveModal(null)}
      >
        <View style={styles.sheetOverlay}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPadding }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Signal entre les versets</Text>
              <Pressable onPress={() => setActiveModal(null)} style={styles.closeButton}>
                <Text style={styles.closeButtonText}>OK</Text>
              </Pressable>
            </View>

            {CUE_MODES.map((mode) => {
              const active = cueMode === mode.id;
              return (
                <Pressable
                  key={mode.id}
                  onPress={() => handleChangeCueMode(mode.id)}
                  style={[styles.sheetOptionRow, active && styles.sheetOptionRowActive]}
                >
                  <View>
                    <Text style={[styles.sheetOptionTitle, active && styles.sheetOptionTitleActive]}>
                      {mode.label}
                    </Text>
                    <Text style={styles.sheetOptionSub}>{mode.description}</Text>
                  </View>
                  <Text style={styles.sheetOptionCheck}>{active ? '✓' : ''}</Text>
                </Pressable>
              );
            })}

            <Pressable
              onPress={() => triggerVerseCue(cueMode, cuePlayer)}
              style={({ pressed }) => [styles.primarySheetButton, pressed && styles.pressed]}
            >
              <Text style={styles.primarySheetButtonText}>Tester le signal sélectionné</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* ===================== MODAL : MÉMORISATION (HIFZ + VITESSE + SUIVI) ===================== */}
      <Modal
        visible={activeModal === 'hifz'}
        transparent
        animationType="fade"
        onRequestClose={() => setActiveModal(null)}
      >
        <View style={styles.sheetOverlay}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPadding }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Mémorisation & Rythme</Text>
              <Pressable onPress={() => setActiveModal(null)} style={styles.closeButton}>
                <Text style={styles.closeButtonText}>OK</Text>
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 460 }}>
              <Text style={styles.sheetSectionLabel}>Vitesse de récitation</Text>
              <View style={styles.optionPillRow}>
                {ALLOWED_PLAYBACK_RATES.map((rate) => {
                  const active = playbackRate === rate;
                  return (
                    <Pressable
                      key={rate}
                      onPress={() => setPlaybackRate(rate)}
                      style={[styles.optionPill, active && styles.optionPillActive]}
                    >
                      <Text style={[styles.optionPillText, active && styles.optionPillTextActive]}>
                        {rate === 1 ? '1×' : `${rate}×`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.sheetSectionLabel}>Répéter chaque verset</Text>
              <View style={styles.optionPillRow}>
                {REPEAT_OPTIONS.map((n) => {
                  const active = repeatCount === n;
                  return (
                    <Pressable
                      key={n}
                      onPress={() => handleChangeRepeatCount(n)}
                      style={[styles.optionPill, active && styles.optionPillActive]}
                    >
                      <Text style={[styles.optionPillText, active && styles.optionPillTextActive]}>
                        {n}×
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.sheetSectionLabel}>Pause silencieuse après chaque verset</Text>
              <View style={styles.optionPillRow}>
                {PAUSE_OPTIONS.map((sec) => {
                  const active = pauseSeconds === sec;
                  return (
                    <Pressable
                      key={sec}
                      onPress={() => handleChangePauseSeconds(sec)}
                      style={[styles.optionPill, active && styles.optionPillActive]}
                    >
                      <Text style={[styles.optionPillText, active && styles.optionPillTextActive]}>
                        {sec === 0 ? 'Aucune' : `${sec} s`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.loopHeaderRow}>
                <Text style={styles.sheetSectionLabel}>Boucler un passage</Text>
                <Pressable
                  onPress={() => {
                    desiredVerseOnPlaylistBuildRef.current = currentVerseNumber;
                    autoPlayAfterRebuildRef.current = isPlaying;
                    setLoopRange((prev) => ({
                      ...prev,
                      enabled: !prev.enabled,
                      start: Math.min(prev.start, selectedSurah.versesCount),
                      end: Math.min(prev.end, selectedSurah.versesCount),
                    }));
                  }}
                  style={[styles.toggleChip, loopRange.enabled && styles.toggleChipActive]}
                >
                  <Text
                    style={[styles.toggleChipText, loopRange.enabled && styles.toggleChipTextActive]}
                  >
                    {loopRange.enabled ? 'Activé' : 'Désactivé'}
                  </Text>
                </Pressable>
              </View>

              {loopRange.enabled ? (
                <View style={[styles.loopControlsRow, { marginBottom: 12 }]}>
                  <View style={styles.stepperBox}>
                    <Text style={styles.stepperLabel}>Du verset</Text>
                    <View style={styles.stepperButtons}>
                      <Pressable
                        onPress={() => adjustLoopBound('start', -1)}
                        style={styles.stepperBtn}
                      >
                        <Text style={styles.stepperBtnText}>−</Text>
                      </Pressable>
                      <Text style={styles.stepperValue}>{loopRange.start}</Text>
                      <Pressable
                        onPress={() => adjustLoopBound('start', 1)}
                        style={styles.stepperBtn}
                      >
                        <Text style={styles.stepperBtnText}>+</Text>
                      </Pressable>
                    </View>
                  </View>

                  <View style={styles.stepperBox}>
                    <Text style={styles.stepperLabel}>Au verset</Text>
                    <View style={styles.stepperButtons}>
                      <Pressable
                        onPress={() => adjustLoopBound('end', -1)}
                        style={styles.stepperBtn}
                      >
                        <Text style={styles.stepperBtnText}>−</Text>
                      </Pressable>
                      <Text style={styles.stepperValue}>{loopRange.end}</Text>
                      <Pressable
                        onPress={() => adjustLoopBound('end', 1)}
                        style={styles.stepperBtn}
                      >
                        <Text style={styles.stepperBtnText}>+</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
              ) : null}

              <Text style={styles.sheetSectionLabel}>
                Suivi discret — {selectedSurah.nameSimple}
              </Text>
              <View style={styles.optionPillRow}>
                {PROGRESS_OPTIONS.map((opt) => {
                  const active = currentSurahStatus === opt.id;
                  return (
                    <Pressable
                      key={opt.label}
                      onPress={() => handleSetSurahProgress(opt.id)}
                      style={[styles.optionPill, active && styles.optionPillActive]}
                    >
                      <Text style={[styles.optionPillText, active && styles.optionPillTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ===================== MODAL : MODE HORS-LIGNE ===================== */}
      <Modal
        visible={activeModal === 'offline'}
        transparent
        animationType="fade"
        onRequestClose={() => setActiveModal(null)}
      >
        <View style={styles.sheetOverlay}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPadding }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Mode hors-ligne</Text>
              <Pressable onPress={() => setActiveModal(null)} style={styles.closeButton}>
                <Text style={styles.closeButtonText}>Fermer</Text>
              </Pressable>
            </View>

            <Text style={styles.offlineSummary}>
              Sourate : <Text style={styles.offlineStrong}>{selectedSurah.nameSimple}</Text> (
              {selectedSurah.versesCount} versets)
              {'\n'}
              Récitateur : <Text style={styles.offlineStrong}>{selectedReciter.name}</Text>
            </Text>

            <Text style={styles.offlineNote}>
              Les fichiers sont enregistrés dans l'espace privé de l'application (aucune permission
              de stockage demandée).
            </Text>

            {downloadState.error ? (
              <Text style={styles.offlineError}>{downloadState.error}</Text>
            ) : null}

            {isDownloadingCurrent ? (
              <View style={styles.downloadProgressBox}>
                <Text style={styles.downloadProgressText}>
                  Téléchargement : {downloadState.done} / {downloadState.total} versets (
                  {offlinePercent}%)
                </Text>
                <View style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${offlinePercent}%` }]} />
                </View>
                <Pressable
                  onPress={handleCancelOfflineDownload}
                  style={styles.dangerSheetButton}
                >
                  <Text style={styles.dangerSheetButtonText}>Annuler</Text>
                </Pressable>
              </View>
            ) : downloadState.active ? (
              <Text style={styles.offlineNote}>
                Un téléchargement est déjà en cours pour une autre sourate ({offlinePercent}%).
              </Text>
            ) : isCurrentSurahOffline ? (
              <View>
                <Text style={styles.offlineReadyText}>
                  ✓ Cette sourate est disponible sans connexion Internet.
                </Text>
                <Pressable onPress={handleDeleteOfflineSurah} style={styles.dangerSheetButton}>
                  <Text style={styles.dangerSheetButtonText}>
                    Supprimer du téléphone (libérer de l'espace)
                  </Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                onPress={handleStartOfflineDownload}
                style={({ pressed }) => [styles.primarySheetButton, pressed && styles.pressed]}
              >
                <Text style={styles.primarySheetButtonText}>
                  Télécharger cette sourate ({selectedSurah.versesCount} versets)
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </Modal>

      {/* ===================== MODAL : À PROPOS, SOURCES & CONFIDENTIALITÉ ===================== */}
      <Modal
        visible={activeModal === 'about'}
        transparent
        animationType="fade"
        onRequestClose={() => setActiveModal(null)}
      >
        <View style={styles.sheetOverlay}>
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPadding }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>À propos d'AyaFlow</Text>
              <Pressable onPress={() => setActiveModal(null)} style={styles.closeButton}>
                <Text style={styles.closeButtonText}>Fermer</Text>
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 440 }}>
              <View style={styles.aboutBadgeRow}>
                <Text style={styles.aboutVersionPill}>Version {APP_VERSION}</Text>
                <Text style={styles.aboutVersionPill}>100 % Gratuite · 0 pub</Text>
              </View>

              <Text style={styles.sheetSectionLabel}>Sources officielles vérifiées</Text>
              <Text style={styles.aboutText}>
                • Texte arabe (graphie Uthmani), traduction française (Muhammad Hamidullah) et
                prononciation mot à mot : <Text style={styles.offlineStrong}>Quran.com</Text>{' '}
                (Quran Foundation).
                {'\n'}• Récitations audio verset par verset :{' '}
                <Text style={styles.offlineStrong}>EveryAyah.com</Text> et{' '}
                <Text style={styles.offlineStrong}>Quran.com</Text>.
                {'\n'}• Le suivi mot à mot n'est activé que pour les récitateurs disposant de
                repères officiels vérifiés à la milliseconde.
              </Text>

              <Text style={styles.sheetSectionLabel}>Vie privée & Confidentialité</Text>
              <Text style={styles.aboutText}>
                AyaFlow ne collecte, ne vend et ne partage aucune donnée personnelle. Aucun compte,
                aucune publicité et aucun traceur ne sont intégrés.
                {'\n'}Tes réglages, favoris, suivi de mémorisation et sourates téléchargées restent
                uniquement dans l'espace privé de ton téléphone.
              </Text>

              <Text style={styles.sheetSectionLabel}>Autorisations respectueuses</Text>
              <Text style={styles.aboutText}>
                L'application ne demande jamais l'accès au microphone, à la caméra, aux contacts, à
                la localisation ni au stockage externe.
              </Text>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
    paddingTop: TOP_INSET,
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
    marginRight: 8,
  },
  logoFrame: {
    padding: 2,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    backgroundColor: THEME.bgCard,
  },
  brandLogo: {
    width: 32,
    height: 32,
    borderRadius: 8,
  },
  appTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  appTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: THEME.ivory,
    letterSpacing: 0.3,
  },
  aboutDot: {
    fontSize: 12,
    color: THEME.textMuted,
    marginTop: 1,
  },
  appSubtitle: {
    fontSize: 11,
    color: THEME.gold,
    marginTop: -2,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wordsPillButton: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  wordsPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.gold,
  },
  iconButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButtonActive: {
    backgroundColor: THEME.goldGlow,
    borderColor: THEME.gold,
  },
  iconButtonText: {
    fontSize: 15,
    color: THEME.textMuted,
  },
  iconButtonTextActive: {
    color: THEME.gold,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  statusBadgePlaying: {
    backgroundColor: THEME.goldGlow,
    borderColor: THEME.goldSoft,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: THEME.textMuted,
  },
  statusDotPlaying: {
    backgroundColor: THEME.gold,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.textMuted,
  },
  statusBadgeTextPlaying: {
    color: THEME.gold,
  },
  errorBox: {
    backgroundColor: THEME.errorBg,
    borderColor: THEME.errorBorder,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  errorText: {
    flex: 1,
    fontSize: 12,
    color: THEME.errorText,
  },
  retryButton: {
    backgroundColor: THEME.gold,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  retryButtonText: {
    color: THEME.emeraldInk,
    fontSize: 12,
    fontWeight: '700',
  },
  selectorsCard: {
    backgroundColor: THEME.bgCard,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    marginBottom: 12,
    overflow: 'hidden',
  },
  selectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  selectorInfo: {
    flex: 1,
    marginRight: 8,
  },
  selectorLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: THEME.gold,
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    marginBottom: 2,
  },
  selectorValue: {
    fontSize: 14,
    fontWeight: '600',
    color: THEME.ivory,
  },
  selectorChevron: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.gold,
  },
  divider: {
    height: 1,
    backgroundColor: THEME.goldDivider,
  },
  selectorSplitRow: {
    flexDirection: 'row',
  },
  selectorHalf: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  verticalDivider: {
    width: 1,
    backgroundColor: THEME.goldDivider,
  },
  verseCard: {
    flex: 1,
    backgroundColor: THEME.bgCard,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 18,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
    marginBottom: 14,
  },
  ornamentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 8,
  },
  ornamentLine: {
    flex: 1,
    height: 1,
    backgroundColor: THEME.goldDivider,
  },
  ornamentStar: {
    fontSize: 14,
    color: THEME.gold,
  },
  surahArabic: {
    fontSize: 20,
    fontWeight: '700',
    color: THEME.gold,
  },
  verseMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  verseMetaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
    marginRight: 8,
  },
  verseMetaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  verseCounter: {
    fontSize: 12,
    fontWeight: '500',
    color: THEME.textMuted,
  },
  miniTag: {
    backgroundColor: THEME.goldGlow,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  miniTagText: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.gold,
  },
  frToggle: {
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  frToggleActive: {
    backgroundColor: THEME.goldGlow,
    borderColor: THEME.gold,
  },
  frToggleText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.textMuted,
  },
  frToggleTextActive: {
    color: THEME.gold,
  },
  verseScroll: {
    flex: 1,
  },
  verseScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingVertical: 8,
  },
  verseArabic: {
    fontSize: 28,
    lineHeight: 54,
    textAlign: 'center',
    color: THEME.ivoryPure,
  },
  wordHighlighted: {
    color: '#FFE599',
    backgroundColor: 'rgba(222, 196, 132, 0.24)',
    borderRadius: 6,
  },
  verseEndSymbol: {
    color: THEME.gold,
    fontSize: 23,
  },
  translationBox: {
    marginTop: 14,
  },
  translationDivider: {
    height: 1,
    width: 60,
    alignSelf: 'center',
    backgroundColor: THEME.goldSoft,
    marginBottom: 12,
  },
  translationText: {
    fontSize: 14,
    lineHeight: 22,
    color: THEME.textMuted,
    textAlign: 'center',
  },
  verseFallback: {
    fontSize: 14,
    color: THEME.textMuted,
    textAlign: 'center',
  },
  pauseHintText: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.gold,
    textAlign: 'center',
  },
  progressTrack: {
    height: 3,
    backgroundColor: THEME.goldDivider,
    borderRadius: 999,
    overflow: 'hidden',
    marginTop: 10,
  },
  progressFill: {
    height: '100%',
    backgroundColor: THEME.gold,
    borderRadius: 999,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 14,
  },
  secondaryControl: {
    flex: 1,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  secondaryControlLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.ivory,
  },
  playOuterRing: {
    padding: 4,
    borderRadius: 42,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    backgroundColor: THEME.goldGlow,
  },
  playControl: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: THEME.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlDisabled: {
    opacity: 0.35,
  },
  bottomDock: {
    flexDirection: 'row',
    gap: 8,
  },
  dockPill: {
    flex: 1,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    borderRadius: 14,
    paddingVertical: 9,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  dockPillActive: {
    backgroundColor: THEME.goldGlow,
    borderColor: THEME.goldSoft,
  },
  dockLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: THEME.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 2,
  },
  dockValue: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.ivory,
  },
  dockValueActive: {
    color: THEME.gold,
  },
  expoGoHint: {
    marginTop: 8,
    fontSize: 10,
    color: THEME.textMuted,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.78,
  },
  modalScreen: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
    paddingTop: TOP_INSET,
    paddingHorizontal: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: THEME.gold,
  },
  closeButton: {
    backgroundColor: THEME.bgCardElevated,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
  },
  closeButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.ivory,
  },
  progressSummaryBox: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 10,
  },
  progressSummaryTop: {
    marginBottom: 6,
  },
  progressSummaryText: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.gold,
  },
  progressSummaryTrack: {
    height: 3,
    backgroundColor: THEME.goldDivider,
    borderRadius: 999,
    overflow: 'hidden',
  },
  searchInput: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
    color: THEME.ivory,
    marginBottom: 10,
  },
  filterTabs: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 12,
  },
  filterTab: {
    flex: 1,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
  },
  filterTabActive: {
    backgroundColor: THEME.goldGlow,
    borderColor: THEME.gold,
  },
  filterTabText: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.textMuted,
  },
  filterTabTextActive: {
    color: THEME.gold,
  },
  emptyListText: {
    color: THEME.textMuted,
    textAlign: 'center',
    marginTop: 32,
    fontSize: 14,
  },
  modalInfoBanner: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    borderRadius: 12,
    padding: 11,
    marginBottom: 12,
    fontSize: 12,
    lineHeight: 18,
    color: THEME.textMuted,
  },
  keywordCard: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  keywordCardActive: {
    borderColor: THEME.gold,
    backgroundColor: THEME.bgCardElevated,
  },
  keywordTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  keywordLeft: {
    flex: 1,
    marginRight: 12,
  },
  keywordMeaning: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.ivory,
  },
  keywordPhonetic: {
    fontSize: 12,
    color: THEME.gold,
    marginTop: 2,
  },
  keywordArabic: {
    fontSize: 28,
    color: THEME.ivoryPure,
  },
  keywordBridge: {
    fontSize: 12,
    lineHeight: 18,
    color: THEME.textMuted,
    marginBottom: 10,
  },
  keywordActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  keywordListenBtn: {
    backgroundColor: THEME.goldGlow,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  keywordListenBtnActive: {
    backgroundColor: THEME.gold,
    borderColor: THEME.gold,
  },
  keywordListenText: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.gold,
  },
  keywordListenTextActive: {
    color: THEME.emeraldInk,
  },
  keywordVerseBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  keywordVerseText: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.textMuted,
  },
  listItem: {
    backgroundColor: THEME.bgCard,
    borderRadius: 12,
    padding: 14,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: THEME.goldDivider,
  },
  listItemSelected: {
    borderColor: THEME.gold,
    backgroundColor: THEME.bgCardElevated,
  },
  listItemLeft: {
    flex: 1,
    marginRight: 12,
  },
  listItemTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: THEME.ivory,
  },
  listItemSub: {
    fontSize: 12,
    color: THEME.textMuted,
    marginTop: 2,
  },
  listItemArabic: {
    fontSize: 20,
    fontWeight: '600',
    color: THEME.gold,
  },
  verseGrid: {
    paddingBottom: 24,
  },
  verseChip: {
    flex: 1,
    margin: 4,
    backgroundColor: THEME.bgCard,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.goldDivider,
  },
  verseChipSelected: {
    backgroundColor: THEME.gold,
    borderColor: THEME.gold,
  },
  verseChipText: {
    fontSize: 14,
    fontWeight: '600',
    color: THEME.ivory,
  },
  verseChipTextSelected: {
    color: THEME.emeraldInk,
    fontWeight: '700',
  },
  sheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(4, 14, 10, 0.72)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: THEME.bgCard,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: THEME.goldSoft,
    padding: 18,
    paddingBottom: 28,
  },
  sheetOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
  },
  sheetOptionRowActive: {
    backgroundColor: THEME.goldGlow,
    borderColor: THEME.gold,
  },
  sheetOptionTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: THEME.ivory,
  },
  sheetOptionTitleActive: {
    color: THEME.gold,
  },
  sheetOptionSub: {
    fontSize: 12,
    color: THEME.textMuted,
    marginTop: 2,
  },
  sheetOptionCheck: {
    fontSize: 18,
    fontWeight: '700',
    color: THEME.gold,
  },
  sheetSectionLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.ivory,
    marginTop: 6,
    marginBottom: 8,
  },
  optionPillRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  optionPill: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  optionPillActive: {
    backgroundColor: THEME.gold,
    borderColor: THEME.gold,
  },
  optionPillText: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.textMuted,
  },
  optionPillTextActive: {
    color: THEME.emeraldInk,
  },
  loopHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    marginBottom: 10,
  },
  toggleChip: {
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  toggleChipActive: {
    backgroundColor: THEME.goldGlow,
    borderColor: THEME.gold,
  },
  toggleChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.textMuted,
  },
  toggleChipTextActive: {
    color: THEME.gold,
  },
  loopControlsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  stepperBox: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    borderRadius: 12,
    padding: 10,
    alignItems: 'center',
  },
  stepperLabel: {
    fontSize: 11,
    color: THEME.textMuted,
    marginBottom: 6,
  },
  stepperButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stepperBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.bgCardElevated,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperBtnText: {
    fontSize: 18,
    fontWeight: '700',
    color: THEME.gold,
  },
  stepperValue: {
    fontSize: 16,
    fontWeight: '700',
    color: THEME.ivory,
    minWidth: 28,
    textAlign: 'center',
  },
  primarySheetButton: {
    marginTop: 10,
    backgroundColor: THEME.gold,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primarySheetButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: THEME.emeraldInk,
  },
  dangerSheetButton: {
    marginTop: 12,
    backgroundColor: THEME.errorBg,
    borderWidth: 1,
    borderColor: THEME.errorBorder,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  dangerSheetButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.errorText,
  },
  offlineSummary: {
    fontSize: 14,
    lineHeight: 22,
    color: THEME.textMuted,
    marginBottom: 8,
  },
  offlineStrong: {
    color: THEME.ivory,
    fontWeight: '700',
  },
  offlineNote: {
    fontSize: 12,
    color: THEME.textMuted,
    marginBottom: 12,
  },
  offlineError: {
    fontSize: 12,
    color: THEME.errorText,
    marginBottom: 10,
  },
  offlineReadyText: {
    fontSize: 14,
    fontWeight: '600',
    color: THEME.gold,
    marginBottom: 4,
  },
  downloadProgressBox: {
    marginTop: 6,
  },
  downloadProgressText: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.ivory,
    marginBottom: 6,
  },
  aboutBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  aboutVersionPill: {
    backgroundColor: THEME.goldGlow,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    color: THEME.gold,
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  aboutText: {
    fontSize: 13,
    lineHeight: 20,
    color: THEME.textMuted,
    marginBottom: 10,
  },
});
