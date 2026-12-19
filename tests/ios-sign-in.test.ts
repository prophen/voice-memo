import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync("ios/Thoughtjar/ThoughtjarApp.swift", "utf8");

const input = readFileSync("ios/Thoughtjar/SignInPasswordField.swift", "utf8");

function member(declaration: string) {
  const start = app.indexOf(`private ${declaration}`);
  expect(start).toBeGreaterThanOrEqual(0);
  return app.slice(start, app.indexOf("\n    }", start));
}

const field = member("var passwordField:");
const form = member("var signIn:");
const submit = member("func submitSignIn(");

describe("iPhone sign-in password", () => {
  it("reveals only on request and masks again before validation or leaving", () => {
    expect(app).toContain("@State private var showPassword = false");
    expect(field).toMatch(
      /SignInPasswordField\(\s*text: \$password,\s*visible: showPassword/,
    );
    expect(input).toContain("field.isSecureTextEntry = true");
    expect(input).toContain("field.isSecureTextEntry = !visible");
    expect(field).toMatch(/Button \{\s*showPassword.toggle\(\)/);
    expect(field).toContain("if phase != .active { showPassword = false }");
    expect(field).toContain(".onDisappear { showPassword = false }");
    for (const action of [
      submit,
      member("func openSignup("),
      member("var sampleButton:"),
    ]) {
      expect(action).toMatch(
        /showPassword = false\s*dismissSignInKeyboard\(\)/,
      );
    }
    expect(submit).toMatch(
      /dismissSignInKeyboard\(\)\s*guard let address = validatedSignInEmail\(email\)/,
    );
  });

  it("names the next action without putting the password in accessibility text", () => {
    expect(field).toContain(
      '.accessibilityLabel(showPassword ? "Hide password" : "Show password")',
    );
    expect(input).toContain(
      'field.accessibilityValue = visible ? "Visible" : nil',
    );
    expect(field).toContain(".frame(width: 44, height: 44)");
    expect(field).toContain(".privacySensitive()");
  });

  it("keeps both modes in the existing Next, AutoFill and Go flow", () => {
    expect(form).toContain(".onSubmit { passwordFocused = true }");
    expect(form).toMatch(/passwordField\s*\}.disabled\(model.busy\)/);
    expect(field).toContain("focused: $passwordFocused");
    expect(field).toContain("submit: submitSignIn");
    expect(input).toContain("field.textContentType = .password");
    expect(input).toContain("field.autocapitalizationType = .none");
    expect(input).toContain("field.autocorrectionType = .no");
    expect(input).toContain("field.returnKeyType = .go");
    expect(input).toContain("parent.submit()");
    expect(submit).toContain("guard canSignIn else { return }");
    expect(submit).toMatch(
      /try await model.login\(email: address, password: password\)\s*password = ""/,
    );
  });
});
