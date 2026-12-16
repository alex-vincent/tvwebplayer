import TVVLCKit
import UIKit

/// VLC's player, for what Apple's can't open: MKV and AVI files, MPEG-TS, DTS and TrueHD audio,
/// and subtitles from a separate file.
final class VLCEngine: NSObject, PlaybackEngine, VLCMediaPlayerDelegate {
  weak var delegate: PlaybackEngineDelegate?

  // Subtitles a 24th of the picture's height: VLC's own size (a 16th) is for small screens
  private let player: VLCMediaPlayer = VLCMediaPlayer(options: ["--freetype-rel-fontsize=24"])
  private let url: URL
  private let headers: [String: String]
  private let startAt: Double
  private let live: Bool
  private let surface = UIView()
  private var stopped = false
  private var ended = false
  private var started = false
  private var wantsToPlay = true
  private var lastTracks = ""

  init(url: URL, headers: [String: String], startAt: Double, live: Bool) {
    self.url = url
    self.headers = headers
    self.startAt = startAt
    self.live = live
    super.init()
  }

  func start(in view: UIView) {
    surface.frame = view.bounds
    surface.backgroundColor = .black
    surface.isUserInteractionEnabled = false
    view.addSubview(surface)

    let media = VLCMedia(url: url)
    media.addOption(":network-caching=\(live ? 1500 : 3000)")
    if let agent = headers["User-Agent"] { media.addOption(":http-user-agent=\(agent)") }
    if let referrer = headers["Referer"] { media.addOption(":http-referrer=\(referrer)") }
    if startAt > 0 && !live { media.addOption(":start-time=\(Int(startAt))") }
    player.delegate = self
    player.drawable = surface
    player.media = media
    delegate?.engine(self, state: .loading, message: nil)
    if wantsToPlay { player.play() }
  }

  // MARK: - VLCMediaPlayerDelegate (called on the main thread)

  func mediaPlayerStateChanged(_ aNotification: Notification) {
    DispatchQueue.main.async { [weak self] in self?.reportState() }
  }

  func mediaPlayerTimeChanged(_ aNotification: Notification) {
    DispatchQueue.main.async { [weak self] in self?.reportTime() }
  }

  private var duration: Double {
    Double(player.media?.length.intValue ?? 0) / 1000
  }

  private func reportState() {
    guard !stopped, !ended else { return }
    switch player.state {
    case .error:
      delegate?.engine(self, state: .failed, message: "The video couldn't be opened.")
    case .ended:
      ended = true
      // Over before anything showed: it never opened
      delegate?.engine(self, state: started ? .ended : .failed, message: started ? nil : "The video couldn't be opened.")
    case .stopped:
      if started {
        ended = true
        delegate?.engine(self, state: .ended, message: nil)
      } else {
        // An address with nothing behind it goes from opening to an error to stopped within a moment, and
        // only the last is seen here. Looked at again shortly, in case it was just starting.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
          guard let self, !self.stopped, !self.started, !self.ended, self.player.state == .stopped || self.player.state == .error else { return }
          self.ended = true
          self.delegate?.engine(self, state: .failed, message: "The video couldn't be opened.")
        }
      }
    case .paused:
      delegate?.engine(self, state: .paused, message: nil)
    case .playing:
      delegate?.engine(self, state: .playing, message: nil)
    case .opening:
      delegate?.engine(self, state: .loading, message: nil)
    case .buffering:
      // VLC also says "buffering" while the picture moves: only believe it when it isn't playing
      if !player.isPlaying { delegate?.engine(self, state: started ? .buffering : .loading, message: nil) }
    case .esAdded:
      reportTracks()
    @unknown default:
      break
    }
  }

  private func reportTime() {
    guard !stopped, !ended else { return }
    let position = Double(player.time.intValue) / 1000
    if !started {
      started = true
      delegate?.engine(self, state: .playing, message: nil)
    }
    delegate?.engine(self, position: position, duration: live ? 0 : duration, buffered: 0)
    reportTracks()
  }

  private func tracks(names: [Any]?, indexes: [Any]?, current: Int32) -> [MediaTrack] {
    let names = names as? [String] ?? []
    let indexes = (indexes as? [NSNumber] ?? []).map(\.intValue)
    return zip(indexes, names).compactMap { index, name in
      guard index >= 0 else { return nil } // -1 is VLC's "Disable"
      // "Track 1 - [English]", "SDH - [English]"
      let language = name.range(of: #"\[([^\]]+)\]\s*$"#, options: .regularExpression)
        .map { String(name[$0]).trimmingCharacters(in: CharacterSet(charactersIn: "[] ")) }
      return MediaTrack(id: index, label: name, language: language, selected: index == Int(current))
    }
  }

  private func reportTracks() {
    let audio = tracks(names: player.audioTrackNames, indexes: player.audioTrackIndexes, current: player.currentAudioTrackIndex)
    let subtitles = tracks(names: player.videoSubTitlesNames, indexes: player.videoSubTitlesIndexes, current: player.currentVideoSubTitleIndex)
    let signature = (audio + subtitles).map { "\($0.id)\($0.label)\($0.selected)" }.joined(separator: "|")
    guard signature != lastTracks else { return }
    lastTracks = signature
    delegate?.engineTracksChanged(self, audio: audio, subtitles: subtitles)
  }

  func play() {
    wantsToPlay = true
    if !player.isPlaying { player.play() }
  }

  func pause() {
    wantsToPlay = false
    if player.isPlaying { player.pause() }
  }

  func seek(to seconds: Double) {
    guard !live else { return }
    player.time = VLCTime(int: Int32(max(0, seconds) * 1000))
  }

  func selectAudio(_ id: Int) {
    player.currentAudioTrackIndex = Int32(id)
    reportTracks()
  }

  func selectSubtitle(_ id: Int?) {
    player.currentVideoSubTitleIndex = Int32(id ?? -1)
    reportTracks()
  }

  func addSubtitle(_ url: URL) {
    player.addPlaybackSlave(url, type: .subtitle, enforce: true)
  }

  func layout(in bounds: CGRect) {
    surface.frame = bounds
  }

  func stop() {
    guard !stopped else { return }
    stopped = true
    player.delegate = nil
    // Stopping waits for the network, so not on the main thread. The player is kept until it's done.
    let player = self.player
    let surface = self.surface
    DispatchQueue.global(qos: .userInitiated).async {
      player.stop()
      DispatchQueue.main.async {
        player.drawable = nil
        surface.removeFromSuperview()
      }
    }
  }
}
