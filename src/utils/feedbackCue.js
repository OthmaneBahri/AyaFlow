import { Platform, Vibration } from 'react-native';
import * as Haptics from 'expo-haptics';

/**
 * Modes disponibles pour notifier discrètement le passage au verset suivant.
 */
export const CUE_MODES = [
  {
    id: 'vibrate_clear',
    label: 'Vibration',
    description: 'Courte vibration nette',
  },
  {
    id: 'vibrate_soft',
    label: 'Douce',
    description: 'Vibration haptique légère',
  },
  {
    id: 'sound',
    label: 'Son discret',
    description: 'Petite note très brève (0,14 s)',
  },
  {
    id: 'none',
    label: 'Aucun',
    description: 'Enchaînement silencieux',
  },
];

export async function triggerVerseCue(mode, cuePlayer) {
  try {
    if (mode === 'none') {
      return;
    }

    if (mode === 'vibrate_clear') {
      if (Platform.OS === 'android') {
        Vibration.cancel();
        Vibration.vibrate(110);
      } else {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
      }
      return;
    }

    if (mode === 'vibrate_soft') {
      if (Platform.OS === 'android') {
        Vibration.cancel();
        Vibration.vibrate(45);
      } else {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      }
      return;
    }

    if (mode === 'sound' && cuePlayer) {
      cuePlayer.volume = 1.0;
      try {
        cuePlayer.pause();
      } catch {
        // Ignore si déjà à l'arrêt
      }
      await cuePlayer.seekTo(0);
      cuePlayer.play();
    }
  } catch {
    // Ne bloque jamais la récitation si un appareil ne gère pas la vibration ou le son
  }
}
