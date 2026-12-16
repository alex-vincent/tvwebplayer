import Foundation
import Network

/// A small web page the TV serves on the home network, so a phone can type the sign-in. Requests
/// must carry the code shown on the TV; what's sent goes straight to the app and nowhere else.
final class SetupServer {
  private var listener: NWListener?
  private let queue = DispatchQueue(label: "plexify.setup")
  private var waiting: [String: NWConnection] = [:]
  private var wrongCodes = 0
  let code = String(format: "%06d", Int.random(in: 0...999_999))
  private let page: String
  private let onMessage: (String, String) -> Void // (request id, JSON body)

  init(page: String, onMessage: @escaping (String, String) -> Void) {
    self.page = page
    self.onMessage = onMessage
  }

  /// Starts listening; gives the address to open on the phone.
  func start() async throws -> String {
    let listener = try NWListener(using: .tcp)
    self.listener = listener
    listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
    let port: UInt16 = try await withCheckedThrowingContinuation { continuation in
      var done = false
      listener.stateUpdateHandler = { state in
        guard !done else { return }
        switch state {
        case .ready:
          done = true
          continuation.resume(returning: listener.port?.rawValue ?? 0)
        case .failed(let error):
          done = true
          continuation.resume(throwing: error)
        case .cancelled:
          done = true
          continuation.resume(throwing: CancellationError())
        default:
          break
        }
      }
      listener.start(queue: queue)
    }
    guard let address = SetupServer.address() else {
      stop()
      throw GuideLoader.Failure(message: "This Apple TV isn't connected to a home network.")
    }
    return "http://\(address):\(port)/"
  }

  func stop() {
    listener?.cancel()
    listener = nil
    queue.async { [self] in
      waiting.values.forEach { $0.cancel() }
      waiting = [:]
    }
  }

  /// Answers the phone once the app has tried what it sent.
  func respond(_ id: String, _ json: String) {
    queue.async { [self] in
      guard let connection = waiting.removeValue(forKey: id) else { return }
      send(connection, status: "200 OK", type: "application/json", body: json)
    }
  }

  private func accept(_ connection: NWConnection) {
    connection.start(queue: queue)
    receive(connection, Data())
  }

  private func receive(_ connection: NWConnection, _ sofar: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] chunk, _, done, error in
      guard let self else { connection.cancel(); return }
      var data = sofar
      if let chunk { data.append(chunk) }
      guard error == nil, data.count < 200_000 else { connection.cancel(); return }
      if let request = Self.parse(data) {
        self.handle(request, connection)
      } else if done {
        connection.cancel()
      } else {
        self.receive(connection, data)
      }
    }
  }

  private struct Request { let method: String; let path: String; let code: String; let body: String }

  /// nil until the whole request has arrived.
  private static func parse(_ data: Data) -> Request? {
    guard let split = data.range(of: Data("\r\n\r\n".utf8)) else { return nil }
    let lines = String(decoding: data[data.startIndex..<split.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
    let first = lines[0].split(separator: " ")
    guard first.count >= 2 else { return nil }
    var headers: [String: String] = [:]
    for line in lines.dropFirst() {
      guard let colon = line.firstIndex(of: ":") else { continue }
      headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
    }
    let length = Int(headers["content-length"] ?? "") ?? 0
    let body = data[split.upperBound...]
    guard body.count >= length else { return nil }
    return Request(method: String(first[0]), path: String(first[1]), code: headers["x-setup-code"] ?? "", body: String(decoding: body.prefix(length), as: UTF8.self))
  }

  private func handle(_ request: Request, _ connection: NWConnection) {
    if request.method == "GET" && (request.path == "/" || request.path.hasPrefix("/?")) {
      send(connection, status: "200 OK", type: "text/html; charset=utf-8", body: page)
    } else if request.method == "POST" && request.path == "/setup" {
      // A handful of guesses, then nothing until setup is opened again on the TV
      guard wrongCodes < 10, request.code == code else {
        wrongCodes += 1
        send(connection, status: "403 Forbidden", type: "application/json", body: #"{"error":"That code doesn't match the one on your TV."}"#)
        return
      }
      let id = UUID().uuidString
      waiting[id] = connection
      onMessage(id, request.body)
    } else {
      send(connection, status: "404 Not Found", type: "text/plain", body: "Not found")
    }
  }

  private func send(_ connection: NWConnection, status: String, type: String, body: String) {
    let data = Data(body.utf8)
    let head = "HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(data.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
    connection.send(content: Data(head.utf8) + data, completion: .contentProcessed { _ in connection.cancel() })
  }

  /// This Apple TV's address on the home network (Wi-Fi or Ethernet).
  private static func address() -> String? {
    var list: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&list) == 0 else { return nil }
    defer { freeifaddrs(list) }
    var found: [String: String] = [:]
    var next = list
    while let current = next {
      let interface = current.pointee
      next = interface.ifa_next
      guard let socket = interface.ifa_addr, socket.pointee.sa_family == UInt8(AF_INET) else { continue }
      let name = String(cString: interface.ifa_name)
      guard name.hasPrefix("en") else { continue }
      var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
      if getnameinfo(socket, socklen_t(socket.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
        let ip = String(cString: host)
        if !ip.hasPrefix("169.254.") { found[name] = ip }
      }
    }
    return found.sorted { $0.key < $1.key }.first?.value
  }
}
