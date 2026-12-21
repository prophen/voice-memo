import { notFound } from "next/navigation";
import { ReportMemo } from "~/components/report-memo";
import { z } from "zod";
import { sharedMemo } from "~/server/services/shares";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Shared memo",
  robots: { index: false, follow: false },
};
export default async function SharedMemo({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!z.string().uuid().safeParse(token).success) notFound();
  const memo = await sharedMemo(token);
  if (!memo) notFound();
  return (
    <main id="main" className="wrap page">
      <p className="label">Shared voice memo</p>
      <h1>{memo.title}</h1>
      <ReportMemo token={token} />
      <section className="panel side">
        <h2>Summary</h2>
        <p>{memo.summary}</p>
        {memo.pull_quote && (
          <blockquote className="quote">“{memo.pull_quote}”</blockquote>
        )}
      </section>
      <section className="transcript">
        <h2>Transcript</h2>
        <p className="transcript-text">{memo.transcript}</p>
      </section>
    </main>
  );
}
