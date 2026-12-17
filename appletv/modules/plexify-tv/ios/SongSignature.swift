import AVFoundation
import Foundation

/// For when ShazamKit can't be used (see SongFinder.swift). What Shazam knows a song by, made from a few seconds of it: the website's src/utils/shazam.js, which takes many seconds
/// to run in the app's JavaScript. It has to give the same answer as that one.
enum SongSignature {
  struct Failure: LocalizedError {
    let errorDescription: String?
  }

  static let rate = 16000
  static let seconds = 12 // what's used: the middle of a longer clip

  /// `start`: where in the clip the part used begins, in seconds.
  struct Signature {
    let uri: String
    let milliseconds: Int
    let start: Double
  }

  /// `audio`: AAC (ADTS) or MP3 frames.
  static func make(audio: Data, kind: String) throws -> Signature {
    make(samples: try decode(audio, kind: kind))
  }

  /// The part that's used, and where in the clip it begins, in seconds.
  static func middle(of samples: [Int16]) -> (samples: [Int16], start: Double) {
    let length = seconds * rate
    let start = samples.count > length ? samples.count / 2 - length / 2 : 0
    return (Array(samples[start..<min(samples.count, start + length)]), Double(start) / Double(rate))
  }

  static func make(samples: [Int16]) -> Signature {
    let (part, start) = middle(of: samples)
    return Signature(
      uri: "data:audio/vnd.shazam.sig;base64," + encode(peaks(of: part), count: part.count).base64EncodedString(),
      milliseconds: part.count * 1000 / rate,
      start: start
    )
  }

  // MARK: - Samples

  /// 16 kHz, one channel.
  static func decode(_ audio: Data, kind: String) throws -> [Int16] {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).\(kind == "mp3" ? "mp3" : "aac")")
    try audio.write(to: url)
    defer { try? FileManager.default.removeItem(at: url) }

    let file = try AVAudioFile(forReading: url)
    let from = file.processingFormat
    guard
      let mono = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: from.sampleRate, channels: 1, interleaved: false),
      let to = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Double(rate), channels: 1, interleaved: true),
      let converter = AVAudioConverter(from: mono, to: to),
      let piece = AVAudioPCMBuffer(pcmFormat: from, frameCapacity: 16384)
    else { throw Failure(errorDescription: "The station's sound can't be read.") }
    converter.sampleRateConverterQuality = AVAudioQuality.high.rawValue

    var samples: [Int16] = []
    var failed: NSError?
    while true {
      guard let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: 8192) else { break }
      let status = converter.convert(to: out, error: &failed) { _, state in
        // The end of the file reads as nothing or as an error
        guard (try? file.read(into: piece)) != nil, piece.frameLength > 0,
              let mixed = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: piece.frameLength),
              let channels = piece.floatChannelData, let target = mixed.floatChannelData?[0]
        else {
          state.pointee = .endOfStream
          return nil
        }
        mixed.frameLength = piece.frameLength
        let count = Int(from.channelCount)
        for i in 0..<Int(piece.frameLength) {
          var sum: Float = 0
          for channel in 0..<count { sum += channels[channel][i] }
          target[i] = sum / Float(count)
        }
        state.pointee = .haveData
        return mixed
      }
      if let data = out.int16ChannelData?[0] { samples.append(contentsOf: UnsafeBufferPointer(start: data, count: Int(out.frameLength))) }
      if status != .haveData { break }
    }
    if let failed { throw failed }
    guard samples.count >= rate * 3 else { throw Failure(errorDescription: "There's too little sound to go by.") }
    return samples
  }

  // MARK: - Peaks

  private struct Peak {
    let frame: Int
    let magnitude: Int
    let bin: Int
  }

  private static let frame = 2048
  private static let hop = 128
  private static let bins = frame / 2 + 1
  private static let history = 256
  private static let peakLag = 45
  private static let referenceLag = 48

  private static func peaks(of samples: [Int16]) -> [[Peak]] {
    let fft = FFT(size: frame)
    let hann = (1...frame).map { Float(pow(sin(Double.pi * Double($0) / Double(frame + 1)), 2)) }
    var power = [[Float]](repeating: [Float](repeating: 0, count: bins), count: history)
    var spread = power
    var bands = [[Peak]](repeating: [], count: 4)
    var window = [Float](repeating: 0, count: frame)
    var windowed = window
    var count = 0
    func slot(_ lag: Int) -> Int { (count + history - 1 - lag) % history }

    var offset = 0
    while offset + hop <= samples.count {
      window.removeFirst(hop)
      for i in offset..<(offset + hop) { window.append(Float(samples[i])) }
      for i in 0..<frame { windowed[i] = window[i] * hann[i] }
      offset += hop
      count += 1

      let now = slot(0)
      fft.power(of: windowed, into: &power[now])
      spread[now] = power[now]
      for bin in 0..<(bins - 2) { spread[now][bin] = max(power[now][bin], power[now][bin + 1], power[now][bin + 2]) }
      for lag in [1, 3, 6] {
        let earlier = slot(lag)
        for bin in 0..<bins where spread[now][bin] > spread[earlier][bin] { spread[earlier][bin] = spread[now][bin] }
      }
      guard count > peakLag else { continue }

      let candidate = slot(peakLag)
      let reference = slot(referenceLag)
      let neighbours = [4, 7, 14, 21, 28, 35, 42].flatMap { [slot(referenceLag - $0), slot(referenceLag + $0)] }
      for bin in 10...1014 {
        let value = power[candidate][bin]
        let below = bin - 1
        guard value >= 1 / 64, value >= spread[reference][below],
              [2, 3, 6, 9].allSatisfy({ value > spread[reference][below - $0] && value > spread[reference][below + $0] }),
              neighbours.allSatisfy({ value > spread[$0][below] })
        else { continue }
        let magnitude = logMagnitude(value)
        let refined = refine(bin, logMagnitude(power[candidate][bin - 1]), magnitude, logMagnitude(power[candidate][bin + 1]))
        guard let band = band(of: refined * 125 / 1024) else { continue }
        bands[band].append(Peak(frame: count - 1 - peakLag, magnitude: min(65535, Int(magnitude)), bin: refined))
      }
    }
    return bands
  }

  private static func logMagnitude(_ power: Float) -> Float { max(Float(log(Double(power))), 1 / 64) * 1477.3 + 6144 }

  private static func refine(_ bin: Int, _ below: Float, _ peak: Float, _ above: Float) -> Int {
    let curvature = peak * 2 - below - above
    let shift = (above - below) * 32 / curvature
    let whole = shift.isNaN ? 0 : Int(min(max(shift, -2_147_483_648), 2_147_483_520))
    return (bin * 64 + whole) & 0xffff
  }

  private static func band(of hz: Int) -> Int? {
    switch hz {
    case 250...519: 0
    case 520...1449: 1
    case 1450...3499: 2
    case 3500...5500: 3
    default: nil
    }
  }

  private final class FFT {
    private let size: Int
    private let reversed: [Int]
    private let cosines: [Double]
    private let sines: [Double]
    private var re: [Double]
    private var im: [Double]

    init(size: Int) {
      self.size = size
      let bits = size.trailingZeroBitCount
      reversed = (0..<size).map { i in (0..<bits).reduce(0) { $0 | ((i >> $1) & 1) << (bits - 1 - $1) } }
      cosines = (0..<(size / 2)).map { cos(-2 * Double.pi * Double($0) / Double(size)) }
      sines = (0..<(size / 2)).map { sin(-2 * Double.pi * Double($0) / Double(size)) }
      re = [Double](repeating: 0, count: size)
      im = re
    }

    func power(of input: [Float], into out: inout [Float]) {
      for i in 0..<size {
        re[reversed[i]] = Double(input[i])
        im[i] = 0
      }
      re.withUnsafeMutableBufferPointer { re in
        im.withUnsafeMutableBufferPointer { im in
          var length = 2
          while length <= size {
            let half = length / 2
            let step = size / length
            for start in stride(from: 0, to: size, by: length) {
              for k in 0..<half {
                let c = cosines[k * step], s = sines[k * step]
                let a = start + k, b = a + half
                let tr = re[b] * c - im[b] * s
                let ti = re[b] * s + im[b] * c
                re[b] = re[a] - tr
                im[b] = im[a] - ti
                re[a] += tr
                im[a] += ti
              }
            }
            length *= 2
          }
          for bin in 0...(size / 2) { out[bin] = max(Float((re[bin] * re[bin] + im[bin] * im[bin]) / 131072), 1e-10) }
        }
      }
    }
  }

  // MARK: - Shazam's format

  private static func encode(_ bands: [[Peak]], count: Int) -> Data {
    func words(_ values: [UInt32]) -> [UInt8] { values.flatMap { v in [0, 8, 16, 24].map { UInt8(truncatingIfNeeded: v >> $0) } } }
    var body: [UInt8] = []
    for (band, peaks) in bands.enumerated() where !peaks.isEmpty {
      var bytes: [UInt8] = []
      var previous = 0
      for peak in peaks {
        var delta = peak.frame - previous
        if delta >= 0xff {
          bytes += [0xff] + words([UInt32(peak.frame)])
          delta = 0
        }
        bytes += [UInt8(delta), UInt8(peak.magnitude & 0xff), UInt8(peak.magnitude >> 8), UInt8(peak.bin & 0xff), UInt8(peak.bin >> 8)]
        previous = peak.frame
      }
      body += words([0x6003_0040 + UInt32(band), UInt32(bytes.count)]) + bytes
      while body.count % 4 != 0 { body.append(0) }
    }
    let length = UInt32(body.count + 8)
    let rest = words([
      length, 0x9411_9c00, 0, 0, 0, 3 << 27 /* 16 kHz */, 0, 0,
      UInt32(count + rate * 24 / 100), 0x007c_0000, 0x4000_0000, length,
    ]) + body
    return Data(words([0xcafe_2580, crc32(rest)]) + rest)
  }

  private static func crc32(_ bytes: [UInt8]) -> UInt32 {
    ~bytes.reduce(~UInt32(0)) { crc, byte in
      (0..<8).reduce(crc ^ UInt32(byte)) { c, _ in c & 1 == 1 ? 0xedb8_8320 ^ (c >> 1) : c >> 1 }
    }
  }
}
