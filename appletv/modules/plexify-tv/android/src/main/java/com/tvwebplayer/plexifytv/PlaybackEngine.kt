package com.tvwebplayer.plexifytv

import android.view.ViewGroup

class MediaTrack(val id: Int, val label: String, val language: String?, val selected: Boolean, val forced: Boolean) {
  fun toMap(): Map<String, Any> = mapOf("id" to id, "label" to label, "language" to (language ?: ""), "selected" to selected, "forced" to forced)
}

enum class PlaybackState(val value: String) { LOADING("loading"), BUFFERING("buffering"), PLAYING("playing"), PAUSED("paused"), ENDED("ended"), FAILED("failed") }

interface PlaybackListener {
  fun onState(engine: PlaybackEngine, state: PlaybackState, message: String?)
  /** `date`: the moment that's heard, in seconds since 1970, where a radio station gives times. */
  fun onTime(engine: PlaybackEngine, position: Double, duration: Double, buffered: Double, date: Double?)
  fun onTracks(engine: PlaybackEngine, audio: List<MediaTrack>, subtitles: List<MediaTrack>)
  /** The TV can't play it this way: try VLC from `position` (seconds). */
  fun onUnsupported(engine: PlaybackEngine, position: Double)
}

class PlaybackRequest(
  val uri: String,
  val headers: Map<String, String>,
  val startAt: Double,
  val live: Boolean,
  val audioOnly: Boolean,
)

/** What PlexVideoView asks of a player, as PlaybackEngine.swift. Main thread only. */
interface PlaybackEngine {
  var listener: PlaybackListener?
  fun start(container: ViewGroup)
  fun play()
  fun pause()
  fun seek(seconds: Double)
  fun selectAudio(id: Int)
  fun selectSubtitle(id: Int?) // null: off
  fun addSubtitle(uri: String)
  fun liftSubtitles(share: Double) // of the picture's height: above the controls while they show
  fun stop()
}
