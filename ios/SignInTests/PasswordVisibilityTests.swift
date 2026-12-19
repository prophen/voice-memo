import XCTest
import UIKit
@testable import Thoughtjar

final class PasswordVisibilityTests: XCTestCase {
    @MainActor
    func testTypingAfterHideAppendsWithoutRefocusing() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let controller = UIViewController()
        window.rootViewController = controller
        window.makeKeyAndVisible()
        defer { window.isHidden = true }

        let field = UITextField(frame: CGRect(x: 20, y: 100, width: 250, height: 44))
        field.textContentType = .password
        field.isSecureTextEntry = true
        controller.view.addSubview(field)
        XCTAssertTrue(field.becomeFirstResponder())
        field.insertText("repeat")
        SignInPasswordField.setVisible(true, on: field)
        XCTAssertFalse(field.isSecureTextEntry)
        XCTAssertEqual(field.accessibilityValue, "Visible")
        XCTAssertTrue(field.isFirstResponder)
        SignInPasswordField.setVisible(false, on: field)
        XCTAssertTrue(field.isSecureTextEntry)
        XCTAssertEqual(field.text, "repeat")
        XCTAssertTrue(field.isFirstResponder)
        field.insertText("z")
        SignInPasswordField.setVisible(true, on: field)
        XCTAssertEqual(field.text, "repeatz")
        field.insertText("!")
        XCTAssertEqual(field.text, "repeatz!")
        field.insertText("  ")
        SignInPasswordField.setVisible(false, on: field)
        XCTAssertEqual(field.text, "repeatz!  ")
    }
}
