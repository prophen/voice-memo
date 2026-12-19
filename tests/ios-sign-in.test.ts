import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync("ios/Thoughtjar/ThoughtjarApp.swift", "utf8");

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
      /if showPassword \{\s*TextField\("Password", text: \$password\)[\s\S]*?else \{\s*SecureField\("Password", text: \$password\)/,
    );
    expect(field).toMatch(/Button \{\s*showPassword.toggle\(\)/);
    expect(field).toContain("if phase != .active { showPassword = false }");
    expect(field).toContain(".onDisappear { showPassword = false }");
    for (const action of [
      submit,
      member("func openSignup("),
      member("var sampleButton:"),
    ]) {
      expect(action).toMatch(/showPassword = false\s*focusedField = nil/);
    }
    expect(submit).toMatch(
      /focusedField = nil\s*guard let address = validatedSignInEmail\(email\)/,
    );
  });

  it("names the next action without putting the password in accessibility text", () => {
    expect(field).toContain(
      '.accessibilityLabel(showPassword ? "Hide password" : "Show password")',
    );
    expect(field).toContain('.accessibilityValue("Visible")');
    expect(field).toContain(".frame(width: 44, height: 44)");
    expect(field).toContain(".privacySensitive()");
  });

  it("keeps both modes in the existing Next, AutoFill and Go flow", () => {
    expect(form).toContain(".onSubmit { focusedField = passwordFocus }");
    expect(form).toMatch(/passwordField\s*\}.disabled\(model.busy\)/);
    expect(field).toContain("focusedField = passwordFocus");
    expect(field).toContain(".textContentType(.password)");
    expect(field).toContain(
      ".textInputAutocapitalization(.never).autocorrectionDisabled()",
    );
    expect(field).toMatch(/\.submitLabel\(\.go\)\s*\.onSubmit\(submitSignIn\)/);
    expect(submit).toContain("guard canSignIn else { return }");
    expect(submit).toMatch(
      /try await model.login\(email: address, password: password\)\s*password = ""/,
    );
  });
});
