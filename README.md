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
**AyaFlow** is a mobile application designed for **hands-free Quran listening and memorization** on Android (and iOS). It streams verse-by-verse recitations over HTTPS with seamless background playback, lock-screen media controls, and subtle customizable transition cues between verses so listeners can follow along effortlessly without looking at their screen.

### Key Features
- **Complete 114 Surahs & Uthmani Script** — Live search by surah number, transliteration, French name, or Arabic script via the official **Quran.com API v4**.
- **Verse-by-Verse Native Audio Playlist** — Gapless native playback powered by `expo-audio` (`useAudioPlaylist`) with background audio and **lock-screen controls** (Previous / Play-Pause / Next).
- **7 Curated Reciters** — Including **Yasser Al-Dosari**, Mishary Rashid Al-Afasy, Abdur-Rahman As-Sudais, Maher Al-Muaiqly, Mahmoud Khalil Al-Husary, Mohamed Siddiq Al-Minshawi, and Abdul Basit Abdul Samad.
- **Configurable Verse Transition Cues** — Choose between crisp vibration, soft haptic tap, a gentle 0.1s offline audio chime (`assets/verse-cue.wav`), or silent flow, with a built-in instant preview button.
- **Privacy & Security by Design**:
  - 100% free, **no ads**, **zero analytics / zero telemetry**, no personal data collection.
  - Strictly **HTTPS-only** network calls with request timeouts (`AbortController`) and input bounds validation.
  - Strict reciter allowlist and **minimal Android permissions** (microphone and external storage explicitly blocked in `app.json`).

### Architecture

```text
AyaFlow/
├── App.js                      # Main hands-free player UI, modals & lock-screen lifecycle
├── app.json                    # Expo config, adaptive icon & minimal Android permissions
├── assets/
│   ├── icon.png                # AyaFlow app logo (emerald crescent & sound waves)
│   ├── android-icon-*.png      # Android adaptive icons
│   └── verse-cue.wav           # Offline soft transition chime (~5 KB)
└── src/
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

Scan the QR code with **Expo Go** on Android/iOS, or press `a` to launch on an Android emulator.

---

## 🇫🇷 Français

### Présentation
**AyaFlow** est une application mobile pensée pour l'**écoute et la mémorisation du Coran en mode mains-libres** sur Android (et iOS). Elle diffuse les récitations verset par verset en HTTPS avec lecture en arrière-plan, contrôles sur l'écran verrouillé et un signal discret configurable à chaque changement de verset.

### Fonctionnalités Clés
- **Les 114 sourates & texte Uthmani** — Recherche instantanée par numéro, nom phonétique, traduction française ou arabe via l'**API officielle Quran.com v4**.
- **Lecture native verset par verset** — Playlist audio fluide via `expo-audio`, fonctionnement en arrière-plan et **contrôles écran verrouillé** (Verset précédent / Pause / Suivant).
- **7 récitateurs reconnus** — Dont **Yasser Al-Dosari**, Mishary Al-Afasy, As-Sudais, Al-Muaiqly, Al-Husary, Al-Minshawi et Abdul Basit.
- **Signal de transition personnalisable** — Vibration nette, haptique douce, son discret hors-ligne (`0,1 s`) ou enchaînement silencieux, avec bouton de test immédiat.
- **Sécurité & respect de la vie privée (Privacy by Design)** :
  - Application gratuite, **sans publicité**, **sans pistage** et sans collecte de données personnelles.
  - Connexions **exclusivement en HTTPS** avec timeout réseau et validation stricte des entrées.
  - Liste blanche des récitateurs et **permissions Android minimales** (micro et stockage explicitement bloqués).

### Installation & Test

```bash
git clone https://github.com/OthmaneBahri/AyaFlow.git
cd AyaFlow
npm install
npx expo start
```

Scanne le QR code avec **Expo Go** sur ton téléphone pour tester l'application.

---

### Data Sources & Credits
- Quran text & chapters metadata: [Quran.com API v4](https://api-docs.quran.com/)
- Verse-by-verse audio recitations: [EveryAyah](https://everyayah.com/)

### License
Distributed under the [MIT License](LICENSE).
