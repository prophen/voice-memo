import XCTest

final class PeerDemoUITests: XCTestCase {
    @MainActor
    func testInterruptAndEndDuringCaptions() {
        let app = XCUIApplication()
        app.launch()
        let start = app.buttons["Start call"]
        let ask = app.buttons["Ask about class"]
        let listening = app.staticTexts["Listening"]
        let partial = app.staticTexts["Your class"]
        let final = app.staticTexts["Your class starts Saturday at ten."]

        start.tap()
        XCTAssertTrue(listening.waitForExistence(timeout: 15))
        ask.tap()
        XCTAssertTrue(partial.waitForExistence(timeout: 5))
        app.buttons["Interrupt Pip"].tap()
        XCTAssertTrue(listening.waitForExistence(timeout: 2))
        XCTAssertFalse(final.waitForExistence(timeout: 5))
        XCTAssertTrue(partial.exists)
        capture("Interrupted caption")

        ask.tap()
        XCTAssertTrue(app.staticTexts["Pip is speaking"].waitForExistence(timeout: 5))
        app.buttons["End"].tap()
        XCTAssertTrue(start.waitForExistence(timeout: 2))
        XCTAssertFalse(final.waitForExistence(timeout: 4))
        XCTAssertFalse(partial.exists)
        XCTAssertTrue(app.staticTexts["Call ended"].exists)
        capture("Ended call")

        start.tap()
        XCTAssertTrue(listening.waitForExistence(timeout: 15))
        XCTAssertFalse(partial.exists)
        ask.tap()
        XCTAssertTrue(final.waitForExistence(timeout: 10))
        XCTAssertTrue(listening.exists)
        capture("Completed reply")
        app.buttons["End"].tap()
    }

    private func capture(_ name: String) {
        let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        image.name = name
        image.lifetime = .keepAlways
        add(image)
    }
}
