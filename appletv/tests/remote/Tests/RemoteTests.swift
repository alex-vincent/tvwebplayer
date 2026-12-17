import XCTest

/// Goes through the app with the remote against tests/mock-server.mjs, taking pictures on the way.
final class RemoteTests: XCTestCase {
    private var app: XCUIApplication!
    private var shot = 0
    private let remote = XCUIRemote.shared
    private let shots = URL(fileURLWithPath: ProcessInfo.processInfo.environment["SHOTS"] ?? "/tmp/plexify-shots")

    override func setUp() {
        continueAfterFailure = true
        app = XCUIApplication(bundleIdentifier: "com.tvwebplayer.appletv")
    }

    private func wait(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }

    private func picture(_ name: String) {
        shot += 1
        try? FileManager.default.createDirectory(at: shots, withIntermediateDirectories: true)
        let file = shots.appendingPathComponent(String(format: "%@-%02d-%@.png", String(self.name.split(separator: " ").last?.dropLast() ?? ""), shot, name))
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
        print("FOCUS \(name): \(focused())")
    }

    /// The name of what has the focus.
    private func focused() -> String {
        let found = app.descendants(matching: .any).matching(NSPredicate(format: "hasFocus == true"))
        guard found.count > 0 else { return "(nothing)" }
        let e = found.element(boundBy: found.count - 1)
        return e.label.isEmpty ? e.identifier : e.label
    }

    private func press(_ button: XCUIRemote.Button, _ times: Int = 1, for duration: TimeInterval? = nil) {
        for _ in 0..<times {
            if let duration { remote.press(button, forDuration: duration) } else { remote.press(button) }
            wait(0.6)
        }
    }

    /// From the tabs, along to the one with this name.
    private func tab(_ name: String) {
        for _ in 0..<8 where focused() != name { press(.right) }
        print("FOCUS tab \(name): \(focused())")
    }

    private func launch(_ seed: String? = "xtream|http://localhost:5299|test|test") {
        app.launchArguments = seed.map { ["-app.seed", $0] } ?? []
        app.launch()
        wait(8)
    }

    func test1Welcome() {
        launch(nil)
        picture("welcome")
        press(.select)
        wait(3)
        picture("phone")
        let texts = app.staticTexts.allElementsBoundByIndex.map(\.label)
        let address = texts.first { $0.range(of: #"^[0-9.]+:[0-9]+$"#, options: .regularExpression) != nil } ?? ""
        let code = texts.first { $0.range(of: #"^[0-9]{6}$"#, options: .regularExpression) != nil } ?? ""
        print("FOCUS phone page: \(ask("http://\(address)/").prefix(60).replacingOccurrences(of: "\n", with: " "))")
        let wrong = #"{"kind":"xtream","values":{"url":"http://localhost:5299","user":"test","pass":"wrong"}}"#
        print("FOCUS phone, wrong code: \(ask("http://\(address)/setup", wrong, code: "000000"))")
        print("FOCUS phone, wrong password: \(ask("http://\(address)/setup", wrong, code: code))")
        print("FOCUS phone, right: \(ask("http://\(address)/setup", wrong.replacingOccurrences(of: "wrong", with: "test"), code: code))")
        wait(1)
        picture("phone-added")
        press(.select)
        wait(4)
        picture("phone-done")
    }

    /// What the TV answers a phone.
    private func ask(_ url: String, _ body: String? = nil, code: String = "") -> String {
        guard let url = URL(string: url) else { return "no address" }
        var request = URLRequest(url: url, timeoutInterval: 15)
        if let body {
            request.httpMethod = "POST"
            request.httpBody = Data(body.utf8)
            request.setValue(code, forHTTPHeaderField: "X-Setup-Code")
        }
        var answer = "nothing"
        let done = expectation(description: "answer")
        URLSession.shared.dataTask(with: request) { data, _, error in
            answer = data.map { String(decoding: $0, as: UTF8.self) } ?? "\(error!)"
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 20)
        return answer
    }

    func test0Typing() {
        launch(nil)
        press(.down)
        press(.select)
        wait(1)
        picture("form")
        press(.select)
        wait(2)
        picture("keyboard")
        press(.select, 3) // "aaa" on the TV's own keyboard
        press(.down, 3)
        press(.select) // next
        wait(2)
        picture("typed")
        press(.menu)
        wait(1)
        picture("typed-form")
    }

    func test2Live() {
        launch()
        picture("live")
        press(.down)
        picture("down-1")
        press(.right)
        picture("right-1")
        press(.right)
        picture("right-2")
        press(.down, 4)
        picture("down-4")
        press(.right, 5)
        picture("ahead")
        for _ in 0..<14 where focused().contains(":") { press(.left) } // to the channel's name
        picture("back-to-now")
        press(.select, for: 1.2)
        wait(1)
        picture("channel-menu")
        press(.menu)
        wait(1)
        picture("menu-closed")
        press(.select)
        wait(3)
        picture("channel")
        wait(5)
        picture("channel-controls-gone")
        press(.down)
        wait(5)
        picture("next-channel")
        press(.home)
        wait(3)
        app.activate()
        wait(6)
        picture("left-channel-and-back")
        wait(5)
        press(.select)
        press(.select) // pause
        wait(1)
        picture("paused")
        press(.select)
        press(.right)
        press(.select) // start over, or favorite
        wait(5)
        picture("second-button")
        press(.playPause)
        wait(1)
        picture("play-pause-button")
        press(.playPause)
        wait(6)
        press(.menu)
        wait(2)
        picture("back-in-guide")
        press(.menu)
        wait(1)
        picture("back-on-tabs")
        press(.menu)
        wait(3)
        app.activate()
        wait(3)
        picture("left-and-back")
    }

    func test2bCatchUpAndOffAir() {
        launch()
        press(.down)
        press(.right)
        press(.select, for: 1.2)
        wait(1)
        press(.down, 2)
        press(.select) // Earlier programmes
        wait(1)
        picture("earlier")
        press(.down)
        press(.select)
        wait(7)
        picture("replay")
        press(.right, 2)
        wait(2)
        picture("replay-skipped")
        wait(6)
        press(.menu)
        wait(1)
        press(.down, 4)
        picture("fourth-channel")
        press(.select)
        wait(14)
        picture("off-air")
        press(.right)
        press(.select)
        wait(1)
        picture("off-air-closed")
        press(.down, 2)
        press(.select, for: 1.2)
        wait(1)
        press(.down, 2)
        press(.select) // favorite, or earlier programmes
        wait(1)
        picture("last-menu")
    }

    func test2aReplayLeftAndBack() { // before the others change the channel list
        launch()
        press(.down)
        press(.right)
        press(.select, for: 1.2)
        wait(1)
        press(.down, 2)
        press(.select) // Earlier programmes
        wait(1)
        press(.down)
        press(.select)
        wait(7)
        press(.home)
        wait(3)
        app.activate()
        wait(5)
        picture("replay-left-and-back")
        press(.playPause)
        wait(4)
        picture("replay-went-on")
    }

    func test3Movies() {
        launch()
        tab("Movies")
        for second in [2, 4, 6, 10, 14] where !app.staticTexts["Trending this week"].exists {
            wait(Double(second))
            print("FOCUS movies not there yet, \(second)")
        }
        picture("movies")
        press(.down)
        picture("featured")
        press(.down) // past the featured title, to the first row
        press(.right, 2)
        picture("poster")
        press(.down)
        picture("second-row")
        press(.select)
        wait(4)
        picture("title-2nd")
        press(.select)
        wait(9)
        picture("playing-2nd")
        press(.menu)
        wait(1)
        press(.menu)
        wait(2)
        picture("back-in-movies")
        press(.right)
        press(.select)
        wait(4)
        picture("title-3rd")
        press(.select)
        wait(9)
        picture("playing-3rd")
        press(.right, 3)
        wait(4)
        picture("skipped")
        press(.down)
        press(.down)
        press(.right, 2)
        picture("controls")
        press(.select)
        wait(1)
        picture("subtitles")
        press(.down)
        press(.select)
        wait(3)
        picture("subtitle-on")
        picture("subtitle-on-2")
        press(.down)
        press(.down)
        press(.right, 3)
        press(.select)
        wait(1)
        picture("audio")
        press(.down)
        press(.select)
        wait(2)
        picture("audio-changed")
        wait(5)
        press(.menu)
        wait(1)
        picture("title-resume")
        press(.select)
        wait(7)
        picture("resumed")
        press(.home)
        wait(3)
        app.activate()
        wait(3)
        picture("left-mkv-and-back")
        press(.playPause)
        wait(4)
        picture("mkv-went-on")
    }

    func test5Episodes() {
        launch()
        tab("Series")
        wait(6)
        press(.down, 2) // past the featured title
        press(.select)
        wait(4)
        press(.select)
        wait(8)
        picture("episode")
        press(.select)
        press(.down)
        press(.right, 2)
        picture("next-button")
        press(.select)
        wait(8)
        picture("next-episode")
        press(.right, 11) // to the end
        wait(9)
        picture("ended")
        wait(14)
        picture("went-on")
        press(.right, 4) // far enough in to be worth continuing
        wait(9)
        press(.menu)
        wait(1)
        press(.menu)
        wait(2)
        press(.up)
        wait(1)
        picture("continue-watching")
    }

    func test4Rest() {
        launch()
        tab("Series")
        wait(8)
        picture("series")
        press(.down, 2) // past the featured title
        press(.select)
        wait(4)
        picture("series-page")
        press(.down, 2)
        picture("episodes")
        press(.menu)
        wait(1)
        press(.menu)
        press(.right)
        wait(1)
        press(.down)
        wait(1)
        picture("search")
        press(.select)
        wait(2)
        press(.right, 13) // "n"
        press(.select)
        press(.right)
        press(.select) // "no"
        press(.menu)
        wait(4)
        picture("found")
        XCTAssertEqual(app.textFields.firstMatch.value as? String, "no", "Back closed the keyboard and the box lost what was typed")
        press(.down)
        picture("found-focus")
        press(.menu)
        wait(1)
        press(.right)
        wait(1)
        press(.down)
        picture("settings")
    }
}
