package com.tvwebplayer.plexifytv

import android.view.View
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
  /**
   * Small (in the guide's corner): drawn into a TextureView, which can have rounded corners and slide with the page.
   * Full screen: a SurfaceView, which passes HDR to the TV.
   */
  fun setCompact(compact: Boolean)
  fun stop()
}

/**
 * React Native never runs Android's layout pass, and a request for one from a player's views doesn't always reach a
 * view that does (a picture surface added while playing stayed 0 by 0). So a player lays out its own views, filling
 * their parent, whenever it changes them.
 */
fun layOut(root: View) {
  root.post {
    val parent = root.parent as? View ?: return@post
    if (parent.width <= 0 || parent.height <= 0) return@post
    fun force(view: View) {
      view.forceLayout()
      if (view is ViewGroup) for (i in 0 until view.childCount) force(view.getChildAt(i))
    }
    force(root)
    root.measure(View.MeasureSpec.makeMeasureSpec(parent.width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(parent.height, View.MeasureSpec.EXACTLY))
    root.layout(0, 0, parent.width, parent.height)
  }
}
