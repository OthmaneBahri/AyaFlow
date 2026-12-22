import { useEffect, useMemo, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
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

const VERSE_CUE_ASSET = require('./assets/verse-cue.wav');
const APP_LOGO_ASSET = require('./assets/icon.png');
const TOP_INSET = Platform.OS === 'android' ? (RNStatusBar.currentHeight || 24) + 8 : 52;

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

  // Petit lecteur local pour l'option "Son discret" (fichier hors-ligne ~5 Ko)
  const cuePlayer = useAudioPlayer(VERSE_CUE_ASSET);

  // Liste des sources HTTPS verset par verset pour la sourate et le récitateur choisis
  const playlistSources = useMemo(
    () => buildSurahAudioSources(selectedReciter, selectedSurah),
    [selectedReciter, selectedSurah]
  );

  // Lecteur natif de playlist (enchaînement fluide, arrière-plan & écran verrouillé)
  const playlist = useAudioPlaylist({
    sources: playlistSources,
    updateInterval: 400,
    loop: 'none',
  });
  const status = useAudioPlaylistStatus(playlist);

  // Configuration globale du mode audio (lecture arrière-plan + focus exclusif pour l'écran verrouillé)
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
          // Ignore si les contrôles écran verrouillé ne sont pas actifs sur cet appareil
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
      try {
        playlist.clearLockScreenControls();
      } catch {
        // Nettoyage silencieux lors d'un changement de sourate ou fermeture
      }
    };
  }, [playlist, selectedSurah, selectedReciter, cuePlayer]);

  async function ensureLockScreenEnabled(verseNum) {
    if (Platform.OS === 'android' && !notificationRequestedRef.current) {
      notificationRequestedRef.current = true;
      try {
        await requestNotificationPermissionsAsync();
      } catch {
        // Non bloquant : la lecture fonctionne même si la permission de notification est refusée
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
      // Non bloquant dans Expo Go si les contrôles verrouillés sont restreints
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

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {/* En-tête */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <Image source={APP_LOGO_ASSET} style={styles.brandLogo} />
          <Text style={styles.appTitle}>AyaFlow</Text>
        </View>
        <View style={[styles.statusBadge, isPlaying && styles.statusBadgePlaying]}>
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

      {/* Sélecteurs Sourate / Verset / Récitateur */}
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
          <Text style={styles.selectorAction}>Changer ▾</Text>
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

      {/* Carte du verset en cours */}
      <View style={styles.verseCard}>
        <View style={styles.verseCardHeader}>
          <Text style={styles.surahArabic}>{selectedSurah.nameArabic}</Text>
          <Text style={styles.verseCounter}>
            Verset {currentVerseNumber} / {selectedSurah.versesCount}
          </Text>
        </View>

        <ScrollView
          style={styles.verseScroll}
          contentContainerStyle={styles.verseScrollContent}
          showsVerticalScrollIndicator={false}
        >
          {loadingVerses ? (
            <ActivityIndicator size="small" color="#14533c" />
          ) : (
            <Text style={styles.verseArabic}>
              {currentVerseObj?.textUthmani || 'Texte indisponible hors connexion.'}
            </Text>
          )}
        </ScrollView>
      </View>

      {/* Grands contrôles de lecture (ergonomie mains-libres) */}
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

        <Pressable
          onPress={handleTogglePlay}
          style={({ pressed }) => [styles.playControl, pressed && styles.pressed]}
        >
          <Text style={styles.playControlIcon}>{isPlaying ? '⏸' : '▶'}</Text>
          <Text style={styles.playControlLabel}>{isPlaying ? 'Pause' : 'Lire'}</Text>
        </Pressable>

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

      {/* Signal au changement de verset */}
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
            placeholderTextColor="#7a8580"
            style={styles.searchInput}
          />

          {loadingSurahs ? (
            <ActivityIndicator size="large" color="#14533c" style={{ marginTop: 24 }} />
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
            <Text style={styles.modalTitle}>
              Verset — {selectedSurah.nameSimple}
            </Text>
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
                    <Text style={styles.listItemSub}>Audio verset par verset (HTTPS)</Text>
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
    backgroundColor: '#f3f5f3',
    paddingTop: TOP_INSET,
    paddingHorizontal: 16,
    paddingBottom: 18,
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
    gap: 10,
  },
  brandLogo: {
    width: 32,
    height: 32,
    borderRadius: 8,
  },
  appTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#103b2b',
  },
  statusBadge: {
    backgroundColor: '#e4eae6',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  statusBadgePlaying: {
    backgroundColor: '#d7efe3',
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#465850',
  },
  statusBadgeTextPlaying: {
    color: '#14533c',
  },
  errorBox: {
    backgroundColor: '#fdecec',
    borderColor: '#f2b8b5',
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
    color: '#8c1d18',
  },
  retryButton: {
    backgroundColor: '#8c1d18',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  retryButtonText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
  },
  selectorsCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e2e8e4',
    marginBottom: 12,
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
    fontSize: 11,
    fontWeight: '600',
    color: '#63736b',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 2,
  },
  selectorValue: {
    fontSize: 15,
    fontWeight: '600',
    color: '#18241e',
  },
  selectorAction: {
    fontSize: 13,
    fontWeight: '600',
    color: '#14533c',
  },
  divider: {
    height: 1,
    backgroundColor: '#ebf0ed',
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
    backgroundColor: '#ebf0ed',
  },
  verseCard: {
    flex: 1,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8e4',
    padding: 16,
    marginBottom: 14,
  },
  verseCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  surahArabic: {
    fontSize: 22,
    fontWeight: '700',
    color: '#14533c',
  },
  verseCounter: {
    fontSize: 13,
    fontWeight: '600',
    color: '#5a6b63',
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
    fontSize: 26,
    lineHeight: 46,
    textAlign: 'center',
    color: '#171f1b',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  secondaryControl: {
    flex: 1,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#d7e0db',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  secondaryControlIcon: {
    fontSize: 20,
    marginBottom: 2,
  },
  secondaryControlLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#1d332a',
  },
  playControl: {
    flex: 1.3,
    backgroundColor: '#14533c',
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
  },
  playControlIcon: {
    fontSize: 22,
    color: '#ffffff',
    marginBottom: 2,
  },
  playControlLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#ffffff',
  },
  controlDisabled: {
    opacity: 0.4,
  },
  cueCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e2e8e4',
    padding: 12,
  },
  cueHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cueTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#2d3d35',
  },
  testCueButton: {
    backgroundColor: '#ebf3ee',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  testCueButtonText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#14533c',
  },
  cueGrid: {
    flexDirection: 'row',
    gap: 6,
  },
  cuePill: {
    flex: 1,
    backgroundColor: '#f3f5f3',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  cuePillActive: {
    backgroundColor: '#e1f2ea',
    borderColor: '#14533c',
  },
  cuePillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4c5c54',
  },
  cuePillTextActive: {
    color: '#14533c',
  },
  pressed: {
    opacity: 0.78,
  },
  modalScreen: {
    flex: 1,
    backgroundColor: '#f3f5f3',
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
    fontSize: 19,
    fontWeight: '700',
    color: '#103b2b',
  },
  closeButton: {
    backgroundColor: '#e4eae6',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  closeButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#18241e',
  },
  searchInput: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#d7e0db',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    color: '#18241e',
    marginBottom: 12,
  },
  listItem: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 14,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#e6ece8',
  },
  listItemSelected: {
    borderColor: '#14533c',
    backgroundColor: '#ebf5f0',
  },
  listItemLeft: {
    flex: 1,
    marginRight: 12,
  },
  listItemTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#18241e',
  },
  listItemSub: {
    fontSize: 12,
    color: '#5f6f67',
    marginTop: 2,
  },
  listItemArabic: {
    fontSize: 20,
    fontWeight: '600',
    color: '#14533c',
  },
  verseGrid: {
    paddingBottom: 24,
  },
  verseChip: {
    flex: 1,
    margin: 4,
    backgroundColor: '#ffffff',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#e2e8e4',
  },
  verseChipSelected: {
    backgroundColor: '#14533c',
    borderColor: '#14533c',
  },
  verseChipText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#18241e',
  },
  verseChipTextSelected: {
    color: '#ffffff',
  },
});
