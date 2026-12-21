import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { api, TRPCReactProvider } from "~/trpc/react";
import { Shell } from "~/components/shell";
import { PipProvider } from "~/components/pip/pip-provider";
import { Login } from "~/components/login";
import { Settings } from "~/components/settings";
import { MemoLibrary } from "~/components/memo-library";
import { MemoDetail } from "~/components/memo-detail";
import { PrivacyPolicy } from "~/components/privacy-policy";
import { Support } from "~/components/support";
import { ReportMemo } from "~/components/report-memo";
import { Landing } from "~/components/landing";
import { usePathname, useRouter, Link } from "./navigation";
import "~/styles/globals.css";
import "./fonts.css";
function Shared({ token }: { token: string }) {
  const memo = api.memos.shared.useQuery(
    { token },
    { retry: false, staleTime: 0 },
  );
  return (
    <main id="main" className="wrap page">
      <p className="label">Shared voice memo</p>
      {memo.isLoading ? (
        <p role="status">Loading shared memo…</p>
      ) : memo.error ? (
        <p role="alert">{memo.error.message}</p>
      ) : (
        memo.data && (
          <>
            <h1>{memo.data.title}</h1>
            <ReportMemo token={token} />
            <section className="panel side">
              <h2>Summary</h2>
              <p>{memo.data.summary}</p>
              {memo.data.pull_quote && (
                <blockquote className="quote">
                  “{memo.data.pull_quote}”
                </blockquote>
              )}
            </section>
            <section className="transcript">
              <h2>Transcript</h2>
              <p className="transcript-text">{memo.data.transcript}</p>
            </section>
          </>
        )
      )}
    </main>
  );
}
function Private({ id, settings = false }: { id?: string; settings?: boolean }) {
  const me = api.auth.me.useQuery(undefined, { retry: false, staleTime: 0 });
  const router = useRouter();
  const signedOut =
    me.error?.data?.code === "UNAUTHORIZED" ||
    me.error?.data?.code === "FORBIDDEN";
  // Home shows the landing page to signed-out visitors; memo pages sign in.
  const landing = !id && !settings && signedOut;
  useEffect(() => {
    if (signedOut && (id || settings)) router.replace("/login");
  }, [signedOut, id, settings, router]);
  if (landing) return <Landing />;
  if (me.isLoading && !id) return <main id="main" className="wrap page" />;
  if (me.isLoading)
    return (
      <main id="main" className="wrap page">
        <p role="status">Opening your library…</p>
      </main>
    );
  if (!me.data)
    return (
      <main id="main" className="wrap page">
        <p role="alert">{me.error?.message ?? "Please sign in."}</p>
        <button className="btn" onClick={() => void me.refetch()}>
          Try again
        </button>
        <Link href="/login">Sign in</Link>
      </main>
    );
  return <Shell edge>{settings ? <Settings /> : id ? <MemoDetail id={id} /> : <MemoLibrary />}</Shell>;
}
function App() {
  const path = usePathname();
  useEffect(() => {
    if (path === "/login") return;
    if (path === "/support") document.title = "Thoughtjar support";
    else document.title = path === "/privacy" ? "Privacy policy · Thoughtjar" : "Thoughtjar";
  }, [path]);
  if (path === "/privacy") return <PrivacyPolicy />;
  if (path === "/support") return <Support />;
  if (path === "/login")
    return (
      <Login
        configurationError={null}
        initialMode={new URLSearchParams(window.location.search).get("mode")}
      />
    );
  if (path === "/") return <Private />;
  if (path === "/settings") return <Private settings />;
  const memo = /^\/memos\/([^/]+)\/?$/.exec(path);
  if (memo && z.string().uuid().safeParse(memo[1]).success)
    return <Private key={memo[1]} id={memo[1]} />;
  const share = /^\/(?:share|s)\/([^/]+)\/?$/.exec(path);
  if (share && z.string().uuid().safeParse(share[1]).success)
    return <Shared key={share[1]} token={share[1]!} />;
  return (
    <main id="main" className="wrap page">
      <h1>Page not found</h1>
      <Link href="/">Back to your log</Link>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TRPCReactProvider>
      {/* Above the routes, so opening a memo keeps Pip's chat and call. */}
      <PipProvider>
        <App />
      </PipProvider>
    </TRPCReactProvider>
  </StrictMode>,
);
