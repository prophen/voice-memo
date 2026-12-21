"use client";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "~/trpc/react";
import { LogOut, Settings } from "lucide-react";
import { Link } from "./navigation";
import { ThemeToggle } from "./theme-toggle";
import { Brand } from "./brand";
import { PipBoundary } from "./pip/pip-provider";
import { PipButton, PipSheet } from "./pip/pip-sheet";
export function Shell({
  children,
  edge = false,
}: {
  children: React.ReactNode;
  edge?: boolean;
}) {
  const queryClient = useQueryClient();
  const logout = api.auth.logout.useMutation({
    onSuccess: () => {
      queryClient.clear();
      // Start a fresh document after changing auth cookies through the API.
      // Client navigation can reuse a redirect cached before authentication.
      window.location.replace("/login");
    },
  });
  return (
    <PipBoundary>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Brand />
          <div className="topbar-actions">
            <ThemeToggle />
            <PipButton />
            <Link className="btn small" href="/settings" aria-label="Settings">
              <Settings size={18} aria-hidden="true" />
              <span>Settings</span>
            </Link>
            <button
              className="btn small sign-out"
              aria-label={
                logout.isPending ? "Signing out" : "Sign out everywhere"
              }
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              <LogOut size={18} aria-hidden="true" />
              <span>{logout.isPending ? "Signing out…" : "Sign out"}</span>
            </button>
          </div>
        </div>
      </header>
      {!edge && (
        <p className="wrap host-note">
          Hosting note: the server sleeps after 5 idle minutes, so the first
          visit may show a starting page.
        </p>
      )}
      {logout.error && (
        <p role="alert" className="error-text wrap">
          Could not sign out. Try again.
        </p>
      )}
      {children}
      <footer className="footer">
        <div className="wrap">
          Thoughtjar. Private to your account. Recordings up to 15 minutes.{" "}
          <Link href="/privacy">Privacy policy</Link>{" · "}
          <Link href="/support">Support</Link>
        </div>
      </footer>
      <PipSheet />
    </PipBoundary>
  );
}
