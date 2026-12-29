// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Login } from "~/components/login";

vi.mock("~/components/brand", () => ({ Brand: () => null }));
vi.mock("~/components/navigation", () => ({ Link: "a" }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({}),
    auth: { submit: { useMutation: () => ({ reset: vi.fn() }) } },
  },
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.replaceChildren(document.createElement("div"));
  root = createRoot(document.body.firstElementChild!);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function openForm(path: string) {
  history.replaceState(null, "", path);
  act(() =>
    root.render(
      createElement(Login, {
        configurationError: null,
        initialMode: new URLSearchParams(location.search).get("mode"),
      }),
    ),
  );
}

function button(label: string) {
  return [...document.querySelectorAll("button")].find(
    (b) => b.textContent === label,
  )!;
}
function click(label: string) {
  act(() => button(label).click());
}
function type(id: string, value: string) {
  const input = document.querySelector<HTMLInputElement>("#" + id)!;
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!.call(input, value);
  act(() => {
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("clears and masks the password when moving from signup to reset, including after reload", () => {
  openForm("/login?mode=signup");
  click("18 or older");
  click("Show password");
  type("password", "dummy-text");
  expect(document.querySelector("#password")).toMatchObject({ type: "text" });
  click("Reset password");
  expect(document.querySelector("#password")).toMatchObject({
    type: "password",
    value: "",
  });
  expect(location.search).toBe("?mode=reset-password");
  act(() => root.render(null));
  openForm(location.href);
  expect(document.title).toBe("Reset password · Thoughtjar");
});

it("restores sign in on Back and verification on Forward", async () => {
  openForm("/login");
  click("Show password");
  click("Verify email");
  expect(location.search).toBe("?mode=verify-email");
  for (const direction of ["back", "forward"] as const) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
        history[direction]();
      });
    });
    if (direction === "back") {
      expect(document.title).toBe("Sign in · Thoughtjar");
      expect(document.querySelector("#password")).toMatchObject({
        type: "password",
      });
    } else expect(document.title).toBe("Verify email · Thoughtjar");
  }
});

it("requires a valid email to request either code, including after switching forms", () => {
  openForm("/login?mode=reset-password");
  type("email", "not-an-email");
  expect(button("Send a code").disabled).toBe(true);
  click("Verify email");
  expect(document.querySelector("#email")).toMatchObject({
    value: "not-an-email",
  });
  expect(button("Send a code").disabled).toBe(true);
  type("email", "test@example.com\u00a0");
  expect(document.querySelector("#email")).toMatchObject({
    value: "test@example.com",
  });
  expect(button("Send a code").disabled).toBe(false);
  click("Reset password");
  expect(button("Send a code").disabled).toBe(false);
});

it("keeps signup credentials out of the DOM before an age choice and redirects minors to private access", () => {
  openForm("/login?mode=signup");
  expect(document.querySelector("#email")).toBeNull();
  click("13–15");
  expect(document.querySelector("#email")).toBeNull();
  expect(document.body.textContent).toContain("private recording on iPhone");
});
