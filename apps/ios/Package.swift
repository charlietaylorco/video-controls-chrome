// swift-tools-version: 6.0
import PackageDescription

// The app and share extension compile these same shared sources.
// Running the package tests requires neither an Apple account nor a device.
let package = Package(
    name: "WatchlaterCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    targets: [
        .target(name: "WatchlaterCore", path: "Shared"),
        .testTarget(name: "WatchlaterCoreTests", dependencies: ["WatchlaterCore"], path: "Tests")
    ]
)
