package com.plexify.tv.playback

import android.content.Context
import android.net.Uri
import android.view.View
import org.videolan.libvlc.LibVLC
import org.videolan.libvlc.Media
import org.videolan.libvlc.MediaPlayer
import org.videolan.libvlc.util.VLCVideoLayout

/** For what the TV can't decode itself: VLC brings decoders of its own. It draws its subtitles too. */
internal class VlcPlayback(
  context: Context,
  private val opening: Opening,
  private val listener: PlaybackEngine.Listener,
) : PlaybackEngine, MediaPlayer.EventListener {
  private val vlc = library(context)
  private val player = MediaPlayer(vlc)
  private val layout = if (opening.audioOnly) null else VLCVideoLayout(context)
  private var played = false
  private var finished = false
  private var wantsToPlay = true
  private var lastState: PlaybackState? = null
  private var lastTime = opening.startAt

  override val surface: View? get() = layout
  override val aspect = 0f // it fits the picture itself
  override val position get() = lastTime
  override val duration get() = if (opening.live) 0.0 else player.length.coerceAtLeast(0) / 1000.0
  override val buffered get() = 0.0
  override val keepsInBackground = false

  override fun start(playing: Boolean) {
    wantsToPlay = playing
    tell(PlaybackState.LOADING)
    player.setEventListener(this)
    layout?.let { player.attachViews(it, null, true, false) }
    val media = Media(vlc, Uri.parse(opening.url)).apply {
      setHWDecoderEnabled(!ExoPlayback.EMULATOR, false)
      addOption(":network-caching=${if (opening.live) 2000 else 1200}")
      addOption(":http-reconnect")
      opening.headers.forEach { (name, value) ->
        if (name.equals("referer", true)) addOption(":http-referrer=$value")
        if (name.equals("user-agent", true)) addOption(":http-user-agent=$value")
      }
      if (opening.startAt > 0 && !opening.live) addOption(":start-time=${opening.startAt}")
      if (opening.audioOnly) addOption(":no-video")
    }
    player.media = media
    media.release()
    player.play() // paused again as soon as there's a picture, if that's what was asked
  }

  private fun tell(state: PlaybackState, message: String? = null) {
    if (finished || state == lastState) return
    lastState = state
    if (state == PlaybackState.FAILED || state == PlaybackState.ENDED) finished = true
    listener.onState(this, state, message)
  }

  override fun onEvent(event: MediaPlayer.Event) {
    if (finished) return
    when (event.type) {
      MediaPlayer.Event.Buffering ->
        if (event.buffering < 100f) { if (wantsToPlay) tell(if (played) PlaybackState.BUFFERING else PlaybackState.LOADING) } else if (played) playing()
      MediaPlayer.Event.Playing, MediaPlayer.Event.Vout -> {
        if (!wantsToPlay) player.pause()
        reportTracks()
      }
      MediaPlayer.Event.Paused -> tell(PlaybackState.PAUSED)
      MediaPlayer.Event.TimeChanged -> {
        lastTime = event.timeChanged / 1000.0
        playing()
      }
      MediaPlayer.Event.ESAdded, MediaPlayer.Event.ESDeleted, MediaPlayer.Event.ESSelected -> reportTracks()
      MediaPlayer.Event.EndReached -> tell(PlaybackState.ENDED)
      MediaPlayer.Event.EncounteredError -> tell(PlaybackState.FAILED, "The video couldn't be played.")
    }
  }

  private fun playing() {
    played = true
    if (wantsToPlay) tell(PlaybackState.PLAYING)
  }

  private fun reportTracks() {
    val audio = player.audioTracks.orEmpty().filter { it.id >= 0 }.map { MediaTrack(it.id, it.name.orEmpty(), null, it.id == player.audioTrack, false) }
    val subtitles = player.spuTracks.orEmpty().filter { it.id >= 0 }.map { MediaTrack(it.id, it.name.orEmpty(), null, it.id == player.spuTrack, false) }
    listener.onTracks(this, audio, subtitles)
  }

  override fun play() { wantsToPlay = true; player.play() }
  override fun pause() { wantsToPlay = false; if (player.isPlaying) player.pause() }
  override fun seek(seconds: Double) { lastTime = seconds.coerceAtLeast(0.0); player.time = (lastTime * 1000).toLong() }
  override fun selectAudio(id: Int) { player.audioTrack = id; reportTracks() }
  override fun selectSubtitle(id: Int?) { player.spuTrack = id ?: -1; reportTracks() }

  override fun stop() {
    finished = true
    player.setEventListener(null)
    if (layout != null) player.detachViews()
    // Waits for the server to let go, which can take a while
    Thread({ runCatching { player.stop() }; runCatching { player.release() } }, "plexify-vlc-stop").start()
  }

  private companion object {
    private var shared: LibVLC? = null
    /** It asks for one for the whole app. */
    fun library(context: Context): LibVLC = shared ?: LibVLC(context.applicationContext, arrayListOf("--no-video-title-show", "--no-stats", "--freetype-rel-fontsize=24", "--freetype-background-opacity=153", "--freetype-outline-thickness=0"))
      .also { it.setUserAgent("TVWebplayer", ExoPlayback.USER_AGENT); shared = it }
  }
}
