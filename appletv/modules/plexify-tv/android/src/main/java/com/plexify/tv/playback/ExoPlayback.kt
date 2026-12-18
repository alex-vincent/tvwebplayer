package com.plexify.tv.playback

import android.content.Context
import android.hardware.display.DisplayManager
import android.net.Uri
import android.os.Build
import android.view.Surface
import android.view.SurfaceView
import android.view.View
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.DefaultHlsExtractorFactory
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory

/** The TV's own decoders, with HDR and Dolby passed on to the TV and its sound system. */
@OptIn(UnstableApi::class)
internal class ExoPlayback(
  private val context: Context,
  private val opening: Opening,
  private val listener: PlaybackEngine.Listener,
) : PlaybackEngine, Player.Listener {
  private var hls = Uri.parse(opening.url).path.orEmpty().endsWith(".m3u8", ignoreCase = true)
  private var triedHls = hls
  private var ready = false // it has played: from then on, waiting is "buffering"
  private var finished = false
  private var lastState: PlaybackState? = null

  override val surface: View? = if (opening.audioOnly) null else SurfaceView(context)
  override var aspect = 0f
    private set
  override val keepsInBackground get() = !opening.live && ready && !finished

  private val player: ExoPlayer = ExoPlayer.Builder(context, DefaultRenderersFactory(context).setEnableDecoderFallback(true).setMediaCodecSelector(decoders))
    .setLoadControl(loadControl())
    .setAudioAttributes(
      AudioAttributes.Builder().setUsage(C.USAGE_MEDIA)
        .setContentType(if (opening.audioOnly) C.AUDIO_CONTENT_TYPE_MUSIC else C.AUDIO_CONTENT_TYPE_MOVIE).build(),
      true,
    )
    .setHandleAudioBecomingNoisy(true)
    .build()

  private val decoders get() = if (!EMULATOR) MediaCodecSelector.DEFAULT else MediaCodecSelector { type, secure, tunneled ->
    MediaCodecSelector.DEFAULT.getDecoderInfos(type, secure, tunneled).sortedBy { it.hardwareAccelerated }
  }

  override val position get() = player.currentPosition / 1000.0
  override val duration get() = if (opening.live || player.duration == C.TIME_UNSET) 0.0 else player.duration / 1000.0
  override val buffered get() = player.bufferedPosition / 1000.0

  private fun loadControl() = DefaultLoadControl.Builder().apply {
    // Radio comes in bursts, up to 18 seconds apart: once it has run out, it waits for more than a moment's worth
    if (opening.audioOnly) setBufferDurationsMs(50_000, 90_000, 1_000, 8_000)
  }.build()

  override fun start(playing: Boolean) {
    player.addListener(this)
    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
      .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, opening.audioOnly)
      // Only what's chosen: the app turns on the language last used
      .setIgnoredTextSelectionFlags(C.SELECTION_FLAG_DEFAULT or C.SELECTION_FLAG_FORCED)
      .build()
    (surface as? SurfaceView)?.let(player::setVideoSurfaceView)
    tell(PlaybackState.LOADING)
    player.playWhenReady = playing
    load(if (opening.live) C.TIME_UNSET else (opening.startAt * 1000).toLong())
  }

  private fun load(at: Long) {
    if (at == C.TIME_UNSET) player.setMediaSource(source()) else player.setMediaSource(source(), at)
    player.prepare()
  }

  private fun source(): MediaSource {
    val http = DefaultHttpDataSource.Factory()
      .setUserAgent(USER_AGENT)
      .setAllowCrossProtocolRedirects(true)
      .setConnectTimeoutMs(15_000)
      .setReadTimeoutMs(20_000)
      .setDefaultRequestProperties(opening.headers)
    val data = DefaultDataSource.Factory(context, http)
    val item = MediaItem.Builder().setUri(opening.url).apply {
      if (hls) setMimeType(MimeTypes.APPLICATION_M3U8)
      // Never sped up or slowed down to keep its distance from live: it can be heard
      val live = MediaItem.LiveConfiguration.Builder().setMinPlaybackSpeed(1f).setMaxPlaybackSpeed(1f)
      if (opening.audioOnly) live.setTargetOffsetMs(30_000)
      setLiveConfiguration(live.build())
    }.build()
    val tsFlags = DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES or DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS
    if (hls) {
      return HlsMediaSource.Factory(data).setExtractorFactory(DefaultHlsExtractorFactory(tsFlags, true)).createMediaSource(item)
    }
    val extractors = DefaultExtractorsFactory()
      .setTsExtractorFlags(tsFlags)
      .setTsSubtitleFormats(listOf(Format.Builder().setSampleMimeType(MimeTypes.APPLICATION_CEA608).build()))
      .setConstantBitrateSeekingEnabled(true)
    return ProgressiveMediaSource.Factory(data, extractors).createMediaSource(item)
  }

  // Telling the app

  private fun tell(state: PlaybackState, message: String? = null) {
    if (finished || state == lastState) return
    lastState = state
    if (state == PlaybackState.FAILED || state == PlaybackState.ENDED) finished = true
    listener.onState(this, state, message)
  }

  private fun report() {
    when (player.playbackState) {
      Player.STATE_BUFFERING -> tell(if (ready) PlaybackState.BUFFERING else PlaybackState.LOADING)
      Player.STATE_READY -> {
        ready = true
        // Another app has the sound for a moment (the assistant): it goes on by itself
        tell(if (player.playWhenReady) PlaybackState.PLAYING else PlaybackState.PAUSED)
      }
      Player.STATE_ENDED -> tell(PlaybackState.ENDED)
      else -> {}
    }
  }

  override fun onPlaybackStateChanged(playbackState: Int) = report()
  override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) = report()

  override fun onPlayerError(error: PlaybackException) {
    if (finished) return
    when (error.errorCode) {
      // Paused or stuck for longer than the server keeps: on from now
      PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW -> {
        player.seekToDefaultPosition()
        player.prepare()
      }
      PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED -> {
        if (triedHls) return unsupported(error)
        // A playlist whose address doesn't say so
        triedHls = true
        hls = true
        load(if (opening.live) C.TIME_UNSET else (opening.startAt * 1000).toLong())
      }
      PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED,
      PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED,
      PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED,
      PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
      PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED,
      PlaybackException.ERROR_CODE_DECODING_FAILED,
      PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES,
      PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
      PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED,
      PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED -> unsupported(error)
      PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
      PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT -> tell(PlaybackState.FAILED, "The server couldn't be reached.")
      PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS -> {
        val status = generateSequence<Throwable>(error) { it.cause }
          .filterIsInstance<androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException>().firstOrNull()?.responseCode
        tell(PlaybackState.FAILED, "The server answered with an error${status?.let { " ($it)" } ?: ""}.")
      }
      else -> tell(PlaybackState.FAILED, "The video couldn't be played (${error.errorCodeName.removePrefix("ERROR_CODE_").lowercase().replace('_', ' ')}).")
    }
  }

  private fun unsupported(error: PlaybackException) {
    finished = true
    listener.onUnsupported(this, error.message ?: "This TV can't decode it.")
  }

  // Tracks

  private fun id(group: Int, track: Int) = group * 1000 + track

  /**
   * Broadcast captions are inside the picture, and a channel doesn't say whether it has any. So they're read from the
   * start without being shown, and only offered once there are some.
   */
  private var chosenText: Int? = null
  private val captioned = HashSet<Int>()
  private fun isCaptions(format: Format) = format.sampleMimeType == MimeTypes.APPLICATION_CEA608 || format.sampleMimeType == MimeTypes.APPLICATION_CEA708

  override fun onTracksChanged(tracks: Tracks) {
    if (finished || tracks.isEmpty) return
    val lacking = listOf(C.TRACK_TYPE_VIDEO to "picture", C.TRACK_TYPE_AUDIO to "sound")
      .filter { (type) -> !(opening.audioOnly && type == C.TRACK_TYPE_VIDEO) }
      .firstOrNull { (type) -> tracks.containsType(type) && !tracks.isTypeSupported(type, true) }
    if (lacking != null) {
      finished = true
      listener.onUnsupported(this, "This TV can't decode its ${lacking.second}.")
      return
    }
    matchFrameRate(tracks)
    listenForCaptions(tracks)
    reportTracks(tracks)
  }

  private fun listenForCaptions(tracks: Tracks) {
    if (chosenText != null || tracks.isTypeSelected(C.TRACK_TYPE_TEXT)) return
    val group = tracks.groups.firstOrNull { it.type == C.TRACK_TYPE_TEXT && it.isSupported && isCaptions(it.getTrackFormat(0)) } ?: return
    override(C.TRACK_TYPE_TEXT, group, 0)
  }

  private fun override(type: Int, group: Tracks.Group, track: Int) {
    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
      .clearOverridesOfType(type)
      .addOverride(TrackSelectionOverride(group.mediaTrackGroup, track))
      .build()
  }

  private fun reportTracks(tracks: Tracks = player.currentTracks) {
    val audio = ArrayList<MediaTrack>()
    val subtitles = ArrayList<MediaTrack>()
    tracks.groups.forEachIndexed { g, group ->
      for (t in 0 until group.length) {
        val format = group.getTrackFormat(t)
        if (!group.isTrackSupported(t)) continue
        val id = id(g, t)
        val forced = format.selectionFlags and C.SELECTION_FLAG_FORCED != 0
        when (group.type) {
          C.TRACK_TYPE_AUDIO -> audio += MediaTrack(id, format.label.orEmpty(), format.language, group.isTrackSelected(t), false)
          C.TRACK_TYPE_TEXT -> if (!isCaptions(format) || id in captioned) {
            val label = format.label ?: if (isCaptions(format) && format.language == null) "Captions" else ""
            subtitles += MediaTrack(id, label, format.language, id == chosenText, forced)
          }
        }
      }
    }
    // One sound in several qualities isn't a choice
    listener.onTracks(this, if (hls) audio.distinctBy { it.label to it.language }.let { if (it.any(MediaTrack::selected)) it else audio } else audio, subtitles)
  }

  override fun onCues(group: CueGroup) {
    if (chosenText != null) { listener.onCues(this, group.cues); return }
    if (group.cues.isEmpty()) return
    player.currentTracks.groups.forEachIndexed { g, tracks ->
      if (tracks.type != C.TRACK_TYPE_TEXT) return@forEachIndexed
      for (t in 0 until tracks.length) if (tracks.isTrackSelected(t) && captioned.add(id(g, t))) reportTracks()
    }
  }

  override fun selectAudio(id: Int) {
    val group = player.currentTracks.groups.getOrNull(id / 1000) ?: return
    if (group.type == C.TRACK_TYPE_AUDIO) override(C.TRACK_TYPE_AUDIO, group, id % 1000)
  }

  override fun selectSubtitle(id: Int?) {
    chosenText = id
    listener.onCues(this, emptyList())
    val group = id?.let { player.currentTracks.groups.getOrNull(it / 1000) }
    if (group != null && group.type == C.TRACK_TYPE_TEXT) {
      override(C.TRACK_TYPE_TEXT, group, id % 1000)
    } else {
      player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().clearOverridesOfType(C.TRACK_TYPE_TEXT).build()
    }
    reportTracks()
  }

  // Picture

  override fun onVideoSizeChanged(size: VideoSize) {
    if (size.width == 0 || size.height == 0) return
    aspect = size.width * size.pixelWidthHeightRatio / size.height
    surface?.requestLayout()
  }

  /** The TV goes to the video's frame rate, when the person has turned that on in its settings. */
  private fun matchFrameRate(tracks: Tracks) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val view = surface as? SurfaceView ?: return
    if (context.getSystemService(DisplayManager::class.java).matchContentFrameRateUserPreference != DisplayManager.MATCH_CONTENT_FRAMERATE_ALWAYS) return
    val rate = tracks.groups.filter { it.type == C.TRACK_TYPE_VIDEO && it.isSelected }
      .firstNotNullOfOrNull { g -> (0 until g.length).filter(g::isTrackSelected).map { g.getTrackFormat(it).frameRate }.firstOrNull { it > 0 } } ?: return
    if (!view.holder.surface.isValid) return
    player.videoChangeFrameRateStrategy = C.VIDEO_CHANGE_FRAME_RATE_STRATEGY_OFF // or it would ask for something else
    runCatching { view.holder.surface.setFrameRate(rate, Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE, Surface.CHANGE_FRAME_RATE_ALWAYS) }
  }

  // Controls

  override fun play() { player.play() }
  override fun pause() { player.pause() }
  override fun seek(seconds: Double) { player.seekTo((seconds.coerceAtLeast(0.0) * 1000).toLong()) }

  override fun stop() {
    finished = true
    player.removeListener(this)
    player.release()
  }

  companion object {
    const val USER_AGENT = "TVWebplayer/1.0 (Android TV)"
    /** Its pretend video chip decodes everything and shows only the first few pictures. */
    val EMULATOR = Build.HARDWARE == "ranchu" || Build.HARDWARE == "goldfish"
  }
}
