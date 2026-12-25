import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

// In-memory mocks for React Native / Expo native modules + Metro extensionless imports
const MOCK_ASYNC_STORAGE_URL = 'ayaflow-mock:///async-storage.mjs';
const MOCK_EXPO_FS_URL = 'ayaflow-mock:///expo-file-system.mjs';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@react-native-async-storage/async-storage') {
      return { shortCircuit: true, url: MOCK_ASYNC_STORAGE_URL };
    }
    if (specifier === 'expo-file-system') {
      return { shortCircuit: true, url: MOCK_EXPO_FS_URL };
    }
    if (specifier.startsWith('.') && !path.extname(specifier) && context.parentURL) {
      const candidate = path.resolve(
        path.dirname(fileURLToPath(context.parentURL)),
        `${specifier}.js`
      );
      if (fs.existsSync(candidate)) {
        return { shortCircuit: true, url: pathToFileURL(candidate).href };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === MOCK_ASYNC_STORAGE_URL) {
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          const store = new Map();
          export default {
            async getItem(key) { return store.has(key) ? store.get(key) : null; },
            async setItem(key, val) { store.set(key, String(val)); },
            async removeItem(key) { store.delete(key); },
            async clear() { store.clear(); },
          };
        `,
      };
    }
    if (url === MOCK_EXPO_FS_URL) {
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          const dirs = new Set(['file:///mock/document', 'file:///mock/cache']);
          const files = new Map(); // uri -> { size }
          let downloadHandler = async (url, targetFile) => {
            files.set(targetFile.uri, { size: 6144 });
          };
          let downloadCalls = [];

          export const Paths = {
            document: 'file:///mock/document',
            cache: 'file:///mock/cache',
          };

          function joinUri(parts) {
            return parts
              .map((p, idx) => {
                const s = typeof p === 'string' ? p : p.uri;
                return idx === 0 ? s.replace(/\\/+$/, '') : s.replace(/^\\/+|\\/+$/g, '');
              })
              .join('/');
          }

          export class Directory {
            constructor(...parts) {
              this.uri = joinUri(parts);
            }
            get exists() {
              return dirs.has(this.uri);
            }
            create() {
              dirs.add(this.uri);
            }
            delete() {
              dirs.delete(this.uri);
              for (const k of [...files.keys()]) {
                if (k.startsWith(this.uri + '/')) files.delete(k);
              }
            }
          }

          export class File {
            constructor(...parts) {
              this.uri = joinUri(parts);
            }
            get exists() {
              return files.has(this.uri);
            }
            get size() {
              return files.has(this.uri) ? files.get(this.uri).size : undefined;
            }
            delete() {
              files.delete(this.uri);
            }
            static async downloadFileAsync(url, targetFile, opts) {
              downloadCalls.push({ url, uri: targetFile.uri, opts });
              return await downloadHandler(url, targetFile, opts);
            }
          }

          export const __mockFs = {
            reset() {
              dirs.clear();
              dirs.add('file:///mock/document');
              dirs.add('file:///mock/cache');
              files.clear();
              downloadCalls = [];
              downloadHandler = async (_url, targetFile) => {
                files.set(targetFile.uri, { size: 6144 });
              };
            },
            setFile(uri, size) {
              files.set(uri, { size });
            },
            hasFile(uri) {
              return files.has(uri);
            },
            setDownloadHandler(fn) {
              downloadHandler = fn;
            },
            getDownloadCalls() {
              return downloadCalls;
            },
          };
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const asyncStorageMock = (await import('@react-native-async-storage/async-storage')).default;
const { __mockFs } = await import('expo-file-system');
const quranApi = await import('../src/api/quranApi.js');
const playlistBuilder = await import('../src/utils/playlistBuilder.js');
const keywordsModule = await import('../src/data/quranKeywords.js');
const appStorage = await import('../src/storage/appStorage.js');
const offlineManager = await import('../src/storage/offlineManager.js');
const withLockScreenReplay = require('../plugins/withLockScreenReplay.js');

const {
  ALLOWED_AUDIO_HOSTS,
  RECITERS,
  DEFAULT_SURAH,
  pad3,
  assertAllowedAudioUrl,
  cleanTranslationText,
  toFriendlyNetworkError,
  buildEveryAyahUrl,
  fetchSurahs,
  fetchSurahVerses,
  findActiveWordRange,
} = quranApi;

const {
  buildHifzPlaylist,
  findVerseEntryIndex,
  findPreviousVerseEntryIndex,
} = playlistBuilder;

const { KEYWORD_CATEGORIES, QURAN_KEYWORDS } = keywordsModule;

const {
  ALLOWED_PLAYBACK_RATES,
  ALLOWED_PROGRESS_STATES,
  DEFAULT_PREFERENCES,
  sanitizeSurahProgress,
  loadPreferences,
  savePreferences,
} = appStorage;

const { getOrCacheKeywordAudio } = offlineManager;
const { patchAudioControlsServiceSource } = withLockScreenReplay;

const SAMPLE_SURAH = {
  id: 1,
  nameSimple: 'Al-Fatihah',
  nameArabic: 'الفاتحة',
  nameFrench: "L'ouverture",
  versesCount: 7,
};

// Exact verse counts for every surah referenced in QURAN_KEYWORDS
const VERIFIED_SURAH_VERSE_COUNTS = {
  1: 7,
  2: 286,
  67: 30,
  87: 19,
  94: 8,
  102: 8,
  103: 3,
  110: 3,
  112: 4,
  114: 6,
};

const DOSARI = RECITERS[0];
const ALAFASY = RECITERS.find((r) => r.id === 'mishary-alafasy');

const MOCK_CUE_ASSET = 9001;
const MOCK_SILENCE_ASSETS = { 1: 9101, 2: 9102, 3: 9103 };

function withMockedFetch(handler, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.fetch = originalFetch;
    });
}

// ============================================================================
// 1. playlistBuilder.js — Core playback, Hifz repeat/pause/loop, cue, offline
// ============================================================================
describe('playlistBuilder.js — buildHifzPlaylist, findVerseEntryIndex & findPreviousVerseEntryIndex', () => {
  test('builds basic playlist for a full surah without repeat/pause/sound cue', () => {
    const entries = buildHifzPlaylist({
      surah: SAMPLE_SURAH,
      reciter: DOSARI,
      repeatCount: 1,
      pauseSeconds: 0,
      loopRange: { enabled: false, start: 1, end: 7 },
      embedSoundCue: false,
      cueAsset: MOCK_CUE_ASSET,
      silenceAssets: MOCK_SILENCE_ASSETS,
    });

    assert.equal(entries.length, 7);
    assert.ok(entries.every((e) => e.type === 'verse' && e.repeatIndex === 1));
    assert.deepEqual(
      entries.map((e) => e.verseNumber),
      [1, 2, 3, 4, 5, 6, 7]
    );
    assert.equal(
      entries[0].source.uri,
      'https://everyayah.com/data/Yasser_Ad-Dussary_128kbps/001001.mp3'
    );
    assert.equal(entries[0].source.name, 'Al-Fatihah — Verset 1/7');
  });

  test('does not embed cue tracks for embedSoundCue=false or vibrate/none cueModes', () => {
    for (const mode of ['vibrate_clear', 'vibrate_soft', 'none']) {
      const entries = buildHifzPlaylist({
        surah: SAMPLE_SURAH,
        reciter: DOSARI,
        embedSoundCue: false,
        cueMode: mode,
        cueAsset: MOCK_CUE_ASSET,
        silenceAssets: MOCK_SILENCE_ASSETS,
      });
      assert.equal(entries.filter((e) => e.type === 'cue').length, 0);
    }
  });

  test('embeds discreet sound cue between verses (and omits trailing cue when not looping)', () => {
    const entries = buildHifzPlaylist({
      surah: SAMPLE_SURAH,
      reciter: DOSARI,
      repeatCount: 1,
      pauseSeconds: 0,
      loopRange: { enabled: false, start: 1, end: 7 },
      embedSoundCue: true,
      cueAsset: MOCK_CUE_ASSET,
      silenceAssets: MOCK_SILENCE_ASSETS,
    });

    assert.equal(entries.length, 13);
    assert.equal(entries[0].type, 'verse');
    assert.equal(entries[1].type, 'cue');
    assert.equal(entries[1].verseNumber, 2);
    assert.equal(entries[1].repeatIndex, 1);
    assert.equal(entries[1].source, MOCK_CUE_ASSET);
    assert.equal(entries[entries.length - 1].type, 'verse');
    assert.equal(entries[entries.length - 1].verseNumber, 7);
  });

  test('embeds trailing cue wrapping to loop start when loopRange.enabled is true', () => {
    const entries = buildHifzPlaylist({
      surah: SAMPLE_SURAH,
      reciter: DOSARI,
      repeatCount: 1,
      pauseSeconds: 0,
      loopRange: { enabled: true, start: 2, end: 4 },
      embedSoundCue: true,
      cueAsset: MOCK_CUE_ASSET,
      silenceAssets: MOCK_SILENCE_ASSETS,
    });

    assert.equal(entries.length, 6);
    assert.deepEqual(
      entries.map((e) => `${e.type}:${e.verseNumber}`),
      ['verse:2', 'cue:3', 'verse:3', 'cue:4', 'verse:4', 'cue:2']
    );
  });

  test('inserts inter-verse silence pause tracks (1s, 2s, 3s) after every verse/repeat', () => {
    for (const sec of [1, 2, 3]) {
      const entries = buildHifzPlaylist({
        surah: { ...SAMPLE_SURAH, versesCount: 3 },
        reciter: DOSARI,
        repeatCount: 2,
        pauseSeconds: sec,
        embedSoundCue: false,
        silenceAssets: MOCK_SILENCE_ASSETS,
      });

      assert.equal(entries.length, 12);
      const pauses = entries.filter((e) => e.type === 'pause');
      assert.equal(pauses.length, 6);
      assert.ok(pauses.every((p) => p.pauseSeconds === sec && p.source === MOCK_SILENCE_ASSETS[sec]));
    }
  });

  test('combines repeat=2, pause=2s, embedSoundCue=true, and loopRange [2..3] in exact order', () => {
    const entries = buildHifzPlaylist({
      surah: SAMPLE_SURAH,
      reciter: DOSARI,
      repeatCount: 2,
      pauseSeconds: 2,
      loopRange: { enabled: true, start: 2, end: 3 },
      embedSoundCue: true,
      cueAsset: MOCK_CUE_ASSET,
      silenceAssets: MOCK_SILENCE_ASSETS,
    });

    assert.deepEqual(
      entries.map((e) => `${e.type}:v${e.verseNumber}:r${e.repeatIndex}`),
      [
        'verse:v2:r1',
        'pause:v2:r1',
        'cue:v2:r2',
        'verse:v2:r2',
        'pause:v2:r2',
        'cue:v3:r1',
        'verse:v3:r1',
        'pause:v3:r1',
        'cue:v3:r2',
        'verse:v3:r2',
        'pause:v3:r2',
        'cue:v2:r1',
      ]
    );
  });

  test('regression (Bug #5): duplicates single-verse loop when no pause/cue so trackChanged fires', () => {
    const duplicated = buildHifzPlaylist({
      surah: SAMPLE_SURAH,
      reciter: DOSARI,
      repeatCount: 1,
      pauseSeconds: 0,
      loopRange: { enabled: true, start: 5, end: 5 },
      embedSoundCue: false,
      cueAsset: MOCK_CUE_ASSET,
      silenceAssets: MOCK_SILENCE_ASSETS,
    });
    assert.equal(duplicated.length, 2);
    assert.deepEqual(
      duplicated.map((e) => `${e.type}:${e.verseNumber}`),
      ['verse:5', 'verse:5']
    );
    assert.notEqual(duplicated[0], duplicated[1]);

    const withCue = buildHifzPlaylist({
      surah: SAMPLE_SURAH,
      reciter: DOSARI,
      repeatCount: 1,
      pauseSeconds: 0,
      loopRange: { enabled: true, start: 5, end: 5 },
      embedSoundCue: true,
      cueAsset: MOCK_CUE_ASSET,
      silenceAssets: MOCK_SILENCE_ASSETS,
    });
    assert.deepEqual(
      withCue.map((e) => `${e.type}:${e.verseNumber}`),
      ['verse:5', 'cue:5']
    );

    const withPause = buildHifzPlaylist({
      surah: SAMPLE_SURAH,
      reciter: DOSARI,
      repeatCount: 1,
      pauseSeconds: 2,
      loopRange: { enabled: true, start: 5, end: 5 },
      embedSoundCue: false,
      silenceAssets: MOCK_SILENCE_ASSETS,
    });
    assert.deepEqual(
      withPause.map((e) => `${e.type}:${e.verseNumber}`),
      ['verse:5', 'pause:5']
    );

    const noLoop = buildHifzPlaylist({
      surah: { ...SAMPLE_SURAH, versesCount: 1 },
      reciter: DOSARI,
      loopRange: { enabled: false, start: 1, end: 1 },
    });
    assert.equal(noLoop.length, 1);
  });

  test('prioritizes local offline URI over verseData.audioUrl and EveryAyah fallback', () => {
    const verses = Array.from({ length: 7 }, (_, i) => ({
      verseNumber: i + 1,
      audioUrl: `https://verses.quran.com/Alafasy/mp3/00100${i + 1}.mp3`,
    }));

    const entries = buildHifzPlaylist({
      surah: SAMPLE_SURAH,
      reciter: ALAFASY,
      verses,
      hasMatchingVerses: true,
      getLocalUri: (_reciterId, _surahId, v) =>
        v === 1
          ? 'file:///data/user/0/com.ayaflow.app/files/ayaflow-offline/mishary-alafasy/1/001001.mp3'
          : null,
    });

    assert.equal(
      entries[0].source.uri,
      'file:///data/user/0/com.ayaflow.app/files/ayaflow-offline/mishary-alafasy/1/001001.mp3'
    );
    assert.equal(entries[1].source.uri, 'https://verses.quran.com/Alafasy/mp3/001002.mp3');
  });

  test('ignores mismatched verses array when hasMatchingVerses is false', () => {
    const staleVerses = [{ verseNumber: 1, audioUrl: 'https://verses.quran.com/stale/002001.mp3' }];
    const entries = buildHifzPlaylist({
      surah: SAMPLE_SURAH,
      reciter: ALAFASY,
      verses: staleVerses,
      hasMatchingVerses: false,
    });
    assert.equal(
      entries[0].source.uri,
      'https://everyayah.com/data/Alafasy_128kbps/001001.mp3'
    );
  });

  test('handles invalid/boundary inputs safely without throwing', () => {
    assert.deepEqual(buildHifzPlaylist({ surah: null, reciter: DOSARI }), []);
    assert.deepEqual(buildHifzPlaylist({ surah: SAMPLE_SURAH, reciter: null }), []);
    assert.deepEqual(
      buildHifzPlaylist({ surah: { ...SAMPLE_SURAH, versesCount: 0 }, reciter: DOSARI }),
      []
    );

    const clamped = buildHifzPlaylist({
      surah: SAMPLE_SURAH,
      reciter: DOSARI,
      repeatCount: -3,
      pauseSeconds: 99,
      loopRange: { enabled: true, start: 6, end: 2 },
      silenceAssets: MOCK_SILENCE_ASSETS,
    });
    assert.equal(clamped.length, 2);
    assert.equal(clamped[0].verseNumber, 6);
    assert.equal(clamped[0].repeatIndex, 1);
  });

  test('findVerseEntryIndex locates exact verse/repeat and skips pause/cue entries', () => {
    const entries = buildHifzPlaylist({
      surah: SAMPLE_SURAH,
      reciter: DOSARI,
      repeatCount: 2,
      pauseSeconds: 1,
      embedSoundCue: true,
      cueAsset: MOCK_CUE_ASSET,
      silenceAssets: MOCK_SILENCE_ASSETS,
    });

    assert.equal(findVerseEntryIndex(entries, 1, 1), 0);
    assert.equal(findVerseEntryIndex(entries, 1, 2), 3);
    assert.equal(findVerseEntryIndex(entries, 2, 1), 6);
    assert.equal(findVerseEntryIndex(entries, 2, 99), 6);
    assert.equal(findVerseEntryIndex(entries, 99, 1), -1);
    assert.equal(findVerseEntryIndex([], 1, 1), -1);
    assert.equal(findVerseEntryIndex(null, 1, 1), -1);
  });

  test('regression (Bug #4): findPreviousVerseEntryIndex skips over cue and pause tracks', () => {
    const entries = buildHifzPlaylist({
      surah: { ...SAMPLE_SURAH, versesCount: 3 },
      reciter: DOSARI,
      repeatCount: 1,
      pauseSeconds: 2,
      embedSoundCue: true,
      cueAsset: MOCK_CUE_ASSET,
      silenceAssets: MOCK_SILENCE_ASSETS,
    });
    assert.equal(findPreviousVerseEntryIndex(entries, 2), 0);
    assert.equal(findPreviousVerseEntryIndex(entries, 1), 0);
    assert.equal(findPreviousVerseEntryIndex(entries, 5), 3);
    assert.equal(findPreviousVerseEntryIndex(entries, 4), 3);
    assert.equal(findPreviousVerseEntryIndex(entries, 0), -1);
    assert.equal(findPreviousVerseEntryIndex([], 2), -1);
    assert.equal(findPreviousVerseEntryIndex(null, 2), -1);
  });
});

// ============================================================================
// 2. quranApi.js — Reciters, URL allowlist, translation, friendly errors, sync
// ============================================================================
describe('quranApi.js — reciters, URLs, security allowlist, translation, errors, and word sync', () => {
  test('reciters list has 7 entries, Yasser Al-Dosari default, and 5 verified word-sync reciters', () => {
    assert.equal(RECITERS.length, 7);
    assert.equal(RECITERS[0].id, 'yasser-al-dosari');
    assert.equal(RECITERS[0].quranComId, null);
    assert.equal(RECITERS[0].hasWordSync, false);

    const synced = RECITERS.filter((r) => r.hasWordSync);
    assert.equal(synced.length, 5);
    assert.ok(synced.every((r) => Number.isInteger(r.quranComId) && r.quranComId > 0));

    assert.equal(new Set(RECITERS.map((r) => r.id)).size, 7);
    assert.equal(new Set(RECITERS.map((r) => r.folder)).size, 7);
    assert.equal(DEFAULT_SURAH.id, 1);
    assert.equal(DEFAULT_SURAH.versesCount, 7);
    assert.equal(ALLOWED_AUDIO_HOSTS.size, 4);
  });

  test('assertAllowedAudioUrl enforces HTTPS + allowlist & handles uppercase schemes', () => {
    assert.equal(
      assertAllowedAudioUrl('Alafasy/mp3/001001.mp3'),
      'https://verses.quran.com/Alafasy/mp3/001001.mp3'
    );
    assert.equal(
      assertAllowedAudioUrl('//mirrors.quranicaudio.com/everyayah/Alafasy_128kbps/001001.mp3'),
      'https://mirrors.quranicaudio.com/everyayah/Alafasy_128kbps/001001.mp3'
    );
    assert.equal(
      assertAllowedAudioUrl('HTTPS://EVERYAYAH.COM/data/Alafasy_128kbps/001001.mp3'),
      'https://everyayah.com/data/Alafasy_128kbps/001001.mp3'
    );
    assert.equal(
      assertAllowedAudioUrl('https://audio.qurancdn.com/wbw/103_002_001.mp3'),
      'https://audio.qurancdn.com/wbw/103_002_001.mp3'
    );

    assert.equal(assertAllowedAudioUrl(''), null);
    assert.equal(assertAllowedAudioUrl('   '), null);
    assert.equal(assertAllowedAudioUrl(null), null);
    assert.equal(assertAllowedAudioUrl('http://everyayah.com/data/a.mp3'), null);
    assert.equal(assertAllowedAudioUrl('HTTP://everyayah.com/data/a.mp3'), null);
    assert.equal(assertAllowedAudioUrl('ftp://everyayah.com/data/a.mp3'), null);
    assert.equal(assertAllowedAudioUrl('https://evil.com/a.mp3'), null);
    assert.equal(assertAllowedAudioUrl('https://everyayah.com.evil.com/a.mp3'), null);
    assert.equal(assertAllowedAudioUrl('https://everyayah.com@evil.com/a.mp3'), null);
  });

  test('cleanTranslationText strips footnotes/HTML and decodes French entities', () => {
    assert.equal(cleanTranslationText(null), '');
    assert.equal(
      cleanTranslationText(
        '&laquo;&nbsp;Au nom d&#8217;Allah<sup foot_note=42>1</sup>, le &quot;Clément&quot; &amp; <em>Miséricordieux</em>&#39;&nbsp;&raquo;'
      ),
      '« Au nom d’Allah, le "Clément" & Miséricordieux\' »'
    );
  });

  test('toFriendlyNetworkError translates technical JS & Android errors without leaking URLs', () => {
    for (const rawMsg of [
      'fetch failed',
      'TypeError: Network request failed',
      'Failed to fetch',
      'getaddrinfo ENOTFOUND api.quran.com',
      'connect ECONNREFUSED 1.2.3.4:443',
      'Failed to download https://everyayah.com/data/Yasser_Ad-Dussary_128kbps/001001.mp3: Unable to resolve host "everyayah.com": No address associated with hostname',
      'java.net.SocketTimeoutException: timeout on https://verses.quran.com/a.mp3',
    ]) {
      const friendly = toFriendlyNetworkError(new Error(rawMsg));
      assert.match(friendly, /Pas de connexion Internet/i);
      assert.ok(!friendly.includes('https://'), `leaked URL: ${friendly}`);
      assert.ok(!friendly.includes('everyayah.com'), `leaked host: ${friendly}`);
      assert.ok(!friendly.includes('Unable to resolve'), `leaked raw error: ${friendly}`);
    }

    const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    assert.match(toFriendlyNetworkError(abortErr), /Pas de connexion Internet/i);

    const secMsg = 'Connexion refusée : seule une adresse HTTPS est autorisée.';
    assert.equal(toFriendlyNetworkError(new Error(secMsg)), secMsg);

    const unavailMsg =
      'Le service du Coran est momentanément indisponible. Réessaie dans quelques instants.';
    assert.equal(toFriendlyNetworkError(new Error(unavailMsg)), unavailMsg);

    const customFallback = 'Fallback personnalisé propre.';
    assert.equal(
      toFriendlyNetworkError(new Error('Unexpected token < in JSON at position 0'), customFallback),
      customFallback
    );
  });

  test('pad3 and buildEveryAyahUrl validate inputs strictly and emit HTTPS URLs', () => {
    assert.equal(pad3(1), '001');
    assert.equal(pad3(18), '018');
    assert.equal(pad3(114), '114');

    const url = buildEveryAyahUrl(DOSARI, 18, 110);
    assert.equal(url, 'https://everyayah.com/data/Yasser_Ad-Dussary_128kbps/018110.mp3');
    assert.ok(url.startsWith('https://'));

    assert.throws(() => buildEveryAyahUrl({ id: 'evil-reciter' }, 1, 1), /Récitateur/);
    assert.throws(() => buildEveryAyahUrl(null, 1, 1), /Récitateur/);
    assert.throws(() => buildEveryAyahUrl(DOSARI, 0, 1), /sourate/);
    assert.throws(() => buildEveryAyahUrl(DOSARI, 115, 1), /sourate/);
    assert.throws(() => buildEveryAyahUrl(DOSARI, 1.5, 1), /sourate/);
    assert.throws(() => buildEveryAyahUrl(DOSARI, 1, 0), /verset/);
    assert.throws(() => buildEveryAyahUrl(DOSARI, 1, 287), /verset/);
  });

  test('fetchSurahs parses valid chapters and surfaces friendly French error on HTTP 503', async () => {
    await withMockedFetch(
      async (url) => {
        assert.ok(url.startsWith('https://api.quran.com/api/v4/chapters'));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            chapters: [
              {
                id: 1,
                name_simple: 'Al-Fatihah',
                name_arabic: 'الفاتحة',
                translated_name: { name: "L'ouverture" },
                verses_count: 7,
              },
              { id: 999, name_simple: 'Invalid', verses_count: 1 },
            ],
          }),
        };
      },
      async () => {
        const list = await fetchSurahs();
        assert.equal(list.length, 1);
        assert.deepEqual(list[0], DEFAULT_SURAH);
      }
    );

    await withMockedFetch(
      async () => ({ ok: false, status: 503, json: async () => ({}) }),
      async () => {
        await assert.rejects(() => fetchSurahs(), /momentanément indisponible/);
      }
    );
  });

  test('fetchSurahVerses enforces CDN allowlist, HTTPS-only, translation cleaning, and verified segments', async () => {
    const mockApiResponse = {
      verses: [
        {
          verse_key: '1:1',
          words: [
            { char_type_name: 'word', text_uthmani: 'بِسْمِ' },
            { char_type_name: 'word', text_uthmani: 'ٱللَّهِ' },
            { char_type_name: 'end', text_uthmani: '١' },
          ],
          translations: [
            {
              text: 'Au nom d&#39;Allah<sup foot_note=123>1</sup>, le &quot;Clément&quot; &amp; <i>Miséricordieux</i>.',
            },
          ],
          audio: {
            url: 'Alafasy/mp3/001001.mp3',
            segments: [
              [0, 1, 0, 500],
              [1, 2, 500, 1200],
              [5, 6, 1200, 1500],
              [1, 1, 100, 200],
              [0, 1, 500, 400],
            ],
          },
        },
        {
          verse_key: '1:2',
          words: [{ char_type_name: 'word', text_uthmani: 'ٱلْحَمْدُ' }],
          translations: [{ text: 'Louange à Allah' }],
          audio: {
            url: 'https://evil.example.com/001002.mp3',
            segments: [[0, 1, 0, 800]],
          },
        },
        {
          verse_key: '1:3',
          words: [{ char_type_name: 'word', text_uthmani: 'ٱلرَّحْمَـٰنِ' }],
          translations: [{ text: 'Le Tout Miséricordieux' }],
          audio: {
            url: 'http://everyayah.com/data/Alafasy_128kbps/001003.mp3',
            segments: [[0, 1, 0, 700]],
          },
        },
        {
          verse_key: '1:4',
          words: [{ char_type_name: 'word', text_uthmani: 'مَـٰلِكِ' }],
          translations: [{ text: 'Maître du Jour de la rétribution' }],
          audio: {
            url: '//mirrors.quranicaudio.com/everyayah/Alafasy_128kbps/001004.mp3',
            segments: [[0, 99, 100, 900]],
          },
        },
        {
          verse_key: '1:5',
          words: [{ char_type_name: 'word', text_uthmani: 'إِيَّاكَ' }],
          translations: [{ text: "C'est Toi que nous adorons" }],
          audio: {
            url: 'https://everyayah.com@evil.com/001005.mp3',
            segments: [[0, 1, 0, 500]],
          },
        },
      ],
    };

    await withMockedFetch(
      async () => ({ ok: true, status: 200, json: async () => mockApiResponse }),
      async () => {
        const verses = await fetchSurahVerses(1, ALAFASY);
        assert.equal(verses.length, 5);
        assert.equal(verses[0].audioUrl, 'https://verses.quran.com/Alafasy/mp3/001001.mp3');
        assert.equal(verses[0].endSymbol, '١');
        assert.equal(verses[0].translationFr, 'Au nom d\'Allah, le "Clément" & Miséricordieux.');
        assert.deepEqual(verses[0].segments, [
          { startWord: 0, endWord: 1, startMs: 0, endMs: 500 },
          { startWord: 1, endWord: 2, startMs: 500, endMs: 1200 },
        ]);
        assert.equal(verses[1].segments, null);
        assert.equal(verses[2].segments, null);
        assert.equal(
          verses[3].audioUrl,
          'https://mirrors.quranicaudio.com/everyayah/Alafasy_128kbps/001004.mp3'
        );
        assert.deepEqual(verses[3].segments, [
          { startWord: 0, endWord: 1, startMs: 100, endMs: 900 },
        ]);
        assert.equal(verses[4].segments, null);
      }
    );
  });

  test('fetchSurahVerses never produces segments for reciters without hasWordSync', async () => {
    await withMockedFetch(
      async (url) => {
        assert.ok(!url.includes('&audio='));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            verses: [
              {
                verse_key: '1:1',
                words: [{ char_type_name: 'word', text_uthmani: 'بِسْمِ' }],
                translations: [{ text: 'Au nom...' }],
                audio: { url: 'Alafasy/mp3/001001.mp3', segments: [[0, 1, 0, 500]] },
              },
            ],
          }),
        };
      },
      async () => {
        const verses = await fetchSurahVerses(1, DOSARI);
        assert.equal(verses[0].segments, null);
      }
    );
  });

  test('findActiveWordRange handles exact times, boundaries, gaps, and edge inputs', () => {
    const segments = [
      { startWord: 0, endWord: 1, startMs: 100, endMs: 500 },
      { startWord: 1, endWord: 3, startMs: 600, endMs: 1400 },
    ];

    assert.equal(findActiveWordRange(null, 0.2), null);
    assert.equal(findActiveWordRange([], 0.2), null);
    assert.equal(findActiveWordRange(segments, 0.05), null);
    assert.deepEqual(findActiveWordRange(segments, 0.1), { startWord: 0, endWord: 1 });
    assert.deepEqual(findActiveWordRange(segments, 0.35), { startWord: 0, endWord: 1 });
    assert.deepEqual(findActiveWordRange(segments, 0.5), { startWord: 0, endWord: 1 });
    assert.equal(findActiveWordRange(segments, 0.55), null);
    assert.deepEqual(findActiveWordRange(segments, 0.6), { startWord: 1, endWord: 3 });
    assert.deepEqual(findActiveWordRange(segments, 1.4), { startWord: 1, endWord: 3 });
    assert.equal(findActiveWordRange(segments, 1.5), null);
    assert.equal(findActiveWordRange(segments, -1), null);
  });
});

// ============================================================================
// 3. quranKeywords.js — 80/20 Glossary integrity, categories, fixed URLs & bounds
// ============================================================================
describe('quranKeywords.js — 80/20 Glossary data integrity & security', () => {
  test('contains 28 unique keywords covering all 3 categories with valid metadata', () => {
    assert.equal(QURAN_KEYWORDS.length, 28);
    assert.deepEqual(
      KEYWORD_CATEGORIES.map((c) => c.id),
      ['all', 'liaisons', 'faux_amis', 'reperes']
    );

    const validCategories = new Set(['liaisons', 'faux_amis', 'reperes']);
    const seenIds = new Set();
    const counts = { liaisons: 0, faux_amis: 0, reperes: 0 };

    for (const kw of QURAN_KEYWORDS) {
      assert.ok(typeof kw.id === 'string' && /^[a-z0-9-]+$/i.test(kw.id));
      assert.ok(!seenIds.has(kw.id), `duplicate keyword id: ${kw.id}`);
      seenIds.add(kw.id);

      assert.ok(validCategories.has(kw.category), `invalid category on ${kw.id}: ${kw.category}`);
      counts[kw.category] += 1;

      assert.ok(typeof kw.arabic === 'string' && kw.arabic.trim().length > 0);
      assert.ok(typeof kw.phonetic === 'string' && kw.phonetic.trim().length > 0);
      assert.ok(typeof kw.meaningFr === 'string' && kw.meaningFr.trim().length > 0);
      assert.ok(typeof kw.bridgeTip === 'string' && kw.bridgeTip.trim().length > 0);
    }

    assert.ok(counts.liaisons > 0 && counts.faux_amis > 0 && counts.reperes > 0);
  });

  test('every keyword audioUrl passes assertAllowedAudioUrl and matches surah/verse bounds (including 6 fixed words)', () => {
    const expectedFixes = {
      bayna: 'https://audio.qurancdn.com/wbw/002_255_029.mp3',
      muflihun: 'https://audio.qurancdn.com/wbw/002_005_008.mp3',
      shay: 'https://audio.qurancdn.com/wbw/067_001_008.mp3',
      huda: 'https://audio.qurancdn.com/wbw/002_002_006.mp3',
      yalamu: 'https://audio.qurancdn.com/wbw/002_255_027.mp3',
      khalidun: 'https://audio.qurancdn.com/wbw/002_025_034.mp3',
    };

    for (const kw of QURAN_KEYWORDS) {
      if (expectedFixes[kw.id]) {
        assert.equal(kw.audioUrl, expectedFixes[kw.id], `fixed URL mismatch on ${kw.id}`);
      }

      assert.ok(
        Number.isInteger(kw.surahId) && kw.surahId >= 1 && kw.surahId <= 114,
        `invalid surahId on ${kw.id}: ${kw.surahId}`
      );
      const maxVerses = VERIFIED_SURAH_VERSE_COUNTS[kw.surahId];
      assert.ok(maxVerses, `missing reference verse count for surah ${kw.surahId}`);
      assert.ok(
        Number.isInteger(kw.verseNumber) && kw.verseNumber >= 1 && kw.verseNumber <= maxVerses,
        `verseNumber out of range on ${kw.id}: ${kw.surahId}:${kw.verseNumber} (max ${maxVerses})`
      );

      const safeUrl = assertAllowedAudioUrl(kw.audioUrl);
      assert.ok(safeUrl, `audioUrl failed allowlist on ${kw.id}: ${kw.audioUrl}`);
      assert.ok(safeUrl.startsWith('https://audio.qurancdn.com/wbw/'));

      const match = safeUrl.match(/\/wbw\/(\d{3})_(\d{3})_(\d{3})\.mp3$/);
      assert.ok(match, `unexpected wbw audio path on ${kw.id}: ${safeUrl}`);
      assert.equal(Number(match[1]), kw.surahId, `URL surah mismatch on ${kw.id}`);
      assert.equal(Number(match[2]), kw.verseNumber, `URL verse mismatch on ${kw.id}`);
      assert.ok(Number(match[3]) >= 1, `URL word index invalid on ${kw.id}`);
    }
  });
});

// ============================================================================
// 4. offlineManager.js — getOrCacheKeywordAudio cache, validation & cleanup
// ============================================================================
describe('offlineManager.js — getOrCacheKeywordAudio', () => {
  test('validates keywordId strictly (blocks traversal/injection) and enforces audio URL allowlist', async () => {
    __mockFs.reset();

    for (const badId of ['', '../evil', 'a/b', 'word with spaces', 'inna.mp3', null, 123]) {
      await assert.rejects(
        () => getOrCacheKeywordAudio(badId, 'https://audio.qurancdn.com/wbw/103_002_001.mp3'),
        /Identifiant de mot invalide/
      );
    }

    for (const badUrl of [
      'http://audio.qurancdn.com/wbw/103_002_001.mp3',
      'https://evil.com/wbw/103_002_001.mp3',
      '',
      null,
    ]) {
      await assert.rejects(
        () => getOrCacheKeywordAudio('inna', badUrl),
        /Source audio non autorisée/
      );
    }

    assert.equal(__mockFs.getDownloadCalls().length, 0);
  });

  test('caches keyword MP3 in Paths.cache/ayaflow-wbw on miss and reuses local file on hit', async () => {
    __mockFs.reset();
    const url = 'https://audio.qurancdn.com/wbw/103_002_001.mp3';

    const uri1 = await getOrCacheKeywordAudio('inna', url);
    assert.equal(uri1, 'file:///mock/cache/ayaflow-wbw/inna-103_002_001.mp3');
    assert.equal(__mockFs.getDownloadCalls().length, 1);
    assert.equal(__mockFs.getDownloadCalls()[0].url, url);

    // Changing the URL stem invalidates stale cache cleanly
    const uriUpdated = await getOrCacheKeywordAudio(
      'inna',
      'https://audio.qurancdn.com/wbw/108_001_001.mp3'
    );
    assert.equal(uriUpdated, 'file:///mock/cache/ayaflow-wbw/inna-108_001_001.mp3');
    assert.equal(__mockFs.getDownloadCalls().length, 2);

    // Second call on original URL must hit cache without downloading again
    const uri2 = await getOrCacheKeywordAudio('inna', url);
    assert.equal(uri2, uri1);
    assert.equal(__mockFs.getDownloadCalls().length, 2);

    // 0-byte corrupted cache entry triggers a fresh download
    __mockFs.setFile(uri1, 0);
    const uri3 = await getOrCacheKeywordAudio('inna', url);
    assert.equal(uri3, uri1);
    assert.equal(__mockFs.getDownloadCalls().length, 3);
  });

  test('deletes partial/empty files on failure and wraps errors in clean French', async () => {
    __mockFs.reset();
    const url = 'https://audio.qurancdn.com/wbw/103_002_001.mp3';
    const targetUri = 'file:///mock/cache/ayaflow-wbw/inna-103_002_001.mp3';

    // Network failure leaves a partial file -> must delete and throw friendly error without URL leak
    __mockFs.setDownloadHandler(async (_u, targetFile) => {
      __mockFs.setFile(targetFile.uri, 128);
      throw new Error(
        `Failed to download ${url}: Unable to resolve host "audio.qurancdn.com"`
      );
    });
    await assert.rejects(
      () => getOrCacheKeywordAudio('inna', url),
      (err) => {
        assert.match(err.message, /Pas de connexion Internet/i);
        assert.ok(!err.message.includes('audio.qurancdn.com'));
        assert.ok(!err.message.includes('https://'));
        return true;
      }
    );
    assert.equal(__mockFs.hasFile(targetUri), false, 'partial file must be cleaned up');

    // Download completes with 0-byte empty file -> must delete and throw friendly fallback
    __mockFs.setDownloadHandler(async (_u, targetFile) => {
      __mockFs.setFile(targetFile.uri, 0);
    });
    await assert.rejects(
      () => getOrCacheKeywordAudio('inna', url),
      /Connexion Internet requise/
    );
    assert.equal(__mockFs.hasFile(targetUri), false, '0-byte file must be cleaned up');
  });

  test('deduplicates concurrent rapid double-taps on the same uncached keyword', async () => {
    __mockFs.reset();
    const url = 'https://audio.qurancdn.com/wbw/103_002_001.mp3';
    __mockFs.setDownloadHandler(async (_u, targetFile) => {
      await new Promise((r) => setTimeout(r, 25));
      __mockFs.setFile(targetFile.uri, 6144);
    });

    const [u1, u2] = await Promise.all([
      getOrCacheKeywordAudio('inna', url),
      getOrCacheKeywordAudio('inna', url),
    ]);
    assert.equal(u1, 'file:///mock/cache/ayaflow-wbw/inna-103_002_001.mp3');
    assert.equal(u2, u1);
    assert.equal(__mockFs.getDownloadCalls().length, 1);
  });
});

// ============================================================================
// 5. plugins/withLockScreenReplay.js — Expo Config Plugin Kotlin patch (Media3 1.9.1)
// ============================================================================
describe('plugins/withLockScreenReplay.js — AudioControlsService.kt Media3 1.9.1 patch', () => {
  const realKtPath = path.join(
    APP_ROOT,
    'node_modules',
    'expo-audio',
    'android',
    'src',
    'main',
    'java',
    'expo',
    'modules',
    'audio',
    'service',
    'AudioControlsService.kt'
  );

  test('patches REAL expo-audio AudioControlsService.kt cleanly (LF & CRLF), is idempotent, and keeps balanced braces/parens', () => {
    assert.ok(fs.existsSync(realKtPath), 'expo-audio AudioControlsService.kt must exist');
    const original = fs.readFileSync(realKtPath, 'utf8');

    const patched = patchAudioControlsServiceSource(original);
    assert.notEqual(patched, original);
    assert.ok(patched.includes('// AyaFlow: Media3 1.9.1 4-button lock screen'));

    // Idempotent on second run
    const patchedTwice = patchAudioControlsServiceSource(patched);
    assert.equal(patchedTwice, patched);

    // Resilient to Windows CRLF line endings
    const crlfOriginal = original.replace(/\n/g, '\r\n');
    const patchedFromCrlf = patchAudioControlsServiceSource(crlfOriginal);
    assert.equal(patchedFromCrlf, patched);

    // Balanced braces & parentheses across the entire Kotlin source (ignoring string literals)
    let braces = 0;
    let parens = 0;
    let inString = false;
    let prev = '';
    for (const ch of patched) {
      if (ch === '"' && prev !== '\\') inString = !inString;
      if (!inString) {
        if (ch === '{') braces += 1;
        else if (ch === '}') braces -= 1;
        else if (ch === '(') parens += 1;
        else if (ch === ')') parens -= 1;
      }
      prev = ch;
    }
    assert.equal(braces, 0, `unbalanced curly braces in patched Kotlin: ${braces}`);
    assert.equal(parens, 0, `unbalanced parentheses in patched Kotlin: ${parens}`);
  });

  test('buildNotification() sets VISIBILITY_PUBLIC, adds all 4 actions on all APIs, and caps compactViewIndices to <= 3', () => {
    const original = fs.readFileSync(realKtPath, 'utf8');
    const patched = patchAudioControlsServiceSource(original);

    const start = patched.indexOf('private fun buildNotification()');
    const end = patched.indexOf('private fun skipBackIcon', start);
    assert.ok(start > 0 && end > start);
    const fnBody = patched.slice(start, end);

    assert.ok(fnBody.includes('.setVisibility(NotificationCompat.VISIBILITY_PUBLIC)'));
    assert.ok(
      !fnBody.includes('Build.VERSION.SDK_INT <= Build.VERSION_CODES.S_V2'),
      'buildNotification should build actions on all Android API levels'
    );
    assert.ok(fnBody.includes('"Recommencer le verset"'));
    assert.ok(fnBody.includes('if (hasPrev && currentOptions?.showSeekBackward == true)'));
    assert.ok(
      fnBody.includes('style.setShowActionsInCompactView(*compactViewIndices.take(3).toIntArray())'),
      'compactViewIndices MUST be capped to 3 actions'
    );
  });

  test('updateSessionCustomLayout() uses SLOT_FORWARD_SECONDARY + SLOT_OVERFLOW and removes deprecated setCustomLayout', () => {
    const original = fs.readFileSync(realKtPath, 'utf8');
    const patched = patchAudioControlsServiceSource(original);

    const start = patched.indexOf('private fun updateSessionCustomLayout');
    const end = patched.indexOf('private fun postOrStartForegroundNotification', start);
    assert.ok(start > 0 && end > start);
    const fnBody = patched.slice(start, end);

    assert.ok(
      !patched.includes('setCustomLayout('),
      'deprecated session.setCustomLayout() must not remain in patched AudioControlsService.kt'
    );
    assert.ok(fnBody.includes('if (hasPrev && hasNext && currentOptions?.showSeekBackward == true)'));
    assert.ok(fnBody.includes('.setDisplayName("Recommencer le verset")'));
    assert.ok(
      fnBody.includes('.setSlots(CommandButton.SLOT_FORWARD_SECONDARY, CommandButton.SLOT_OVERFLOW)')
    );
    assert.ok(fnBody.includes('session.setMediaButtonPreferences(mediaButtons)'));
  });

  test('resolveSessionPlayer() routes seekToPrevious*/seekToNext* to playable and exposes native commands', () => {
    const original = fs.readFileSync(realKtPath, 'utf8');
    const patched = patchAudioControlsServiceSource(original);

    const start = patched.indexOf('private fun resolveSessionPlayer');
    const end = patched.indexOf('private fun setActivePlayableInternal', start);
    assert.ok(start > 0 && end > start);
    const fnBody = patched.slice(start, end);

    assert.ok(fnBody.includes('override fun seekToPrevious()'));
    assert.ok(fnBody.includes('override fun seekToPreviousMediaItem()'));
    assert.ok(fnBody.includes('override fun seekToNext()'));
    assert.ok(fnBody.includes('override fun seekToNextMediaItem()'));
    assert.ok(fnBody.includes('playable.previousTrack()'));
    assert.ok(fnBody.includes('playable.nextTrack()'));
    assert.ok(fnBody.includes('commands.add(Player.COMMAND_SEEK_TO_PREVIOUS)'));
    assert.ok(fnBody.includes('commands.add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)'));
    assert.ok(fnBody.includes('commands.add(Player.COMMAND_SEEK_TO_NEXT)'));
    assert.ok(fnBody.includes('commands.add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)'));
  });

  test('resolveSessionPlayer() ForwardingPlayer overrides isCommandAvailable() to stay consistent with getAvailableCommands()', () => {
    const original = fs.readFileSync(realKtPath, 'utf8');
    const patched = patchAudioControlsServiceSource(original);

    const start = patched.indexOf('private fun resolveSessionPlayer');
    const end = patched.indexOf('private fun setActivePlayableInternal', start);
    const fnBody = patched.slice(start, end);

    assert.ok(
      fnBody.includes('override fun isCommandAvailable('),
      'ForwardingPlayer.isCommandAvailable() delegates to wrapped ExoPlayer unless overridden; Media3 PlayerWrapper checks isCommandAvailable() when building PlaybackState.actions'
    );
  });

  test('throws explicit error when upstream AudioControlsService.kt anchors are missing', () => {
    assert.throws(
      () => patchAudioControlsServiceSource('class AudioControlsService {}'),
      /withLockScreenReplay: impossible de trouver/
    );
  });
});

// ============================================================================
// 6. appStorage.js — Playback rates & discreet surah memorization tracking
// ============================================================================
describe('appStorage.js — ALLOWED_PLAYBACK_RATES, sanitizeSurahProgress & preferences persistence', () => {
  test('ALLOWED_PLAYBACK_RATES and ALLOWED_PROGRESS_STATES match expected values', () => {
    assert.deepEqual(ALLOWED_PLAYBACK_RATES, [0.75, 1.0, 1.25, 1.5]);
    assert.equal(DEFAULT_PREFERENCES.playbackRate, 1.0);
    assert.deepEqual(DEFAULT_PREFERENCES.surahProgress, {});
    assert.ok(ALLOWED_PROGRESS_STATES.has('learning'));
    assert.ok(ALLOWED_PROGRESS_STATES.has('memorized'));
    assert.equal(ALLOWED_PROGRESS_STATES.size, 2);
  });

  test('sanitizeSurahProgress strips invalid keys, out-of-range surahs, and unknown statuses', () => {
    assert.deepEqual(sanitizeSurahProgress(null), {});
    assert.deepEqual(sanitizeSurahProgress(undefined), {});
    assert.deepEqual(sanitizeSurahProgress([]), {});
    assert.deepEqual(sanitizeSurahProgress('learning'), {});

    const dirty = {
      1: 'memorized',
      114: 'learning',
      0: 'memorized',
      115: 'learning',
      '-5': 'memorized',
      '1.5': 'memorized',
      abc: 'memorized',
      18: 'completed',
      36: null,
      55: 123,
    };
    Object.defineProperty(dirty, '__proto__', {
      value: 'memorized',
      enumerable: true,
    });

    assert.deepEqual(sanitizeSurahProgress(dirty), {
      1: 'memorized',
      114: 'learning',
    });
  });

  test('loadPreferences & savePreferences persist and sanitize playbackRate & surahProgress', async () => {
    await asyncStorageMock.clear();

    const initial = await loadPreferences();
    assert.equal(initial.playbackRate, 1.0);
    assert.deepEqual(initial.surahProgress, {});

    await savePreferences({
      playbackRate: 1.25,
      surahProgress: { 1: 'memorized', 112: 'learning' },
    });
    const loaded = await loadPreferences();
    assert.equal(loaded.playbackRate, 1.25);
    assert.deepEqual(loaded.surahProgress, { 1: 'memorized', 112: 'learning' });

    await asyncStorageMock.setItem(
      '@ayaflow/preferences_v1',
      JSON.stringify({
        playbackRate: 4.5,
        surahProgress: { 1: 'memorized', 999: 'memorized', 2: 'hacked' },
      })
    );
    const sanitized = await loadPreferences();
    assert.equal(sanitized.playbackRate, 1.0);
    assert.deepEqual(sanitized.surahProgress, { 1: 'memorized' });
  });
});

// ============================================================================
// 7. Asset Integrity — WAV headers/durations & PNG headers/dimensions
// ============================================================================
describe('Assets integrity — WAV audio files & PNG icons', () => {
  function parseWavHeader(filePath) {
    const buf = fs.readFileSync(filePath);
    assert.ok(buf.length >= 44, `${path.basename(filePath)} is smaller than a 44-byte WAV header`);
    const riff = buf.toString('ascii', 0, 4);
    const wave = buf.toString('ascii', 8, 12);
    const fmtTag = buf.toString('ascii', 12, 16);
    const audioFormat = buf.readUInt16LE(20);
    const byteRate = buf.readUInt32LE(28);
    const dataTag = buf.toString('ascii', 36, 40);
    const dataSize = buf.readUInt32LE(40);
    const durationSec = dataSize / byteRate;
    return { buf, riff, wave, fmtTag, audioFormat, dataTag, dataSize, durationSec };
  }

  test('verse-cue.wav is a valid 0.14s non-silent PCM WAV file', () => {
    const cuePath = path.join(APP_ROOT, 'assets', 'verse-cue.wav');
    assert.ok(fs.existsSync(cuePath));
    const wav = parseWavHeader(cuePath);

    assert.equal(wav.riff, 'RIFF');
    assert.equal(wav.wave, 'WAVE');
    assert.equal(wav.fmtTag, 'fmt ');
    assert.equal(wav.audioFormat, 1);
    assert.equal(wav.dataTag, 'data');
    assert.equal(wav.buf.length, 44 + wav.dataSize);
    assert.ok(Math.abs(wav.durationSec - 0.14) < 0.005);

    let peak = 0;
    for (let i = 44; i + 1 < wav.buf.length; i += 2) {
      const sample = Math.abs(wav.buf.readInt16LE(i));
      if (sample > peak) peak = sample;
    }
    assert.ok(peak > 1000 && peak < 32768);
  });

  for (const sec of [1, 2, 3]) {
    test(`silence-${sec}s.wav is a valid ${sec}.0s pure-silence PCM WAV file`, () => {
      const wavPath = path.join(APP_ROOT, 'assets', `silence-${sec}s.wav`);
      assert.ok(fs.existsSync(wavPath));
      const wav = parseWavHeader(wavPath);

      assert.equal(wav.riff, 'RIFF');
      assert.equal(wav.wave, 'WAVE');
      assert.equal(wav.audioFormat, 1);
      assert.equal(wav.dataTag, 'data');
      assert.equal(wav.buf.length, 44 + wav.dataSize);
      assert.ok(Math.abs(wav.durationSec - sec) < 0.005);

      for (let i = 44; i < wav.buf.length; i += 1) {
        assert.equal(wav.buf[i], 0);
      }
    });
  }

  for (const [filename, expectedDim] of [
    ['icon.png', 1024],
    ['android-icon-foreground.png', 1024],
    ['favicon.png', 48],
  ]) {
    test(`${filename} exists with valid PNG signature and ${expectedDim}x${expectedDim} IHDR`, () => {
      const pngPath = path.join(APP_ROOT, 'assets', filename);
      assert.ok(fs.existsSync(pngPath));
      const buf = fs.readFileSync(pngPath);
      assert.ok(buf.length > 24);
      assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.equal(buf.toString('ascii', 12, 16), 'IHDR');
      assert.equal(buf.readUInt32BE(16), expectedDim);
      assert.equal(buf.readUInt32BE(20), expectedDim);
    });
  }
});

// ============================================================================
// 8. Play Store Security & Static Regression Assertions
// ============================================================================
describe('app.json & source code Play Store security + lifecycle regression checks', () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'app.json'), 'utf8'));
  const easJson = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'eas.json'), 'utf8'));
  const expo = appJson.expo;
  const appSource = fs.readFileSync(path.join(APP_ROOT, 'App.js'), 'utf8');
  const offlineSource = fs.readFileSync(
    path.join(APP_ROOT, 'src', 'storage', 'offlineManager.js'),
    'utf8'
  );

  test('app.json & eas.json meet Play Store release security, splash, permissions, and AAB requirements', () => {
    assert.equal(expo.android.package, 'com.ayaflow.app');
    assert.equal(expo.backgroundColor, '#091E17');
    assert.equal(expo.splash?.backgroundColor, '#091E17');
    assert.equal(expo.splash?.image, './assets/icon.png');
    assert.equal(expo.android?.adaptiveIcon?.backgroundColor, '#135138');

    const blocked = new Set(expo.android.blockedPermissions || []);
    assert.ok(blocked.has('android.permission.RECORD_AUDIO'));
    assert.ok(blocked.has('android.permission.READ_EXTERNAL_STORAGE'));
    assert.ok(blocked.has('android.permission.WRITE_EXTERNAL_STORAGE'));

    const requested = new Set(expo.android.permissions || []);
    assert.ok(!requested.has('android.permission.RECORD_AUDIO'));
    assert.ok(!requested.has('android.permission.READ_EXTERNAL_STORAGE'));
    assert.ok(!requested.has('android.permission.WRITE_EXTERNAL_STORAGE'));
    assert.ok(!requested.has('android.permission.READ_MEDIA_AUDIO'));
    assert.ok(requested.has('android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK'));
    assert.ok(requested.has('android.permission.VIBRATE'));

    assert.notEqual(expo.android.usesCleartextTraffic, true);

    const audioPlugin = (expo.plugins || []).find(
      (p) => Array.isArray(p) && p[0] === 'expo-audio'
    );
    assert.ok(audioPlugin);
    assert.equal(audioPlugin[1].microphonePermission, false);
    assert.equal(audioPlugin[1].recordAudioAndroid, false);
    assert.equal(audioPlugin[1].enableBackgroundRecording, false);
    assert.equal(audioPlugin[1].enableBackgroundPlayback, true);

    assert.ok(
      !(expo.plugins || []).includes('./plugins/withLockScreenReplay'),
      'withLockScreenReplay plugin should not be active for clean Play Store builds'
    );

    assert.equal(easJson.cli?.appVersionSource, 'remote');
    assert.equal(easJson.build?.production?.autoIncrement, true);
    assert.equal(easJson.build?.production?.android?.buildType, 'app-bundle');
  });

  test('all asset paths declared in app.json exist on disk', () => {
    const assetPaths = [
      expo.icon,
      expo.android?.adaptiveIcon?.foregroundImage,
      expo.web?.favicon,
    ].filter(Boolean);

    assert.equal(assetPaths.length, 3);
    for (const rel of assetPaths) {
      assert.ok(fs.existsSync(path.resolve(APP_ROOT, rel)));
    }
  });

  test('PlayerIcons.js contains zero system emoji characters and exports ReplayIcon', () => {
    const src = fs.readFileSync(path.join(APP_ROOT, 'src', 'components', 'PlayerIcons.js'), 'utf8');
    assert.ok(!/[\u{1F300}-\u{1FAFF}\u25B6\u23F8\u23ED\u23EE\u21BA\u21BB]/u.test(src));
    assert.ok(src.includes('export function ReplayIcon'));
  });

  test('offlineManager.js enforces Paths.document/cache, RECITERS allowlist, non-empty check, and assertAllowedAudioUrl', () => {
    assert.ok(offlineSource.includes('Paths.document'));
    assert.ok(offlineSource.includes('Paths.cache'));
    assert.ok(offlineSource.includes('RECITERS.find'));
    assert.ok(offlineSource.includes('assertAllowedAudioUrl'));
    assert.ok(offlineSource.includes('isNonEmptyFile'));
    assert.ok(offlineSource.includes('toFriendlyNetworkError'));
  });

  test('App.js lifecycle regressions, error handling, About/Privacy modal & Android 15 safe-area insets stay fixed', () => {
    const listenerPos = appSource.indexOf("playlist.addListener('trackChanged'");
    const initialSkipPos = appSource.indexOf('playlist.skipTo(startIdx)');
    assert.ok(listenerPos > 0 && initialSkipPos > listenerPos);
    assert.ok(appSource.includes('}, [playlist, buildMetadataStable, ensureLockScreenEnabled]);'));
    assert.ok(appSource.includes('suppressVibrationForIndexRef'));
    assert.ok(appSource.includes('atEndOfPlaylist'));
    assert.ok(appSource.includes('findPreviousVerseEntryIndex'));
    assert.ok(appSource.includes('reloadToken'));
    assert.ok(appSource.includes('VALID_CUE_IDS'));
    assert.ok(appSource.includes('handleReplayVerse'));
    assert.ok(appSource.includes('showSeekBackward: false'));
    assert.ok(appSource.includes('SafeAreaProvider'));
    assert.ok(appSource.includes('useSafeAreaInsets'));
    assert.ok(appSource.includes('wordPlayer.pause()'));
    assert.ok(appSource.includes('if (status.error)'));
    assert.ok(appSource.includes("activeModal === 'about'"));
    assert.ok(appSource.includes('Quran.com'));
    assert.ok(appSource.includes('EveryAyah.com'));
    assert.ok(!appSource.includes('⬇'));

    const privacyPath = path.resolve(APP_ROOT, '..', 'docs', 'privacy.html');
    assert.ok(fs.existsSync(privacyPath), 'docs/privacy.html must exist for Play Store');
    const privacyHtml = fs.readFileSync(privacyPath, 'utf8');
    assert.ok(privacyHtml.includes('com.ayaflow.app'));
    assert.ok(privacyHtml.includes('FOREGROUND_SERVICE_MEDIA_PLAYBACK'));
    assert.ok(!privacyHtml.includes('<script'), 'privacy.html must not load external scripts');
  });
});
