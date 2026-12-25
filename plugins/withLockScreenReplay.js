const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const PATCH_MARKER = '// AyaFlow: Media3 1.9.1 4-button lock screen';

/**
 * Plugin Expo natif Android (vérifié pour expo-audio 58 + androidx.media3 1.9.1 + Honor MagicOS) :
 * 1. buildNotification() : ajoute VISIBILITY_PUBLIC + les 4 NotificationCompat.Action sur toutes
 *    les versions d'Android (avec compactViewIndices <= 3 pour ne jamais planter Android <= 12).
 * 2. resolveSessionPlayer() : branche les commandes natives seekToPrevious / seekToNext sur
 *    AudioPlaylist afin que PlaybackState.actions conserve ACTION_SKIP_TO_PREVIOUS / NEXT natifs.
 * 3. updateSessionCustomLayout() : émet uniquement le 4e bouton personnalisé "Recommencer le verset"
 *    dans SLOT_FORWARD_SECONDARY (avec fallback SLOT_OVERFLOW) via setMediaButtonPreferences(),
 *    sans écraser les boutons natifs Précédent / Pause / Suivant.
 */
function patchAudioControlsServiceSource(content) {
  const normalized = content.replace(/\r\n/g, '\n');
  if (normalized.includes(PATCH_MARKER)) {
    return normalized;
  }

  let updated = normalized;

  // ===================== 1. buildNotification() =====================
  const buildNotifAnchor = `      .setAutoCancel(false)
      .setCategory(NotificationCompat.CATEGORY_TRANSPORT)

    val style = MediaStyleNotificationHelper.MediaStyle(session)

    // Older Android system UI expects explicit notification actions for transport controls.
    if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.S_V2) {
      val compactViewIndices = mutableListOf<Int>()
      var currentIndex = 0

      if (currentOptions?.showPreviousTrack == true && currentPlayable?.supportsPreviousTrack == true) {
        builder.addAction(
          NotificationCompat.Action(
            androidx.media3.session.R.drawable.media3_icon_previous,
            "Previous Track",
            buildActionPendingIntent(ACTION_PREVIOUS_TRACK)
          )
        )
        compactViewIndices.add(currentIndex)
        currentIndex++
      } else if (currentOptions?.showSeekBackward == true) {
        builder.addAction(
          NotificationCompat.Action(
            androidx.media3.session.R.drawable.media3_icon_skip_back,
            "Seek Backward",
            buildActionPendingIntent(ACTION_SEEK_BACKWARD)
          )
        )
        compactViewIndices.add(currentIndex)
        currentIndex++
      }

      builder.addAction(
        NotificationCompat.Action(
          if (session.player.isPlaying) {
            androidx.media3.session.R.drawable.media3_icon_pause
          } else {
            androidx.media3.session.R.drawable.media3_icon_play
          },
          if (session.player.isPlaying) {
            "Pause"
          } else {
            "Play"
          },
          buildActionPendingIntent(
            if (session.player.isPlaying) {
              ACTION_PAUSE
            } else {
              ACTION_PLAY
            }
          )
        )
      )
      compactViewIndices.add(currentIndex)
      currentIndex++

      if (currentOptions?.showNextTrack == true && currentPlayable?.supportsNextTrack == true) {
        builder.addAction(
          NotificationCompat.Action(
            androidx.media3.session.R.drawable.media3_icon_next,
            "Next Track",
            buildActionPendingIntent(ACTION_NEXT_TRACK)
          )
        )
        compactViewIndices.add(currentIndex)
      } else if (currentOptions?.showSeekForward == true) {
        builder.addAction(
          NotificationCompat.Action(
            androidx.media3.session.R.drawable.media3_icon_skip_forward,
            "Seek Forward",
            buildActionPendingIntent(ACTION_SEEK_FORWARD)
          )
        )
        compactViewIndices.add(currentIndex)
      }

      style.setShowActionsInCompactView(*compactViewIndices.toIntArray())
    }`;

  const buildNotifReplacement = `      .setAutoCancel(false)
      .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)

    val style = MediaStyleNotificationHelper.MediaStyle(session)

    ${PATCH_MARKER}
    val compactViewIndices = mutableListOf<Int>()
    var currentIndex = 0
    val hasPrev = currentOptions?.showPreviousTrack == true && currentPlayable?.supportsPreviousTrack == true
    val hasNext = currentOptions?.showNextTrack == true && currentPlayable?.supportsNextTrack == true

    if (hasPrev) {
      builder.addAction(
        NotificationCompat.Action(
          androidx.media3.session.R.drawable.media3_icon_previous,
          "Previous Track",
          buildActionPendingIntent(ACTION_PREVIOUS_TRACK)
        )
      )
      compactViewIndices.add(currentIndex)
      currentIndex++
    } else if (currentOptions?.showSeekBackward == true) {
      builder.addAction(
        NotificationCompat.Action(
          androidx.media3.session.R.drawable.media3_icon_skip_back,
          "Recommencer le verset",
          buildActionPendingIntent(ACTION_SEEK_BACKWARD)
        )
      )
      compactViewIndices.add(currentIndex)
      currentIndex++
    }

    builder.addAction(
      NotificationCompat.Action(
        if (session.player.isPlaying) {
          androidx.media3.session.R.drawable.media3_icon_pause
        } else {
          androidx.media3.session.R.drawable.media3_icon_play
        },
        if (session.player.isPlaying) {
          "Pause"
        } else {
          "Play"
        },
        buildActionPendingIntent(
          if (session.player.isPlaying) {
            ACTION_PAUSE
          } else {
            ACTION_PLAY
          }
        )
      )
    )
    compactViewIndices.add(currentIndex)
    currentIndex++

    if (hasNext) {
      builder.addAction(
        NotificationCompat.Action(
          androidx.media3.session.R.drawable.media3_icon_next,
          "Next Track",
          buildActionPendingIntent(ACTION_NEXT_TRACK)
        )
      )
      compactViewIndices.add(currentIndex)
      currentIndex++
    } else if (currentOptions?.showSeekForward == true) {
      builder.addAction(
        NotificationCompat.Action(
          androidx.media3.session.R.drawable.media3_icon_skip_forward,
          "Seek Forward",
          buildActionPendingIntent(ACTION_SEEK_FORWARD)
        )
      )
      compactViewIndices.add(currentIndex)
      currentIndex++
    }

    if (hasPrev && currentOptions?.showSeekBackward == true) {
      builder.addAction(
        NotificationCompat.Action(
          androidx.media3.session.R.drawable.media3_icon_skip_back,
          "Recommencer le verset",
          buildActionPendingIntent(ACTION_SEEK_BACKWARD)
        )
      )
    }

    if (compactViewIndices.isNotEmpty()) {
      style.setShowActionsInCompactView(*compactViewIndices.take(3).toIntArray())
    }`;

  if (!updated.includes(buildNotifAnchor)) {
    throw new Error(
      'withLockScreenReplay: impossible de trouver buildNotification() dans AudioControlsService.kt'
    );
  }
  updated = updated.replace(buildNotifAnchor, buildNotifReplacement);

  // ===================== 2. updateSessionCustomLayout() =====================
  const customLayoutAnchor = `  private fun updateSessionCustomLayout(isPlaying: Boolean) {
    val session = mediaSession ?: return
    val mediaButtons = mutableListOf<CommandButton>()

    val playable = currentPlayable

    if (currentOptions?.showPreviousTrack == true && playable?.supportsPreviousTrack == true) {
      mediaButtons.add(
        CommandButton.Builder(CommandButton.ICON_PREVIOUS)
          .setDisplayName("Previous Track")
          .setEnabled(true)
          .setSessionCommand(SessionCommand(ACTION_PREVIOUS_TRACK, Bundle.EMPTY))
          .setSlots(CommandButton.SLOT_BACK)
          .build()
      )
    } else if (currentOptions?.showSeekBackward == true) {
      val backwardSeconds = seekIntervalMs(currentOptions?.seekBackwardIntervalSeconds) / 1000.0
      mediaButtons.add(
        CommandButton.Builder(skipBackIcon(backwardSeconds))
          .setDisplayName("Seek Backward")
          .setEnabled(true)
          .setSessionCommand(SessionCommand(ACTION_SEEK_BACKWARD, Bundle.EMPTY))
          .setSlots(CommandButton.SLOT_BACK)
          .build()
      )
    }

    mediaButtons.add(
      CommandButton.Builder(
        if (isPlaying) {
          CommandButton.ICON_PAUSE
        } else {
          CommandButton.ICON_PLAY
        }
      )
        .setDisplayName(
          if (isPlaying) {
            "Pause"
          } else {
            "Play"
          }
        )
        .setEnabled(true)
        .setPlayerCommand(Player.COMMAND_PLAY_PAUSE)
        .setSlots(CommandButton.SLOT_CENTRAL)
        .build()
    )

    if (currentOptions?.showNextTrack == true && playable?.supportsNextTrack == true) {
      mediaButtons.add(
        CommandButton.Builder(CommandButton.ICON_NEXT)
          .setDisplayName("Next Track")
          .setEnabled(true)
          .setSessionCommand(SessionCommand(ACTION_NEXT_TRACK, Bundle.EMPTY))
          .setSlots(CommandButton.SLOT_FORWARD)
          .build()
      )
    } else if (currentOptions?.showSeekForward == true) {
      val forwardSeconds = seekIntervalMs(currentOptions?.seekForwardIntervalSeconds) / 1000.0
      mediaButtons.add(
        CommandButton.Builder(skipForwardIcon(forwardSeconds))
          .setDisplayName("Seek Forward")
          .setEnabled(true)
          .setSessionCommand(SessionCommand(ACTION_SEEK_FORWARD, Bundle.EMPTY))
          .setSlots(CommandButton.SLOT_FORWARD)
          .build()
      )
    }

    session.setCustomLayout(mediaButtons)
    session.setMediaButtonPreferences(mediaButtons)
  }`;

  const customLayoutReplacement = `  private fun updateSessionCustomLayout(isPlaying: Boolean) {
    val session = mediaSession ?: return
    val mediaButtons = mutableListOf<CommandButton>()

    val playable = currentPlayable
    val hasPrev = currentOptions?.showPreviousTrack == true && playable?.supportsPreviousTrack == true
    val hasNext = currentOptions?.showNextTrack == true && playable?.supportsNextTrack == true

    // Quand Précédent et Suivant sont actifs, on laisse Media3 1.9.1 exposer les commandes natives
    // ACTION_SKIP_TO_PREVIOUS / ACTION_PLAY_PAUSE / ACTION_SKIP_TO_NEXT sans les écraser, et on ajoute
    // uniquement notre 4e bouton personnalisé "Recommencer le verset" dans SLOT_FORWARD_SECONDARY.
    if (hasPrev && hasNext && currentOptions?.showSeekBackward == true) {
      val backwardSeconds = seekIntervalMs(currentOptions?.seekBackwardIntervalSeconds) / 1000.0
      mediaButtons.add(
        CommandButton.Builder(skipBackIcon(backwardSeconds))
          .setDisplayName("Recommencer le verset")
          .setEnabled(true)
          .setSessionCommand(SessionCommand(ACTION_SEEK_BACKWARD, Bundle.EMPTY))
          .setSlots(CommandButton.SLOT_FORWARD_SECONDARY, CommandButton.SLOT_OVERFLOW)
          .build()
      )
      session.setMediaButtonPreferences(mediaButtons)
      return
    }

    if (hasPrev) {
      mediaButtons.add(
        CommandButton.Builder(CommandButton.ICON_PREVIOUS)
          .setDisplayName("Previous Track")
          .setEnabled(true)
          .setSessionCommand(SessionCommand(ACTION_PREVIOUS_TRACK, Bundle.EMPTY))
          .setSlots(CommandButton.SLOT_BACK)
          .build()
      )
    } else if (currentOptions?.showSeekBackward == true) {
      val backwardSeconds = seekIntervalMs(currentOptions?.seekBackwardIntervalSeconds) / 1000.0
      mediaButtons.add(
        CommandButton.Builder(skipBackIcon(backwardSeconds))
          .setDisplayName("Recommencer le verset")
          .setEnabled(true)
          .setSessionCommand(SessionCommand(ACTION_SEEK_BACKWARD, Bundle.EMPTY))
          .setSlots(CommandButton.SLOT_BACK)
          .build()
      )
    }

    mediaButtons.add(
      CommandButton.Builder(
        if (isPlaying) {
          CommandButton.ICON_PAUSE
        } else {
          CommandButton.ICON_PLAY
        }
      )
        .setDisplayName(
          if (isPlaying) {
            "Pause"
          } else {
            "Play"
          }
        )
        .setEnabled(true)
        .setPlayerCommand(Player.COMMAND_PLAY_PAUSE)
        .setSlots(CommandButton.SLOT_CENTRAL)
        .build()
    )

    if (hasNext) {
      mediaButtons.add(
        CommandButton.Builder(CommandButton.ICON_NEXT)
          .setDisplayName("Next Track")
          .setEnabled(true)
          .setSessionCommand(SessionCommand(ACTION_NEXT_TRACK, Bundle.EMPTY))
          .setSlots(CommandButton.SLOT_FORWARD)
          .build()
      )
    } else if (currentOptions?.showSeekForward == true) {
      val forwardSeconds = seekIntervalMs(currentOptions?.seekForwardIntervalSeconds) / 1000.0
      mediaButtons.add(
        CommandButton.Builder(skipForwardIcon(forwardSeconds))
          .setDisplayName("Seek Forward")
          .setEnabled(true)
          .setSessionCommand(SessionCommand(ACTION_SEEK_FORWARD, Bundle.EMPTY))
          .setSlots(CommandButton.SLOT_FORWARD)
          .build()
      )
    }

    session.setMediaButtonPreferences(mediaButtons)
  }`;

  if (!updated.includes(customLayoutAnchor)) {
    throw new Error(
      'withLockScreenReplay: impossible de trouver updateSessionCustomLayout() dans AudioControlsService.kt'
    );
  }
  updated = updated.replace(customLayoutAnchor, customLayoutReplacement);

  // ===================== 3. resolveSessionPlayer() =====================
  const resolvePlayerAnchor = `      override fun seekBack() {
        seekTo((currentPosition - backwardMs).coerceAtLeast(0))
      }

      override fun getAvailableCommands(): Player.Commands {
        val commands = super.getAvailableCommands().buildUpon()
        if (isLive) {
          commands.remove(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
        }
        return commands.build()
      }`;

  const resolvePlayerReplacement = `      override fun seekBack() {
        seekTo((currentPosition - backwardMs).coerceAtLeast(0))
      }

      override fun seekToPrevious() {
        if (playable.supportsPreviousTrack) {
          playable.previousTrack()
        } else {
          super.seekToPrevious()
        }
      }

      override fun seekToPreviousMediaItem() {
        if (playable.supportsPreviousTrack) {
          playable.previousTrack()
        } else {
          super.seekToPreviousMediaItem()
        }
      }

      override fun seekToNext() {
        if (playable.supportsNextTrack) {
          playable.nextTrack()
        } else {
          super.seekToNext()
        }
      }

      override fun seekToNextMediaItem() {
        if (playable.supportsNextTrack) {
          playable.nextTrack()
        } else {
          super.seekToNextMediaItem()
        }
      }

      override fun getAvailableCommands(): Player.Commands {
        val commands = super.getAvailableCommands().buildUpon()
        if (isLive) {
          commands.remove(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
        }
        if (options?.showPreviousTrack == true && playable.supportsPreviousTrack) {
          commands.add(Player.COMMAND_SEEK_TO_PREVIOUS)
          commands.add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
        }
        if (options?.showNextTrack == true && playable.supportsNextTrack) {
          commands.add(Player.COMMAND_SEEK_TO_NEXT)
          commands.add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
        }
        return commands.build()
      }

      override fun isCommandAvailable(command: Int): Boolean {
        return availableCommands.contains(command)
      }`;

  if (!updated.includes(resolvePlayerAnchor)) {
    throw new Error(
      'withLockScreenReplay: impossible de trouver resolveSessionPlayer() dans AudioControlsService.kt'
    );
  }
  updated = updated.replace(resolvePlayerAnchor, resolvePlayerReplacement);

  return updated;
}

function withLockScreenReplay(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const targetPath = path.join(
        modConfig.modRequest.projectRoot,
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

      if (!fs.existsSync(targetPath)) {
        throw new Error(
          `withLockScreenReplay: fichier introuvable (${targetPath})`
        );
      }

      const original = fs.readFileSync(targetPath, 'utf8');
      const patched = patchAudioControlsServiceSource(original);
      if (patched !== original) {
        fs.writeFileSync(targetPath, patched, 'utf8');
        console.log('[withLockScreenReplay] Patched AudioControlsService.kt (Media3 1.9.1 4-button lock screen)');
      }

      return modConfig;
    },
  ]);
}

module.exports = withLockScreenReplay;
module.exports.patchAudioControlsServiceSource = patchAudioControlsServiceSource;
