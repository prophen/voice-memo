import Link from "next/link";
export default function NotFound() {
  return (
    <main id="main" className="wrap simple">
      <h1>Memo not found</h1>
      <p>The memo may have been discarded, or the link is incomplete.</p>
      <Link className="btn primary" href="/">
        Back to the log
      </Link>
    </main>
  );
}
