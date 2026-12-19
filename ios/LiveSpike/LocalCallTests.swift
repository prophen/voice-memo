import XCTest

final class LocalCallTests: XCTestCase {
    @MainActor
    func testLeavingWithCitationOpenEndsCall() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        app.buttons["Talk to Pip"].tap()
        app.buttons["Start call"].tap()
        XCTAssertTrue(app.staticTexts["Listening"].waitForExistence(timeout: 20))
        app.buttons["Pottery"].tap()
        let citation = app.buttons["Open Pottery class for When is pottery class?"]
        XCTAssertTrue(citation.waitForExistence(timeout: 6))
        citation.tap()
        XCTAssertTrue(app.buttons["Close memo"].waitForExistence(timeout: 3))
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 5))
        app.activate()
        XCTAssertTrue(app.buttons["Start call"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["Close memo"].exists)
        XCTAssertFalse(citation.exists)
    }

    @MainActor
    func testBrowseDuringCallAndLeaveWhileMinimized() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        let entry = app.buttons["Talk to Pip"]
        let start = app.buttons["Start call"]
        let listening = app.staticTexts["Listening"]
        let reopen = app.buttons["Reopen Pip · Listening"]
        let answer = app.staticTexts["It starts Saturday at ten."]
        let citation = app.buttons["Open Pottery class for When is pottery class?"]

        func askAndMinimize() {
            start.tap()
            XCTAssertTrue(listening.waitForExistence(timeout: 20))
            app.buttons["Pottery"].tap()
            XCTAssertTrue(answer.waitForExistence(timeout: 6))
            XCTAssertTrue(citation.exists)
            app.buttons["Minimize"].tap()
            XCTAssertTrue(reopen.waitForExistence(timeout: 5))
        }

        entry.tap()
        askAndMinimize()
        app.buttons["Choir rehearsal"].tap()
        XCTAssertTrue(app.navigationBars["Choir rehearsal"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["Choir rehearsal starts Tuesday at six at Cedar Hall."].exists)
        app.buttons["Close memo"].tap()
        reopen.tap()
        XCTAssertTrue(answer.waitForExistence(timeout: 5))
        XCTAssertTrue(citation.exists)
        app.buttons["Where?"].tap()
        XCTAssertTrue(app.staticTexts["At Maple Studio."].waitForExistence(timeout: 6))
        app.buttons["End"].tap()
        XCTAssertTrue(start.waitForExistence(timeout: 3))
        XCTAssertFalse(answer.exists)

        askAndMinimize()
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 5))
        app.activate()
        XCTAssertTrue(entry.waitForExistence(timeout: 5))
        XCTAssertFalse(reopen.exists)
        entry.tap()
        start.tap()
        XCTAssertTrue(listening.waitForExistence(timeout: 20))
        XCTAssertFalse(answer.exists)
        XCTAssertFalse(citation.exists)
        XCTAssertFalse(app.buttons["Where?"].isEnabled)
        app.buttons["Done"].tap()
        XCTAssertTrue(entry.waitForExistence(timeout: 5))
    }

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
