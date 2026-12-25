import { StyleSheet, View } from 'react-native';

/**
 * Icônes géométriques minimalistes (aucun emoji système) :
 * centrage optique garanti sur tous les téléphones Android et iOS.
 */

export function PlayIcon({ color = '#091E17' }) {
  return (
    <View
      style={[
        styles.playTriangle,
        {
          borderLeftColor: color,
        },
      ]}
    />
  );
}

export function PauseIcon({ color = '#091E17' }) {
  return (
    <View style={styles.pauseRow}>
      <View style={[styles.pauseBar, { backgroundColor: color }]} />
      <View style={[styles.pauseBar, { backgroundColor: color }]} />
    </View>
  );
}

export function PrevIcon({ color = '#DEC484' }) {
  return (
    <View style={styles.skipRow}>
      <View style={[styles.skipBar, { backgroundColor: color }]} />
      <View style={[styles.skipTriangleLeft, { borderRightColor: color }]} />
    </View>
  );
}

export function NextIcon({ color = '#DEC484' }) {
  return (
    <View style={styles.skipRow}>
      <View style={[styles.skipTriangleRight, { borderLeftColor: color }]} />
      <View style={[styles.skipBar, { backgroundColor: color }]} />
    </View>
  );
}

export function ReplayIcon({ color = '#DEC484' }) {
  return (
    <View style={styles.replayBox}>
      <View
        style={[
          styles.replayArc,
          {
            borderColor: color,
            borderTopColor: 'transparent',
          },
        ]}
      />
      <View
        style={[
          styles.replayArrowHead,
          {
            borderBottomColor: color,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  playTriangle: {
    width: 0,
    height: 0,
    backgroundColor: 'transparent',
    borderStyle: 'solid',
    borderTopWidth: 12,
    borderBottomWidth: 12,
    borderLeftWidth: 20,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    marginLeft: 5, // Centrage optique exact d'un triangle dans un cercle
  },
  pauseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  pauseBar: {
    width: 6,
    height: 22,
    borderRadius: 3,
  },
  skipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    height: 20,
  },
  skipBar: {
    width: 3,
    height: 14,
    borderRadius: 1.5,
  },
  skipTriangleLeft: {
    width: 0,
    height: 0,
    backgroundColor: 'transparent',
    borderStyle: 'solid',
    borderTopWidth: 7,
    borderBottomWidth: 7,
    borderRightWidth: 11,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  skipTriangleRight: {
    width: 0,
    height: 0,
    backgroundColor: 'transparent',
    borderStyle: 'solid',
    borderTopWidth: 7,
    borderBottomWidth: 7,
    borderLeftWidth: 11,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  replayBox: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replayArc: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2.2,
    transform: [{ rotate: '45deg' }],
  },
  replayArrowHead: {
    position: 'absolute',
    top: 1,
    left: 2,
    width: 0,
    height: 0,
    backgroundColor: 'transparent',
    borderStyle: 'solid',
    borderLeftWidth: 4.5,
    borderRightWidth: 4.5,
    borderBottomWidth: 6.5,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    transform: [{ rotate: '-55deg' }],
  },
});
