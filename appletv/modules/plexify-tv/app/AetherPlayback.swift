import AetherEngine
import Combine
internal import PlexifyTV
import UIKit

/// Found by name from the PlexifyTV module (see PlaybackEngines). AetherEngine is a Swift package, which a
/// pod can't depend on, so this part is compiled in the app itself: plugins/aether-engine.js puts it there.
@objc(PlexAetherFactory)
final class AetherFactory: NSObject, PlaybackEngineFactory {
  static func make(url: URL, headers: [String: String], startAt: Double, live: Bool, audioOnly: Bool) -> PlaybackEngine {
    MainActor.assumeIsolated { AetherPlayback(url: url, headers: headers, startAt: startAt, live: live, audioOnly: audioOnly) }
  }
}

/// AetherEngine's player: opens nearly everything, HDR and Dolby included, and deinterlaces broadcast TV.
@MainActor
final class AetherPlayback: @preconcurrency PlaybackEngine {
  /// It asks for one engine for the whole app. The newest video has it.
  private static let shared: AetherEngine? = {
    let engine = try? AetherEngine()
    engine?.nativeAudioSessionActivationEnabled = true
    engine?.deactivatesAudioSessionOnStop = true
    return engine
  }()
  private static weak var current: AetherPlayback?

  weak var delegate: PlaybackEngineDelegate?

  private let url: URL
  private let headers: [String: String]
  private let startAt: Double
  private let live: Bool
  private let audioOnly: Bool
  private let surface = AetherPlayerView(frame: .zero)
  private let subtitles = SubtitleView()
  private var subscriptions: Set<AnyCancellable> = []
  private var wantsToPlay = true
  private var opened = false // until then, the engine may still be telling of the video before
  private var finished = false

  init(url: URL, headers: [String: String], startAt: Double, live: Bool, audioOnly: Bool) {
    self.url = url
    self.headers = headers
    self.startAt = startAt
    self.live = live
    self.audioOnly = audioOnly
  }

  private var engine: AetherEngine? { Self.current === self ? Self.shared : nil }

  func start(in view: UIView) {
    surface.isUserInteractionEnabled = false
    view.addSubview(surface)
    view.addSubview(subtitles)
    layout(in: view.bounds)
    guard let engine = Self.shared else { fail("The player couldn't start."); return }
    Self.current = self
    engine.bind(view: surface)
    delegate?.engine(self, state: .loading, message: nil)
    listen(to: engine)

    var options = LoadOptions()
    options.httpHeaders = headers
    options.isLive = live
    if audioOnly, url.pathExtension.lowercased() == "m3u8" {
      // Radio playlists may only be renewed every 20 seconds, which the engine's own reader takes for a stop
      options.nativeRemoteHLS = true
      // It opens the station a second time to check its video. There is none, and providers limit connections
      options.nativeRemoteHLSIngestFallback = false
      // Providers send it in bursts, up to 18 seconds apart, and the usual 12 seconds behind live run out. This is as far
      // back as most stations' lists go, and it still starts at once
      options.liveEdgeCushionSeconds = 30
      options.liveRebufferResumeSeconds = 8
    } else {
      options.audioOnly = audioOnly
    }
    options.matchContentEnabled = Self.matchesContent(view)
    open(engine) { [url, startAt, live] in
      try await engine.load(url: url, startPosition: startAt > 0 && !live ? startAt : nil, options: options)
    }
  }

  private func open(_ engine: AetherEngine, _ load: @escaping @MainActor () async throws -> Void) {
    Task { [weak self] in
      do {
        try await load()
        guard let self, self.engine != nil else { return }
        self.opened = true
        if !self.wantsToPlay { engine.pause() } else if engine.playbackPhase == .paused { engine.play() }
        self.report(engine.playbackPhase)
        self.reportTracks()
      } catch is CancellationError {
        // Another video took its place
      } catch {
        guard let self, self.engine != nil else { return }
        self.fail(error.localizedDescription)
      }
    }
  }

  /// The engine lets go of the video when the app is left, and brings it back only when asked.
  /// - Returns: whether it had to.
  @discardableResult
  private func restore() -> Bool {
    guard opened, !finished, let engine, engine.needsForegroundVideoRestore else { return false }
    opened = false
    delegate?.engine(self, state: .loading, message: nil)
    open(engine) { [wantsToPlay] in
      _ = try await engine.reloadAtCurrentPosition { $0.autoplay = wantsToPlay }
    }
    return true
  }

  /// Whether the person lets apps change the TV's frame rate and HDR mode.
  private static func matchesContent(_ view: UIView) -> Bool {
    #if targetEnvironment(simulator)
    return false
    #else
    return view.window?.avDisplayManager.isDisplayCriteriaMatchingEnabled ?? false
    #endif
  }

  private func listen(to engine: AetherEngine) {
    // Each is told just before it changes, so they're looked at a moment later
    engine.$playbackPhase.receive(on: DispatchQueue.main)
      .sink { [weak self] in self?.report($0) }.store(in: &subscriptions)
    engine.clock.$currentTime.throttle(for: .milliseconds(500), scheduler: DispatchQueue.main, latest: true)
      .sink { [weak self] _ in self?.reportTime() }.store(in: &subscriptions)
    Publishers.Merge4(
      engine.$audioTracks.map { _ in () }, engine.$subtitleTracks.map { _ in () },
      engine.$activeAudioTrackIndex.map { _ in () }, engine.$activeSubtitleTrackIndex.map { _ in () }
    ).receive(on: DispatchQueue.main)
      .sink { [weak self] in self?.reportTracks() }.store(in: &subscriptions)
    engine.$subtitleCues.combineLatest(engine.clock.$sourceTime).receive(on: DispatchQueue.main)
      .sink { [weak self] cues, time in
        guard let self, self.opened, self.engine != nil else { return }
        self.subtitles.show(cues.filter { $0.startTime <= time && $0.endTime > time })
      }.store(in: &subscriptions)
    // A channel it can't bring back by itself: the app opens it again
    engine.liveSourceReset.receive(on: DispatchQueue.main)
      .sink { [weak self] in self?.fail("The channel stopped.") }.store(in: &subscriptions)
    // Back in the app. Live TV is opened again by the app, from now instead of where it was left.
    NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification).receive(on: DispatchQueue.main)
      .sink { [weak self] _ in if self?.live == false { self?.restore() } }.store(in: &subscriptions)
  }

  // MARK: - Telling the app

  private func fail(_ message: String) {
    guard !finished else { return }
    finished = true
    delegate?.engine(self, state: .failed, message: message)
  }

  private func report(_ phase: PlaybackPhase) {
    guard opened, !finished, engine != nil else { return }
    switch phase {
    case .idle: break
    case .loading: delegate?.engine(self, state: .loading, message: nil)
    case .playing: delegate?.engine(self, state: .playing, message: nil)
    case .paused: delegate?.engine(self, state: .paused, message: nil)
    case .seeking, .rebuffering, .stalled: delegate?.engine(self, state: .buffering, message: nil)
    case .ended:
      finished = true
      delegate?.engine(self, state: .ended, message: nil)
    case .error(let message): fail(message)
    @unknown default: break
    }
  }

  private func reportTime() {
    guard opened, !finished, let engine else { return }
    let buffered = engine.clock.bufferedPosition
    delegate?.engine(
      self, position: engine.clock.currentTime, duration: live ? 0 : engine.duration, buffered: buffered.isFinite ? buffered : 0,
      date: audioOnly ? engine.currentAVPlayerItem?.currentDate() : nil
    )
  }

  private func reportTracks() {
    guard opened, let engine else { return }
    let track = { (info: TrackInfo, active: Int?) in
      MediaTrack(id: info.id, label: info.name, language: info.language, selected: info.id == active, forced: info.isForced)
    }
    delegate?.engineTracksChanged(
      self,
      audio: engine.audioTracks.map { track($0, engine.activeAudioTrackIndex) },
      subtitles: engine.subtitleTracks.map { track($0, engine.activeSubtitleTrackIndex) }
    )
  }

  // MARK: - PlaybackEngine

  func play() {
    wantsToPlay = true
    if opened, !restore() { engine?.play() }
  }

  func pause() {
    wantsToPlay = false
    if opened { engine?.pause() }
  }

  func seek(to seconds: Double) {
    guard let engine else { return }
    Task { await engine.seek(to: max(0, seconds)) }
  }

  func selectAudio(_ id: Int) { engine?.selectAudioTrack(index: id) }

  func selectSubtitle(_ id: Int?) {
    if let id { engine?.selectSubtitleTrack(index: id) } else { engine?.clearSubtitle() }
  }

  func addSubtitle(_ url: URL) {
    guard let engine else { return }
    let track = engine.addExternalSubtitleTrack(ExternalSubtitleTrack(url: url))
    engine.selectSubtitleTrack(index: track.id)
  }

  func liftSubtitles(_ share: Double) { subtitles.lift = share }

  func layout(in bounds: CGRect) {
    surface.frame = bounds
    subtitles.frame = bounds
  }

  func stop() {
    subscriptions = []
    // Not when a newer video has the engine: it's that one's to stop
    if let engine {
      Self.current = nil
      engine.stop()
    }
    Self.shared?.unbind(view: surface)
    surface.removeFromSuperview()
    subtitles.removeFromSuperview()
  }
}

/// The engine hands over subtitles as words or pictures and leaves the drawing to the app.
private final class SubtitleView: UIView {
  private var cues: [SubtitleCue] = []
  /// How far up those at the bottom go, as a share of the height.
  var lift = 0.0 {
    didSet { if lift != oldValue { draw() } }
  }

  init() {
    super.init(frame: .zero)
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) { fatalError("Not used") }

  func show(_ next: [SubtitleCue]) {
    guard next != cues else { return }
    cues = next
    draw()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    draw()
  }

  private func draw() {
    subviews.forEach { $0.removeFromSuperview() }
    guard bounds.height > 0 else { return }
    var top = bounds.height * 0.06
    var bottom = bounds.height * (0.94 - lift)
    for cue in cues {
      switch cue.body {
      case .image(let image):
        addSubview(picture(image))
      case .text, .richText:
        let label = words(cue)
        guard let text = label.attributedText, text.length > 0 else { continue }
        // On a dark backing: captions are often over white graphics
        let pad = CGSize(width: bounds.height / 60, height: bounds.height / 180)
        let fit = label.sizeThatFits(CGSize(width: bounds.width * 0.8, height: .greatestFiniteMagnitude))
        let size = CGSize(width: ceil(fit.width) + pad.width * 2, height: ceil(fit.height) + pad.height * 2)
        let atTop = (cue.placement?.alignment ?? 2) >= 7
        if !atTop { bottom -= size.height }
        let backing = UIView(frame: CGRect(x: (bounds.width - size.width) / 2, y: atTop ? top : bottom, width: size.width, height: size.height))
        if atTop { top += size.height }
        backing.backgroundColor = UIColor(white: 0, alpha: 0.6)
        backing.layer.cornerRadius = bounds.height / 110
        label.frame = backing.bounds.insetBy(dx: pad.width, dy: pad.height)
        backing.addSubview(label)
        addSubview(backing)
      }
    }
  }

  private func words(_ cue: SubtitleCue) -> UILabel {
    // A 24th of the picture's height, in a guide-sized picture too
    let size = bounds.height / 24
    let text = NSMutableAttributedString()
    let add = { (words: String, color: UIColor, bold: Bool, italic: Bool) in
      var font = UIFont.systemFont(ofSize: size, weight: bold ? .bold : .medium)
      if italic, let slanted = font.fontDescriptor.withSymbolicTraits(font.fontDescriptor.symbolicTraits.union(.traitItalic)) {
        font = UIFont(descriptor: slanted, size: size)
      }
      text.append(NSAttributedString(string: words, attributes: [.font: font, .foregroundColor: color]))
    }
    if case .richText(let runs) = cue.body {
      for run in runs {
        let color = run.color.map { UIColor(red: CGFloat($0.r) / 255, green: CGFloat($0.g) / 255, blue: CGFloat($0.b) / 255, alpha: 1) }
        add(run.text, color ?? .white, run.isBold, run.isItalic)
      }
    } else {
      add(cue.text ?? "", .white, false, false)
    }
    let label = UILabel()
    label.numberOfLines = 0
    label.textAlignment = .center
    label.attributedText = text
    label.layer.shadowColor = UIColor.black.cgColor
    label.layer.shadowOpacity = 1
    label.layer.shadowRadius = size / 12
    label.layer.shadowOffset = CGSize(width: 0, height: size / 24)
    return label
  }

  /// Its place is in shares of its canvas, which is as wide as the picture and centred on it.
  private func picture(_ image: SubtitleImage) -> UIView {
    let shape = image.canvasSize.width > 0 && image.canvasSize.height > 0 ? image.canvasSize : CGSize(width: 16, height: 9)
    let scale = min(bounds.width / shape.width, bounds.height / shape.height)
    let canvas = CGSize(width: shape.width * scale, height: shape.height * scale)
    let view = UIImageView(image: UIImage(cgImage: image.cgImage))
    let up = image.position.midY > 0.5 ? bounds.height * lift : 0
    view.frame = CGRect(
      x: (bounds.width - canvas.width) / 2 + image.position.minX * canvas.width,
      y: (bounds.height - canvas.height) / 2 + image.position.minY * canvas.height - up,
      width: image.position.width * canvas.width,
      height: image.position.height * canvas.height
    )
    return view
  }
}
