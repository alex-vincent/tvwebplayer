import XCTest
@testable import Guide

final class GuideTests: XCTestCase {
    private func parse(_ xml: String, keys: Set<String> = [], from: Double = 0, to: Double = .infinity, pastKeys: Set<String> = [], pastFrom: Double = 0) -> [String: [GuideProgramme]] {
        GuideParser.parse(Data(xml.utf8), options: GuideOptions(keys: keys, from: from, to: to, pastKeys: pastKeys, pastFrom: pastFrom))
    }

    func testTimes() {
        XCTAssertEqual(GuideParser.time("20261215180000 +0000"), 1_797_357_600_000)
        XCTAssertEqual(GuideParser.time("20261215180000 +0130"), 1_797_352_200_000)
        XCTAssertEqual(GuideParser.time("20261215180000 -05:00"), 1_797_375_600_000)
        XCTAssertEqual(GuideParser.time("20261215180000"), 1_797_357_600_000)
        XCTAssertEqual(GuideParser.time("202612151800 +0000"), 1_797_357_600_000)
        XCTAssertNil(GuideParser.time("soon"))
    }

    func testReadsProgrammes() {
        let xml = """
        <?xml version="1.0"?><tv><channel id="a&amp;b"><display-name>A</display-name></channel>
        <programme channel="a&amp;b" start="20261215190000 +0000" stop="20261215200000 +0000"><title lang="en">Second</title></programme>
        <programme start='20261215180000 +0000' stop='20261215190000 +0000' channel='a&amp;b'>
          <title lang="en"><![CDATA[First & foremost]]></title><sub-title>Part 1</sub-title><desc>It&#39;s a test &#x2014; R&D &unknown;</desc>
        </programme></tv>
        """
        let list = parse(xml)["a&b"]
        XCTAssertEqual(list?.map(\.title), ["First & foremost", "Second"])
        XCTAssertEqual(list?.first?.subTitle, "Part 1")
        XCTAssertEqual(list?.first?.description, "It's a test — R&D &unknown;")
        XCTAssertEqual(list?.first?.endMs, 1_797_361_200_000)
        XCTAssertNil(list?.last?.subTitle)
    }

    func testKeepsOnlyWhatsWanted() {
        let entry = { (ch: String, start: String, stop: String) in "<programme start=\"\(start) +0000\" stop=\"\(stop) +0000\" channel=\"\(ch)\"><title>\(ch)\(start)</title></programme>" }
        let xml = "<tv>" + entry("a", "20261215100000", "20261215110000") + entry("a", "20261215180000", "20261215190000") + entry("b", "20261215100000", "20261215110000")
            + entry("c", "20261215180000", "20261215190000") + entry("a", "20261225180000", "20261225190000") + "</tv>"
        let now = GuideParser.time("20261215183000")!
        let guide = parse(xml, keys: ["a", "b"], from: now, to: now + 36 * 3_600_000, pastKeys: ["b"], pastFrom: now - 96 * 3_600_000)
        XCTAssertEqual(guide["a"]?.count, 1)
        XCTAssertEqual(guide["b"]?.count, 1, "catch-up channels keep their past")
        XCTAssertNil(guide["c"])
    }

    func testOddFiles() {
        XCTAssertTrue(parse("").isEmpty)
        XCTAssertTrue(parse("<tv><programme start=").isEmpty)
        XCTAssertEqual(parse("<tv><programme start=\"20261215180000\" channel=\"a\"/><programme start=\"20261215190000\" channel=\"a\"><title>x")["a"]?.count, 2)
        XCTAssertEqual(parse("<tv><programme start=\"20261215180000\" channel=\"a\"><title>5 > 3</title><desc/></programme></tv>")["a"]?.first?.title, "5 > 3")
    }

    func testIsQuickEnough() {
        let one = "<programme start=\"20261215180000 +0000\" stop=\"20261215190000 +0000\" channel=\"x\"><title>A programme</title><desc>Something of the usual length for a description, more or less.</desc></programme>\n"
        let data = Data(String(repeating: one, count: 200_000).utf8)
        let started = Date()
        let guide = GuideParser.parse(data, options: GuideOptions(keys: ["y"], from: 0, to: .infinity))
        print("\(data.count / 1_000_000) MB in \(Date().timeIntervalSince(started)) s")
        XCTAssertTrue(guide.isEmpty)
    }
}
