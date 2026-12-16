import CryptoKit
import Foundation
import Security

/// Where the app keeps things. Apple TV has no permanent storage for files: the caches folder holds
/// the big, replaceable things (channels, guide, catalogs), and tvOS may empty it. What can't be
/// downloaded again goes in UserDefaults (at most 500 KB in all), and logins in the keychain.
enum Storage {
  private static let folder: URL = {
    let url = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("store", isDirectory: true)
    try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
  }()

  private static func file(_ key: String) -> URL {
    let name = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
    return folder.appendingPathComponent(name)
  }

  static func read(_ key: String) -> String? {
    try? String(contentsOf: file(key), encoding: .utf8)
  }

  static func write(_ key: String, _ text: String) throws {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    try Data(text.utf8).write(to: file(key), options: .atomic)
  }

  static func delete(_ key: String) {
    try? FileManager.default.removeItem(at: file(key))
  }

  // MARK: - Keychain

  private static let service = "plexify"

  private static func query(_ key: String) -> [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key]
  }

  static func secret(_ key: String) -> String? {
    var request = query(key)
    request[kSecReturnData as String] = true
    request[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: AnyObject?
    guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }

  @discardableResult
  static func setSecret(_ key: String, _ value: String?) -> Bool {
    guard let value else {
      SecItemDelete(query(key) as CFDictionary)
      return true
    }
    let data: [String: Any] = [
      kSecValueData as String: Data(value.utf8),
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
    ]
    let status = SecItemUpdate(query(key) as CFDictionary, data as CFDictionary)
    if status == errSecItemNotFound {
      return SecItemAdd(query(key).merging(data) { $1 } as CFDictionary, nil) == errSecSuccess
    }
    return status == errSecSuccess
  }
}
