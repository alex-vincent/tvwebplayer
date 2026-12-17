import UIKit

public struct MediaTrack {
  let id: Int
  let label: String
  let language: String?
  let selected: Bool
  let forced: Bool // subtitles for signs and foreign lines only

  public init(id: Int, label: String, language: String?, selected: Bool, forced: Bool) {
    self.id = id
    self.label = label
    self.language = language
    self.selected = selected
    self.forced = forced
  }

  var dictionary: [String: Any] {
    ["id": id, "label": label, "language": language ?? "", "selected": selected, "forced": forced]
  }
}

public enum PlaybackState: String {
  case loading, buffering, playing, paused, ended, failed
}

public protocol PlaybackEngineDelegate: AnyObject {
  func engine(_ engine: PlaybackEngine, state: PlaybackState, message: String?)
  /// `date`: the moment that's heard, where a radio station gives times.
  func engine(_ engine: PlaybackEngine, position: Double, duration: Double, buffered: Double, date: Date?)
  func engineTracksChanged(_ engine: PlaybackEngine, audio: [MediaTrack], subtitles: [MediaTrack])
}

/// What PlexVideoView asks of a player. AetherEngine's is in app/AetherPlayback.swift. Main thread only.
public protocol PlaybackEngine: AnyObject {
  var delegate: PlaybackEngineDelegate? { get set }
  func start(in view: UIView)
  func play()
  func pause()
  func seek(to seconds: Double)
  func selectAudio(_ id: Int)
  func selectSubtitle(_ id: Int?) // nil: off
  func addSubtitle(_ url: URL)
  func liftSubtitles(_ share: Double) // of the picture's height: above the controls while they show
  func layout(in bounds: CGRect)
  func stop()
}

/// Makes the player, which is compiled in the app rather than in this module.
public protocol PlaybackEngineFactory: AnyObject {
  static func make(url: URL, headers: [String: String], startAt: Double, live: Bool, audioOnly: Bool) -> PlaybackEngine
}

enum PlaybackEngines {
  static let aether = NSClassFromString("PlexAetherFactory") as? PlaybackEngineFactory.Type
}
