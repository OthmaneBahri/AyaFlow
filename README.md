<p align="center">
  <img src="assets/icon.png" alt="AyaFlow" width="96" />
</p>

# AyaFlow

Application mobile **React Native / Expo** pensée pour écouter et mémoriser le Coran en mode mains-libres, verset par verset.

*Hands-free Quran audio player built with React Native and Expo for verse-by-verse listening and memorization.*

---

## Pourquoi ce projet ?

J'ai développé AyaFlow au départ pour mon propre usage : suivre facilement une récitation arabe verset par verset tout en gardant les yeux libres, avec un léger signal (vibration ou note discrète) à chaque changement de verset et des outils simples pour la mémorisation.

---

## Fonctionnalités (v1.2)

- **114 sourates et texte Uthmani** : chargement via l'API publique Quran.com v4 et recherche par numéro, nom arabe, nom français ou mots-clés (`src/data/quranKeywords.js`).
- **Lecture audio verset par verset** : playlist native (`expo-audio`), lecture en arrière-plan et 7 récitateurs (dont Yasser Al-Dosari, Al-Afasy, As-Sudais, Al-Muaiqly, Al-Husary, Al-Minshawi et Abdul Basit) via EveryAyah en HTTPS.
- **Mode mémorisation (Hifz)** : répétition de chaque verset (`1×`, `2×`, `3×`, `5×`), boucle sur un intervalle de versets, et pauses configurables entre les versets (`1 s`, `2 s`, `3 s`) injectées nativement dans la playlist pour fonctionner écran verrouillé.
- **Signal entre les versets** : vibration nette, vibration douce, petite note hors-ligne (`assets/verse-cue.wav`) ou aucun signal.
- **Mode hors-ligne** : téléchargement de sourates directement dans le stockage privé de l'application (`expo-file-system`), sans demander d'accès aux fichiers du téléphone.
- **Contrôles écran verrouillé** : plugin Expo natif (`plugins/withLockScreenReplay.js`) pour piloter la lecture et rejouer un verset depuis l'écran verrouillé dans les builds Android.
- **Sans pub ni pistage** : aucune collecte de données, permissions Android limitées au strict nécessaire (micro et stockage externe bloqués dans `app.json`).

---

## Structure du projet

```text
AyaFlow/
├── App.js                        # Interface principale et cycle de vie du lecteur
├── app.json / app.config.js      # Configuration Expo, icônes et permissions Android
├── eas.json                      # Profils EAS Build
├── assets/                       # Icône, silence-1s/2s/3s.wav, verse-cue.wav
├── plugins/
│   └── withLockScreenReplay.js   # Plugin config Expo pour l'écran verrouillé Android
├── src/
│   ├── theme.js                  # Palette sombre émeraude / or / ivoire
│   ├── api/quranApi.js           # Client HTTPS Quran.com v4 & EveryAyah
│   ├── components/PlayerIcons.js # Icônes du lecteur
│   ├── data/quranKeywords.js     # Index de recherche par mots-clés
│   ├── storage/
│   │   ├── appStorage.js         # Sauvegarde des préférences (AsyncStorage)
│   │   └── offlineManager.js     # Téléchargement local des sourates
│   └── utils/
│       ├── feedbackCue.js        # Gestion vibration / haptique / son
│       └── playlistBuilder.js    # Construction de la playlist Hifz (pauses & répétitions)
└── tests/qa.test.mjs             # Tests automatisés (playlist, API, stockage)
```

---

## Lancer en local

```bash
git clone https://github.com/OthmaneBahri/AyaFlow.git
cd AyaFlow
npm install
npx expo start
```

Ouvrir avec **Expo Go** sur Android/iOS (ou compiler un build Android avec EAS pour activer le plugin d'écran verrouillé).

---

## Sources & licence

- Texte coranique et liste des sourates : [Quran.com API v4](https://api-docs.quran.com/)
- Audio verset par verset : [EveryAyah](https://everyayah.com/)
- Licence : [MIT](LICENSE)
