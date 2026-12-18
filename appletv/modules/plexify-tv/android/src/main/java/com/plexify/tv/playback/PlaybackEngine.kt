package com.plexify.tv.playback

import android.view.View
import androidx.media3.common.text.Cue

internal class MediaTrack(
  val id: Int,
  val label: String,
  val language: String?,
  val selected: Boolean,
  val forced: Boolean, // subtitles for signs and foreign lines only
) {
  fun toMap(): Map<String, Any> = mapOf("id" to id, "label" to label, "language" to (language ?: ""), "selected" to selected, "forced" to forced)
}

internal enum class PlaybackState(val value: String) {
  LOADING("loading"), BUFFERING("buffering"), PLAYING("playing"), PAUSED("paused"), ENDED("ended"), FAILED("failed")
}

internal class Opening(val url: String, val headers: Map<String, String>, val startAt: Double, val live: Boolean, val audioOnly: Boolean)

/** What PlexVideoView asks of a player. Main thread only. */
internal interface PlaybackEngine {
  interface Listener {
    fun onState(engine: PlaybackEngine, state: PlaybackState, message: String? = null)
    fun onTracks(engine: PlaybackEngine, audio: List<MediaTrack>, subtitles: List<MediaTrack>)
    fun onCues(engine: PlaybackEngine, cues: List<Cue>)
    /** The TV can't decode it: another player might. */
    fun onUnsupported(engine: PlaybackEngine, message: String)
  }

  /** Where the picture is drawn; null for sound alone. */
  val surface: View?
  /** The picture's shape, 0 until it's known or when the player sees to it itself. */
  val aspect: Float
  /** Seconds. */
  val position: Double
  val duration: Double // 0 for live
  val buffered: Double
  /** Whether it can be left paused while the app is away. */
  val keepsInBackground: Boolean

  fun start(playing: Boolean)
  fun play()
  fun pause()
  fun seek(seconds: Double)
  fun selectAudio(id: Int)
  fun selectSubtitle(id: Int?) // null: off
  fun stop()
}
