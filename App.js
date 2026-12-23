import { useEffect, useMemo, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import Constants, { ExecutionEnvironment } from 'expo-constants';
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
  buildSurahAudioSources,
  DEFAULT_SURAH,
  fetchSurahs,
  fetchSurahVerses,
  RECITERS,
} from './src/api/quranApi';
import { CUE_MODES, triggerVerseCue } from './src/utils/feedbackCue';
import { THEME } from './src/theme';

const VERSE_CUE_ASSET = require('./assets/verse-cue.wav');
const APP_LOGO_ASSET = require('./assets/icon.png');
const TOP_INSET = Platform.OS === 'android' ? (RNStatusBar.currentHeight || 24) + 10 : 54;
const IS_EXPO_GO =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
  Constants.appOwnership === 'expo';

export default function App() {
  const [surahs, setSurahs] = useState([DEFAULT_SURAH]);
  const [selectedSurah, setSelectedSurah] = useState(DEFAULT_SURAH);
  const [selectedReciter, setSelectedReciter] = useState(RECITERS[0]);
  const [verses, setVerses] = useState([]);
  const [currentVerseNumber, setCurrentVerseNumber] = useState(1);
  const [cueMode, setCueMode] = useState('vibrate_clear');

  const [loadingSurahs, setLoadingSurahs] = useState(true);
  const [loadingVerses, setLoadingVerses] = useState(true);
  const [errorMessage, setErrorMessage] = useState(null);

  const [activeModal, setActiveModal] = useState(null); // 'surah' | 'verse' | 'reciter' | null
  const [surahSearch, setSurahSearch] = useState('');

  const cueModeRef = useRef(cueMode);
  const suppressCueRef = useRef(false);
  const lockScreenActiveRef = useRef(false);
  const notificationRequestedRef = useRef(false);

  useEffect(() => {
    cueModeRef.current = cueMode;
  }, [cueMode]);

  // Petit lecteur local pour l'option "Son discret" (fichier hors-ligne ~6 Ko)
  const cuePlayer = useAudioPlayer(VERSE_CUE_ASSET);

  // Liste des sources HTTPS verset par verset pour la sourate et le récitateur choisis
  const playlistSources = useMemo(
    () => buildSurahAudioSources(selectedReciter, selectedSurah),
    [selectedReciter, selectedSurah]
  );

  // Lecteur natif de playlist (enchaînement fluide, arrière-plan & écran verrouillé)
  const playlist = useAudioPlaylist({
    sources: playlistSources,
    updateInterval: 300,
    loop: 'none',
  });
  const status = useAudioPlaylistStatus(playlist);

  // Configuration globale du mode audio (lecture arrière-plan + focus exclusif)
  useEffect(() => {
    setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
      allowsRecording: false,
      shouldRouteThroughEarpiece: false,
    }).catch(() => {});
  }, []);

  // Chargement initial de la liste des 114 sourates depuis Quran.com
  async function loadSurahs() {
    setLoadingSurahs(true);
    setErrorMessage(null);
    try {
      const list = await fetchSurahs();
      setSurahs(list);
      setSelectedSurah((prev) => list.find((s) => s.id === prev.id) || list[0]);
    } catch (error) {
      setErrorMessage(error?.message || 'Impossible de charger la liste des sourates.');
    } finally {
      setLoadingSurahs(false);
    }
  }

  useEffect(() => {
    loadSurahs();
  }, []);

  // Chargement du texte Uthmani des versets de la sourate sélectionnée
  useEffect(() => {
    let cancelled = false;

    async function loadVerses() {
      setLoadingVerses(true);
      setErrorMessage(null);
      try {
        const list = await fetchSurahVerses(selectedSurah.id);
        if (!cancelled) {
          setVerses(list);
        }
      } catch (error) {
        if (!cancelled) {
          setVerses([]);
          setErrorMessage(error?.message || 'Impossible de charger le texte des versets.');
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
  }, [selectedSurah.id]);

  // Suivi automatique du changement de verset (auto-enchaînement + boutons écran verrouillé)
  useEffect(() => {
    lockScreenActiveRef.current = false;

    const subscription = playlist.addListener('trackChanged', ({ currentIndex }) => {
      const nextVerse = currentIndex + 1;
      setCurrentVerseNumber(nextVerse);

      if (lockScreenActiveRef.current) {
        try {
          playlist.updateLockScreenMetadata({
            title: `${selectedSurah.nameSimple} — Verset ${nextVerse}/${selectedSurah.versesCount}`,
            artist: selectedReciter.name,
            albumTitle: 'AyaFlow',
          });
        } catch {
          // Ignore si les contrôles écran verrouillé ne sont pas actifs
        }
      }

      if (suppressCueRef.current) {
        suppressCueRef.current = false;
        return;
      }

      triggerVerseCue(cueModeRef.current, cuePlayer);
    });

    return () => {
      subscription.remove();
      if (!IS_EXPO_GO) {
        try {
          playlist.clearLockScreenControls();
        } catch {
          // Nettoyage silencieux
        }
      }
    };
  }, [playlist, selectedSurah, selectedReciter, cuePlayer]);

  async function ensureLockScreenEnabled(verseNum) {
    // Dans Expo Go, le service Android natif d'écran verrouillé n'est pas compilé :
    // il s'activera automatiquement dans le build dédié (Development Build / APK).
    if (IS_EXPO_GO) {
      return;
    }

    if (Platform.OS === 'android' && !notificationRequestedRef.current) {
      notificationRequestedRef.current = true;
      try {
        await requestNotificationPermissionsAsync();
      } catch {
        // Non bloquant
      }
    }

    try {
      playlist.setActiveForLockScreen(
        true,
        {
          title: `${selectedSurah.nameSimple} — Verset ${verseNum}/${selectedSurah.versesCount}`,
          artist: selectedReciter.name,
          albumTitle: 'AyaFlow',
        },
        {
          showPreviousTrack: true,
          showNextTrack: true,
          showSeekBackward: false,
          showSeekForward: false,
        }
      );
      lockScreenActiveRef.current = true;
    } catch {
      // Non bloquant si le système refuse le binding
    }
  }

  async function handleTogglePlay() {
    if (status.playing) {
      playlist.pause();
    } else {
      await ensureLockScreenEnabled(currentVerseNumber);
      playlist.play();
    }
  }

  function handlePreviousVerse() {
    if (currentVerseNumber <= 1) return;
    playlist.previous();
  }

  function handleNextVerse() {
    if (currentVerseNumber >= selectedSurah.versesCount) return;
    playlist.next();
  }

  function handleSelectSurah(surah) {
    suppressCueRef.current = true;
    setSelectedSurah(surah);
    setCurrentVerseNumber(1);
    setActiveModal(null);
    setSurahSearch('');
  }

  function handleSelectReciter(reciter) {
    suppressCueRef.current = true;
    setSelectedReciter(reciter);
    setCurrentVerseNumber(1);
    setActiveModal(null);
  }

  function handleSelectVerse(verseNumber) {
    suppressCueRef.current = true;
    setCurrentVerseNumber(verseNumber);
    playlist.skipTo(verseNumber - 1);
    setActiveModal(null);
  }

  const currentVerseObj = verses[currentVerseNumber - 1];
  const filteredSurahs = useMemo(() => {
    const q = surahSearch.trim().toLowerCase();
    if (!q) return surahs;
    return surahs.filter(
      (s) =>
        String(s.id).includes(q) ||
        s.nameSimple.toLowerCase().includes(q) ||
        s.nameFrench.toLowerCase().includes(q) ||
        s.nameArabic.includes(q)
    );
  }, [surahs, surahSearch]);

  const verseNumbers = useMemo(
    () => Array.from({ length: selectedSurah.versesCount }, (_, i) => i + 1),
    [selectedSurah.versesCount]
  );

  const isPlaying = Boolean(status.playing);
  const isBuffering = Boolean(status.isBuffering);
  const progressRatio =
    status.duration && status.duration > 0
      ? Math.min(1, Math.max(0, (status.currentTime || 0) / status.duration))
      : 0;

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />

      {/* En-tête sobre façon Mawaqit */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoFrame}>
            <Image source={APP_LOGO_ASSET} style={styles.brandLogo} />
          </View>
          <View>
            <Text style={styles.appTitle}>AyaFlow</Text>
            <Text style={styles.appSubtitle}>القرآن الكريم</Text>
          </View>
        </View>

        <View style={[styles.statusBadge, isPlaying && styles.statusBadgePlaying]}>
          <View style={[styles.statusDot, isPlaying && styles.statusDotPlaying]} />
          <Text style={[styles.statusBadgeText, isPlaying && styles.statusBadgeTextPlaying]}>
            {isBuffering ? 'Chargement…' : isPlaying ? 'En lecture' : 'En pause'}
          </Text>
        </View>
      </View>

      {/* Bandeau d'erreur réseau éventuel */}
      {errorMessage ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <Pressable onPress={loadSurahs} style={styles.retryButton}>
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
            <Text style={styles.selectorLabel}>Sourate</Text>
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
            <Text style={styles.selectorLabel}>Récitateur</Text>
            <Text style={styles.selectorValue} numberOfLines={1}>
              {selectedReciter.name} ▾
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Carte du verset inspirée d'une arche sobre avec ornements dorés */}
      <View style={styles.verseCard}>
        <View style={styles.ornamentRow}>
          <View style={styles.ornamentLine} />
          <Text style={styles.ornamentStar}>۞</Text>
          <Text style={styles.surahArabic}>سورة {selectedSurah.nameArabic}</Text>
          <Text style={styles.ornamentStar}>۞</Text>
          <View style={styles.ornamentLine} />
        </View>

        <Text style={styles.verseCounter}>
          Verset {currentVerseNumber} sur {selectedSurah.versesCount}
        </Text>

        <ScrollView
          style={styles.verseScroll}
          contentContainerStyle={styles.verseScrollContent}
          showsVerticalScrollIndicator={false}
        >
          {loadingVerses ? (
            <ActivityIndicator size="small" color={THEME.gold} />
          ) : (
            <Text style={styles.verseArabic}>
              {currentVerseObj?.textUthmani || 'Texte indisponible hors connexion.'}
            </Text>
          )}
        </ScrollView>

        {/* Fine barre de progression dorée du verset en cours */}
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.round(progressRatio * 100)}%` }]} />
        </View>
      </View>

      {/* Contrôles de lecture mains-libres */}
      <View style={styles.controlsRow}>
        <Pressable
          onPress={handlePreviousVerse}
          disabled={currentVerseNumber <= 1}
          style={({ pressed }) => [
            styles.secondaryControl,
            currentVerseNumber <= 1 && styles.controlDisabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.secondaryControlIcon}>⏮</Text>
          <Text style={styles.secondaryControlLabel}>Précédent</Text>
        </Pressable>

        <View style={styles.playOuterRing}>
          <Pressable
            onPress={handleTogglePlay}
            style={({ pressed }) => [styles.playControl, pressed && styles.pressed]}
          >
            <Text style={styles.playControlIcon}>{isPlaying ? '⏸' : '▶'}</Text>
          </Pressable>
        </View>

        <Pressable
          onPress={handleNextVerse}
          disabled={currentVerseNumber >= selectedSurah.versesCount}
          style={({ pressed }) => [
            styles.secondaryControl,
            currentVerseNumber >= selectedSurah.versesCount && styles.controlDisabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.secondaryControlIcon}>⏭</Text>
          <Text style={styles.secondaryControlLabel}>Suivant</Text>
        </Pressable>
      </View>

      {/* Signal discret au changement de verset */}
      <View style={styles.cueCard}>
        <View style={styles.cueHeader}>
          <Text style={styles.cueTitle}>Signal au changement de verset</Text>
          <Pressable
            onPress={() => triggerVerseCue(cueMode, cuePlayer)}
            style={({ pressed }) => [styles.testCueButton, pressed && styles.pressed]}
          >
            <Text style={styles.testCueButtonText}>Tester</Text>
          </Pressable>
        </View>

        <View style={styles.cueGrid}>
          {CUE_MODES.map((mode) => {
            const active = cueMode === mode.id;
            return (
              <Pressable
                key={mode.id}
                onPress={() => setCueMode(mode.id)}
                style={[styles.cuePill, active && styles.cuePillActive]}
              >
                <Text style={[styles.cuePillText, active && styles.cuePillTextActive]}>
                  {mode.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {IS_EXPO_GO ? (
          <Text style={styles.expoGoHint}>
            Mode Expo Go : les contrôles écran verrouillé s'activeront dans le build Android.
          </Text>
        ) : null}
      </View>

      {/* Modal : Choisir une sourate */}
      <Modal
        visible={activeModal === 'surah'}
        animationType="slide"
        onRequestClose={() => setActiveModal(null)}
      >
        <View style={styles.modalScreen}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Choisir une sourate</Text>
            <Pressable onPress={() => setActiveModal(null)} style={styles.closeButton}>
              <Text style={styles.closeButtonText}>Fermer</Text>
            </Pressable>
          </View>

          <TextInput
            value={surahSearch}
            onChangeText={setSurahSearch}
            placeholder="Rechercher (ex. 18, Kahf, Caverne…)"
            placeholderTextColor={THEME.textMuted}
            style={styles.searchInput}
          />

          {loadingSurahs ? (
            <ActivityIndicator size="large" color={THEME.gold} style={{ marginTop: 24 }} />
          ) : (
            <FlatList
              data={filteredSurahs}
              keyExtractor={(item) => String(item.id)}
              renderItem={({ item }) => {
                const isSelected = item.id === selectedSurah.id;
                return (
                  <Pressable
                    onPress={() => handleSelectSurah(item)}
                    style={[styles.listItem, isSelected && styles.listItemSelected]}
                  >
                    <View style={styles.listItemLeft}>
                      <Text style={styles.listItemTitle}>
                        {item.id}. {item.nameSimple}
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

      {/* Modal : Choisir un verset de départ */}
      <Modal
        visible={activeModal === 'verse'}
        animationType="slide"
        onRequestClose={() => setActiveModal(null)}
      >
        <View style={styles.modalScreen}>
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

      {/* Modal : Choisir un récitateur */}
      <Modal
        visible={activeModal === 'reciter'}
        animationType="slide"
        onRequestClose={() => setActiveModal(null)}
      >
        <View style={styles.modalScreen}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Choisir un récitateur</Text>
            <Pressable onPress={() => setActiveModal(null)} style={styles.closeButton}>
              <Text style={styles.closeButtonText}>Fermer</Text>
            </Pressable>
          </View>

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
                    <Text style={styles.listItemSub}>Audio verset par verset</Text>
                  </View>
                  <Text style={styles.listItemArabic}>{item.arabicName}</Text>
                </Pressable>
              );
            }}
          />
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
    paddingBottom: 18,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  logoFrame: {
    padding: 2,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    backgroundColor: THEME.bgCard,
  },
  brandLogo: {
    width: 34,
    height: 34,
    borderRadius: 8,
  },
  appTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: THEME.ivory,
    letterSpacing: 0.3,
  },
  appSubtitle: {
    fontSize: 12,
    color: THEME.gold,
    marginTop: -2,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldDivider,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  statusBadgePlaying: {
    backgroundColor: THEME.goldGlow,
    borderColor: THEME.goldSoft,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: THEME.textMuted,
  },
  statusDotPlaying: {
    backgroundColor: THEME.gold,
  },
  statusBadgeText: {
    fontSize: 12,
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
    padding: 12,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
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
    marginBottom: 14,
    overflow: 'hidden',
  },
  selectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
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
    letterSpacing: 0.8,
    marginBottom: 3,
  },
  selectorValue: {
    fontSize: 15,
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
    paddingVertical: 11,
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
    paddingTop: 18,
    paddingBottom: 14,
    marginBottom: 16,
  },
  ornamentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 4,
  },
  ornamentLine: {
    flex: 1,
    height: 1,
    backgroundColor: THEME.goldDivider,
  },
  ornamentStar: {
    fontSize: 15,
    color: THEME.gold,
  },
  surahArabic: {
    fontSize: 21,
    fontWeight: '700',
    color: THEME.gold,
  },
  verseCounter: {
    fontSize: 12,
    fontWeight: '500',
    color: THEME.textMuted,
    textAlign: 'center',
    marginBottom: 10,
    letterSpacing: 0.4,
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
    lineHeight: 52,
    textAlign: 'center',
    color: THEME.ivoryPure,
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
    gap: 12,
    marginBottom: 16,
  },
  secondaryControl: {
    flex: 1,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
  },
  secondaryControlIcon: {
    fontSize: 18,
    color: THEME.gold,
    marginBottom: 3,
  },
  secondaryControlLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.ivory,
  },
  playOuterRing: {
    padding: 5,
    borderRadius: 44,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    backgroundColor: THEME.goldGlow,
  },
  playControl: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: THEME.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playControlIcon: {
    fontSize: 26,
    color: THEME.emeraldInk,
  },
  controlDisabled: {
    opacity: 0.35,
  },
  cueCard: {
    backgroundColor: THEME.bgCard,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    padding: 12,
  },
  cueHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cueTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.ivory,
    letterSpacing: 0.3,
  },
  testCueButton: {
    backgroundColor: THEME.goldGlow,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 999,
  },
  testCueButtonText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.gold,
  },
  cueGrid: {
    flexDirection: 'row',
    gap: 6,
  },
  cuePill: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.goldDivider,
  },
  cuePillActive: {
    backgroundColor: THEME.goldGlow,
    borderColor: THEME.gold,
  },
  cuePillText: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.textMuted,
  },
  cuePillTextActive: {
    color: THEME.gold,
  },
  expoGoHint: {
    marginTop: 8,
    fontSize: 11,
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
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: THEME.gold,
  },
  closeButton: {
    backgroundColor: THEME.bgCardElevated,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  closeButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.ivory,
  },
  searchInput: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.goldSoft,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    color: THEME.ivory,
    marginBottom: 12,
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
});
