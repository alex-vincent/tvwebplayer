import ExpoModulesCore
import UIKit

struct GuideRequest: Record {
  @Field var url: String = ""
  @Field var keys: [String] = []
  @Field var from: Double = 0
  @Field var to: Double = 0
  @Field var pastKeys: [String] = []
  @Field var pastFrom: Double = 0
  @Field var expectedBytes: Double = 0
}

public final class PlexifyTVModule: Module {
  private var setup: SetupServer?

  public func definition() -> ModuleDefinition {
    Name("PlexifyTV")

    Events("onGuideProgress", "onSetupMessage")

    Constant("locale") { Locale.preferredLanguages.first ?? "en-US" }
    Constant("version") { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "" }
    Constant("build") { Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "" }

    // Small things, read straight away
    Function("localGet") { (key: String) -> String? in UserDefaults.standard.string(forKey: "app.\(key)") }
    Function("localSet") { (key: String, value: String?) in
      if let value {
        UserDefaults.standard.set(value, forKey: "app.\(key)")
      } else {
        UserDefaults.standard.removeObject(forKey: "app.\(key)")
      }
    }
    Function("secretGet") { (key: String) -> String? in Storage.secret(key) }
    Function("secretSet") { (key: String, value: String?) -> Bool in Storage.setSecret(key, value) }

    // Big things, as files
    AsyncFunction("fileRead") { (key: String) -> String? in Storage.read(key) }
    AsyncFunction("fileWrite") { (key: String, text: String) in try Storage.write(key, text) }
    AsyncFunction("fileDelete") { (key: String) in Storage.delete(key) }

    AsyncFunction("loadGuide") { (request: GuideRequest) async throws -> [String: Any] in
      guard let url = URL(string: request.url) else { throw GuideLoader.Failure(message: "The guide's address isn't valid.") }
      var last = -1
      let report: (Double) -> Void = { [weak self] share in
        let percent = min(99, Int(share * 100))
        guard percent > last else { return }
        last = percent
        self?.sendEvent("onGuideProgress", ["percent": percent])
      }
      let file = try await GuideLoader(expectedBytes: request.expectedBytes) { report($0 * 0.85) }.download(url)
      defer { try? FileManager.default.removeItem(at: file) }
      let data = try GuideLoader.contents(of: file)
      guard data.prefix(4096).range(of: Data("<tv".utf8)) != nil || data.range(of: Data("<programme".utf8)) != nil else {
        throw GuideLoader.Failure(message: "The address didn't answer with a TV guide.")
      }
      let guide = GuideParser.parse(data, options: GuideOptions(
        keys: Set(request.keys), from: request.from, to: request.to, pastKeys: Set(request.pastKeys), pastFrom: request.pastFrom
      )) { report(0.85 + $0 * 0.14) }
      return ["json": try GuideLoader.json(guide), "bytes": Double(data.count)]
    }

    AsyncFunction("findSong") { (audio: Data, kind: String) async throws -> [String: Any]? in
      guard let song = try await SongFinder.find(audio: audio, kind: kind) else { return nil }
      return [
        "title": song.item.title ?? "", "artist": song.item.artist ?? song.item.subtitle ?? "", "art": song.item.artworkURL?.absoluteString ?? "",
        "apple": song.item.appleMusicURL?.absoluteString ?? "", "offset": song.item.matchOffset, "start": song.start,
      ]
    }
    AsyncFunction("songSignature") { (audio: Data, kind: String) throws -> [String: Any] in
      let made = try SongSignature.make(audio: audio, kind: kind)
      return ["uri": made.uri, "samplems": made.milliseconds, "start": made.start]
    }

    AsyncFunction("keepAwake") { (on: Bool) in UIApplication.shared.isIdleTimerDisabled = on }.runOnQueue(.main)

    AsyncFunction("startSetup") { (page: String) async throws -> [String: String] in
      self.setup?.stop()
      let server = SetupServer(page: page) { [weak self] id, body in
        self?.sendEvent("onSetupMessage", ["id": id, "body": body])
      }
      self.setup = server
      let url = try await server.start()
      return ["url": url, "code": server.code]
    }
    Function("answerSetup") { (id: String, json: String) in self.setup?.respond(id, json) }
    Function("stopSetup") {
      self.setup?.stop()
      self.setup = nil
    }

    View(PlexVideoView.self) {
      Events("onState", "onTime", "onTracks")
      Prop("source") { (view: PlexVideoView, source: VideoSource?) in view.source = source }
      Prop("paused") { (view: PlexVideoView, paused: Bool?) in view.paused = paused ?? false }
      Prop("subtitleLift") { (view: PlexVideoView, share: Double?) in view.subtitleLift = share ?? 0 }
      OnViewDidUpdateProps { view in view.update() }
      AsyncFunction("seek") { (view: PlexVideoView, seconds: Double) in view.seek(seconds) }
      AsyncFunction("selectAudio") { (view: PlexVideoView, id: Int) in view.selectAudio(id) }
      AsyncFunction("selectSubtitle") { (view: PlexVideoView, id: Int?) in view.selectSubtitle(id) }
      AsyncFunction("addSubtitle") { (view: PlexVideoView, uri: String) in view.addSubtitle(uri) }
    }
  }
}
