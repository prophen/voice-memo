"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { z } from "zod";
import { Link } from "~/components/navigation";
import { ThemeToggle } from "./theme-toggle";
import { Brand } from "./brand";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "~/trpc/react";
type Mode = "login" | "signup" | "verify-email" | "reset-password";
const emailSchema = z.email().max(254);

function parseMode(value: string | null): Mode {
  return value === "signup" ||
    value === "verify-email" ||
    value === "reset-password"
    ? value
    : "login";
}

export function Login({
  configurationError,
  initialMode = null,
}: {
  configurationError: string | null;
  initialMode?: string | null;
}) {
  const queryClient = useQueryClient();
  const utils = api.useUtils();
  const [mode, setMode] = useState(() => parseMode(initialMode));
  // A self-declared eligibility choice here is not an Apple/OS signal. It
  // is never allowed to override an existing account restriction.
  const [cloudAge, setCloudAge] = useState<
    "under13" | "13-15" | "16-17" | "adult" | null
  >(null);
  const declaredMinor = cloudAge && cloudAge !== "adult" ? cloudAge : undefined;
  const emailInput = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState("");
  const submit = api.auth.submit.useMutation();
  const labels = {
    login: "Sign in",
    signup: "Create account",
    "verify-email": "Verify email",
    "reset-password": "Reset password",
  };
  const title = labels[mode];
  useEffect(() => {
    document.title = `${title} · Thoughtjar`;
  }, [title]);
  function switchForm(next: Mode) {
    setMode(next);
    setPassword("");
    setShowPassword(false);
    setCode("");
    setMessage("");
    submit.reset();
  }

  function navigate(next: Mode) {
    const url = new URL(window.location.href);
    if (next === "login") url.searchParams.delete("mode");
    else url.searchParams.set("mode", next);
    window.history.pushState(null, "", url);
    switchForm(next);
  }

  const restoreForm = useEffectEvent(() => {
    switchForm(
      parseMode(new URLSearchParams(window.location.search).get("mode")),
    );
  });
  useEffect(() => {
    window.addEventListener("popstate", restoreForm);
    return () => window.removeEventListener("popstate", restoreForm);
  }, []);

  async function sendCode(action: "forgot-password" | "send-verification") {
    setMessage("");
    try {
      await submit.mutateAsync({ action, email });
      setMessage(
        "If this address has an account, a code will arrive shortly. Codes expire after 15 minutes.",
      );
    } catch {
      /* Mutation renders the safe error. */
    }
  }
  return (
    <main id="main" className="login-main">
      <div className="login-theme">
        <ThemeToggle />
      </div>
      <Brand stacked />
      <h1>{labels[mode]}</h1>
      <p className="note">
        Your recordings, transcripts and drafts are private to your account.
        {mode === "signup" && " Verify your email after creating your account."}
        {mode === "verify-email" &&
          " Enter the six-digit code from your email."}
        {mode === "reset-password" &&
          " Request an email code to choose a new password."}
      </p>
      {mode === "signup" && cloudAge !== "adult" ? (
        <section className="login-form" aria-labelledby="age-eligibility">
          <h2 id="age-eligibility">Age range</h2>
          {cloudAge === null ? (
            <>
              <p>
                Choose your age range. Thoughtjar has different options for
                private recordings and online accounts.
              </p>
              <button className="btn" onClick={() => setCloudAge("under13")}>
                Under 13
              </button>
              <button className="btn" onClick={() => setCloudAge("13-15")}>
                13–15
              </button>
              <button className="btn" onClick={() => setCloudAge("16-17")}>
                16–17
              </button>
              <button className="btn" onClick={() => setCloudAge("adult")}>
                18 or older
              </button>
            </>
          ) : (
            <>
              <p role="status">
                New online accounts are not available for your age range.{" "}
                {cloudAge === "under13"
                  ? "Contact support if you need help accessing existing data."
                  : "You can use private recording on iPhone without an online account."}
              </p>
              <button className="btn" onClick={() => navigate("login")}>
                Manage an existing account
              </button>
              <Link href="/support">Contact support</Link>
            </>
          )}
        </section>
      ) : (
        <form
          className="login-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setMessage("");
            try {
              if (mode === "verify-email")
                await submit.mutateAsync({ action: mode, email, code });
              else if (mode === "reset-password")
                await submit.mutateAsync({
                  action: mode,
                  email,
                  password,
                  code,
                  ...(declaredMinor ? { ageBand: declaredMinor } : {}),
                });
              else if (mode === "signup")
                await submit.mutateAsync({
                  action: mode,
                  email,
                  password,
                  cloudAge: "adult",
                });
              else
                await submit.mutateAsync({
                  action: mode,
                  email,
                  password,
                  ...(declaredMinor ? { ageBand: declaredMinor } : {}),
                });
              setPassword("");
              if (mode === "signup") {
                navigate("verify-email");
                await sendCode("send-verification");
                return;
              }
              if (mode === "login" || mode === "reset-password") {
                try {
                  await queryClient.fetchQuery({
                    queryKey: ["verify-login"],
                    queryFn: () => utils.client.auth.me.query(),
                    staleTime: 0,
                  });
                } catch {
                  navigate("verify-email");
                  setMessage(
                    "Verify your email to open your library. Request a code below.",
                  );
                  return;
                }
              }
              queryClient.clear();
              window.location.replace("/");
            } catch {
              /* Mutation renders the safe error. */
            }
          }}
        >
          <label htmlFor="email">Email</label>
          <input
            ref={emailInput}
            id="email"
            type="email"
            autoComplete="email"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value.trim())}
            disabled={submit.isPending}
          />
          {mode !== "verify-email" && (
            <>
              <label htmlFor="password">
                {mode === "reset-password" ? "New password" : "Password"}
              </label>
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                required
                minLength={8}
                maxLength={256}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={submit.isPending}
              />
              <button
                type="button"
                className="link-btn"
                aria-pressed={showPassword}
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? "Hide password" : "Show password"}
              </button>
            </>
          )}
          {(mode === "verify-email" || mode === "reset-password") && (
            <>
              <label htmlFor="code">Six-digit email code</label>
              <input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                required
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={submit.isPending}
              />
              <button
                type="button"
                className="link-btn"
                disabled={
                  submit.isPending || !emailSchema.safeParse(email).success
                }
                onClick={() =>
                  void sendCode(
                    mode === "verify-email"
                      ? "send-verification"
                      : "forgot-password",
                  )
                }
              >
                Send a code
              </button>
            </>
          )}
          <button
            className="btn primary"
            disabled={submit.isPending || !!configurationError}
          >
            {submit.isPending ? "Please wait…" : labels[mode]}
          </button>
          {mode === "verify-email" && (
            <button
              type="button"
              className="link-btn"
              disabled={submit.isPending}
              onClick={() => {
                setEmail("");
                setCode("");
                setMessage("");
                submit.reset();
                emailInput.current?.focus();
              }}
            >
              Use a different email
            </button>
          )}
          {submit.error && (
            <p className="error-text" role="alert">
              {submit.error.message}
            </p>
          )}
          {message && (
            <p className="note" role="status">
              {message}
            </p>
          )}
          {configurationError && (
            <p className="error-text" role="status">
              {configurationError}
            </p>
          )}
        </form>
      )}
      <nav aria-label="Account options" className="turn-buttons">
        {(Object.keys(labels) as Mode[])
          .filter((v) => v !== mode)
          .map((v) => (
            <button
              key={v}
              className="link-btn"
              disabled={submit.isPending}
              onClick={() => navigate(v)}
            >
              {labels[v]}
            </button>
          ))}
      </nav>
      <div>
        <Link href="/privacy">Privacy policy</Link>
        {" · "}
        <Link href="/support">Support</Link>
      </div>
    </main>
  );
}
