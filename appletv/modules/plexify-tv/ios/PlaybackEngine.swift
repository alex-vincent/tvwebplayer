import UIKit

struct MediaTrack {
  let id: Int
  let label: String
  let language: String?
  let selected: Bool

  var dictionary: [String: Any] {
    ["id": id, "label": label, "language": language ?? "", "selected": selected]
  }
}

enum PlaybackState: String {
  case loading, buffering, playing, paused, ended, failed
}

protocol PlaybackEngineDelegate: AnyObject {
  func engine(_ engine: PlaybackEngine, state: PlaybackState, message: String?)
  func engine(_ engine: PlaybackEngine, position: Double, duration: Double, buffered: Double)
  func engineTracksChanged(_ engine: PlaybackEngine, audio: [MediaTrack], subtitles: [MediaTrack])
}

/// One way of playing a video: Apple's player (AVEngine) or VLC's (VLCEngine). Main thread only.
protocol PlaybackEngine: AnyObject {
  var delegate: PlaybackEngineDelegate? { get set }
  func start(in view: UIView)
  func play()
  func pause()
  func seek(to seconds: Double)
  func selectAudio(_ id: Int)
  func selectSubtitle(_ id: Int?) // nil: off
  func addSubtitle(_ url: URL)
  func layout(in bounds: CGRect)
  func stop()
}
