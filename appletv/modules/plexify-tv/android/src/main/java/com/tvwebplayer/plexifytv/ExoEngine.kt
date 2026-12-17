package com.tvwebplayer.plexifytv

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.common.VideoSize
import androidx.media3.ui.SubtitleView
import android.view.Gravity
import android.view.SurfaceView
import android.view.TextureView
import android.view.View

/**
 * The TV's own decoders, through Media3: HLS, DASH, MPEG-TS, MP4 and MKV, with HDR and surround sound passed to the TV.
 * What they can't decode goes to VLC (see VlcEngine).
 */
@OptIn(UnstableApi::class)
class ExoEngine(private val context: Context, private val request: PlaybackRequest) : PlaybackEngine {
  override var listener: PlaybackListener? = null

  private var player: ExoPlayer? = null
  private var view: FrameLayout? = null
  private var frame: AspectRatioFrameLayout? = null
  private var picture: View? = null
  private var subtitleView: SubtitleView? = null
  private var compact = false
  private val handler = Handler(Looper.getMainLooper())
  private var wantsToPlay = true
  private var finished = false
  private var opened = false
  private var retriedSurface = false
  private var asHls = false // tried again as HLS: an address with no ending that says what it is
  private var subtitles = listOf<MediaItem.SubtitleConfiguration>()
  private var audioTracks = listOf<Pair<Tracks.Group, Int>>()
  private var textTracks = listOf<Pair<Tracks.Group, Int>>()
  private var lift = 0.0

  private val ticker = object : Runnable {
    override fun run() {
      reportTime()
      handler.postDelayed(this, 500)
    }
  }

  override fun start(container: ViewGroup) {
    val match = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    val view = FrameLayout(context).apply {
      setBackgroundColor(Color.BLACK)
      isFocusable = false
      descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
      layoutParams = match
    }
    val frame = AspectRatioFrameLayout(context).apply {
      resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
      layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER)
    }
    val subtitles = SubtitleView(context).apply { layoutParams = match }
    styleSubtitles(subtitles)
    view.addView(frame)
    view.addView(subtitles)
    container.addView(view)
    this.view = view
    this.frame = frame
    this.subtitleView = subtitles
    open(request.startAt)
  }

  /** The surface the picture is drawn on: see PlaybackEngine.setCompact. */
  private fun attachPicture() {
    if (request.audioOnly) return
    val frame = frame ?: return
    val player = player ?: return
    val old = picture
    val next: View = if (compact) TextureView(context) else SurfaceView(context)
    next.layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    frame.addView(next, 0)
    if (next is TextureView) player.setVideoTextureView(next) else player.setVideoSurfaceView(next as SurfaceView)
    old?.let { frame.removeView(it) }
    picture = next
    relayout()
  }

  private fun relayout() {
    view?.let(::layOut)
  }

  override fun setCompact(compact: Boolean) {
    if (compact == this.compact && picture != null) return
    this.compact = compact
    attachPicture()
  }

  private fun open(at: Double) {
    val headers = HashMap(request.headers)
    val agent = headers.remove("User-Agent") ?: headers.remove("user-agent") ?: USER_AGENT
    val http = DefaultHttpDataSource.Factory()
      .setUserAgent(agent)
      .setDefaultRequestProperties(headers)
      .setAllowCrossProtocolRedirects(true)
      .setConnectTimeoutMs(15_000)
      .setReadTimeoutMs(20_000)
    // Broadcast streams: find every programme, and keep subtitles sent as DVB or teletext
    val extractors = DefaultExtractorsFactory()
      .setTsExtractorFlags(DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS or DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES)
      .setConstantBitrateSeekingEnabled(true)
    val sources = DefaultMediaSourceFactory(http, extractors)
    val renderers = DefaultRenderersFactory(context)
      .setEnableDecoderFallback(true)
      .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_OFF)
    val load = DefaultLoadControl.Builder()
      .setBufferDurationsMs(if (request.live) 15_000 else 30_000, 60_000, 1_500, 3_000)
      .build()
    val player = ExoPlayer.Builder(context, renderers)
      .setMediaSourceFactory(sources)
      .setLoadControl(load)
      .setAudioAttributes(
        AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(if (request.audioOnly) C.AUDIO_CONTENT_TYPE_MUSIC else C.AUDIO_CONTENT_TYPE_MOVIE).build(),
        true,
      )
      .setHandleAudioBecomingNoisy(true)
      .setVideoChangeFrameRateStrategy(C.VIDEO_CHANGE_FRAME_RATE_STRATEGY_ONLY_IF_SEAMLESS)
      .build()
    this.player = player
    player.addListener(events)
    player.addListener(object : Player.Listener {
      override fun onVideoSizeChanged(size: VideoSize) {
        if (size.width > 0 && size.height > 0) {
          frame?.setAspectRatio(size.width * size.pixelWidthHeightRatio / size.height)
          relayout()
        }
      }
      override fun onCues(cueGroup: androidx.media3.common.text.CueGroup) {
        subtitleView?.setCues(cueGroup.cues)
      }
    })
    picture = null
    if (request.audioOnly) {
      // Radio: a station that sends a picture too has it left alone
      player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, true).build()
    } else {
      attachPicture()
    }

    val item = MediaItem.Builder().setUri(Uri.parse(request.uri)).setSubtitleConfigurations(subtitles)
    if (asHls) item.setMimeType(MimeTypes.APPLICATION_M3U8)
    if (request.live) item.setLiveConfiguration(MediaItem.LiveConfiguration.Builder().setTargetOffsetMs(if (request.audioOnly) 30_000 else C.TIME_UNSET).build())
    player.setMediaItem(item.build(), if (at > 0 && !request.live) (at * 1000).toLong() else C.TIME_UNSET)
    player.playWhenReady = wantsToPlay
    player.prepare()
    listener?.onState(this, PlaybackState.LOADING, null)
    handler.removeCallbacks(ticker)
    handler.post(ticker)
  }

  private fun styleSubtitles(view: SubtitleView?) {
    view ?: return
    // As the Apple TV app: white, a 24th of the picture's height, on a dark backing (captions are often over white graphics)
    view.setStyle(CaptionStyleCompat(Color.WHITE, Color.argb(153, 0, 0, 0), Color.TRANSPARENT, CaptionStyleCompat.EDGE_TYPE_NONE, Color.BLACK, Typeface.create("sans-serif-medium", Typeface.NORMAL)))
    view.setFractionalTextSize(1f / 24 / 0.85f)
    view.setApplyEmbeddedStyles(true)
    view.setApplyEmbeddedFontSizes(false)
    view.setBottomPaddingFraction((0.06 + lift).toFloat())
  }

  private val events = object : Player.Listener {
    override fun onPlaybackStateChanged(state: Int) = report()
    override fun onIsPlayingChanged(isPlaying: Boolean) = report()
    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) = report()

    override fun onPlayerError(error: PlaybackException) {
      if (finished) return
      val player = player ?: return
      val position = if (request.live) 0.0 else maxOf(0.0, player.currentPosition / 1000.0)
      // The picture's surface went as it was being swapped (see setCompact): carry on with a new one
      val surfaceGone = generateSequence(error as Throwable) { it.cause }.any { it is IllegalArgumentException && it.message?.contains("surface", true) == true }
      if (surfaceGone && !retriedSurface) {
        retriedSurface = true
        player.clearVideoSurface()
        attachPicture()
        player.prepare()
        return
      }
      when (error.errorCode) {
        PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED, PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED -> {
          if (!asHls && !request.uri.substringBefore('?').lowercase().endsWith(".m3u8")) {
            asHls = true
            reopen(position)
          } else {
            unsupported(position)
          }
        }
        PlaybackException.ERROR_CODE_DECODER_INIT_FAILED, PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED,
        PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED, PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES,
        PlaybackException.ERROR_CODE_DECODING_FAILED, PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED -> unsupported(position)
        PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW -> {
          player.seekToDefaultPosition()
          player.prepare()
        }
        else -> fail(message(error))
      }
    }

    override fun onTracksChanged(tracks: Tracks) {
      // Sound or a picture the TV has no decoder for: VLC has its own
      val video = tracks.groups.filter { it.type == C.TRACK_TYPE_VIDEO }
      val audio = tracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
      if ((!request.audioOnly && video.isNotEmpty() && video.none { it.isSupported }) || (audio.isNotEmpty() && audio.none { it.isSupported })) {
        unsupported(if (request.live) 0.0 else (player?.currentPosition ?: 0) / 1000.0)
        return
      }
      reportTracks(tracks)
    }

    override fun onTimelineChanged(timeline: Timeline, reason: Int) = reportTime()
  }

  private fun reopen(position: Double) {
    release()
    open(position)
  }

  private fun unsupported(position: Double) {
    if (finished) return
    finished = true
    release()
    listener?.onUnsupported(this, position)
  }

  private fun message(error: PlaybackException): String = when (error.errorCode) {
    PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS -> {
      val status = (error.cause as? androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException)?.responseCode
      if (status != null) "The server answered with an error ($status)." else "The server answered with an error."
    }
    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT ->
      "The server couldn't be reached."
    PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND -> "The video wasn't found."
    else -> error.localizedMessage ?: "This couldn't be played."
  }

  private fun fail(message: String) {
    if (finished) return
    finished = true
    listener?.onState(this, PlaybackState.FAILED, message)
  }

  private fun report() {
    if (finished) return
    val player = player ?: return
    when (player.playbackState) {
      Player.STATE_IDLE -> {}
      Player.STATE_BUFFERING -> listener?.onState(this, if (opened) PlaybackState.BUFFERING else PlaybackState.LOADING, null)
      Player.STATE_READY -> {
        opened = true
        listener?.onState(this, if (player.playWhenReady) PlaybackState.PLAYING else PlaybackState.PAUSED, null)
      }
      Player.STATE_ENDED -> {
        finished = true
        listener?.onState(this, PlaybackState.ENDED, null)
      }
    }
  }

  private fun reportTime() {
    if (finished || !opened) return
    val player = player ?: return
    val duration = if (request.live || player.duration == C.TIME_UNSET) 0.0 else player.duration / 1000.0
    var date: Double? = null
    if (request.audioOnly && !player.currentTimeline.isEmpty) {
      val window = player.currentTimeline.getWindow(player.currentMediaItemIndex, Timeline.Window())
      if (window.windowStartTimeMs != C.TIME_UNSET) date = (window.windowStartTimeMs + player.currentPosition) / 1000.0
    }
    listener?.onTime(this, player.currentPosition / 1000.0, duration, player.bufferedPosition / 1000.0, date)
  }

  private fun label(format: Format): String = format.label ?: ""

  private fun reportTracks(tracks: Tracks) {
    val audio = ArrayList<Pair<Tracks.Group, Int>>()
    val text = ArrayList<Pair<Tracks.Group, Int>>()
    for (group in tracks.groups) {
      for (i in 0 until group.length) {
        if (!group.isTrackSupported(i, true)) continue
        when (group.type) {
          C.TRACK_TYPE_AUDIO -> audio.add(group to i)
          C.TRACK_TYPE_TEXT -> text.add(group to i)
        }
      }
    }
    audioTracks = audio
    textTracks = text
    fun track(index: Int, entry: Pair<Tracks.Group, Int>): MediaTrack {
      val format = entry.first.getTrackFormat(entry.second)
      return MediaTrack(index, label(format), format.language?.takeIf { it != C.LANGUAGE_UNDETERMINED }, entry.first.isTrackSelected(entry.second), format.selectionFlags and C.SELECTION_FLAG_FORCED != 0)
    }
    listener?.onTracks(this, audio.mapIndexed(::track), text.mapIndexed(::track))
  }

  override fun play() {
    wantsToPlay = true
    player?.let {
      if (it.playbackState == Player.STATE_IDLE) it.prepare()
      it.playWhenReady = true
    }
  }

  override fun pause() {
    wantsToPlay = false
    player?.playWhenReady = false
  }

  override fun seek(seconds: Double) {
    player?.seekTo((maxOf(0.0, seconds) * 1000).toLong())
  }

  override fun selectAudio(id: Int) {
    val (group, index) = audioTracks.getOrNull(id) ?: return
    val player = player ?: return
    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
      .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, index))
      .build()
  }

  override fun selectSubtitle(id: Int?) {
    val player = player ?: return
    val builder = player.trackSelectionParameters.buildUpon()
    val entry = id?.let { textTracks.getOrNull(it) }
    if (entry == null) {
      builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).clearOverridesOfType(C.TRACK_TYPE_TEXT)
    } else {
      builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false).setOverrideForType(TrackSelectionOverride(entry.first.mediaTrackGroup, entry.second))
    }
    player.trackSelectionParameters = builder.build()
  }

  override fun addSubtitle(uri: String) {
    val path = Uri.parse(uri).lastPathSegment?.lowercase() ?: ""
    val mime = when {
      path.endsWith(".vtt") -> MimeTypes.TEXT_VTT
      path.endsWith(".ass") || path.endsWith(".ssa") -> MimeTypes.TEXT_SSA
      path.endsWith(".ttml") || path.endsWith(".dfxp") || path.endsWith(".xml") -> MimeTypes.APPLICATION_TTML
      else -> MimeTypes.APPLICATION_SUBRIP
    }
    subtitles = subtitles + MediaItem.SubtitleConfiguration.Builder(Uri.parse(uri))
      .setMimeType(mime)
      .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
      .setId("added-${subtitles.size}")
      .build()
    val position = (player?.currentPosition ?: 0) / 1000.0
    // It's chosen once it's there: the text track whose id ends with the one given
    val wanted = "added-${subtitles.size - 1}"
    reopen(position)
    player?.addListener(object : Player.Listener {
      override fun onTracksChanged(tracks: Tracks) {
        val index = textTracks.indexOfFirst { it.first.getTrackFormat(it.second).id?.endsWith(wanted) == true }
        if (index >= 0) {
          player?.removeListener(this)
          selectSubtitle(index)
        }
      }
    })
  }

  override fun liftSubtitles(share: Double) {
    lift = share
    subtitleView?.setBottomPaddingFraction((0.06 + share).toFloat())
  }

  private fun release() {
    handler.removeCallbacks(ticker)
    player?.removeListener(events)
    player?.release()
    player = null
    subtitleView?.setCues(emptyList())
  }

  override fun stop() {
    finished = true
    release()
    view?.let { (it.parent as? ViewGroup)?.removeView(it) }
    view = null
    frame = null
    picture = null
    subtitleView = null
  }

  companion object {
    const val USER_AGENT = "TVWebplayer/1.0 (Android TV)"
  }
}
