import XCTest

final class SignInTypingTests: XCTestCase {
    @MainActor
    func testContinuousTypingThroughShowAndHide() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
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
        hide.tap()
        app.typeText("z")
        XCTAssertEqual(try XCTUnwrap(password.value as? String).count, 7)
        show.tap()
        app.typeText("x")
        hide.tap()
        XCTAssertEqual(try XCTUnwrap(password.value as? String).count, 8)
    }
}
