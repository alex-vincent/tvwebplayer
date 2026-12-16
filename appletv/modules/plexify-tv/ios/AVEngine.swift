import AVFoundation
import AVKit
import UIKit

/// Apple's player: HLS channels and MP4 files, with HDR and Dolby passed on to the TV.
final class AVEngine: NSObject, PlaybackEngine {
  weak var delegate: PlaybackEngineDelegate?

  private let player = AVPlayer()
  private let layer = AVPlayerLayer()
  private let asset: AVURLAsset
  private let item: AVPlayerItem
  private let startAt: Double
  private let live: Bool
  private weak var hostView: UIView?
  private var observers: [NSKeyValueObservation] = []
  private var notifications: [NSObjectProtocol] = []
  private var timeObserver: Any?
  private var audible: AVMediaSelectionGroup?
  private var legible: AVMediaSelectionGroup?
  private var wantsToPlay = true
  private var stopped = false
  private var ended = false

  init(url: URL, headers: [String: String], startAt: Double, live: Bool) {
    asset = AVURLAsset(url: url, options: headers.isEmpty ? nil : ["AVURLAssetHTTPHeaderFieldsKey": headers])
    item = AVPlayerItem(asset: asset)
    self.startAt = startAt
    self.live = live
    super.init()
  }

  func start(in view: UIView) {
    hostView = view
    layer.player = player
    layer.videoGravity = .resizeAspect
    layer.frame = view.bounds
    view.layer.addSublayer(layer)
    player.allowsExternalPlayback = true
    player.appliesMediaSelectionCriteriaAutomatically = true

    observers = [
      item.observe(\.status, options: [.new]) { [weak self] item, _ in
        DispatchQueue.main.async { self?.statusChanged(item) }
      },
      player.observe(\.timeControlStatus, options: [.new]) { [weak self] _, _ in
        DispatchQueue.main.async { self?.reportState() }
      },
    ]
    let center = NotificationCenter.default
    notifications = [
      center.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
        guard let self, !self.stopped else { return }
        self.ended = true
        self.delegate?.engine(self, state: .ended, message: nil)
      },
      center.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self] note in
        let error = note.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
        self?.fail(error)
      },
    ]
    timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] _ in
      self?.reportTime()
    }
    delegate?.engine(self, state: .loading, message: nil)
    matchDisplay()
    player.replaceCurrentItem(with: item)
    if startAt > 0 && !live {
      player.seek(to: CMTime(seconds: startAt, preferredTimescale: 600), toleranceBefore: .positiveInfinity, toleranceAfter: .zero)
    }
    if wantsToPlay { player.play() }
  }

  /// Asks the TV to switch to the video's frame rate and HDR format, if the person allows it in Settings.
  private func matchDisplay() {
    #if !targetEnvironment(simulator)
    Task { @MainActor [weak self, asset] in
      guard let criteria = try? await asset.load(.preferredDisplayCriteria), let self, !self.stopped else { return }
      self.hostView?.window?.avDisplayManager.preferredDisplayCriteria = criteria
    }
    #endif
  }

  private func statusChanged(_ item: AVPlayerItem) {
    guard !stopped else { return }
    switch item.status {
    case .readyToPlay:
      loadTracks()
      reportState()
    case .failed:
      fail(item.error)
    default:
      break
    }
  }

  private func fail(_ error: Error?) {
    guard !stopped else { return }
    delegate?.engine(self, state: .failed, message: error?.localizedDescription ?? "The video couldn't be played.")
  }

  private func reportState() {
    guard !stopped, !ended, item.status != .failed else { return }
    switch player.timeControlStatus {
    case .playing: delegate?.engine(self, state: .playing, message: nil)
    case .paused: delegate?.engine(self, state: item.status == .readyToPlay ? .paused : .loading, message: nil)
    default: delegate?.engine(self, state: item.status == .readyToPlay ? .buffering : .loading, message: nil)
    }
  }

  private func reportTime() {
    guard !stopped else { return }
    let duration = item.duration.isNumeric ? item.duration.seconds : 0
    let position = player.currentTime().seconds
    let buffered = item.loadedTimeRanges.last.map { CMTimeRangeGetEnd($0.timeRangeValue).seconds } ?? 0
    delegate?.engine(self, position: position.isFinite ? position : 0, duration: duration, buffered: buffered.isFinite ? buffered : 0)
  }

  private func loadTracks() {
    Task { @MainActor [weak self, asset] in
      let audible = try? await asset.loadMediaSelectionGroup(for: .audible)
      let legible = try? await asset.loadMediaSelectionGroup(for: .legible)
      guard let self, !self.stopped else { return }
      self.audible = audible
      self.legible = legible
      self.reportTracks()
    }
  }

  private func tracks(_ group: AVMediaSelectionGroup?) -> [MediaTrack] {
    guard let group else { return [] }
    let current = item.currentMediaSelection.selectedMediaOption(in: group)
    return group.options.enumerated().compactMap { index, option in
      // Forced subtitles show on their own
      if option.hasMediaCharacteristic(.containsOnlyForcedSubtitles) { return nil }
      return MediaTrack(id: index, label: option.displayName, language: option.extendedLanguageTag, selected: option == current)
    }
  }

  private func reportTracks() {
    delegate?.engineTracksChanged(self, audio: tracks(audible), subtitles: tracks(legible))
  }

  func play() {
    wantsToPlay = true
    ended = false
    player.play()
  }

  func pause() {
    wantsToPlay = false
    player.pause()
  }

  func seek(to seconds: Double) {
    ended = false
    let tolerance = CMTime(seconds: 1, preferredTimescale: 600)
    player.seek(to: CMTime(seconds: max(0, seconds), preferredTimescale: 600), toleranceBefore: tolerance, toleranceAfter: tolerance) { [weak self] _ in
      DispatchQueue.main.async { self?.reportTime() }
    }
  }

  func selectAudio(_ id: Int) {
    guard let group = audible, group.options.indices.contains(id) else { return }
    item.select(group.options[id], in: group)
    reportTracks()
  }

  func selectSubtitle(_ id: Int?) {
    guard let group = legible else { return }
    item.select(id.flatMap { group.options.indices.contains($0) ? group.options[$0] : nil }, in: group)
    reportTracks()
  }

  func addSubtitle(_ url: URL) {} // Apple's player has no way to: the app switches to VLC's

  func layout(in bounds: CGRect) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layer.frame = bounds
    CATransaction.commit()
  }

  func stop() {
    guard !stopped else { return }
    stopped = true
    observers.forEach { $0.invalidate() }
    observers = []
    notifications.forEach(NotificationCenter.default.removeObserver)
    notifications = []
    if let timeObserver { player.removeTimeObserver(timeObserver) }
    timeObserver = nil
    #if !targetEnvironment(simulator)
    hostView?.window?.avDisplayManager.preferredDisplayCriteria = nil
    #endif
    player.pause()
    player.replaceCurrentItem(with: nil)
    layer.player = nil
    layer.removeFromSuperlayer()
  }
}
