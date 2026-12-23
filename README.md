<div align="center">

<img src="assets/icon.png" alt="AyaFlow App Icon" width="128" style="border-radius: 28px;" />

# AyaFlow

**Hands-free, privacy-first Quran audio player built with React Native & Expo**  
*Lecteur audio du Coran mains-libres, gratuit et respectueux de la vie privée (React Native / Expo)*

![React Native](https://img.shields.io/badge/React_Native-0.88-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![Expo](https://img.shields.io/badge/Expo-SDK_58-000020?style=for-the-badge&logo=expo&logoColor=white)
![Android](https://img.shields.io/badge/Android-Ready-10B981?style=for-the-badge&logo=android&logoColor=white)
![Privacy](https://img.shields.io/badge/Privacy-Zero_Tracking-F59E0B?style=for-the-badge)
![License](https://img.shields.io/badge/License-MIT-3B82F6?style=for-the-badge)

[🇺🇸 English](#-english) · [🇫🇷 Français](#-français)

</div>

---

## 🇺🇸 English

### Overview
**AyaFlow** is a mobile application designed for **hands-free Quran listening and memorization** on Android (and iOS). It pairs a calm, refined **deep emerald, champagne gold & ivory dark UI** with verse-by-verse HTTPS streaming, background playback, lock-screen controls, and subtle customizable cues between verses.

### Key Features
- **Refined Dark Emerald & Gold UI** — Eye-friendly palette (`src/theme.js`), arched verse card with ornamental framing, ivory Uthmani typography, live verse progress bar, and circular hands-free playback controls.
- **Complete 114 Surahs & Live Search** — Search instantly by surah number, transliteration, French title, or Arabic name via the official **Quran.com API v4**.
- **Verse-by-Verse Native Audio Playlist** — Gapless native playback powered by `expo-audio` (`useAudioPlaylist`) with background audio and automatic **lock-screen controls** in dedicated Android/iOS builds (plus graceful Expo Go detection).
- **7 Curated Reciters** — Including **Yasser Al-Dosari**, Mishary Rashid Al-Afasy, Abdur-Rahman As-Sudais, Maher Al-Muaiqly, Mahmoud Khalil Al-Husary, Mohamed Siddiq Al-Minshawi, and Abdul Basit Abdul Samad.
- **Configurable Verse Transition Cues** — Choose between crisp vibration (`110ms`), soft haptic tap (`45ms`), a brief offline audio chime (`assets/verse-cue.wav`), or silent flow, with an instant preview button.
- **Privacy & Security by Design**:
  - 100% free, **no ads**, **zero analytics / zero telemetry**, no personal data collection.
  - Strictly **HTTPS-only** requests with `AbortController` timeouts and input bounds validation.
  - Strict reciter allowlist and **minimal Android permissions** (microphone and external storage explicitly blocked in `app.json`).

### Architecture

```text
AyaFlow/
├── App.js                      # Main hands-free player UI, modals & lock-screen lifecycle
├── app.json                    # Expo config, adaptive icon & minimal Android permissions
├── assets/
│   ├── icon.png                # AyaFlow app logo (emerald crescent & sound waves)
│   ├── android-icon-*.png      # Android adaptive icons
│   └── verse-cue.wav           # Offline soft transition chime (~6 KB)
└── src/
    ├── theme.js                # Deep emerald, champagne gold & ivory color palette
    ├── api/
    │   └── quranApi.js         # HTTPS-only Quran.com API v4 & EveryAyah audio client
    └── utils/
        └── feedbackCue.js      # Haptic / vibration / audio cue controller
```

### Quick Start

```bash
git clone https://github.com/OthmaneBahri/AyaFlow.git
cd AyaFlow
npm install
npx expo start
```

Scan the QR code with **Expo Go** on Android/iOS, or build a dedicated Android APK / Development Build for native lock-screen controls.

---

## 🇫🇷 Français

### Présentation
**AyaFlow** est une application mobile pensée pour l'**écoute et la mémorisation du Coran en mode mains-libres** sur Android (et iOS). Elle associe une **interface sombre émeraude, or champagne et ivoire** reposante pour les yeux à une diffusion audio verset par verset en HTTPS, la lecture en arrière-plan, les contrôles sur écran verrouillé et un signal discret configurable au changement de verset.

### Fonctionnalités Clés
- **Interface sobre émeraude & or** — Palette dédiée (`src/theme.js`), carte de verset en arche avec ornements dorés, typographie Uthmani ivoire, barre de progression du verset et bouton lecture circulaire.
- **Les 114 sourates & recherche instantanée** — Filtrage par numéro, nom phonétique, nom français ou arabe via l'**API officielle Quran.com v4**.
- **Playlist audio native verset par verset** — Enchaînement fluide via `expo-audio`, lecture en arrière-plan et **contrôles écran verrouillé** activés automatiquement dans le build natif (détection Expo Go intégrée).
- **7 récitateurs reconnus** — Dont **Yasser Al-Dosari**, Mishary Al-Afasy, As-Sudais, Al-Muaiqly, Al-Husary, Al-Minshawi et Abdul Basit.
- **Signal de transition personnalisable** — Vibration nette (`110 ms`), vibration douce (`45 ms`), son discret hors-ligne ou enchaînement silencieux, avec bouton « Tester ».
- **Sécurité & respect de la vie privée (Privacy by Design)** :
  - Gratuite, **sans publicité**, **sans pistage** et sans collecte de données personnelles.
  - Connexions **exclusivement en HTTPS** avec timeout réseau et validation stricte des entrées.
  - Liste blanche des récitateurs et **permissions Android minimales** (micro et stockage explicitement bloqués).

### Installation & Test

```bash
git clone https://github.com/OthmaneBahri/AyaFlow.git
cd AyaFlow
npm install
npx expo start
```

---

### Data Sources & Credits
- Quran text & chapters metadata: [Quran.com API v4](https://api-docs.quran.com/)
- Verse-by-verse audio recitations: [EveryAyah](https://everyayah.com/)

### License
Distributed under the [MIT License](LICENSE).
