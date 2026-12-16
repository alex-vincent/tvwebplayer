import Foundation

/// Reads an XMLTV guide, keeping only wanted channels and times. Scans the bytes directly rather than
/// with an XML parser: guides run past 100 MB, and one stray "&" in them would stop a strict parser.
/// Same rules as the website's src/utils/epgWorker.js. Foundation only, so it can be tested anywhere.
public struct GuideOptions {
  public var keys: Set<String>
  public var from: Double // epoch ms
  public var to: Double
  public var pastKeys: Set<String> // channels with catch-up keep more of their past
  public var pastFrom: Double

  public init(keys: Set<String>, from: Double, to: Double, pastKeys: Set<String> = [], pastFrom: Double = 0) {
    self.keys = keys
    self.from = from
    self.to = to
    self.pastKeys = pastKeys
    self.pastFrom = pastFrom
  }
}

public struct GuideProgramme {
  public var title: String
  public var subTitle: String?
  public var description: String
  public var startMs: Double
  public var endMs: Double
}

public enum GuideParser {
  static let maxDescription = 300

  public static func parse(_ data: Data, options: GuideOptions, progress: ((Double) -> Void)? = nil) -> [String: [GuideProgramme]] {
    var out: [String: [GuideProgramme]] = [:]
    let open = Array("<programme".utf8)
    let close = Array("</programme>".utf8)
    data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
      guard let base = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
      let count = raw.count
      var at = 0
      var seen = 0
      while let start = find(open, base, at, count) {
        seen += 1
        if seen % 5000 == 0 { progress?(Double(start) / Double(max(count, 1))) }
        guard let tagEnd = tagEnd(base, start + open.count, count) else { break }
        let selfClosed = base[tagEnd - 1] == 0x2F
        let attributes = text(base, start + open.count, tagEnd)
        let bodyStart = tagEnd + 1
        let bodyEnd = selfClosed ? bodyStart : (find(close, base, bodyStart, count) ?? count)
        at = selfClosed ? bodyStart : min(count, bodyEnd + close.count)

        guard let channel = attribute("channel", in: attributes),
              options.keys.isEmpty || options.keys.contains(channel),
              let startMs = attribute("start", in: attributes).flatMap(time) else { continue }
        let endMs = attribute("stop", in: attributes).flatMap(time) ?? startMs
        let keepFrom = options.pastKeys.contains(channel) ? min(options.pastFrom, options.from) : options.from
        if endMs < keepFrom || startMs > options.to { continue }

        let body = text(base, bodyStart, bodyEnd)
        let title = element("title", in: body)
        var description = element("desc", in: body)
        if description.count > maxDescription { description = String(description.prefix(maxDescription)) + "…" }
        let sub = element("sub-title", in: body)
        out[channel, default: []].append(GuideProgramme(
          title: title, subTitle: sub.isEmpty || sub == title ? nil : sub, description: description, startMs: startMs, endMs: endMs
        ))
      }
    }
    for key in out.keys { out[key]?.sort { $0.startMs < $1.startMs } }
    return out
  }

  // MARK: - Scanning

  private static func find(_ needle: [UInt8], _ base: UnsafePointer<UInt8>, _ from: Int, _ count: Int) -> Int? {
    guard from < count else { return nil }
    return needle.withUnsafeBufferPointer { n -> Int? in
      guard let hit = memmem(base + from, count - from, n.baseAddress!, n.count) else { return nil }
      return UnsafeRawPointer(hit) - UnsafeRawPointer(base)
    }
  }

  /// The ">" that ends a tag, skipping any inside quotes.
  private static func tagEnd(_ base: UnsafePointer<UInt8>, _ from: Int, _ count: Int) -> Int? {
    var quote: UInt8 = 0
    var i = from
    while i < count {
      let c = base[i]
      if quote != 0 {
        if c == quote { quote = 0 }
      } else if c == 0x22 || c == 0x27 {
        quote = c
      } else if c == 0x3E {
        return i
      }
      i += 1
    }
    return nil
  }

  private static func text(_ base: UnsafePointer<UInt8>, _ from: Int, _ to: Int) -> String {
    guard to > from else { return "" }
    return String(decoding: UnsafeBufferPointer(start: base + from, count: to - from), as: UTF8.self)
  }

  static func attribute(_ name: String, in attributes: String) -> String? {
    var search = attributes.startIndex..<attributes.endIndex
    while let found = attributes.range(of: name, range: search) {
      search = found.upperBound..<attributes.endIndex
      if found.lowerBound > attributes.startIndex {
        let before = attributes[attributes.index(before: found.lowerBound)]
        if !before.isWhitespace && before != "\"" && before != "'" { continue }
      }
      var i = found.upperBound
      while i < attributes.endIndex, attributes[i].isWhitespace { i = attributes.index(after: i) }
      guard i < attributes.endIndex, attributes[i] == "=" else { continue }
      i = attributes.index(after: i)
      while i < attributes.endIndex, attributes[i].isWhitespace { i = attributes.index(after: i) }
      guard i < attributes.endIndex, attributes[i] == "\"" || attributes[i] == "'" else { continue }
      let quote = attributes[i]
      let valueStart = attributes.index(after: i)
      guard let end = attributes[valueStart...].firstIndex(of: quote) else { return nil }
      return decode(String(attributes[valueStart..<end]))
    }
    return nil
  }

  static func element(_ name: String, in body: String) -> String {
    var search = body.startIndex..<body.endIndex
    while let open = body.range(of: "<\(name)", range: search) {
      search = open.upperBound..<body.endIndex
      guard open.upperBound < body.endIndex else { return "" }
      let next = body[open.upperBound]
      guard next == ">" || next == "/" || next.isWhitespace else { continue }
      guard let tagEnd = body[open.upperBound...].firstIndex(of: ">") else { return "" }
      if body[body.index(before: tagEnd)] == "/" { return "" }
      let start = body.index(after: tagEnd)
      guard let close = body.range(of: "</\(name)>", range: start..<body.endIndex) else { return "" }
      return decode(String(body[start..<close.lowerBound]))
    }
    return ""
  }

  private static let entities: [String: String] = ["amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'"]

  static func decode(_ text: String) -> String {
    var out = text
    if out.contains("<![CDATA[") {
      out = out.replacingOccurrences(of: "<![CDATA[", with: "").replacingOccurrences(of: "]]>", with: "")
    }
    if out.contains("&") {
      var result = ""
      var i = out.startIndex
      while i < out.endIndex {
        if out[i] == "&", let end = out[i...].prefix(12).firstIndex(of: ";") {
          let code = String(out[out.index(after: i)..<end])
          if let value = entity(code) {
            result += value
            i = out.index(after: end)
            continue
          }
        }
        result.append(out[i])
        i = out.index(after: i)
      }
      out = result
    }
    return out.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private static func entity(_ code: String) -> String? {
    if code.hasPrefix("#") {
      let digits = code.dropFirst()
      let number = digits.first == "x" || digits.first == "X" ? UInt32(digits.dropFirst(), radix: 16) : UInt32(digits)
      return number.flatMap(Unicode.Scalar.init).map { String(Character($0)) }
    }
    return entities[code.lowercased()]
  }

  /// XMLTV time "YYYYMMDDHHmmss +HHMM" as epoch ms (no offset: UTC).
  public static func time(_ value: String) -> Double? {
    let chars = Array(value.trimmingCharacters(in: .whitespaces).utf8)
    func number(_ from: Int, _ length: Int) -> Int? {
      guard from + length <= chars.count else { return nil }
      var n = 0
      for c in chars[from..<(from + length)] {
        guard c >= 48 && c <= 57 else { return nil }
        n = n * 10 + Int(c - 48)
      }
      return n
    }
    guard let year = number(0, 4), let month = number(4, 2), let day = number(6, 2),
          let hour = number(8, 2), let minute = number(10, 2) else { return nil }
    let second = number(12, 2)
    var ms = Double(days(year, month, day)) * 86_400_000
      + Double(hour * 3600 + minute * 60 + (second ?? 0)) * 1000
    var i = second == nil ? 12 : 14
    while i < chars.count, chars[i] == 32 { i += 1 }
    if i < chars.count, chars[i] == 43 || chars[i] == 45 {
      let sign: Double = chars[i] == 43 ? -1 : 1
      let colon = i + 3 < chars.count && chars[i + 3] == 58 ? 1 : 0
      if let h = number(i + 1, 2), let m = number(i + 3 + colon, 2) { ms += sign * Double(h * 60 + m) * 60_000 }
    }
    return ms
  }

  /// Days since 1970-01-01 (proleptic Gregorian).
  private static func days(_ year: Int, _ month: Int, _ day: Int) -> Int {
    let y = month <= 2 ? year - 1 : year
    let era = (y >= 0 ? y : y - 399) / 400
    let yoe = y - era * 400
    let doy = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    return era * 146_097 + doe - 719_468
  }
}
