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
        press(.menu)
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
        press(.left, 7)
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
        press(.down, 3)
        picture("fourth-channel")
        press(.select)
        wait(16)
        picture("off-air")
        press(.right)
        press(.select)
        wait(1)
        picture("off-air-closed")
    }

    func test3Movies() {
        launch()
        press(.right)
        wait(10)
        picture("movies")
        press(.down)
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
        press(.right, 2)
        picture("controls")
        press(.select)
        wait(1)
        picture("tracks")
    }

    func test4Rest() {
        launch()
        press(.right, 2)
        wait(8)
        picture("series")
        press(.down)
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
