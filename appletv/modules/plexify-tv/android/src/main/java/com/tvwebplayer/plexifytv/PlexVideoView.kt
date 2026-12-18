package com.tvwebplayer.plexifytv

import android.content.Context
import android.graphics.Color
import android.widget.FrameLayout
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class VideoSource : Record {
  @Field val uri: String = ""
  @Field val startAt: Double = 0.0
  @Field val live: Boolean = false
  @Field val audioOnly: Boolean = false // radio
  @Field val headers: Map<String, String> = emptyMap()
  @Field val attempt: Int = 0 // raised to load the same address again
}

/** As PlexVideoView.swift: the picture, and the player behind it. */
class PlexVideoView(context: Context, appContext: AppContext) : ExpoView(context, appContext), PlaybackListener {
  private val onState by EventDispatcher()
  private val onTime by EventDispatcher()
  private val onTracks by EventDispatcher()

  private var engine: PlaybackEngine? = null
  private var loaded = ""
  var source: VideoSource? = null
  var paused = false
  private var wasPaused = false
  var subtitleLift = 0.0
    set(value) {
      if (value != field) engine?.liftSubtitles(value)
      field = value
    }

  private val box = FrameLayout(context).apply {
    setBackgroundColor(Color.BLACK)
    isFocusable = false
  }

  init {
    setBackgroundColor(Color.BLACK)
    clipChildren = true
    isFocusable = false
    descendantFocusability = FOCUS_BLOCK_DESCENDANTS
    addView(box, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  /** Called once React has set every prop. */
  fun update() {
    val key = source?.let { "${it.uri}|${it.startAt}|${it.attempt}" } ?: ""
    if (key != loaded) {
      loaded = key
      engine?.stop()
      engine = null
      load()
    } else if (paused != wasPaused) {
      if (paused) engine?.pause() else engine?.play()
    }
    wasPaused = paused
  }

  private fun load(vlc: Boolean = false, at: Double? = null) {
    val source = source ?: return
    if (source.uri.isEmpty()) return
    val request = PlaybackRequest(source.uri, source.headers, at ?: source.startAt, source.live, source.audioOnly)
    val next: PlaybackEngine = if (vlc) VlcEngine(context, request) else ExoEngine(context, request)
    next.listener = this
    engine = next
    if (paused) next.pause()
    next.setCompact(compact)
    next.start(box)
    next.liftSubtitles(subtitleLift)
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    val w = r - l
    val h = b - t
    // React Native sets this view's size without measuring what's inside, which the players' views need
    box.measure(MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY))
    box.layout(0, 0, w, h)
    updateCompact()
  }

  /** Smaller than most of the screen: in the guide's corner. */
  private val compact: Boolean
    get() = width > 0 && width < resources.displayMetrics.widthPixels * 0.8

  private fun updateCompact() {
    if (width > 0) engine?.setCompact(compact)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (engine == null && loaded.isEmpty() && source != null) update()
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    // React can take a view out and put it straight back: only stop when it's really gone
    post {
      if (isAttachedToWindow) return@post
      engine?.stop()
      engine = null
      loaded = ""
    }
  }

  fun seek(seconds: Double) = engine?.seek(seconds)
  fun selectAudio(id: Int) = engine?.selectAudio(id)
  fun selectSubtitle(id: Int?) = engine?.selectSubtitle(id)
  fun addSubtitle(uri: String) = engine?.addSubtitle(uri)

  // PlaybackListener

  override fun onState(engine: PlaybackEngine, state: PlaybackState, message: String?) {
    if (engine !== this.engine) return
    onState(mapOf("state" to state.value, "message" to (message ?: "")))
  }

  override fun onTime(engine: PlaybackEngine, position: Double, duration: Double, buffered: Double, date: Double?) {
    if (engine !== this.engine) return
    onTime(mapOf("position" to position, "duration" to duration, "buffered" to buffered, "date" to (date ?: 0.0)))
  }

  override fun onTracks(engine: PlaybackEngine, audio: List<MediaTrack>, subtitles: List<MediaTrack>) {
    if (engine !== this.engine) return
    onTracks(mapOf("audio" to audio.map { it.toMap() }, "subtitles" to subtitles.map { it.toMap() }))
  }

  override fun onUnsupported(engine: PlaybackEngine, position: Double) {
    if (engine !== this.engine) return
    engine.stop()
    load(vlc = true, at = position)
  }
}
