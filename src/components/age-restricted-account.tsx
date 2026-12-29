"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "~/trpc/react";
import { Link } from "./navigation";

export function AgeRestrictedAccount() {
  const client = useQueryClient();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState(false);
  const finish = () => {
    client.clear();
    window.location.replace("/login");
  };
  const logout = api.auth.logout.useMutation({ onSuccess: finish });
  const deletion = api.auth.deleteAccount.useMutation({ onSuccess: finish });
  return (
    <main id="main" className="wrap page">
      <h1>Private recording access</h1>
      <section className="panel detail-section">
        <p>
          This account is limited to private on-device recordings. Online memos,
          AI processing, sharing and purchases are paused. Open Thoughtjar on
          iPhone for recordings saved on that device.
        </p>
        <p>
          Contact support if your age eligibility has changed or you need access
          to your existing data.
        </p>
        <Link href="/support">Contact support</Link>
        {" · "}
        <Link href="/privacy">Privacy policy</Link>
        <p>
          <button
            className="btn"
            disabled={logout.isPending || deletion.isPending}
            onClick={() => logout.mutate()}
          >
            Sign out everywhere
          </button>
        </p>
        {logout.error && <p role="alert">{logout.error.message}</p>}
      </section>
      <section className="panel detail-section">
        <h2>Delete account</h2>
        <p>
          This permanently deletes your online memos, drafts, stories and shared
          links. Copies on other devices or previously exported files may
          remain. Apple subscriptions must be canceled separately.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (confirm && password.length >= 8) deletion.mutate({ password });
          }}
        >
          <label htmlFor="restricted-password">Current password</label>
          <input
            id="restricted-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
          />
          <label>
            <input
              type="checkbox"
              checked={confirm}
              onChange={(e) => setConfirm(e.target.checked)}
            />{" "}
            I understand that account deletion is permanent.
          </label>
          <button
            className="btn"
            type="submit"
            disabled={
              !confirm ||
              password.length < 8 ||
              deletion.isPending ||
              logout.isPending
            }
          >
            Permanently delete account
          </button>
        </form>
        {deletion.error && <p role="alert">{deletion.error.message}</p>}
      </section>
    </main>
  );
}
