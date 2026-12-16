import Compression
import Foundation

/// Downloads an XMLTV guide to a file, unzips it if needed and reads it, off the main thread.
final class GuideLoader: NSObject, URLSessionDownloadDelegate {
  struct Failure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
  }

  private var continuation: CheckedContinuation<URL, Error>?
  private let onProgress: (Double) -> Void
  private let expectedBytes: Double

  init(expectedBytes: Double, onProgress: @escaping (Double) -> Void) {
    self.expectedBytes = expectedBytes
    self.onProgress = onProgress
  }

  func download(_ url: URL) async throws -> URL {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 60 // nothing arriving for this long
    configuration.timeoutIntervalForResource = 15 * 60
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    defer { session.finishTasksAndInvalidate() }
    return try await withCheckedThrowingContinuation { continuation in
      self.continuation = continuation
      var request = URLRequest(url: url)
      request.setValue("application/xml, text/xml, */*", forHTTPHeaderField: "Accept")
      session.downloadTask(with: request).resume()
    }
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                  totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
    let total = max(Double(totalBytesExpectedToWrite), expectedBytes)
    let written = Double(totalBytesWritten)
    onProgress(total > 0 ? min(0.97, written / total) : 0.9 * (1 - exp(-written / 40e6)))
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
    let status = (downloadTask.response as? HTTPURLResponse)?.statusCode ?? 200
    guard (200..<300).contains(status) else {
      finish(.failure(Failure(message: "The guide server answered with an error (\(status)).")))
      return
    }
    // The file is deleted once this returns
    let kept = FileManager.default.temporaryDirectory.appendingPathComponent("guide-\(UUID().uuidString).xml")
    do {
      try FileManager.default.moveItem(at: location, to: kept)
      finish(.success(kept))
    } catch {
      finish(.failure(error))
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if let error { finish(.failure(error)) }
  }

  private func finish(_ result: Result<URL, Error>) {
    continuation?.resume(with: result)
    continuation = nil
  }

  /// A .gz file's contents; other files as they are.
  static func contents(of file: URL) throws -> Data {
    let data = try Data(contentsOf: file, options: .mappedIfSafe)
    guard data.count > 18, data[0] == 0x1F, data[1] == 0x8B else { return data }
    let flags = data[3]
    var offset = 10
    if flags & 4 != 0 { offset += 2 + Int(data[offset]) + Int(data[offset + 1]) << 8 }
    for flag: UInt8 in [8, 16] where flags & flag != 0 {
      while offset < data.count, data[offset] != 0 { offset += 1 }
      offset += 1
    }
    if flags & 2 != 0 { offset += 2 }
    guard offset < data.count else { throw Failure(message: "The guide file is damaged.") }

    var out = Data()
    let filter = try OutputFilter(.decompress, using: .zlib) { if let chunk = $0 { out.append(chunk) } }
    let step = 1 << 20
    while offset < data.count {
      let end = min(data.count, offset + step)
      try filter.write(data.subdata(in: offset..<end))
      offset = end
    }
    try filter.finalize()
    return out
  }

  static func json(_ guide: [String: [GuideProgramme]]) throws -> String {
    let object = guide.mapValues { list in
      list.map { p -> [String: Any] in
        var item: [String: Any] = ["title": p.title, "description": p.description, "startMs": p.startMs, "endMs": p.endMs]
        if let sub = p.subTitle { item["subTitle"] = sub }
        return item
      }
    }
    return String(decoding: try JSONSerialization.data(withJSONObject: object), as: UTF8.self)
  }
}
