// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "ThoughtjarCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "ThoughtjarCore", targets: ["ThoughtjarCore"])],
    targets: [.target(name: "ThoughtjarCore"), .executableTarget(name: "ThoughtjarCoreChecks", dependencies: ["ThoughtjarCore"], path: "Tests/ThoughtjarCoreTests", resources: [.copy("Fixtures")])]
)
