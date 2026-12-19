import XCTest

final class SampleHostTests: XCTestCase {
    @MainActor
    func testMinimizedCallKeepsSampleReadableWithoutPlaybackControls() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let notice = app.staticTexts["End your Pip call to play audio."]
        let play = app.buttons["Play sample"]
        let position = app.sliders["Sample position"]

        app.launch()
        XCTAssertTrue(play.waitForExistence(timeout: 10))
        XCTAssertTrue(position.exists)
        XCTAssertFalse(notice.exists)
        app.terminate()

        app.launchArguments = ["-minimizedCall"]
        app.launch()
        XCTAssertTrue(notice.waitForExistence(timeout: 10))
        XCTAssertFalse(play.exists)
        XCTAssertFalse(position.exists)
        XCTAssertTrue(app.staticTexts["Test the bakery idea at a Saturday market before committing to a lease."].exists)
        let line = app.staticTexts["Okay, so the bakery thing again."]
        if !line.isHittable { app.swipeUp() }
        XCTAssertTrue(line.waitForExistence(timeout: 3))
    }
}
