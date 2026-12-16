// swift-tools-version:5.9
import PackageDescription

// Tests for the guide reader, which needs no Mac. Copy modules/plexify-tv/ios/GuideParser.swift to Sources/Guide first.
let package = Package(
    name: "Guide",
    targets: [.target(name: "Guide"), .testTarget(name: "GuideTests", dependencies: ["Guide"])]
)
