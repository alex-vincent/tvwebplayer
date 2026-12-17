import AVFoundation
import ShazamKit

/// Asks Shazam for the song in a few seconds of sound, the way Apple provides. The app's identifier has to have ShazamKit
/// turned on in the Apple developer account, or every question is refused.
enum SongFinder {
  struct Song {
    let item: SHMatchedMediaItem
    /// How far into the sound asked about `item.matchOffset` is for, in seconds.
    let start: Double
  }

  /// `audio`: AAC (ADTS) or MP3 frames. Nil when there's no song in it that Shazam knows.
  static func find(audio: Data, kind: String) async throws -> Song? {
    let (samples, start) = SongSignature.middle(of: try SongSignature.decode(audio, kind: kind))
    guard
      let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Double(SongSignature.rate), channels: 1, interleaved: true),
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
      let target = buffer.int16ChannelData?[0]
    else { return nil }
    buffer.frameLength = buffer.frameCapacity
    for (i, sample) in samples.enumerated() { target[i] = sample }

    let generator = SHSignatureGenerator()
    try generator.append(buffer, at: nil)
    switch await SHSession().result(from: generator.signature()) {
    case .match(let match): return match.mediaItems.first.map { Song(item: $0, start: start) }
    case .noMatch: return nil
    case .error(let error, _): throw error
    @unknown default: return nil
    }
  }
}
