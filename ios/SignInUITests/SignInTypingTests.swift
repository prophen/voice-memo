import XCTest
import Vision
import UIKit

final class SignInTypingTests: XCTestCase {
    @MainActor
    func testLocalListeningLocksOnBackground() throws {
        guard #available(iOS 26.2, *) else { throw XCTSkip("Requires age checks") }
        let app = XCUIApplication()
        app.launchArguments.append("-uiTestListening")
        app.launch()
        let listen = app.buttons["Listen on this iPhone"]
        XCTAssertTrue(listen.waitForExistence(timeout: 10))
        listen.tap()
        let play = app.buttons["Play audio"]
        XCTAssertTrue(play.waitForExistence(timeout: 5))
        XCTAssertEqual(app.buttons.matching(identifier: "Play audio").count, 1)
        XCTAssertFalse(app.buttons["Sign in"].exists)
        XCTAssertFalse(app.buttons["Sync saved recordings"].exists)
        play.tap()
        XCTAssertTrue(app.buttons["Pause"].waitForExistence(timeout: 5))
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(listen.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["Pause"].exists)
        XCTAssertFalse(play.exists)
        listen.tap()
        XCTAssertTrue(play.waitForExistence(timeout: 5))
        app.buttons["Lock"].tap()
        XCTAssertTrue(listen.waitForExistence(timeout: 5))
    }

    @MainActor
    func testTeenPrivateLibraryWithoutCloudAccount() throws {
        guard #available(iOS 26.2, *) else { throw XCTSkip("Requires age checks") }
        let app = XCUIApplication()
        app.launchArguments = ["-uiTestTeenAge", "-uiTestResetPrivateLibrary"]
        app.launch()
        let privateAccess = app.buttons["Use private recordings on this iPhone"]
        XCTAssertTrue(privateAccess.waitForExistence(timeout: 10))
        privateAccess.tap()
        XCTAssertTrue(app.buttons["Record a thought"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["Play audio"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["Sign in"].exists)
        XCTAssertFalse(app.buttons["Sync saved recordings"].exists)
        app.terminate()
        app.launchArguments = ["-uiTestTeenAge"]
        app.launch()
        XCTAssertTrue(privateAccess.waitForExistence(timeout: 10))
        privateAccess.tap()
        XCTAssertTrue(app.buttons["Play audio"].waitForExistence(timeout: 10))
        app.buttons["Play audio"].tap()
        XCTAssertTrue(app.buttons["Pause"].waitForExistence(timeout: 5))
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(privateAccess.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["Pause"].exists)
    }

    // Read the synthetic text on screen without exposing passwords to VoiceOver.
    @MainActor
    private func assertVisible(_ expected: String, in app: XCUIApplication) throws {
        let field = app.textFields["Password"]
        XCTAssertTrue(field.waitForExistence(timeout: 3))
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        // A blinking insertion point can be read as a trailing letter.
        for _ in 0..<4 {
            let image = try XCTUnwrap(field.screenshot().image.cgImage)
            try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
            let words = request.results?.compactMap { $0.topCandidates(1).first?.string }
            if words == [expected] { return }
        }
        XCTFail("The visible field did not display the exact synthetic text: \(expected)")
    }

    @MainActor
    func testContinuousTypingThroughShowAndHide() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments.append("-uiTestNoAgeRequirement")
        app.launch()
        let password = app.secureTextFields["Password"]
        let show = app.buttons["Show password"]
        let hide = app.buttons["Hide password"]
        XCTAssertTrue(password.waitForExistence(timeout: 5))
        password.tap()

        // Route keys to the current responder. Never tap or target the field again.
        app.typeText("repeat")
        XCTAssertEqual(try XCTUnwrap(password.value as? String).count, 6)
        show.tap()
        try assertVisible("repeat", in: app)
        hide.tap()
        XCTAssertTrue(password.exists)
        XCTAssertEqual(try XCTUnwrap(password.value as? String).count, 6)
        app.typeText("z")
        XCTAssertEqual(try XCTUnwrap(password.value as? String).count, 7)
        show.tap()
        try assertVisible("repeatz", in: app)
        app.typeText("x")
        try assertVisible("repeatzx", in: app)

        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 5))
        app.activate()
        XCTAssertTrue(password.waitForExistence(timeout: 5))
        XCTAssertEqual(try XCTUnwrap(password.value as? String).count, 8)
        show.tap()
        try assertVisible("repeatzx", in: app)
    }
}
