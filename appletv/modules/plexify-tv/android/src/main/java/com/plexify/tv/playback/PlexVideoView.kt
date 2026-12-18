package com.plexify.tv.playback

import android.content.Context
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.ViewGroup
import androidx.media3.common.text.Cue
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.Collections
import java.util.WeakHashMap
import kotlin.concurrent.thread

internal class VideoSource : Record {
  @Field val uri: String = ""
  @Field val startAt: Double = 0.0
  @Field val live: Boolean = false
  @Field val audioOnly: Boolean = false // radio
  @Field val headers: Map<String, String> = emptyMap()
  @Field val attempt: Int = 0 // raised to load the same address again
}

/** A video, in whichever player can play it. The same as PlexVideoView.swift to the app. */
internal class PlexVideoView(context: Context, appContext: AppContext) : ExpoView(context, appContext), PlaybackEngine.Listener {
  private val onState by EventDispatcher<Map<String, Any>>()
  private val onTime by EventDispatcher<Map<String, Any>>()
  private val onTracks by EventDispatcher<Map<String, Any>>()

  var source: VideoSource? = null
  var paused = false
  var subtitleLift: Double
    get() = captions.lift
    set(value) { captions.lift = value }

  private val captions = CaptionView(context)
  private val main = Handler(Looper.getMainLooper())
  private var engine: PlaybackEngine? = null
  private var loaded = ""
  private var wasPaused = false
  private var away = false // the app isn't on the screen
  private var resting = false // let go of meanwhile
  private var resumeAt: Double? = null

  private var engineTracks: Pair<List<MediaTrack>, List<MediaTrack>> = emptyList<MediaTrack>() to emptyList()
  private val extra = ArrayList<ExternalSubtitles>()
  private var shownExtra: Int? = null

  init {
    setBackgroundColor(Color.BLACK)
    isFocusable = false
    descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    addView(captions)
    all += this
  }

  // VLC's views ask to be laid out again as the picture's size becomes known
  override val shouldUseAndroidLayout = true

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
    val (w, h) = pictureSize(measuredWidth, measuredHeight)
    engine?.surface?.measure(exactly(w), exactly(h))
    captions.measure(exactly(measuredWidth), exactly(measuredHeight))
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    val (w, h) = pictureSize(r - l, b - t)
    val x = (r - l - w) / 2
    val y = (b - t - h) / 2
    engine?.surface?.layout(x, y, x + w, y + h)
    captions.layout(0, 0, r - l, b - t)
  }

  private fun exactly(size: Int) = MeasureSpec.makeMeasureSpec(size, MeasureSpec.EXACTLY)

  /** As big as fits, in the picture's own shape. */
  private fun pictureSize(w: Int, h: Int): Pair<Int, Int> {
    val aspect = engine?.aspect ?: 0f
    if (aspect <= 0 || w == 0 || h == 0) return w to h
    return if (w > h * aspect) (h * aspect + 0.5f).toInt() to h else w to (w / aspect + 0.5f).toInt()
  }

  /** Called once React has set every prop. */
  fun update() {
    if (resting && (away || paused)) { wasPaused = paused; return }
    val key = source?.let { "${it.uri}|${it.startAt}|${it.attempt}" } ?: ""
    if (key != loaded) {
      loaded = key
      if (!resting) resumeAt = null
      resting = false
      letGo()
      load(resumeAt)
    } else if (paused != wasPaused) {
      if (paused) engine?.pause() else engine?.play()
    }
    wasPaused = paused
  }

  private fun opening(at: Double?): Opening? = source?.takeIf { it.uri.isNotEmpty() }
    ?.let { Opening(it.uri, it.headers, at ?: it.startAt, it.live, it.audioOnly) }

  private fun load(at: Double?) {
    opening(at)?.let { use(ExoPlayback(context, it, this)) }
  }

  private fun use(next: PlaybackEngine) {
    engine = next
    next.surface?.let { addView(it, 0) }
    measureAndLayout()
    next.start(!paused)
    main.removeCallbacks(tick)
    main.post(tick)
  }

  private fun letGo() {
    main.removeCallbacks(tick)
    val old = engine ?: return
    engine = null
    old.stop()
    old.surface?.let(::removeView)
    captions.show(emptyList())
    extra.clear()
    shownExtra = null
    engineTracks = emptyList<MediaTrack>() to emptyList()
  }

  private var ticks = 0
  private val tick = object : Runnable {
    override fun run() {
      val now = engine ?: return
      shownExtra?.let { captions.show(extra[it].at(now.position)) }
      if (ticks++ % 5 == 0) onTime(mapOf("position" to now.position, "duration" to now.duration, "buffered" to now.buffered))
      main.postDelayed(this, 100)
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (engine == null && loaded.isEmpty() && source != null) update()
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    // React can take a view out and put it straight back: only stop when it's really gone
    main.post { if (!isAttachedToWindow) release() }
  }

  fun release() {
    letGo()
    loaded = ""
  }

  /** Another app is on the screen. What's live is let go of, as Apple TV does; a movie waits where it is. */
  fun leave() {
    away = true
    val now = engine ?: return
    if (now.keepsInBackground) { now.pause(); return }
    resting = true
    resumeAt = if (source?.live == true) null else now.position
    release()
  }

  fun comeBack() {
    away = false
    if (!resting) { if (!paused) engine?.play(); return }
    if (!isAttachedToWindow) return
    if (source?.live == false) {
      resting = false
      loaded = source?.let { "${it.uri}|${it.startAt}|${it.attempt}" } ?: ""
      load(resumeAt)
    } else {
      update()
    }
  }

  // Asked by the app

  fun seek(seconds: Double) { engine?.seek(seconds) }
  fun selectAudio(id: Int) { engine?.selectAudio(id) }

  fun selectSubtitle(id: Int?) {
    shownExtra = id?.let { it - EXTRA }?.takeIf { it in extra.indices }
    captions.show(emptyList())
    engine?.selectSubtitle(id.takeIf { shownExtra == null })
    reportTracks()
  }

  fun addSubtitle(uri: String) {
    val asked = engine
    thread(name = "plexify-subtitles") {
      val loaded = runCatching { ExternalSubtitles.load(uri) }.onFailure { Log.w(TAG, "Subtitles: ${it.message}") }.getOrNull() ?: return@thread
      main.post {
        if (engine == null || engine !== asked) return@post
        extra += loaded
        selectSubtitle(EXTRA + extra.size - 1)
      }
    }
  }

  private fun reportTracks() {
    val added = extra.indices.map { MediaTrack(EXTRA + it, "Downloaded subtitles${if (extra.size > 1) " ${it + 1}" else ""}", null, it == shownExtra, false) }
    onTracks(mapOf("audio" to engineTracks.first.map(MediaTrack::toMap), "subtitles" to (engineTracks.second + added).map(MediaTrack::toMap)))
  }

  // PlaybackEngine.Listener

  override fun onState(engine: PlaybackEngine, state: PlaybackState, message: String?) {
    if (engine !== this.engine) return
    onState(mapOf("state" to state.value, "message" to (message ?: "")))
  }

  override fun onTracks(engine: PlaybackEngine, audio: List<MediaTrack>, subtitles: List<MediaTrack>) {
    if (engine !== this.engine) return
    engineTracks = audio to subtitles
    reportTracks()
  }

  override fun onCues(engine: PlaybackEngine, cues: List<Cue>) {
    if (engine === this.engine && shownExtra == null) captions.show(cues)
  }

  override fun onUnsupported(engine: PlaybackEngine, message: String) {
    if (engine !== this.engine) return
    Log.i(TAG, "Over to VLC: $message")
    val at = maxOf(engine.position, source?.startAt ?: 0.0)
    // Not from within its own call
    main.post {
      if (engine !== this.engine) return@post
      letGo()
      opening(at)?.let { use(VlcPlayback(context, it, this)) }
    }
  }

  companion object {
    private const val TAG = "PlexifyTV"
    private const val EXTRA = 1_000_000 // their ids, clear of the players' own
    private val all: MutableSet<PlexVideoView> = Collections.newSetFromMap(WeakHashMap())
    fun leaveAll() = all.toList().forEach(PlexVideoView::leave)
    fun comeBackAll() = all.toList().forEach(PlexVideoView::comeBack)
  }
}
