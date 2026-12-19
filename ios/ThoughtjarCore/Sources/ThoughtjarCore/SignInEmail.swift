import Foundation

public func validatedSignInEmail(_ input: String) -> String? {
    let email = input.trimmingCharacters(in: .whitespacesAndNewlines)
    // Match the mobile login schema's Zod email format and length limit.
    let format = /(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}/
    guard email.utf16.count <= 254, email.wholeMatch(of: format) != nil else { return nil }
    return email
}
