import XCTest

final class LocalCallTests: XCTestCase {
    @MainActor
    func testOpenFollowUpCitation() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        app.buttons["Talk to Pip"].tap()
        let start = app.buttons["Start call"]
        start.tap()
        XCTAssertTrue(app.staticTexts["Listening"].waitForExistence(timeout: 20))
        app.buttons["Pottery"].tap()
        XCTAssertTrue(app.staticTexts["It starts Saturday at ten."].waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons["Open Pottery class for When is pottery class?"].exists)
        app.buttons["Where?"].tap()
        XCTAssertTrue(app.staticTexts["At Maple Studio."].waitForExistence(timeout: 6))
        app.buttons["Open Pottery class for Where is it?"].tap()
        XCTAssertTrue(app.navigationBars["Pottery class"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["Pottery class starts Saturday at ten at Maple Studio."].firstMatch.exists)
        app.buttons["Close memo"].tap()
        app.buttons["End"].tap()
        XCTAssertTrue(start.waitForExistence(timeout: 3))
        XCTAssertFalse(app.staticTexts["At Maple Studio."].exists)
        app.buttons["Done"].tap()
        XCTAssertTrue(app.buttons["Talk to Pip"].waitForExistence(timeout: 3))
    }
}
