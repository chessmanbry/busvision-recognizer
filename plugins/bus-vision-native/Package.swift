// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "BusVisionNative",
    platforms: [.iOS(.v16)],
    products: [
        .library(
            name: "BusVisionNative",
            targets: ["BusVisionNativePlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../ios/App/CapApp-SPM/symlinks/capacitor-ios")
    ],
    targets: [
        .target(
            name: "BusVisionNativePlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios")
            ],
            path: "ios/Sources/BusVisionNativePlugin"),
        .testTarget(
            name: "BusVisionNativePluginTests",
            dependencies: ["BusVisionNativePlugin"],
            path: "ios/Tests/BusVisionNativePluginTests")
    ]
)