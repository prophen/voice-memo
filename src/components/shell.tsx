"use client";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "~/trpc/react";
import { LogOut, MessageCircle } from "lucide-react";
import { Link } from "~/components/navigation";
import { Brand } from "./brand";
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
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Brand />
          <div className="topbar-actions">
            <Link
              className="btn small"
              href="/#ask-heading"
              aria-label="Ask your memos"
              onClick={() =>
                requestAnimationFrame(() =>
                  document.getElementById("ask-heading")?.focus(),
                )
              }
            >
              <MessageCircle size={18} aria-hidden="true" />
              <span>Ask your memos</span>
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
          Thoughtjar. Private to your account. Recordings up to 15 minutes.
        </div>
      </footer>
    </>
  );
}
