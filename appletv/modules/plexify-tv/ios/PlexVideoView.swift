import AVFoundation
import ExpoModulesCore
import UIKit

struct VideoSource: Record {
  @Field var uri: String = ""
  @Field var engine: String = "av" // "av" | "vlc"
  @Field var startAt: Double = 0
  @Field var live: Bool = false
  @Field var headers: [String: String] = [:]
  @Field var attempt: Int = 0 // raised to load the same address again
}

final class PlexVideoView: ExpoView, PlaybackEngineDelegate {
  let onState = EventDispatcher()
  let onTime = EventDispatcher()
  let onTracks = EventDispatcher()

  private var engine: PlaybackEngine?
  private var loaded = ""
  var source: VideoSource?
  var paused = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .black
    clipsToBounds = true
    isUserInteractionEnabled = false
  }

  /// Called once React has set every prop.
  func update() {
    let key = source.map { "\($0.engine)|\($0.uri)|\($0.startAt)|\($0.attempt)" } ?? ""
    if key != loaded {
      loaded = key
      engine?.stop()
      engine = nil
      load()
    } else if paused {
      engine?.pause()
    } else {
      engine?.play()
    }
  }

  private func load() {
    guard let source, !source.uri.isEmpty else { return }
    guard let url = URL(string: source.uri) ?? source.uri.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed).flatMap(URL.init(string:)) else {
      onState(["state": PlaybackState.failed.rawValue, "message": "The address isn't valid."])
      return
    }
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
    try? AVAudioSession.sharedInstance().setActive(true)
    let next: PlaybackEngine = source.engine == "vlc"
      ? VLCEngine(url: url, headers: source.headers, startAt: source.startAt, live: source.live)
      : AVEngine(url: url, headers: source.headers, startAt: source.startAt, live: source.live)
    next.delegate = self
    engine = next
    if paused { next.pause() }
    next.start(in: self)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    engine?.layout(in: bounds)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      if engine == nil && loaded.isEmpty && source != nil { update() }
      return
    }
    // React can take a view out and put it straight back: only stop when it's really gone
    DispatchQueue.main.async { [weak self] in
      guard let self, self.window == nil else { return }
      self.engine?.stop()
      self.engine = nil
      self.loaded = ""
    }
  }

  deinit {
    let engine = self.engine
    DispatchQueue.main.async { engine?.stop() }
  }

  func seek(_ seconds: Double) { engine?.seek(to: seconds) }
  func selectAudio(_ id: Int) { engine?.selectAudio(id) }
  func selectSubtitle(_ id: Int?) { engine?.selectSubtitle(id) }
  func addSubtitle(_ uri: String) { URL(string: uri).map { engine?.addSubtitle($0) } }

  // MARK: - PlaybackEngineDelegate

  func engine(_ engine: PlaybackEngine, state: PlaybackState, message: String?) {
    guard engine === self.engine || self.engine == nil else { return }
    onState(["state": state.rawValue, "message": message ?? ""])
  }

  func engine(_ engine: PlaybackEngine, position: Double, duration: Double, buffered: Double) {
    guard engine === self.engine else { return }
    onTime(["position": position, "duration": duration, "buffered": buffered])
  }

  func engineTracksChanged(_ engine: PlaybackEngine, audio: [MediaTrack], subtitles: [MediaTrack]) {
    guard engine === self.engine else { return }
    onTracks(["audio": audio.map(\.dictionary), "subtitles": subtitles.map(\.dictionary)])
  }
}
