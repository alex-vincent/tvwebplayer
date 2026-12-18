package com.tvwebplayer.plexifytv

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.widget.FrameLayout
import org.videolan.libvlc.LibVLC
import org.videolan.libvlc.Media
import org.videolan.libvlc.MediaPlayer
import org.videolan.libvlc.interfaces.IMedia
import org.videolan.libvlc.util.VLCVideoLayout

/**
 * VLC, for what the TV's own decoders can't play: MPEG-2 video on TVs without it, MP2 and DTS sound, and odd containers.
 * Brings its own FFmpeg, and deinterlaces broadcast TV.
 */
class VlcEngine(private val context: Context, private val request: PlaybackRequest) : PlaybackEngine {
  override var listener: PlaybackListener? = null

  private var player: MediaPlayer? = null
  private var layout: VLCVideoLayout? = null
  private val handler = Handler(Looper.getMainLooper())
  private var wantsToPlay = true
  private var finished = false
  private var opened = false
  private var length = 0.0
  private var position = 0.0
  private var audioIds = listOf<Int>()
  private var spuIds = listOf<Int>()

  override fun start(container: ViewGroup) {
    val layout = VLCVideoLayout(context).apply {
      layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
      isFocusable = false
      descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
    }
    container.addView(layout)
    this.layout = layout
    val player = MediaPlayer(library(context))
    this.player = player
    player.attachViews(layout, null, true, compact)
    player.videoScale = MediaPlayer.ScaleType.SURFACE_BEST_FIT
    player.setEventListener(events)
    layOut(layout)

    val media = Media(library(context), Uri.parse(request.uri))
    media.setHWDecoderEnabled(true, false)
    media.addOption(":network-caching=${if (request.live) 3000 else 2000}")
    request.headers.entries.firstOrNull { it.key.equals("User-Agent", true) }?.let { media.addOption(":http-user-agent=${it.value}") }
    request.headers.entries.firstOrNull { it.key.equals("Referer", true) }?.let { media.addOption(":http-referrer=${it.value}") }
    if (request.audioOnly) media.addOption(":no-video")
    if (request.startAt > 0 && !request.live) media.addOption(":start-time=${request.startAt}")
    player.media = media
    media.release()
    listener?.onState(this, PlaybackState.LOADING, null)
    if (wantsToPlay) player.play()
    handler.post(ticker)
  }

  private val ticker = object : Runnable {
    override fun run() {
      reportTime()
      handler.postDelayed(this, 500)
    }
  }

  private val events = MediaPlayer.EventListener { event ->
    if (finished) return@EventListener
    when (event.type) {
      MediaPlayer.Event.Opening -> listener?.onState(this, PlaybackState.LOADING, null)
      MediaPlayer.Event.Buffering -> if (opened && event.buffering < 100f) listener?.onState(this, PlaybackState.BUFFERING, null)
        else if (opened) listener?.onState(this, if (player?.isPlaying == true) PlaybackState.PLAYING else PlaybackState.PAUSED, null)
      MediaPlayer.Event.Playing -> {
        layout?.let(::layOut)
        opened = true
        listener?.onState(this, PlaybackState.PLAYING, null)
      }
      MediaPlayer.Event.Paused -> listener?.onState(this, PlaybackState.PAUSED, null)
      MediaPlayer.Event.Vout -> layout?.let(::layOut) // its picture's size is known
      MediaPlayer.Event.TimeChanged -> position = event.timeChanged / 1000.0
      MediaPlayer.Event.LengthChanged -> length = event.lengthChanged / 1000.0
      MediaPlayer.Event.ESAdded, MediaPlayer.Event.ESDeleted, MediaPlayer.Event.ESSelected -> reportTracks()
      MediaPlayer.Event.EndReached -> {
        finished = true
        listener?.onState(this, if (request.live) PlaybackState.FAILED else PlaybackState.ENDED, if (request.live) "The channel stopped." else null)
      }
      MediaPlayer.Event.EncounteredError -> {
        finished = true
        listener?.onState(this, PlaybackState.FAILED, "This couldn't be played.")
      }
    }
  }

  private fun reportTime() {
    if (finished || !opened) return
    listener?.onTime(this, position, if (request.live) 0.0 else length, position, null)
  }

  private fun reportTracks() {
    val player = player ?: return
    val audio = player.audioTracks?.filter { it.id >= 0 } ?: emptyList()
    val spu = player.spuTracks?.filter { it.id >= 0 } ?: emptyList()
    audioIds = audio.map { it.id }
    spuIds = spu.map { it.id }
    val audioNow = player.audioTrack
    val spuNow = player.spuTrack
    listener?.onTracks(
      this,
      audio.mapIndexed { i, t -> MediaTrack(i, t.name ?: "", null, t.id == audioNow, false) },
      spu.mapIndexed { i, t -> MediaTrack(i, t.name ?: "", null, t.id == spuNow, t.name?.contains("forced", true) == true) },
    )
  }

  override fun play() {
    wantsToPlay = true
    player?.play()
  }

  override fun pause() {
    wantsToPlay = false
    player?.pause()
  }

  override fun seek(seconds: Double) {
    player?.setTime((maxOf(0.0, seconds) * 1000).toLong())
  }

  override fun selectAudio(id: Int) {
    audioIds.getOrNull(id)?.let { player?.setAudioTrack(it) }
  }

  override fun selectSubtitle(id: Int?) {
    player?.setSpuTrack(id?.let { spuIds.getOrNull(it) } ?: -1)
  }

  override fun addSubtitle(uri: String) {
    player?.addSlave(IMedia.Slave.Type.Subtitle, Uri.parse(uri), true)
  }

  private var compact = false

  override fun setCompact(compact: Boolean) {
    if (compact == this.compact) return
    this.compact = compact
    val player = player ?: return
    val layout = layout ?: return
    player.detachViews()
    player.attachViews(layout, null, true, compact)
    player.videoScale = MediaPlayer.ScaleType.SURFACE_BEST_FIT
    layOut(layout)
  }

  override fun liftSubtitles(share: Double) {
    // VLC places its subtitles itself
  }

  override fun stop() {
    finished = true
    handler.removeCallbacks(ticker)
    player?.setEventListener(null)
    player?.stop()
    player?.detachViews()
    player?.release()
    player = null
    layout?.let { (it.parent as? ViewGroup)?.removeView(it) }
    layout = null
  }

  companion object {
    private var shared: LibVLC? = null

    /** One for the app. Subtitles as the Apple TV app draws them: white on a dark backing. */
    fun library(context: Context): LibVLC = shared ?: LibVLC(
      context.applicationContext,
      arrayListOf(
        "--deinterlace=-1", "--deinterlace-mode=yadif",
        "--freetype-background-opacity=153", "--freetype-background-color=0", "--freetype-outline-thickness=0",
        "--freetype-rel-fontsize=16", "--sub-margin=40",
        "--no-stats", "--no-sub-autodetect-file",
        "--http-reconnect", "--audio-time-stretch",
      ),
    ).also { shared = it }
  }
}
