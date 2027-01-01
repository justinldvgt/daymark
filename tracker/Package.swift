// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "Daymark",
    platforms: [.macOS(.v13)],
    targets: [
        .target(name: "TrackerCore"),
        .executableTarget(name: "Daymark", dependencies: ["TrackerCore"]),
        // A plain program, because XCTest needs the full Xcode.
        .executableTarget(name: "TrackerCheck", dependencies: ["TrackerCore"]),
    ]
)
